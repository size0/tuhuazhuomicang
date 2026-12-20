import levels from '../wechat-minigame/assets/levels.js';
import reviewedLevels from '../wechat-minigame/assets/reviewed-levels.js';
import daily from '../wechat-minigame/assets/daily-layout.js';
import { modeByDifficulty, RequestError } from './validation.mjs';

export const modes = new Map([[8, '入门'], [20, '简单'], [40, '困难'], [60, '专家']]);
const caps = { 8: 300000, 20: 300000, 40: 600000, 60: 900000 };
export const playerPattern = /^[a-z0-9-]{20,64}$/;
const mapPattern = /^[a-z0-9_-]{1,64}$/;
const summary = ({ id, title, targets }) => ({ id, title, count: targets.length });
const builtIn = [
  ...levels.map(summary),
  { id: daily.sceneId, title: daily.title, count: daily.objects.length },
].filter(map => modes.has(map.count));

export function mapCatalog(external) {
  const valid = maps => maps.filter(map => modes.has(map.count)).map(map => [map.id, { ...map, source: 'built-in' }]);
  return new Map([
    ...valid(reviewedLevels.map(summary)),
    ...external.map(({ id, title, difficulty, plannedCount }) =>
      [id, { id, title, count: plannedCount, difficulty: modeByDifficulty[difficulty], source: 'managed' }]),
    ...valid(builtIn),
  ]);
}

export function validateEvent(body) {
  const { event, player, run, map, difficulty, elapsedMs } = body ?? {};
  if (typeof player !== 'string' || !playerPattern.test(player) || typeof run !== 'string' || !playerPattern.test(run)
    || typeof map !== 'string' || !mapPattern.test(map) || !modes.has(difficulty)
    || (event !== 'start' && event !== 'complete')
    || (event === 'complete' && (!Number.isSafeInteger(elapsedMs) || elapsedMs < 1 || elapsedMs >= caps[difficulty]))) {
    throw new RequestError(422, '开局或通关数据格式无效');
  }
  return { event, player, run, map, difficulty, elapsedMs };
}

export function playerEdit(id, body) {
  if (!playerPattern.test(id) || typeof body?.alias !== 'string' || body.alias.length > 40
    || /[\x00-\x1f\x7f]/.test(body.alias) || typeof body.hidden !== 'boolean') {
    throw new RequestError(422, '用户资料格式无效');
  }
  return { alias: body.alias.trim(), hidden: body.hidden };
}

export function mapStatRows(catalog, rows) {
  const byKey = new Map(rows.map(row => [row.map + ':' + row.difficulty, row]));
  return [...catalog.values()].map(({ difficulty, ...map }) => ({
    ...map, players: 0, clearedPlayers: 0, attempts: 0, clears: 0, avgMs: null, bestMs: null,
    ...byKey.get(map.id + ':' + (difficulty ?? map.count)), difficulty: difficulty ?? map.count,
  }));
}

export function leaderboardDifficulty(catalog, map, params) {
  const entry = catalog.get(map);
  const difficulty = entry?.difficulty ?? entry?.count;
  const requested = params.get('difficulty');
  if (!difficulty || (requested && Number(requested) !== difficulty)) {
    throw new RequestError(422, '地图或难度无效');
  }
  return difficulty;
}
