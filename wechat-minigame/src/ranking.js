const countIsValid = count => Number.isSafeInteger(count) && count >= 0;
const rankIsValid = rank => Number.isSafeInteger(rank) && rank > 0;
const validRows = rows => Array.isArray(rows) && rows.length <= 500 && rows.every(row => typeof row?.name === 'string'
  && typeof row.self === 'boolean' && rankIsValid(row.rank) && countIsValid(row.count));

function validCollectionProfile(profile) {
  return typeof profile?.tag === 'string' && /^[a-f0-9]{40}$/.test(profile.tag)
    && typeof profile.hidden === 'boolean' && countIsValid(profile.count);
}

function collectionRanking(wx, url, profile, config) {
  if (/^ws:\/\/127\.0\.0\.1:\d+\/coop$/.test(url) && typeof wx.connectSocket === 'function') {
    return localRanking(wx, url, profile).then(rows => ({ rows }));
  }
  if (canRequestGame(wx, config) && typeof wx.login === 'function') {
    return requestGame(wx, config, { action: 'collectionRanking' }, 8000, true).then(result => {
      const own = result.profile;
      if (result.status !== 200 || !validRows(result.rows) || !validCollectionProfile(own)
        || (own.rank !== null && !rankIsValid(own.rank))) return { error: true };
      return { rows: result.rows, profile: own };
    }, () => ({ error: true }));
  }
  if (!config?.env || !config?.name || typeof wx.cloud?.callFunction !== 'function') return Promise.resolve({ unavailable: true });
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve({ error: true }), 8000);
    const finish = value => { clearTimeout(timer); resolve(value); };
    try {
      wx.cloud.callFunction({
        name: config.name, config: { env: config.env }, data: { action: 'collectionRanking' },
        success: ({ result }) => {
          const own = result?.profile;
          if (result?.status !== 200 || !validRows(result.rows) || !validCollectionProfile(own)
            || (own.rank !== null && !rankIsValid(own.rank))) return finish({ error: true });
          finish({ rows: result.rows, profile: own });
        },
        fail: () => finish({ error: true }),
      });
    } catch (_) { finish({ error: true }); }
  });
}

function localRanking(wx, url, profile) {
  return new Promise(resolve => {
    let socket;
    let timeout;
    let settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { socket?.close({ code: 1000 }); } catch (_) {}
      resolve(value);
    }
    timeout = setTimeout(() => finish(null), 3500);
    try {
      socket = wx.connectSocket({ url, fail: () => finish(null) });
      socket.onOpen(() => {
        try {
          socket.send({ data: JSON.stringify({ type: 'map-collection', player: profile.player, ids: [...profile.clearedMaps] }),
            fail: () => finish(null) });
        } catch (_) { finish(null); }
      });
      socket.onMessage(({ data }) => {
        try {
          const message = JSON.parse(data);
          const rows = message.type === 'map-collection' && Array.isArray(message.rows) ? message.rows : null;
          finish(validRows(rows) ? rows : null);
        } catch (_) { finish(null); }
      });
      socket.onError(() => finish(null));
      socket.onClose(() => finish(null));
    } catch (_) { finish(null); }
  });
}

module.exports = { collectionRanking, validCollectionProfile };
const { canRequestGame, requestGame } = require('./game-transport');

