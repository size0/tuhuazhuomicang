const storageKey = 'picture-run-events-v1';
const maxQueued = 300;
const retryDelay = 15000;
let sequence = 0;

function attemptId(now) {
  return [now.toString(36), (++sequence).toString(36),
    Math.random().toString(36).slice(2).padEnd(12, '0'), Math.random().toString(36).slice(2).padEnd(12, '0')].join('-');
}

function createTransport(wx, config) {
  const { url, env, name } = config;
  if (canRequestGame(wx, config) && typeof wx.login === 'function') {
    return ({ player, ...data }, done, fail) => requestGame(wx, config, { action: 'recordRun', data }, 8000, true)
      .then(result => done(result.status, result.profile), fail);
  }
  if (url && wx.request) return (entry, done, fail) => wx.request({
    url, method: 'POST', data: entry, timeout: 8000, header: { 'content-type': 'application/json' },
    success: ({ statusCode }) => done(statusCode), fail,
  });
  if (!env || !name || !wx.cloud?.init || !wx.cloud?.callFunction) return null;
  try { wx.cloud.init({ env, traceUser: false }); } catch (_) { return null; }
  return ({ player, ...data }, done, fail) => wx.cloud.callFunction({
    name, config: { env }, data: { action: 'recordRun', data },
    success: ({ result }) => done(result?.status, result?.profile), fail,
  });
}

function createTelemetry(wx, config, player, onCollection = () => {}) {
  const disabled = { start() {}, complete() {}, flush() {}, async reconcile() { return '成绩服务暂不可用'; } };
  const send = createTransport(wx, config);
  if (!send) return disabled;
  let outbox = [];
  try {
    const saved = JSON.parse(wx.getStorageSync(storageKey) || '[]');
    if (Array.isArray(saved)) outbox = saved.filter(item => item?.player === player).slice(-maxQueued);
  } catch (_) {}
  let sending = false;
  let retry;
  let rejected = false;

  function persist() {
    try { wx.setStorageSync(storageKey, JSON.stringify(outbox)); } catch (_) {}
  }

  function flush() {
    if (sending || !outbox.length) return;
    clearTimeout(retry);
    sending = true;
    const current = outbox[0];
    const again = () => {
      sending = false;
      retry = setTimeout(flush, retryDelay);
    };
    try {
      send(current, (status, profile) => {
        if (status !== 200 && status !== 409 && status !== 422) return again();
        if (status !== 200) rejected = true;
        outbox.shift();
        persist();
        sending = false;
        if (status === 200 && profile) onCollection(profile);
        flush();
      }, again);
    } catch (_) { again(); }
  }

  function queue(event, level, round, elapsedMs) {
    if (!level.board || !round.telemetryId) return;
    if (!outbox.some(item => item.run === round.telemetryId && item.event === event)) {
      if (outbox.length === maxQueued) return;
      outbox.push({ event, player, run: round.telemetryId, map: level.board.scene,
        difficulty: level.modeCount ?? level.targets.length, ...(event === 'complete' ? { elapsedMs } : {}) });
      persist();
    }
    flush();
  }

  // Only replay the original finish. The service must already have a matching
  // start for this account, run, map and difficulty. Never infer one from an album.
  async function reconcile(profile) {
    if (outbox.length) {
      flush();
      return '有成绩待上传，稍后刷新';
    }
    if (!canRequestGame(wx, config) || typeof wx.login !== 'function') return '请在微信里同步成绩';
    let unmatched = 0;
    let verified = 0;
    for (const [key, saved] of Object.entries(profile.runs)) {
      const difficulty = Number(key);
      const { board, found, telemetryId: run, elapsedMs } = saved;
      if (![8, 20, 40, 60].includes(difficulty) || saved.status !== 'completed'
        || !profile.clearedMaps.has(board?.scene) || !Array.isArray(board.items) || !board.items.length
        || new Set(board.items).size !== board.items.length || !Array.isArray(found)
        || found.length !== board.items.length || new Set(found).size !== found.length
        || !board.items.every(id => found.includes(id)) || typeof run !== 'string' || !/^[a-z0-9-]{20,64}$/.test(run)
        || !Number.isFinite(elapsedMs) || elapsedMs < 0) continue;
      const data = { event: 'complete', run, map: board.scene, difficulty, elapsedMs: Math.max(1, Math.round(elapsedMs)) };
      const result = await requestGame(wx, config, { action: 'recordRun', data }, 8000, true);
      if (result.status === 409 || result.status === 422) unmatched++;
      else if (result.status === 200) verified++;
      else throw new Error('无法核对成绩');
    }
    if (unmatched) return '已核实 ' + verified + ' 局，' + unmatched + ' 局未核实';
    return verified ? '已核对 ' + verified + ' 局存档' : '暂无可核对的局次';
  }

  return {
    reconcile,
    get pending() { return outbox.length; },
    get rejected() { return rejected; },
    start(level, round, saved, now) {
      if (!level.board || round.status !== 'playing') return;
      if (!round.telemetryId) round.telemetryId = attemptId(now);
      queue('start', level, round);
    },
    complete(level, round) {
      queue('complete', level, round, Math.max(1, Math.round(round.ended - round.started)));
    },
    flush,
  };
}

module.exports = { createTelemetry };
const { canRequestGame, requestGame } = require('./game-transport');

