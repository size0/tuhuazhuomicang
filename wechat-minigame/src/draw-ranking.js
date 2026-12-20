const paper = '#fff0ce';
const ink = '#482811';
const green = '#294d35';
const red = '#aa2d16';
const gold = '#bd8236';
const pale = '#fff4dc';

function drawRanking(ctx, state, ui) {
  const { width, height, top, offsets, profile, ranking, rankingTab, nativeRank } = state;
  const native = state.offline;
  const { usableBottom, headerEnd, path, box, text, line, glyph, btn, artInBox, buttons, scrollAreas } = ui;
  const friends = !native && rankingTab === 'friends';
  const rows = (native ? nativeRank?.rows : friends ? null : ranking?.rows) ?? [];
  const self = rows.find(row => row.self);
  const nationalRank = native ? (nativeRank?.phase === 'ready' ? nativeRank.my?.rank : null) : ranking?.profile?.rank ?? self?.rank;
  const entries = rows.filter(row => !row.self || row.rank <= 5);
  const localCount = state.mapCount ?? profile.clearedMaps.size;
  const mapCount = native ? localCount : ranking?.profile?.count ?? self?.count ?? '—';
  const artY = headerEnd + 3;
  const artHeight = Math.min(width * .31, (usableBottom - artY) * .275);
  const summary = { x: width * .042, y: artY + artHeight + 4, width: width * .916,
    height: Math.min(width * .18, (usableBottom - artY) * .15) };
  const tabsY = summary.y + summary.height + Math.min(15, width * .03);
  const tabsHeight = Math.min(46, width * .091);
  const footerHeight = Math.min(width * .184, (usableBottom - artY) * .16);
  const footerY = usableBottom - footerHeight - (native ? 62 : 0);
  const syncHeight = native ? 0 : 42;
  const panel = { x: 6, y: tabsY + tabsHeight - 5, width: width - 12,
    height: footerY - (tabsY + tabsHeight - 5) - 5 - syncHeight };
  const titleHeight = Math.min(39, width * .077);
  const rowHeight = Math.min(49, width * .109, (panel.height - titleHeight) * .22);
  const mine = { x: 16, y: panel.y + panel.height - rowHeight - 9, width: width - 32, height: rowHeight };
  const list = { id: 'ranking', axis: 'y', x: mine.x, y: panel.y + titleHeight, width: mine.width,
    height: mine.y - (panel.y + titleHeight) - 9 };
  const entryHeight = Math.max(24, list.height / 5);
  const titleSize = Math.min(19, width * .042);

  box({ x: 0, y: 0, width, height }, green, null, 0);
  const page = { x: 3, y: 3, width: width - 6, height: height - 6 };
  box(page, paper, '#a07849', 19, .55);
  ctx.save();
  path(page, 19);
  ctx.clip();
  ctx.fillStyle = 'rgba(162, 95, 41, 0.12)';
  for (let index = 0; index < 1250; index++) {
    const x = ((index * 7349 + index * index * 17) % 99991) / 99991 * width;
    const y = ((index * 10859 + index * index * 13) % 99989) / 99989 * height;
    ctx.fillRect(x, y, index % 3 === 0 ? 1.4 : .75, .8);
  }
  ctx.restore();

  if (!artInBox('rank-masthead', { x: 10, y: artY, width: width - 20, height: artHeight })) {
    text('图鉴排行榜', width / 2, artY + artHeight * .42,
      { size: width * .092, color: red, bold: true, serif: true, align: 'center', width: width - 40 });
    text('按已收录的地图数量排名', width / 2, artY + artHeight * .76,
      { size: titleSize, color: ink, bold: true, align: 'center' });
  }
  btn('home', '‹', { x: 11, y: Math.max(9, top), width: 42, height: 32 }, { size: 26, radius: 9 });

  box({ ...summary, y: summary.y + 3 }, '#843b22', null, 15);
  box(summary, pale, red, 15, 1.6);
  box({ x: summary.x + 5, y: summary.y + 4, width: summary.width - 10, height: summary.height - 8 },
    paper, gold, 11, .7);
  const bookWidth = summary.width * .36;
  const valueWidth = summary.width * .3;
  const countX = summary.x + bookWidth + valueWidth / 2;
  const rankX = summary.x + (bookWidth + valueWidth + summary.width) / 2;
  artInBox('rank-collection-book', { x: summary.x + 10, y: summary.y + 3, width: bookWidth - 15, height: summary.height - 6 });
  for (const x of [summary.x + bookWidth, summary.x + bookWidth + valueWidth]) {
    for (let y = summary.y + 9; y < summary.y + summary.height - 8; y += 3.5) {
      line(x, y, x, y + 1.6, '#c89554');
    }
  }
  for (const [label, x] of [[native ? '我的图鉴' : '已计入排名', countX], ['当前排名', rankX]]) {
    text(label, x, summary.y + summary.height * .275, { size: titleSize, bold: true, align: 'center', color: ink });
  }
  const countY = summary.y + summary.height * .66;
  const countHeight = summary.height * .33;
  const countWidth = valueWidth * .78;
  box({ x: countX - countWidth / 2, y: countY - countHeight / 2, width: countWidth, height: countHeight },
    red, '#7e2817', 12, 1);
  text(mapCount + ' 张地图', countX, countY, { size: titleSize, bold: true, align: 'center', color: pale, width: countWidth - 8 });
  const rankLabel = friends ? '见我的成绩' : !native && mapCount === '—' ? '待查询' : nationalRank ? '第 ' + nationalRank + ' 名'
    : native && (nativeRank?.phase !== 'ready' || !nativeRank.my) ? '待查询'
    : native && nativeRank.my.status === 'OVER_LIMIT' ? '500 名以后' : '未上榜';
  const rankLabelWidth = summary.width * .235;
  text(rankLabel, rankX, countY,
    { size: titleSize + 1, bold: true, align: 'center', color: red, width: rankLabelWidth });
  const laurelOffset = Math.min(rankLabelWidth, ctx.measureText(rankLabel).width) / 2 + 8;

  function laurel(x, y, direction) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(direction * .75, .75);
    ctx.beginPath();
    ctx.moveTo(4, 13);
    ctx.quadraticCurveTo(-7, 6, -3, -12);
    ctx.strokeStyle = '#9d5c16';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#df9f2a';
    for (let index = 0; index < 5; index++) {
      const y = 8 - index * 5;
      const x = index % 2 ? -5 : -1;
      const leafDirection = index % 2 ? -1 : 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + leafDirection * 1.5, y - 6, x + leafDirection * 4, y - 7);
      ctx.quadraticCurveTo(x + leafDirection * 5, y - 1, x, y);
      ctx.fill();
    }
    ctx.restore();
  }
  laurel(rankX - laurelOffset, countY, 1);
  laurel(rankX + laurelOffset, countY, -1);

  function tab(id, label, icon, x, active, fraction = .416) {
    const rect = { x, y: tabsY, width: width * fraction, height: tabsHeight };
    const { y, width: w, height: h } = rect;
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.quadraticCurveTo(x + 4, y, x + 23, y);
    ctx.lineTo(x + w - 23, y);
    ctx.quadraticCurveTo(x + w - 4, y, x + w, y + h);
    ctx.closePath();
    ctx.fillStyle = active ? red : pale;
    ctx.fill();
    ctx.strokeStyle = green;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    glyph(icon, x + w * .3, y + h * .46, titleSize + 4, active ? '#ffdb69' : ink);
    text(label, x + w * .58, y + h * .47, { size: titleSize + 3, color: active ? pale : ink, bold: true, align: 'center' });
    if (id) buttons.push({ id, ...rect });
  }
  box(panel, pale, green, 22, 1.7);
  path({ x: panel.x + 4, y: panel.y + 4, width: panel.width - 8, height: panel.height - 8 }, 18);
  ctx.strokeStyle = '#b47a45';
  ctx.lineWidth = .65;
  ctx.stroke();
  if (native) tab(null, '累计总榜', 'trophy', width * .17, true, .66);
  else {
    tab('ranking-friends', '好友榜', 'people', width * .084, friends);
    tab('ranking-national', '全国榜', 'trophy', width * .5, !friends);
  }
  const titleY = panel.y + titleHeight / 2 + 2;
  glyph('trophy', list.x + 17, titleY, titleSize + 4, gold);
  text(native ? '图鉴收集榜' : friends ? '好友图鉴收集榜' : '全国图鉴收集榜', list.x + 31, titleY,
    { size: titleSize, color: ink, bold: true, width: list.width * .58 });
  glyph('clock', list.x + list.width - 77, titleY, 13, ink);
  text('累计排行', list.x + list.width - 9, titleY, { size: Math.min(13, titleSize - 2), color: ink, align: 'right' });
  box(list, '#fff1d5', '#c58d4b', 11, 1);

  function crown(rank, x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 30, size / 30);
    ctx.fillStyle = ['#ffc63c', '#d8e0e3', '#f9b673'][rank - 1];
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-13, -7);
    ctx.lineTo(-6, -4);
    ctx.lineTo(0, -12);
    ctx.lineTo(6, -4);
    ctx.lineTo(13, -7);
    ctx.lineTo(9, 9);
    ctx.quadraticCurveTo(0, 11, -9, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (const [dx, dy] of [[-13, -7], [0, -12], [13, -7]]) {
      ctx.beginPath();
      ctx.arc(dx, dy, 2.2, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRow(row, y, h, pinned = false) {
    const center = y + h / 2;
    const rankCenter = list.x + list.width * .105;
    const avatarCenter = list.x + list.width * .264;
    const avatarSize = Math.min(h - 4, width * .102);
    const avatarRadius = avatarSize / 2;
    box({ x: avatarCenter - avatarRadius, y: center - avatarRadius, width: avatarSize, height: avatarSize },
      '#f5dba8', '#bc8a4c', avatarRadius);
    glyph('person', avatarCenter, center, avatarSize * .68, '#805233');

    if (!pinned && row.rank >= 1 && row.rank <= 3) crown(row.rank, rankCenter, center, avatarSize * .93);
    else if (!pinned) {
      const radius = avatarSize * .31;
      box({ x: rankCenter - radius, y: center - radius, width: radius * 2, height: radius * 2 }, '#f4d9a9', null, radius);
    }
    text(String(row.rank ?? '—'), rankCenter, center + (!pinned && row.rank <= 3 ? 2 : 0),
      { size: Math.min(titleSize + (pinned ? 2 : 1), h * .53), bold: true, color: pinned ? red : ink,
        align: 'center', width: list.width * .18 });
    const nameX = list.x + list.width * .36;
    const labelWidth = Math.min(62, list.width * .17);
    const endX = list.x + list.width - 12;
    text(pinned || row.self ? '我' : row.name, nameX, center,
      { size: Math.min(titleSize, h * .47), color: ink, bold: true, width: list.width * .35 });
    text('张地图', endX, center, { size: Math.min(14, titleSize - 2), color: ink, align: 'right' });
    text(String(row.count), endX - labelWidth, center,
      { size: Math.min(titleSize + 3, h * .57), bold: true, color: red, align: 'right', width: list.width * .15 });
  }

  if (entries.length) {
    list.maxOffset = Math.max(0, entries.length * entryHeight - list.height);
    if (list.maxOffset > 0) scrollAreas.push(list);
    const scroll = Math.min(offsets.ranking || 0, list.maxOffset);
    ctx.save();
    path(list, 11);
    ctx.clip();
    entries.forEach((row, index) => {
      const y = list.y + index * entryHeight - scroll;
      if (y + entryHeight <= list.y || y >= list.y + list.height) return;
      drawRow(row, y, entryHeight);
      if (index < entries.length - 1) line(list.x + 11, y + entryHeight, list.x + list.width - 11, y + entryHeight, '#d4a46a');
    });
    ctx.restore();
  } else if (!friends || state.friendRankStatus !== 'ready') {
    let message = '全国榜暂不可用';
    if (native) {
      message = { loading: '正在读取排行榜…', ready: '还没有玩家上榜', warming: '榜单正在初始化，请稍后刷新',
        error: '暂时无法读取榜单，请刷新', denied: '当前预览未开通排行榜' }[nativeRank?.phase] ?? '正在准备榜单…';
    } else if (friends) {
      message = { denied: '授权后可查看好友成绩，点好友榜重试',
        configuration: '好友榜暂未开放，请先查看全国榜',
        loading: '正在准备好友榜…', unavailable: '好友榜暂不可用，请检查微信版本后重试' }[state.friendRankStatus] ?? '好友榜暂不可用';
    }
    else if (ranking?.error) message = '暂时无法读取排名，点击全国榜重试';
    else if (ranking?.loading) message = '正在读取排名…';
    else if (ranking?.rows) message = '暂无排名记录';
    text(message, width / 2, list.y + list.height / 2, { size: titleSize - 1, color: '#80644b', align: 'center', width: list.width - 18 });
  }
  box(mine, '#ffe1a1', red, 12, 1.5);
  box({ x: mine.x + 3, y: mine.y + 3, width: mine.width - 6, height: mine.height - 6 }, '#ffe1a1', pale, 9, .8);
  if (friends && state.drawFriends?.(list, mine, entryHeight)) {
    scrollAreas.push({ ...list, id: 'friends-ranking', maxOffset: 0 });
  } else drawRow({ rank: friends ? null : nationalRank,
    count: native || friends ? mapCount : ranking?.profile?.count ?? mapCount }, mine.y, mine.height, true);

  if (!native) {
    const syncing = state.rankSyncing || ranking?.loading;
    const tip = syncing ? '正在核对成绩…' : ranking?.error ? '榜单刷新失败，请稍后重试'
      : state.rankSyncMessage || (mapCount === localCount ? '重复通关不重复计数' : '排名只计已核实的通关');
    const y = footerY - syncHeight;
    text('本机累计 ' + localCount + ' 张 · ' + tip, 16, y + 20,
      { size: 12, color: ink, width: width - 125 });
    btn('ranking-sync', syncing ? '同步中' : '同步成绩', { x: width - 101, y: y + 2, width: 86, height: 33 },
      { size: 13, light: true, disabled: Boolean(syncing) });
  }
  const compactFooter = width < 354;
  const label = { x: width * .043, y: footerY + footerHeight * .16,
    width: width * .263, height: Math.min(25, footerHeight * .29) };
  const labelY = label.y + label.height / 2;
  const ruleEnd = width * .748;
  line(label.x, labelY + 2, ruleEnd, labelY + 2, '#a06d40');
  box(label, green, null, 10);
  const bookSize = label.height * .99;
  const bookX = label.x + label.height * .48;
  box({ x: bookX - bookSize * .12, y: labelY - bookSize * .52, width: bookSize, height: bookSize * 1.03 },
    '#ffdd8f', ink, 3, 1);
  glyph('book', bookX + bookSize * .38, labelY, bookSize * .92, ink);
  const labelTextX = bookX + bookSize + 3;
  text('排名规则', labelTextX, labelY, { size: titleSize - 1, bold: true, color: pale, width: label.x + label.width - labelTextX - 6 });
  const ruleX = width * .069;
  const ruleStyle = { size: Math.min(14, Math.max(10, width * .026)), width: ruleEnd - ruleX, color: ink };
  const rulesY = label.y + label.height + ruleStyle.size * .84 + 3;
  if (compactFooter) {
    text('首次完整收录一张新地图，图鉴数 +1；', ruleX, rulesY, ruleStyle);
    text('重复挑战不重复计数。', ruleX, rulesY + ruleStyle.size + 2, ruleStyle);
  } else {
    text('首次完整收录一张新地图，图鉴数 +1；重复挑战不重复计数。', ruleX, rulesY, ruleStyle);
  }
  const underlineY = rulesY + ruleStyle.size * (compactFooter ? 2.02 : 1.45);
  line(label.x, underlineY, ruleEnd, underlineY, '#a06d40');

  const catH = Math.min(width * .224, footerHeight + 19);
  const catBottom = Math.min(height - 5, native ? usableBottom - 49 : usableBottom + 13);
  artInBox('rank-footer-cat', { x: width * .728, y: catBottom - catH, width: width * .254, height: catH });

  ctx.save();
  path(page, 19);
  ctx.clip();
  const sprigScale = Math.min(1, width / 390);
  ctx.translate(width * .021, Math.min(height - 6, underlineY + 23 * sprigScale));
  ctx.scale(sprigScale, sprigScale);
  ctx.beginPath();
  ctx.moveTo(2, 0);
  ctx.quadraticCurveTo(12, -5, 13, -20);
  ctx.moveTo(3, -1);
  ctx.quadraticCurveTo(17, -4, 33, -5);
  ctx.strokeStyle = '#416049';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = '#416049';
  for (const [x, y, tipX, tipY] of [[8, -7, 2, -17], [12, -16, 16, -26], [13, -10, 23, -18],
    [18, -4, 22, 3], [24, -5, 33, -13], [29, -5, 39, -3]]) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 1, tipY - 3, tipX, tipY);
    ctx.quadraticCurveTo(tipX + 1, (y + tipY) / 2 + 3, x, y);
    ctx.fill();
  }
  ctx.restore();

  if (native) {
    const actionsY = usableBottom - 39;
    const buttonWidth = (width - 38) / 2;
    const message = nativeRank?.syncing ? '正在同步成绩…'
      : nativeRank?.pending != null ? '成绩待确认，请刷新榜单'
      : nativeRank?.message || (!nativeRank?.participating && mapCount ? '点参与榜单，之后通关新地图会自动更新成绩' : '');
    if (message) text(message, width / 2, actionsY - 9, { size: 11, color: ink, align: 'center', width: width - 22 });
    btn('rank-refresh', '刷新榜单', { x: 14, y: actionsY, width: buttonWidth, height: 34 },
      { light: true, disabled: !nativeRank?.available || nativeRank.phase === 'loading' });
    btn('rank-submit', nativeRank?.participating ? '同步成绩' : '参与榜单',
      { x: 24 + buttonWidth, y: actionsY, width: buttonWidth, height: 34 },
      { red: true, disabled: !nativeRank?.available || nativeRank.syncing || nativeRank.pending !== null || mapCount <= nativeRank.highest });
  }
}

module.exports = { drawRanking };
