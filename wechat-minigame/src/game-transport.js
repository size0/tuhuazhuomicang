const sessions = new WeakMap();

function canRequestGame(wx, config) {
  return Boolean(config?.gameUrl && typeof wx.request === 'function');
}

function request(wx, config, data, timeout, token) {
  return new Promise((resolve, reject) => wx.request({ url: config.gameUrl, method: 'POST', timeout, data,
    header: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    success: ({ statusCode, data: result }) => {
      if (result && result.status === statusCode) resolve(result);
      else reject(new Error('游戏服务暂不可用'));
    }, fail: reject,
  }));
}

function signIn(wx, config) {
  if (!canRequestGame(wx, config) || typeof wx.login !== 'function') return Promise.reject(new Error('微信登录不可用'));
  let session = sessions.get(wx);
  if (!session || session.url !== config.gameUrl) {
    session = { url: config.gameUrl };
    sessions.set(wx, session);
  }
  if (session.token && session.expires > Date.now()) return Promise.resolve(session.token);
  if (!session.pending) {
    session.pending = new Promise((resolve, reject) => wx.login({ timeout: 4500,
      success: ({ code }) => code ? resolve(code) : reject(new Error('微信未返回登录凭证')), fail: reject }))
      .then(code => request(wx, config, { action: 'login', code }, 5500))
      .then(result => {
        if (result.status !== 200 || typeof result.token !== 'string' || !Number.isFinite(result.expires)
          || result.expires <= Date.now()) throw new Error('微信登录验证失败');
        session.token = result.token;
        session.expires = result.expires;
        return session.token;
      }).finally(() => { session.pending = null; });
  }
  return session.pending;
}

function requestGame(wx, config, data, timeout = 8000, authenticated = false) {
  if (!authenticated) return request(wx, config, data, timeout);
  return signIn(wx, config).then(async token => {
    const result = await request(wx, config, data, timeout, token);
    if (result.status !== 401) return result;
    const current = sessions.get(wx);
    if (current?.token === token) current.token = undefined;
    return request(wx, config, data, timeout, await signIn(wx, config));
  });
}

module.exports = { canRequestGame, requestGame, signIn };
