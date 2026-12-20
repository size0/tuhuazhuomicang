import { contains } from '../game/geometry.js';

export const assetTypes = Object.freeze({
  'player.jpg': 'image/jpeg',
  'thumb.jpg': 'image/jpeg',
  'icons.png': 'image/png',
});
export const modeByDifficulty = Object.freeze({ 入门: 8, 简单: 20, 困难: 40, 专家: 60 });
const idPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireValid(condition, message) {
  if (!condition) throw new RequestError(422, message);
}

function dimensions(bytes, name) {
  if (name.endsWith('.png')) {
    requireValid(bytes.length >= 45 && bytes.subarray(0, 8).equals(pngHeader)
      && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR'
      && bytes.subarray(-12).equals(pngEnd), name + ' 不是有效的 PNG');
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  requireValid(bytes.length > 20 && bytes.readUInt16BE(0) === 0xffd8
    && bytes.readUInt16BE(bytes.length - 2) === 0xffd9, name + ' 不是有效的 JPEG');
  for (let index = 2; index + 3 < bytes.length;) {
    if (bytes[index++] !== 0xff) break;
    while (bytes[index] === 0xff) index++;
    const marker = bytes[index++];
    if (index + 1 >= bytes.length || marker === 0xda || marker === 0xd9) break;
    const length = bytes.readUInt16BE(index);
    if (length < 2 || index + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return { width: bytes.readUInt16BE(index + 5), height: bytes.readUInt16BE(index + 3) };
    }
    index += length;
  }
  throw new RequestError(422, name + ' 缺少有效图像尺寸');
}

function decodeAsset(value, name) {
  const max = name === 'player.jpg' ? 8 : 2;
  requireValid(typeof value === 'string' && value.length <= Math.ceil(max * 1024 ** 2 / 3) * 4,
    name + ' 缺失或超出 ' + max + ' MB');
  const bytes = Buffer.from(value, 'base64');
  requireValid(bytes.length <= max * 1024 ** 2 && bytes.toString('base64') === value, name + ' 文件编码无效');
  const size = dimensions(bytes, name);
  requireValid(size.width > 0 && size.height > 0 && size.width <= 8192 && size.height <= 8192
    && size.width * size.height <= 24_000_000, name + ' 图像尺寸超出范围');
  return { bytes, ...size };
}

function decodeIconAtlas(value, columns, count) {
  requireValid(Number.isSafeInteger(columns) && columns >= 1 && columns <= count, '图集列数无效');
  const icons = decodeAsset(value, 'icons.png');
  requireValid(icons.width === columns * 96 && icons.height === Math.ceil(count / columns) * 96,
    '图集尺寸与列数或件数不匹配，每格需为 96×96');
  return icons;
}

function point(value) {
  return Array.isArray(value) && value.length === 2
    && value.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

function area(points) {
  return Math.abs(points.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    return sum + x * nextY - y * nextX;
  }, 0)) / 2;
}

export function validatePackage(body) {
  const raw = body?.level;
  requireValid(raw && typeof raw.id === 'string' && idPattern.test(raw.id), '关卡 ID 无效');
  requireValid(typeof raw.title === 'string' && raw.title.trim().length > 0 && raw.title.length <= 80, '关卡名称无效');
  requireValid(typeof raw.difficulty === 'string' && Object.hasOwn(modeByDifficulty, raw.difficulty), '关卡难度无效');
  const count = Array.isArray(raw.targets) ? raw.targets.length : 0;
  requireValid(count > 0, '地图至少需要一件藏品');
  requireValid(Number.isInteger(raw.version) && raw.version > 0
    && Number.isInteger(raw.timeLimit) && raw.timeLimit > 0 && raw.timeLimit <= 3600
    && Number.isInteger(raw.hintCount) && raw.hintCount >= 0 && raw.hintCount <= 10, '版本、时限或提示次数无效');
  for (const [key, name] of Object.entries({ artwork: 'player.jpg', thumb: 'thumb.jpg', icons: 'icons.png' })) {
    requireValid(raw[key] === name, 'level.json 中的 ' + key + ' 必须为 ' + name);
  }

  const ids = new Set();
  const labels = new Set();
  const targets = raw.targets.map((target, i) => {
    const label = typeof target?.label === 'string' ? target.label.trim() : '';
    const id = target?.id;
    const prefix = '第 ' + (i + 1) + ' 个藏点：';
    requireValid(typeof id === 'string' && idPattern.test(id) && !ids.has(id)
      && label.length > 0 && label.length <= 48 && !labels.has(label), prefix + 'ID 或名称缺失、无效或重复');
    ids.add(id);
    labels.add(label);
    const { points, hint } = target;
    requireValid(Array.isArray(points) && points.length >= 3 && points.length <= 96
      && points.every(point) && new Set(points.map(String)).size === points.length && area(points) > 0, prefix + '点击区无效');
    requireValid(point(hint) && contains(hint, points), prefix + '提示点必须落在点击区内');
    return { id, label, points, hint };
  });
  for (const target of targets) {
    requireValid(targets.filter(other => contains(target.hint, other.points)).length === 1,
      target.label + ' 的提示点也命中了其他藏物');
  }

  const files = {
    'player.jpg': decodeAsset(body.files?.['player.jpg'], 'player.jpg'),
    'thumb.jpg': decodeAsset(body.files?.['thumb.jpg'], 'thumb.jpg'),
    'icons.png': decodeIconAtlas(body.files?.['icons.png'], raw.iconColumns, count),
  };
  const { width, height } = files['player.jpg'];
  const { width: thumbWidth, height: thumbHeight } = files['thumb.jpg'];
  requireValid(width >= 320 && height >= 320 && thumbWidth <= width && thumbHeight <= height, '玩家图或缩略图尺寸不合适');

  const level = {
    id: raw.id, title: raw.title.trim(), difficulty: raw.difficulty, plannedCount: count, version: raw.version,
    timeLimit: raw.timeLimit, hintCount: raw.hintCount, iconColumns: raw.iconColumns,
    width, height, orientation: width > height ? 'landscape' : 'portrait', targets,
  };
  return { level, files };
}
