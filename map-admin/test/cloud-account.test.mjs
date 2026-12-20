import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudAnalytics, gameAccountAction, stableKey } from '../cloud/analytics.mjs';
import { tables } from '../cloud/collections.mjs';

test('game actions use trusted WeChat context and keep the original scoring identity', async () => {
  const calls = [];
  const analytics = { login: id => calls.push(id), record: body => calls.push(body) };
  const context = { APPID: 'our-app', OPENID: 'wechat-identity' };
  const event = { action: 'login', OPENID: 'spoof', APPID: 'our-app', player: 'spoof' };
  assert.deepEqual(await gameAccountAction(event, {}, 'our-app', analytics), { status: 403 });
  assert.deepEqual(await gameAccountAction(event, { ...context, APPID: 'other-app' }, 'our-app', analytics), { status: 403 });
  assert.equal(calls.length, 0);
  assert.deepEqual(await gameAccountAction(event, context, 'our-app', analytics), { status: 200 });
  assert.deepEqual(await gameAccountAction({ action: 'recordRun', data: { player: 'spoof' } }, context, 'our-app', analytics), { status: 200 });
  const id = stableKey(context.APPID, context.OPENID);
  assert.deepEqual(calls, [id, { player: id }]);
});

test('login registers new players and preserves existing scores and moderation settings', async () => {
  const rows = new Map();
  const db = { command: {}, collection: () => ({ doc: id => ({
    get: async () => ({ data: rows.get(id) }),
    set: async values => rows.set(id, { ...values }),
    update: async values => rows.set(id, { ...rows.get(id), ...values }),
  }) }) };
  db.runTransaction = async run => run(db);
  const analytics = cloudAnalytics(db, {});
  await analytics.login('player');
  const first = rows.get('player');
  assert.equal(first.attempts, 0);
  assert.equal(first.mapsCleared, 0);
  rows.set('player', { ...first, attempts: 19, mapsCleared: 6, alias: '测试玩家', hidden: true });
  await analytics.login('player');
  const { lastSeen, ...saved } = rows.get('player');
  assert.ok(lastSeen >= first.lastSeen);
  const { lastSeen: ignored, ...original } = first;
  assert.deepEqual(saved, { ...original, attempts: 19, mapsCleared: 6, alias: '测试玩家', hidden: true });
});

test('collection rank uses the verified account, deduplicates bundled maps and keeps admin notes private', async () => {
  const data = new Map(Object.values(tables).map(table => [table, new Map()]));
  const db = {
    command: { gt: value => ({ gt: value }) },
    runTransaction: async callback => { await callback(db); },
    collection(table) {
      const entries = data.get(table);
      return {
        doc: id => ({
          get: async () => ({ data: entries.get(id) }),
          set: async values => entries.set(id, { _id: id, ...values }),
          update: async values => entries.set(id, { ...entries.get(id), ...values }),
        }),
        where: filter => {
          let selected = [...entries.values()].filter(row => row.hidden === filter.hidden && row.mapsCleared > filter.mapsCleared.gt);
          const sorts = [];
          const query = {
            orderBy: (field, direction) => { sorts.push([field, direction]); return query; },
            limit: size => {
              selected.sort((a, b) => {
                for (const [field, direction] of sorts) {
                  if (a[field] === b[field]) continue;
                  return (a[field] < b[field] ? -1 : 1) * (direction === 'asc' ? 1 : -1);
                }
                return 0;
              });
              selected = selected.slice(0, size);
              return query;
            },
            count: async () => ({ total: selected.length }),
            get: async () => ({ data: selected }),
          };
          return query;
        },
      };
    },
  };
  const analytics = cloudAnalytics(db, {});
  const app = 'our-app';
  const context = { APPID: app, OPENID: 'wechat-identity' };
  const player = stableKey(app, context.OPENID);
  const call = (action, data) => gameAccountAction({ action, data }, context, app, analytics);
  for (const run of ['trial-first-round-000001', 'trial-repeat-round-00002']) {
    const fields = { run, map: 'easy-01', difficulty: 20, player: 'cannot-choose-score-account' };
    await call('recordRun', { ...fields, event: 'start' });
    const complete = { ...fields, event: 'complete', elapsedMs: 20000 };
    assert.equal((await call('recordRun', complete)).profile.count, 1);
    assert.equal((await call('recordRun', complete)).profile.count, 1);
  }
  const players = data.get(tables.players);
  players.get(player).alias = '内部运营备注';
  for (let index = 0; index < 102; index++) {
    const id = stableKey(app, 'other-' + index);
    players.set(id, { _id: id, mapsCleared: 2, lastFirstClear: index, hidden: index === 0 });
  }
  const result = await call('collectionRanking', { player: 'cannot-choose-score-account', count: 999 });
  assert.equal(result.rows.length, 100);
  assert.ok(result.rows.every(row => row.rank === 1 && row.count === 2 && !row.self));
  assert.deepEqual(result.profile, { tag: stableKey('friend-collection', player), count: 1, hidden: false, rank: 102 });
  players.get(player).hidden = true;
  assert.equal((await call('collectionRanking')).profile.rank, null);
  assert.ok(!JSON.stringify(result).includes('内部运营备注'));
  assert.deepEqual(await gameAccountAction({ action: 'collectionRanking' }, {}, app, analytics), { status: 403 });
});
