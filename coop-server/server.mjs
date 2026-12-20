import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import builtInLevels from '../wechat-minigame/assets/levels.js';
import reviewedLevels from '../wechat-minigame/assets/reviewed-levels.js';
import rounds from '../wechat-minigame/src/rounds.js';
import coop from '../wechat-minigame/src/coop.js';
import mapFormat from '../wechat-minigame/src/published-map-format.js';
import { createLocalRanking } from './collection-ranking.mjs';

const levels = [...builtInLevels, ...reviewedLevels];
const rooms = new Map();
const roomLimit = 150;
const expiresAfter = 45 * 60 * 1000;
const roomPattern = /^[A-Za-z0-9_-]{24}$/;
const key = () => randomBytes(24).toString('base64url');
const closed = '房间已结束或邀请已过期。';
const host = process.env.PICTURE_COOP_HOST || '127.0.0.1';
const port = Number(process.env.PICTURE_COOP_PORT || process.env.PORT || 4194);
const mapsUrl = process.env.PICTURE_COOP_MAPS_URL
  || 'https://xdw0.cn/picture-admin/api/public/maps';
let published = [];
let pendingMaps;
let refreshMapsAt = 0;

async function mapDefinition(board) {
  const find = () => published.find(level => level.id === board.scene && level.revision === board.revision);
  if (!pendingMaps && Date.now() >= refreshMapsAt) {
    refreshMapsAt = Date.now() + 8000;
    pendingMaps = fetch(mapsUrl, { signal: AbortSignal.timeout(5000), redirect: 'error' }).then(async response => {
      if (response.ok) published = mapFormat.publishedMaps(await response.json());
    }).catch(() => {}).finally(() => { pendingMaps = undefined; });
  }
  if (pendingMaps) await pendingMaps;
  return find();
}

const server = http.createServer((request, response) => {
  const live = request.method === 'GET' && request.url === '/health';
  response.writeHead(live ? 200 : 404, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ ok: live }));
});
const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192 });
const browserOrigins = new Set((process.env.PICTURE_COOP_BROWSER_ORIGINS || 'http://127.0.0.1:4173').split(',').map(value => value.trim()));
let localRanking;
if (host === '127.0.0.1' && process.env.PICTURE_COOP_LOCAL_RANKING === '1') {
  try { localRanking = createLocalRanking(rounds.catalogFor(levels, true)); }
  catch (_) { console.warn('本地联调榜存档无法读取，协作服务仍可使用。'); }
}
let count = 0;
server.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin;
  if (req.url !== '/coop' || count >= 350 || (origin && !browserOrigins.has(origin))) { socket.destroy(); return; }
  sockets.handleUpgrade(req, socket, head, ws => sockets.emit('connection', ws, req));
});

function send(ws, message) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function snapshot(room) {
  const now = Date.now();
  const progress = { ...room.progress };
  if (progress.status === 'playing' && !progress.paused) progress.ms += now - room.progressAt;
  return { level: room.level, progress, marker: room.marker,
    hostOnline: Boolean(room.host), guestOnline: Boolean(room.guest), guestName: room.guestName };
}

function update(room) {
  const message = { type: 'update', snapshot: snapshot(room) };
  send(room.host, message);
  send(room.guest, message);
}

function finish(room) {
  rooms.delete(room.id);
  for (const ws of [room.host, room.guest]) {
    send(ws, { type: 'ended' });
    ws?.close(1000);
  }
}

async function validLevel(value) {
  if (!value || typeof value.id !== 'string' || typeof value.fingerprint !== 'string' || !/^[0-9a-f]{8}$/.test(value.fingerprint)) return false;
  if (value.id === 'random') {
    const board = value.board;
    if (board?.revision && (typeof board.revision !== 'string' || !/^[a-f0-9]{64}$/.test(board.revision)
      || typeof board.scene !== 'string' || !mapFormat.mapId.test(board.scene)
      || !Array.isArray(board.items) || !board.items.length)) return false;
    const definition = board?.revision ? await mapDefinition(board) : null;
    const level = rounds.levelFromBoard(definition ? [definition] : levels, board);
    if (definition && level?.targets.length !== definition.plannedCount) return false;
    return level !== null && coop.fingerprint(level) === value.fingerprint;
  }
  if (value.id !== 'daily') return /^level_\d{4}$/.test(value.id);
  return typeof value.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.day)
    && Array.isArray(value.slots) && value.slots.length === 60 && new Set(value.slots).size === 60
    && value.slots.every(i => Number.isInteger(i) && i >= 0 && i < 90);
}

function validProgress(progress, level) {
  const count = Array.isArray(level?.board?.items) ? level.board.items.length : 60;
  return progress && ['playing', 'completed', 'timeout'].includes(progress.status) && typeof progress.paused === 'boolean'
    && Number.isInteger(progress.ms) && progress.ms >= 0 && progress.ms <= 3600000
    && Array.isArray(progress.found) && progress.found.length <= count && new Set(progress.found).size === progress.found.length
    && progress.found.every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id));
}

sockets.on('connection', (ws, request) => {
  count++;
  let room;
  let role;
  let receivedAt = 0;
  let received = 0;
  let markAt = 0;
  let alive = true;
  let creating = false;
  const deadline = setTimeout(() => { if (!room) ws.close(1008); }, 8000);
  const heartbeat = setInterval(() => {
    if (!alive) { ws.terminate(); return; }
    alive = false;
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, 10000);
  ws.on('pong', () => { alive = true; });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    clearTimeout(deadline);
    clearInterval(heartbeat);
    count--;
    if (room?.[role] !== ws) return;
    if (role === 'host') room.progress = { ...snapshot(room).progress, paused: true };
    room[role] = null;
    if (rooms.has(room.id)) update(room);
  });
  const reject = message => { send(ws, { type: 'error', message }); ws.close(1008); };

  ws.on('message', async data => {
    const now = Date.now();
    if (now - receivedAt >= 1000) { received = 0; receivedAt = now; }
    if (++received > 24) { reject('操作过于频繁。'); return; }
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { reject('协作消息无效。'); return; }
    if (!msg || typeof msg.type !== 'string') { reject('协作消息无效。'); return; }

    if (!room) {
      if (msg.type === 'map-collection' && localRanking && request.headers.origin === 'http://127.0.0.1:4173'
        && ['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) {
        try {
          const rows = localRanking.record(msg.player, msg.ids);
          send(ws, { type: 'map-collection', rows });
          ws.close(1000);
        } catch (_) { reject('图鉴排行无法读取。'); }
        return;
      }
      if (msg.type === 'create') {
        if (creating) return;
        if (!validProgress(msg.progress, msg.level) || msg.progress.status !== 'playing') { reject('无法建立协作房间。'); return; }
        creating = true;
        const valid = await validLevel(msg.level);
        creating = false;
        if (ws.readyState !== WebSocket.OPEN || room) return;
        if (!valid) { reject('协作地图版本不可用，请更新后重试。'); return; }
        if (rooms.size >= roomLimit) { reject('协作房间已满，请稍后再试。'); return; }
        const id = randomBytes(18).toString('base64url');
        role = 'host';
        room = { id, hostKey: key(), guestKey: null, host: ws, guest: null, level: msg.level,
          guestName: null, visitorCount: 0, progress: msg.progress, progressAt: now, marker: null, expires: now + expiresAfter };
        rooms.set(id, room);
      } else if (msg.type === 'join' && typeof msg.room === 'string' && roomPattern.test(msg.room)) {
        const found = rooms.get(msg.room);
        if (!found || (found.expires < now)) { reject(closed); return; }
        role = msg.role === 'host' ? 'host' : 'guest';
        if (role === 'host' && !(typeof msg.key === 'string' && msg.key === found.hostKey)) { reject(closed); return; }
        if (role === 'guest' && found.guest && msg.key !== found.guestKey) { reject('好友位已有人加入。'); return; }
        room = found;
        if (role === 'guest' && (!room.guestKey || msg.key !== room.guestKey)) {
          room.guestKey = key();
          room.guestName = '好友 ' + String(++room.visitorCount).padStart(2, '0');
        }
        const previous = room[role];
        room[role] = ws;
        previous?.close(1000);
      } else { reject('无法建立协作房间。'); return; }
      send(ws, { type: 'joined', role, room: room.id, key: room[role + 'Key'], snapshot: snapshot(room) });
      update(room);
      return;
    }

    if (room[role] !== ws || !rooms.has(room.id)) return;
    if (msg.type === 'leave') {
      if (role === 'host') finish(room);
      else ws.close(1000);
    } else if (msg.type === 'progress' && role === 'host' && validProgress(msg.progress, room.level)) {
      room.progress = msg.progress;
      room.progressAt = now;
      if (msg.clearMarker) room.marker = null;
      update(room);
    } else if (msg.type === 'mark' && role === 'guest' && room.host && room.progress.status === 'playing' && !room.progress.paused
      && now - markAt >= 300 && [msg.x, msg.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
      markAt = now;
      room.marker = { x: msg.x, y: msg.y, stamp: now };
      update(room);
    }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (now >= room.expires) finish(room);
    else if (room.marker && now - room.marker.stamp > 12000) { room.marker = null; update(room); }
  }
}, 2000).unref();

server.listen(port, host, () => console.log(`协作服务 ws://${host}:${port}/coop`));
