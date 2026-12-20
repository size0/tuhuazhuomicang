import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openStore } from './store.mjs';
import { RequestError, assetTypes, validatePackage } from './validation.mjs';

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/analytics.js', ['analytics.js', 'text/javascript; charset=utf-8']],
  ['/upload.js', ['upload.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const bodyLimit = 17 * 1024 ** 2;
const assetRoute = /^\/api\/(admin|public)\/assets\/([a-z0-9_-]{1,64})\/([0-9a-f]{64})\/(player\.jpg|thumb\.jpg|icons\.png)$/;
const mapRoute = /^\/api\/admin\/maps\/([a-z0-9_-]{1,64})(?:\/(publish|withdraw|remove))?$/;
const targetRemovalRoute = /^\/api\/admin\/maps\/([a-z0-9_-]{1,64})\/targets(?:\/([a-z0-9][a-z0-9_-]{0,63}))?\/remove$/;

function reply(response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  });
  response.end(body);
}

function json(response, status, body) {
  reply(response, status, 'application/json; charset=utf-8', JSON.stringify(body));
}

async function readBytes(request, limit) {
  if (Number(request.headers['content-length']) > limit) throw new RequestError(413, '关卡包太大');
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw new RequestError(413, '关卡包太大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

async function readJson(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestError(415, '请求必须使用 JSON');
  }
  const bytes = await readBytes(request, limit);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new RequestError(400, 'JSON 格式无效');
  }
}

export async function createHandler({ store, analytics, chunks, telemetryOrigin, guard, gameEvents = true, gameAction }) {
  const content = new Map(await Promise.all([...staticFiles].map(async ([url, [file, type]]) =>
    [url, { type, bytes: await readFile(path.join(import.meta.dirname, 'public', file)) }])));

  return async (request, response) => {
    try {
      const { pathname, searchParams } = new URL(request.url, 'http://localhost');
      const method = request.method;
      if (gameAction && method === 'POST' && pathname === '/api/game') {
        try {
          const result = await gameAction(await readJson(request, 8192), request.headers.authorization);
          return json(response, result.status, result);
        } catch (error) {
          if (error instanceof RequestError) return json(response, error.status, { status: error.status, error: error.message });
          throw error;
        }
      }
      const origin = guard(request, response, pathname);
      if (response.writableEnded) return;
      if (gameEvents && pathname === '/api/game/events') {
        const origin = request.headers.origin;
        if (origin && origin !== 'http://' + request.headers.host && origin !== telemetryOrigin) {
          throw new RequestError(403, '请求来源无效');
        }
        if (origin) {
          response.setHeader('Access-Control-Allow-Origin', origin);
          response.setHeader('Vary', 'Origin');
        }
        if (method === 'OPTIONS') {
          response.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' });
          return response.end();
        }
        if (method === 'POST') {
          await analytics.record(await readJson(request, 4096));
          return json(response, 200, { ok: true });
        }
      }
      if (method === 'POST' && request.headers.origin !== origin) {
        throw new RequestError(403, '请求来源无效');
      }
      if (method === 'GET' && content.has(pathname)) {
        const resource = content.get(pathname);
        return reply(response, 200, resource.type, resource.bytes);
      }
      if (method === 'GET' && pathname === '/api/admin/maps') {
        return json(response, 200, { maps: await store.summaries(), ...(chunks ? { chunkedImport: true } : {}) });
      }
      if (method === 'GET' && pathname === '/api/admin/players') return json(response, 200, await analytics.listPlayers(searchParams));
      if (method === 'GET' && pathname === '/api/admin/map-stats') return json(response, 200, { maps: await analytics.mapStats() });
      if (method === 'GET' && pathname === '/api/admin/leaderboard') {
        return json(response, 200, { rows: await analytics.leaderboard(searchParams) });
      }
      const player = /^\/api\/admin\/players\/([a-z0-9-]{20,64})$/.exec(pathname);
      if (method === 'POST' && player) {
        await analytics.savePlayer(player[1], await readJson(request, 4096));
        return json(response, 200, { ok: true });
      }
      if (method === 'GET' && pathname === '/api/public/maps') {
        response.setHeader('Access-Control-Allow-Origin', '*');
        return json(response, 200, { schemaVersion: 1, maps: await store.publicMaps() });
      }
      if (method === 'POST' && pathname === '/api/admin/import') {
        const bundle = validatePackage(await readJson(request, bodyLimit));
        return json(response, 200, await store.importMap(bundle));
      }
      if (chunks && method === 'POST' && pathname === '/api/admin/import-part') {
        if (request.headers['content-type'] !== 'application/octet-stream') throw new RequestError(415, '分片必须使用二进制格式');
        const bytes = await readBytes(request, 420000);
        await chunks.stage(searchParams.get('upload'), searchParams.get('index'), bytes);
        return json(response, 200, { ok: true });
      }
      if (chunks && method === 'POST' && pathname === '/api/admin/import-finish') {
        const { upload, count } = await readJson(request, 4096) ?? {};
        const data = await chunks.join(upload, count, bodyLimit);
        const map = await store.importMap(validatePackage(data));
        await chunks.remove(upload, count);
        return json(response, 200, map);
      }
      const asset = assetRoute.exec(pathname);
      if (method === 'GET' && asset) {
        const [, scope, id, revision, name] = asset;
        const isPublic = scope === 'public';
        const file = await store.asset(id, revision, name, isPublic);
        if (isPublic) response.setHeader('Access-Control-Allow-Origin', '*');
        return reply(response, 200, assetTypes[name], file);
      }
      const removal = targetRemovalRoute.exec(pathname);
      if (method === 'POST' && removal) {
        const [, id, targetId] = removal;
        const { revision, targetIds } = await readJson(request, 96 * 1024) ?? {};
        if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision)) {
          throw new RequestError(422, '缺少有效的版本号');
        }
        return json(response, 200, await store.removeTargets(id, revision, targetId ? [targetId] : targetIds));
      }
      const map = mapRoute.exec(pathname);
      if (map) {
        const [, id, action] = map;
        if (method === 'GET' && !action) return json(response, 200, await store.detail(id));
        if (method === 'POST' && action) {
          const body = await readJson(request, 4096);
          if (typeof body?.revision !== 'string' || !/^[0-9a-f]{64}$/.test(body.revision)) {
            throw new RequestError(422, '缺少有效的版本号');
          }
          if (action === 'remove') {
            const { publishedRevision } = body;
            if (publishedRevision !== null && (typeof publishedRevision !== 'string' || !/^[0-9a-f]{64}$/.test(publishedRevision))) {
              throw new RequestError(422, '缺少有效的发布版本');
            }
            await store.removeMap(id, body.revision, publishedRevision);
            return json(response, 200, { ok: true });
          }
          return json(response, 200, await store[action](id, body.revision));
        }
      }
      throw new RequestError(404, '找不到这个页面或接口');
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof RequestError) return json(response, error.status, { error: error.message });
      console.error(error);
      return json(response, 500, { error: '后台遇到错误，请查看服务日志后重试' });
    }
  };
}

export async function createSelfHostedServer({ dataDirectory, origin, basePath = '/picture-admin', adminDigest,
  objects, appId, sessionKey, exchange }) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://') || !/^\/[a-z0-9-]+$/.test(basePath)
    || !/^[0-9a-f]{64}$/.test(adminDigest ?? '')) throw new Error('Self-hosted map server is not configured');
  const [{ openAnalytics }, { gameActions }] = await Promise.all([import('./analytics.mjs'), import('./game-http.mjs')]);
  const store = await openStore(dataDirectory, { basePath, objects });
  const analytics = openAnalytics(dataDirectory, store);
  const handler = await createHandler({ store, analytics, gameEvents: false,
    gameAction: gameActions({ appId, sessionKey, exchange, store, analytics }),
    guard(request, response, pathname) {
      if (request.method === 'GET' && pathname.startsWith('/api/public/')) return origin;
      const actual = createHash('sha256').update(request.headers.authorization ?? '').digest();
      if (!timingSafeEqual(actual, Buffer.from(adminDigest, 'hex'))) {
        response.setHeader('WWW-Authenticate', 'Basic realm="Picture Admin"');
        json(response, 401, { error: '请使用后台管理员账号登录' });
      }
      return origin;
    },
  });
  const server = http.createServer((request, response) => {
    if (request.headers.host !== new URL(origin).host) return json(response, 403, { error: '请求主机无效' });
    if (request.url === basePath && request.method === 'GET') {
      response.writeHead(308, { Location: basePath + '/' });
      return response.end();
    }
    if (!request.url?.startsWith(basePath + '/')) return json(response, 404, { error: '找不到这个页面或接口' });
    request.url = request.url.slice(basePath.length);
    return handler(request, response);
  });
  server.on('close', analytics.close);
  return server;
}

export async function createServer({ dataDirectory, telemetryOrigin }) {
  const { openAnalytics } = await import('./analytics.mjs');
  const store = await openStore(dataDirectory);
  const analytics = openAnalytics(dataDirectory, store);
  const server = http.createServer(await createHandler({
    store, analytics, telemetryOrigin,
    guard(request) {
      const port = server.address().port;
      const host = request.headers.host;
      if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) {
        throw new RequestError(403, '此后台只允许本机访问');
      }
      return 'http://' + host;
    },
  }));
  server.on('close', analytics.close);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.MAP_ADMIN_PORT ?? 4198);
  const dataDirectory = process.env.MAP_ADMIN_DATA || path.join(import.meta.dirname, 'data');
  const server = await createServer({ dataDirectory, telemetryOrigin: process.env.MAP_ADMIN_TELEMETRY_ORIGIN });
  server.listen(port, '127.0.0.1', () => console.log('地图管理后台 http://127.0.0.1:' + server.address().port));
}
