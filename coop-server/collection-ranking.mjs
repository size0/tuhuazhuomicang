import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultFile = fileURLToPath(new URL('.map-ranking.json', import.meta.url));
const playerPattern = /^[a-z0-9-]{20,64}$/;

export function createLocalRanking(catalog, file = process.env.PICTURE_COOP_RANK_FILE || defaultFile) {
  const allowed = new Set(catalog.map(entry => entry.id));
  const knownIds = ids => [...new Set(ids.filter(id => allowed.has(id)))];
  const players = new Map();
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    for (const row of stored) {
      if (playerPattern.test(row.player) && Array.isArray(row.ids)) {
        players.set(row.player, { player: row.player, ids: knownIds(row.ids) });
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  function record(player, ids) {
    if (typeof player !== 'string' || !playerPattern.test(player) || !Array.isArray(ids)
      || ids.length > allowed.size || ids.some(id => !allowed.has(id))) throw new Error('Invalid collection');
    const previous = players.get(player);
    if (!previous && players.size >= 500) throw new Error('Local ranking is full');
    const entry = { player, ids: knownIds([...(previous?.ids ?? []), ...ids]) };
    if (!previous || entry.ids.length !== previous.ids.length) {
      const updated = new Map(players).set(player, entry);
      const tmp = path.resolve(file + '.tmp');
      writeFileSync(tmp, JSON.stringify([...updated.values()]), 'utf8');
      renameSync(tmp, file);
      players.set(player, entry);
    }
    const ordered = [...players.values()].map((row, index) => ({
      name: '玩家 ' + String(index + 1).padStart(2, '0'),
      count: row.ids.length, self: row.player === player,
    })).sort((a, b) => b.count - a.count);
    let rank = 1;
    return ordered.map((row, index) => {
      if (index > 0 && row.count !== ordered[index - 1].count) rank = index + 1;
      return { ...row, rank };
    });
  }
  return { record };
}
