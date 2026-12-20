const { createHash, timingSafeEqual } = require('node:crypto');
const { Readable } = require('node:stream');
const wx = require('wx-server-sdk');
const tcb = require('@cloudbase/node-sdk');

const basePath = '/picture-admin';
const incomingPath = /^\/picture-admin(?=\/|$)/;
const environment = process.env.PICTURE_CLOUD_ENV;
const origin = process.env.PICTURE_ADMIN_ORIGIN;
const digest = value => createHash('sha256').update(value).digest();
const secret = process.env.PICTURE_ADMIN_DIGEST;
const assetKey = process.env.PICTURE_ADMIN_ASSET_KEY;
const bucketRoot = process.env.PICTURE_ADMIN_BUCKET_ROOT;
if (!environment || !origin || !/^[0-9a-f]{64}$/.test(secret ?? '') || !assetKey || !bucketRoot) {
  throw new Error('Missing picture admin configuration');
}

const expected = Buffer.from(secret, 'hex');
wx.init({ env: wx.DYNAMIC_CURRENT_ENV });
const app = tcb.init({ env: environment });
const db = app.database();

function adminGuard(request, response, pathname) {
  if (request.headers.host !== new URL(origin).host) {
    response.writeHead(403, { 'Cache-Control': 'no-store' });
    response.end('Forbidden');
    return origin;
  }
  if (request.method === 'GET' && pathname.startsWith('/api/public/')) return origin;
  const supplied = request.headers.authorization ?? '';
  if (!timingSafeEqual(expected, digest(supplied))) {
    response.writeHead(401, {
      'WWW-Authenticate': 'Basic realm="Picture Admin"', 'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    });
    response.end('请使用后台管理员账号登录');
  }
  return origin;
}

const ready = Promise.all([
  import('../server.mjs'), import('./analytics.mjs'), import('./maps.mjs'), import('../validation.mjs'), import('./uploads.mjs'),
  import('./game-maps.mjs'),
]).then(async ([{ createHandler }, { cloudAnalytics, gameAccountAction }, { cloudMaps }, { RequestError }, { cloudUploads }, { gameMapAction, gameMapActions }]) => {
  const store = cloudMaps(app, db, basePath, assetKey);
  const analytics = cloudAnalytics(db, store);
  const chunks = cloudUploads(app, bucketRoot);
  return { analytics, gameAccountAction, gameMapAction, gameMapActions, store, RequestError,
    handler: await createHandler({ store, analytics, chunks, guard: adminGuard, gameEvents: false }) };
});

function lowerHeaders(headers) {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
}

function responseFor(statusCode, headers, body) {
  const binary = Buffer.isBuffer(body) && !/^text\/|^application\/json/i.test(headers['content-type'] ?? '');
  return { isBase64Encoded: binary, statusCode, headers, body: binary ? body.toString('base64') : String(body ?? '') };
}

async function handleHttp(event, handler) {
  const path = typeof event.path === 'string' ? event.path.split('?')[0] : '/';
  const headers = lowerHeaders(event.headers);
  if (headers['x-forwarded-proto'] === 'http') {
    return responseFor(308, { location: origin + basePath + '/', 'cache-control': 'no-store' }, '');
  }
  if (headers.host === new URL(origin).host && path === basePath && event.httpMethod === 'GET') {
    return responseFor(308, { location: basePath + '/', 'cache-control': 'no-store' }, '');
  }
  const query = new URLSearchParams(event.queryStringParameters ?? {});
  const bytes = Buffer.from(typeof event.body === 'string' ? event.body : '', event.isBase64Encoded ? 'base64' : 'utf8');
  const request = Object.assign(Readable.from(bytes.length ? [bytes] : []), {
    url: (path.replace(incomingPath, '') || '/') + (query.size ? '?' + query : ''),
    method: event.httpMethod,
    headers,
  });
  let response;
  let status = 200;
  const outgoing = { 'strict-transport-security': 'max-age=31536000' };
  const adapter = {
    writableEnded: false,
    setHeader: (key, value) => { outgoing[key.toLowerCase()] = value; },
    writeHead(code, values) {
      status = code;
      for (const [key, value] of Object.entries(values)) this.setHeader(key, value);
    },
    end(data) {
      this.writableEnded = true;
      response = responseFor(status, outgoing, data);
    },
  };
  await handler(request, adapter);
  return response;
}

exports.main = async event => {
  const { analytics, gameAccountAction, gameMapAction, gameMapActions, store, handler, RequestError } = await ready;
  if (typeof event?.httpMethod === 'string') return handleHttp(event, handler);
  try {
    const context = wx.getWXContext();
    const appId = process.env.PICTURE_GAME_APPID;
    if (gameMapActions.has(event?.action)) {
      return await gameMapAction(event, context, appId, store);
    }
    return await gameAccountAction(event, context, appId, analytics);
  } catch (error) {
    if (error instanceof RequestError) return { status: error.status };
    console.error('Picture game cloud action failed', error.code || error.errCode || error.name);
    return { status: 503 };
  }
};
