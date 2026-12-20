import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { RequestError } from './validation.mjs';
import { mapCatalog, validateEvent, playerEdit, mapStatRows, leaderboardDifficulty } from './analytics-rules.mjs';
import { stableKey } from './cloud/analytics.mjs';

export function openAnalytics(directory, store) {
  const db = new DatabaseSync(path.join(directory, 'analytics.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY, firstSeen INTEGER NOT NULL, lastSeen INTEGER NOT NULL,
      alias TEXT NOT NULL DEFAULT '', hidden INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, player TEXT NOT NULL REFERENCES players(id), map TEXT NOT NULL,
      difficulty INTEGER NOT NULL, started INTEGER NOT NULL, ended INTEGER, elapsed INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS runs_map ON runs(map, difficulty, player, elapsed);
    CREATE INDEX IF NOT EXISTS runs_player ON runs(player, map, elapsed);
    CREATE INDEX IF NOT EXISTS players_activity ON players(lastSeen DESC, id);
  `);
  const readRun = db.prepare('SELECT player, map, difficulty, elapsed FROM runs WHERE id = ?');
  const touch = db.prepare(`INSERT INTO players (id, firstSeen, lastSeen) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET lastSeen = excluded.lastSeen`);
  const insert = db.prepare('INSERT INTO runs (id, player, map, difficulty, started) VALUES (?, ?, ?, ?, ?)');
  const complete = db.prepare('UPDATE runs SET ended = ?, elapsed = ? WHERE id = ?');

  function catalog(published = false) {
    return mapCatalog(published ? store.publicMaps() : store.summaries({ includeDeleted: true }));
  }

  function record(body) {
    const { event, player, run, map, difficulty, elapsedMs } = validateEvent(body);
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = readRun.get(run);
      if (previous && (previous.player !== player || previous.map !== map || previous.difficulty !== difficulty)) {
        throw new RequestError(409, '开局信息与已保存记录不一致');
      }
      const now = Date.now();
      if (!previous && event === 'start') {
        const entry = catalog(true).get(map);
        if ((entry?.difficulty ?? entry?.count) !== difficulty) throw new RequestError(422, '地图或难度无效');
        touch.run(player, now, now);
        insert.run(run, player, map, difficulty, now);
      } else if (event === 'complete') {
        if (!previous) throw new RequestError(409, '找不到对应开局记录');
        if (previous.elapsed === null) {
          touch.run(player, now, now);
          complete.run(now, elapsedMs, run);
        } else if (previous.elapsed !== elapsedMs) throw new RequestError(409, '本局已记录其他成绩');
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const statistics = db.prepare(`
    WITH best AS (
      SELECT map, difficulty, player, COUNT(*) AS attempts, COUNT(elapsed) AS clears, MIN(elapsed) AS best
      FROM runs GROUP BY map, difficulty, player
    )
    SELECT map, difficulty, COUNT(*) AS players, COUNT(best) AS clearedPlayers,
      SUM(attempts) AS attempts, SUM(clears) AS clears, ROUND(AVG(best)) AS avgMs, MIN(best) AS bestMs
    FROM best GROUP BY map, difficulty ORDER BY map, difficulty
  `);
  const byPlayer = db.prepare(`
    SELECT p.id, p.alias, p.hidden, p.firstSeen, p.lastSeen, COUNT(r.id) AS attempts,
      COUNT(DISTINCT CASE WHEN r.elapsed IS NOT NULL THEN r.map END) AS mapsCleared
    FROM players p LEFT JOIN runs r ON p.id = r.player
    WHERE instr(p.id, ?) > 0 OR instr(p.alias, ?) > 0
    GROUP BY p.id ORDER BY p.lastSeen DESC, p.id LIMIT 50 OFFSET ?
  `);
  const playerCount = db.prepare('SELECT COUNT(*) AS total FROM players WHERE instr(id, ?) > 0 OR instr(alias, ?) > 0');
  const updatePlayer = db.prepare('UPDATE players SET alias = ?, hidden = ? WHERE id = ?');
  const overall = db.prepare(`
    WITH cleared AS (
      SELECT player, map, MIN(ended) AS firstClear FROM runs WHERE elapsed IS NOT NULL GROUP BY player, map
    )
    SELECT p.id, p.alias, COUNT(*) AS mapsCleared
    FROM cleared c JOIN players p ON p.id = c.player AND p.hidden = 0
    GROUP BY c.player ORDER BY mapsCleared DESC, MAX(c.firstClear), p.id LIMIT 100
  `);
  const fastest = db.prepare(`
    WITH best AS (
      SELECT player, elapsed, ended, ROW_NUMBER() OVER (PARTITION BY player ORDER BY elapsed, ended) AS position
      FROM runs WHERE map = ? AND difficulty = ? AND elapsed IS NOT NULL
    )
    SELECT p.id, p.alias, best.elapsed AS bestMs
    FROM best JOIN players p ON p.id = best.player AND p.hidden = 0
    WHERE best.position = 1 ORDER BY bestMs, best.ended, p.id LIMIT 100
  `);
  const publicCollectionQuery = db.prepare(`
    SELECT p.hidden, COUNT(DISTINCT r.map) AS count FROM players p
    LEFT JOIN runs r ON r.player = p.id AND r.elapsed IS NOT NULL WHERE p.id = ? GROUP BY p.id
  `);
  const betterCollections = db.prepare(`
    SELECT COUNT(*) AS count FROM (SELECT r.player FROM runs r JOIN players p ON p.id = r.player
      WHERE p.hidden = 0 AND r.elapsed IS NOT NULL GROUP BY r.player HAVING COUNT(DISTINCT r.map) > ?)
  `);

  function login(player) {
    const now = Date.now();
    touch.run(player, now, now);
  }

  function collectionProfile(player) {
    const profile = publicCollectionQuery.get(player);
    return { tag: stableKey('friend-collection', player), count: profile?.count ?? 0, hidden: Boolean(profile?.hidden) };
  }

  function collectionRanking(player) {
    const top = overall.all();
    let rank = 1;
    const rows = top.map(({ id, mapsCleared }, index) => {
      if (index && mapsCleared !== top[index - 1].mapsCleared) rank = index + 1;
      return { rank, count: mapsCleared, name: '寻物玩家 ' + id.slice(0, 8).toUpperCase(), self: player === id };
    });
    const profile = collectionProfile(player);
    const selfRank = profile.hidden || !profile.count ? null : betterCollections.get(profile.count).count + 1;
    return { rows, profile: { ...profile, rank: selfRank } };
  }

  function mapStats() {
    return mapStatRows(catalog(), statistics.all());
  }

  function listPlayers(params) {
    const query = (params.get('q') ?? '').trim().slice(0, 64);
    const offset = Number(params.get('offset') ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new RequestError(422, '页码无效');
    return { players: byPlayer.all(query, query, offset), total: playerCount.get(query, query).total };
  }

  function savePlayer(id, body) {
    const { alias, hidden } = playerEdit(id, body);
    if (!updatePlayer.run(alias, Number(hidden), id).changes) throw new RequestError(404, '找不到用户');
  }

  function leaderboard(params) {
    const map = params.get('map');
    return (map ? fastest.all(map, leaderboardDifficulty(catalog(), map, params)) : overall.all())
      .map((row, index) => ({ ...row, rank: index + 1 }));
  }

  return { login, record, mapStats, listPlayers, savePlayer, leaderboard, collectionProfile, collectionRanking, close: () => db.close() };
}
