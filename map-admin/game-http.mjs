import { createHmac, timingSafeEqual } from 'node:crypto';
import { stableKey } from './cloud/analytics.mjs';
import { gameMapAction, gameMapActions } from './cloud/game-maps.mjs';
import { RequestError } from './validation.mjs';

const sessionLifetime = 7 * 24 * 3600 * 1000;

export function wechatSessionExchange(appId, appSecret) {
  return async code => {
    if (!appSecret) throw new RequestError(503, '微信登录尚未配置');
    const params = new URLSearchParams({ appid: appId, secret: appSecret, js_code: code, grant_type: 'authorization_code' });
    let result;
    try {
      const response = await fetch(new URL('/sns/jscode2session?' + params, 'https://api.weixin.qq.com'),
        { redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (response.ok) result = await response.json();
    } catch { throw new RequestError(502, '微信登录暂时不可用'); }
    if (!result) throw new RequestError(502, '微信登录暂时不可用');
    if (result.errcode) throw new RequestError([40029, 40163].includes(result.errcode) ? 401 : 502, '微信登录凭证校验失败');
    return result.openid;
  };
}

export function gameActions({ appId, sessionKey, exchange, store, analytics, now = Date.now }) {
  if (!/^wx[0-9a-f]{16}$/.test(appId ?? '') || !/^[0-9a-f]{64}$/.test(sessionKey ?? '')) throw new Error('Game API is not configured');
  const mac = payload => createHmac('sha256', Buffer.from(sessionKey, 'hex')).update(payload).digest('hex');
  const mapStore = { ...store, publicMapIndex() {
    return store.publicMaps().map(({ id, title, difficulty, plannedCount, version, revision, width, height, iconColumns }) =>
      ({ id, title, difficulty, plannedCount, version, revision, width, height, iconColumns }));
  } };
  function playerFrom(header) {
    const match = /^Bearer (([a-f0-9]{40})\.([0-9]{13}))\.([a-f0-9]{64})$/i.exec(header ?? '');
    if (!match || Number(match[3]) <= now()
      || !timingSafeEqual(Buffer.from(match[4], 'hex'), Buffer.from(mac(match[1]), 'hex'))) {
      throw new RequestError(401, '请重新登录');
    }
    return match[2];
  }
  return async function run(event, authorization) {
    if (gameMapActions.has(event?.action)) {
      return gameMapAction(event, { APPID: appId, OPENID: 'public-map-reader' }, appId, mapStore);
    }
    if (event?.action === 'login') {
      if (typeof event.code !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(event.code)) throw new RequestError(422, '微信登录凭证无效');
      const openId = await exchange(event.code);
      if (typeof openId !== 'string' || !/^[a-zA-Z0-9_-]{10,128}$/.test(openId)) throw new RequestError(502, '微信身份无效');
      const player = stableKey(appId, openId);
      analytics.login(player);
      const expires = now() + sessionLifetime;
      const payload = player + '.' + expires;
      return { status: 200, token: payload + '.' + mac(payload), expires };
    }
    const player = playerFrom(authorization);
    if (event?.action === 'recordRun') {
      analytics.record({ ...event.data, player });
      return { status: 200, ...(event.data?.event === 'complete' ? { profile: analytics.collectionProfile(player) } : {}) };
    }
    if (event?.action === 'collectionRanking') return { status: 200, ...analytics.collectionRanking(player) };
    throw new RequestError(404, '找不到这个接口');
  };
}
