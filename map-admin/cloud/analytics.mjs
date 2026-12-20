import { createHash } from 'node:crypto';
import { modeByDifficulty, RequestError } from '../validation.mjs';
import { mapCatalog, mapStatRows, playerEdit, validateEvent, leaderboardDifficulty } from '../analytics-rules.mjs';
import { allPages, document, tables } from './collections.mjs';

export function stableKey(...fields) {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 40);
}

export async function gameAccountAction(event, context, expectedAppId, analytics) {
  const { APPID, OPENID } = context ?? {};
  if (!expectedAppId || APPID !== expectedAppId || typeof OPENID !== 'string' || !OPENID) return { status: 403 };
  const player = stableKey(APPID, OPENID);
  if (event?.action === 'login') await analytics.login(player);
  else if (event?.action === 'recordRun') {
    const profile = await analytics.record({ ...event.data, player });
    if (event.data?.event === 'complete' && profile) return { status: 200, profile };
  }
  else if (event?.action === 'collectionRanking') {
    return { status: 200, ...(await analytics.collectionRanking(player)) };
  }
  else return { status: 403 };
  return { status: 200 };
}

export function cloudAnalytics(db, store) {
  const cmd = db.command;
  const agg = cmd.aggregate;
  const players = db.collection(tables.players);
  const performance = db.collection(tables.best);
  const builtIn = mapCatalog([]);

  function doc(scope, table, id) { return scope.collection(table).doc(id); }

  function newPlayer(now, attempts) {
    return { attempts, alias: '', hidden: false, firstSeen: now, lastSeen: now, mapsCleared: 0, lastFirstClear: null };
  }

  async function login(player) {
    const now = Date.now();
    await db.runTransaction(async scope => {
      const previous = await document(scope, tables.players, player);
      const record = doc(scope, tables.players, player);
      if (previous) await record.update({ lastSeen: Math.max(previous.lastSeen ?? 0, now) });
      else await record.set(newPlayer(now, 0));
    });
  }

  async function record(body) {
    const { event, player, run, map, difficulty, elapsedMs } = validateEvent(body);
    const runKey = stableKey(player, run);
    const bestKey = stableKey(player, map, difficulty);
    const clearedKey = stableKey(player, map);
    // Existing attempts can finish even when their map has been withdrawn.
    let expectedDifficulty = builtIn.get(map)?.count;
    if (!expectedDifficulty && event === 'start') expectedDifficulty = modeByDifficulty[(await store.publicDefinition(map))?.difficulty];
    const now = Date.now();
    await db.runTransaction(async scope => {
      const previous = await document(scope, tables.runs, runKey);
      if (previous && (previous.map !== map || previous.difficulty !== difficulty)) {
        throw new RequestError(409, '开局信息与已保存记录不一致');
      }
      if (event === 'start' && previous) return;
      if (event === 'complete') {
        if (!previous) throw new RequestError(409, '找不到对应开局记录');
        if (previous.elapsed === elapsedMs) return;
        if (previous.elapsed !== null) throw new RequestError(409, '本局已记录其他成绩');
      }
      const profile = await document(scope, tables.players, player);
      const best = await document(scope, tables.best, bestKey);
      if (event === 'start') {
        if (expectedDifficulty !== difficulty) throw new RequestError(422, '地图或难度无效');
        const count = { attempts: (profile?.attempts ?? 0) + 1, lastSeen: Math.max(profile?.lastSeen ?? 0, now) };
        if (profile) await doc(scope, tables.players, player).update(count);
        else await doc(scope, tables.players, player).set(newPlayer(now, 1));
        if (best) await doc(scope, tables.best, bestKey).update({ attempts: best.attempts + 1 });
        else await doc(scope, tables.best, bestKey).set({ player, map, difficulty, attempts: 1, clears: 0, bestMs: null, bestAt: null });
        await doc(scope, tables.runs, runKey).set({ player, map, difficulty, started: now, elapsed: null });
        return;
      }
      if (!profile || !best) throw new Error('Incomplete analytics projection');
      const cleared = await document(scope, tables.cleared, clearedKey);
      await doc(scope, tables.runs, runKey).update({ elapsed: elapsedMs, ended: now });
      await doc(scope, tables.best, bestKey).update({
        clears: best.clears + 1,
        ...(best.bestMs === null || elapsedMs < best.bestMs ? { bestMs: elapsedMs, bestAt: now } : {}),
      });
      const count = profile.mapsCleared + (cleared ? 0 : 1);
      await doc(scope, tables.players, player).update({
        lastSeen: Math.max(profile.lastSeen, now),
        ...(!cleared ? { mapsCleared: count, lastFirstClear: Math.max(profile.lastFirstClear ?? 0, now) } : {}),
      });
      if (!cleared) await doc(scope, tables.cleared, clearedKey).set({ player, map, firstClear: now });
    });
    if (event === 'complete') return publicCollection(player, await document(db, tables.players, player));
  }

  async function mapStats() {
    const [maps, rows] = await Promise.all([
      store.summaries({ includeDeleted: true }),
      allPages((offset, size) => performance.aggregate().group({
        _id: { map: '$map', difficulty: '$difficulty' },
        players: agg.sum(1), clearedPlayers: agg.sum(agg.cond({ if: agg.gt(['$clears', 0]), then: 1, else: 0 })),
        attempts: agg.sum('$attempts'), clears: agg.sum('$clears'),
        avgMs: agg.avg('$bestMs'), bestMs: agg.min('$bestMs'),
      }).sort({ '_id.map': 1, '_id.difficulty': 1 }).skip(offset).limit(size).end()),
    ]);
    return mapStatRows(mapCatalog(maps), rows.map(({ _id, avgMs, ...row }) => ({
      ..._id, ...row, avgMs: avgMs == null ? null : Math.round(avgMs),
    })));
  }

  async function listPlayers(params) {
    const search = (params.get('q') ?? '').trim().slice(0, 64);
    const offset = Number(params.get('offset') ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new RequestError(422, '页码无效');
    const literal = search.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&');
    const filter = search ? players.where(cmd.or([{ _id: db.RegExp({ regexp: literal }) }, { alias: db.RegExp({ regexp: literal }) }])) : players;
    const [{ data }, { total }] = await Promise.all([
      filter.orderBy('lastSeen', 'desc').orderBy('_id', 'asc').skip(offset).limit(50).get(), filter.count(),
    ]);
    return { players: data.map(({ _id, alias, hidden, firstSeen, lastSeen, attempts, mapsCleared }) =>
      ({ id: _id, alias, hidden, firstSeen, lastSeen, attempts, mapsCleared })), total };
  }

  async function savePlayer(id, body) {
    const values = playerEdit(id, body);
    const response = await players.doc(id).update(values);
    if (!response.updated && !await document(db, tables.players, id)) throw new RequestError(404, '找不到用户');
  }

  async function leaderboard(params) {
    const map = params.get('map');
    if (!map) {
      const { data } = await players.where({ hidden: false, mapsCleared: cmd.gt(0) })
        .orderBy('mapsCleared', 'desc').orderBy('lastFirstClear', 'asc').orderBy('_id', 'asc').limit(100).get();
      return data.map(({ _id, alias, mapsCleared }, index) => ({ id: _id, alias, mapsCleared, rank: index + 1 }));
    }
    const difficulty = leaderboardDifficulty(mapCatalog(await store.summaries({ includeDeleted: true })), map, params);
    const { data } = await performance.aggregate().match({ map, difficulty, bestMs: cmd.gt(0) })
      .lookup({ from: tables.players, localField: 'player', foreignField: '_id', as: 'profiles' })
      .unwind('$profiles').match({ 'profiles.hidden': false })
      .sort({ bestMs: 1, bestAt: 1, player: 1 }).limit(100).end();
    return data.map(({ player, profiles, bestMs }, index) => ({ id: player, alias: profiles.alias, bestMs, rank: index + 1 }));
  }

  function publicCollection(player, profile) {
    return { tag: stableKey('friend-collection', player), count: profile?.mapsCleared ?? 0, hidden: profile?.hidden === true };
  }

  async function collectionRanking(player) {
    const [top, record] = await Promise.all([
      leaderboard(new URLSearchParams()),
      document(db, tables.players, player),
    ]);
    const profile = publicCollection(player, record);
    let rank = 1;
    const rows = top.map(({ id, mapsCleared }, index) => {
      if (index > 0 && mapsCleared !== top[index - 1].mapsCleared) rank = index + 1;
      return { rank, count: mapsCleared, name: '寻物玩家 ' + id.slice(0, 8).toUpperCase(), self: id === player };
    });
    let selfRank = rows.find(row => row.self)?.rank ?? null;
    if (selfRank === null && !profile.hidden && profile.count > 0) {
      const { total } = await players.where({ hidden: false, mapsCleared: cmd.gt(profile.count) }).count();
      selfRank = total + 1;
    }
    return { rows, profile: { ...profile, rank: selfRank } };
  }

  return { login, record, mapStats, listPlayers, savePlayer, leaderboard, collectionRanking };
}
