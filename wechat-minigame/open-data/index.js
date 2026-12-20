// WeChat relationship data stays in the open data context.
const canvas = wx.getSharedCanvas();
const ctx = canvas.getContext('2d');
const rankKey = 'mapcount';
const legacyKey = 'picture_maps_v1';
const ink = '#482811';
const red = '#aa2d16';
const avatars = new Map();
let view;
let profile;
let friends = [];
let offset = 0;
let status = 'loading';
let diagnostic = '';
let request = 0;

function scores(data) {
  const entries = new Map();
  for (const user of Array.isArray(data) ? data : []) {
    const values = Array.isArray(user?.KVDataList) ? user.KVDataList : [];
    const current = scoreValue(values, rankKey);
    const legacy = scoreValue(values, legacyKey);
    const tag = current?.tag ?? legacy?.tag;
    const id = typeof user?.openid === 'string' && user.openid ? user.openid : tag;
    // The current score also supersedes a higher legacy score.
    const count = current?.count ?? legacy?.count ?? 0;
    if (!id || !count || (entries.get(id)?.count ?? -1) > count) continue;
    const name = typeof user.nickname === 'string' ? user.nickname.slice(0, 32) : '';
    entries.set(id, { id, tag, count, name: name || '微信好友', avatarUrl: user.avatarUrl });
  }
  return [...entries.values()];
}

function scoreValue(values, key) {
  const value = values.find(item => item?.key === key)?.value;
  if (typeof value !== 'string') return null;
  try {
    const row = JSON.parse(value);
    const count = key === rankKey ? row?.wxgame?.score : row?.count;
    if (!Number.isSafeInteger(count) || count < 0) return null;
    const tag = typeof row.tag === 'string' && /^[a-f0-9]{40}$/.test(row.tag) ? row.tag : undefined;
    return { count, tag };
  } catch (_) { return null; }
}

function rows() {
  const self = profile ? friends.find(item => item.tag === profile.tag) : undefined;
  const entries = profile ? friends.filter(item => item.tag !== profile.tag) : [...friends];
  const selfCount = profile?.count ?? 0;
  if (profile && selfCount > 0 && !profile.hidden) {
    entries.push({ ...self, id: profile.tag, tag: profile.tag, count: selfCount, name: '我' });
  }
  let rank = 1;
  return entries.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)).map((entry, index, sorted) => {
    if (index > 0 && entry.count !== sorted[index - 1].count) rank = index + 1;
    return { ...entry, rank };
  });
}

function text(value, x, y, size, color, align, limit, bold = false) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif';
  ctx.fillText(String(value), x, y, limit);
}

function circle(x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
}

function avatar(url, x, y, size) {
  const radius = size / 2;
  circle(x, y, radius);
  ctx.fillStyle = '#f5dba8';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#b7854b';
  ctx.stroke();
  const safeUrl = typeof url === 'string' && /^https?:\/\/(?:[a-z0-9-]+\.)*qlogo\.cn\//i.test(url)
    ? url.replace(/^http:/, 'https:') : null;
  if (safeUrl && !avatars.has(safeUrl) && avatars.size < 250 && typeof wx.createImage === 'function') {
    const image = wx.createImage();
    avatars.set(safeUrl, null);
    image.onload = () => {
      if (!avatars.has(safeUrl)) return;
      avatars.set(safeUrl, image);
      draw();
    };
    image.src = safeUrl;
  }
  const image = avatars.get(safeUrl);
  if (image) {
    ctx.save();
    circle(x, y, radius - 1);
    ctx.clip();
    ctx.drawImage(image, x - radius, y - radius, size, size);
    ctx.restore();
  } else {
    ctx.strokeStyle = '#806044';
    circle(x, y - radius * .25, radius * .24);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - radius * .44, y + radius * .45);
    ctx.quadraticCurveTo(x - radius * .38, y + radius * .04, x, y + radius * .04);
    ctx.quadraticCurveTo(x + radius * .38, y + radius * .04, x + radius * .44, y + radius * .45);
    ctx.closePath();
    ctx.stroke();
  }
}

function drawRow(entry, y, rowHeight, pinned) {
  const width = view.width;
  const center = y + rowHeight / 2;
  const size = Math.min(18, width * .044, rowHeight * .47);
  const avatarSize = Math.min(rowHeight - 3, width * .107);
  const rankCenter = width * .105;
  if (!pinned) {
    circle(rankCenter, center, avatarSize * .41);
    ctx.fillStyle = ['#ffd45f', '#d8e0e3', '#f9b673'][entry.rank - 1] ?? '#f3d9ad';
    ctx.fill();
  }
  text(entry.rank ?? '—', rankCenter, center, size + 1, pinned ? red : ink, 'center', width * .17, true);
  avatar(entry.avatarUrl, width * .264, center, avatarSize);
  text(entry.name, width * .36, center, size, ink, 'left', width * .35, true);
  text(entry.count, width - 12 - Math.min(62, width * .17), center, size + 2, red, 'right', width * .15, true);
  text('张地图', width - 12, center, Math.min(14, size - 1), ink, 'right', width * .15);
}

function draw() {
  if (!view) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const entries = rows();
  offset = Math.max(0, Math.min(offset, entries.length * view.rowHeight - view.listHeight));
  ctx.save();
  ctx.scale(view.scale, view.scale);
  const message = status === 'loading' ? '正在读取好友成绩…'
    : status === 'privacy' ? '好友榜暂未开放，请先查看全国榜'
    : status === 'denied' ? '未获得微信授权，点击好友榜重试'
      : status === 'error' ? '好友成绩读取失败，点击好友榜重试' : '暂无好友成绩';
  if (status === 'ready' && entries.length) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(1, 1, view.width - 2, view.listHeight - 2);
    ctx.clip();
    entries.forEach((entry, index) => {
      const y = index * view.rowHeight - offset;
      if (y + view.rowHeight <= 0 || y >= view.listHeight) return;
      drawRow(entry, y, view.rowHeight, false);
      if (index === entries.length - 1) return;
      ctx.beginPath();
      ctx.moveTo(11, y + view.rowHeight);
      ctx.lineTo(view.width - 11, y + view.rowHeight);
      ctx.strokeStyle = '#d4a46a';
      ctx.lineWidth = 1;
      ctx.stroke();
    });
    ctx.restore();
  } else text(message, view.width / 2, view.listHeight / 2, 14, '#80644b', 'center', view.width - 24);
  if (view.debug && diagnostic) {
    text(diagnostic, view.width / 2, view.listHeight / 2 + 25, 12, red, 'center', view.width - 24);
  }
  const own = entries.find(entry => entry.tag === profile?.tag);
  drawRow({ ...own, name: '我', count: own?.count ?? profile?.count ?? '—', rank: status === 'ready' ? own?.rank : null },
    view.mineY, view.mineHeight, true);
  ctx.restore();
}

function load() {
  const current = ++request;
  diagnostic = '';
  status = 'loading';
  draw();
  if (typeof wx.getFriendCloudStorage !== 'function') {
    status = 'error';
    draw();
    return;
  }
  const fail = error => {
    if (current !== request) return;
    const code = Number(error?.errno ?? error?.errCode);
    const reason = String(error?.errMsg ?? '');
    const cause = /implement the privacy pop-up/i.test(reason) ? 'popup'
      : /announce your privacy usage/i.test(reason) ? 'declaration'
      : /scope is not declared/i.test(reason) ? 'scope' : 'unknown';
    status = [1025, 1026, 112].includes(code) || cause !== 'unknown' ? 'privacy' : code === 104 ? 'denied' : 'error';
    diagnostic = '微信 ' + code + ' · ' + ({ popup: '需接入隐私弹窗', declaration: '需核对后台隐私声明',
      scope: '未声明微信朋友关系', unknown: '请查看开放数据域日志' })[cause];
    console.warn('[好友榜] 读取失败', code, cause);
    draw();
  };
  try {
    wx.getFriendCloudStorage({
      keyList: [rankKey, legacyKey],
      success: result => {
        if (current !== request) return;
        friends = scores(result?.data);
        status = 'ready';
        draw();
      },
      fail,
    });
  } catch (error) { fail(error); }
}

wx.onMessage(message => {
  if (message.type === 'open') {
    ({ view, profile } = message);
    offset = 0;
    friends = [];
    load();
  } else if (message.type === 'close') {
    request++;
    view = undefined;
    friends = [];
    avatars.clear();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } else if (view && message.type === 'scroll') {
    offset += message.delta;
    draw();
  } else if (view && message.type === 'profile') {
    profile = message.profile;
    draw();
  }
});
