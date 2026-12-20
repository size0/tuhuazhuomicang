const get = id => document.getElementById(id);
const modeLabels = new Map([[8, '入门'], [20, '简单'], [40, '困难'], [60, '专家']]);
const views = {
  players: ['用户管理', '按匿名玩家编号查看活动、编辑备注或隐藏榜单成绩。'],
  stats: ['地图数据', '关卡库与小游戏内置地图可分别查看。通关率按开局玩家去重。'],
  ranking: ['排行榜', '总榜按已通关地图数排名。选中地图后，按个人最快用时排名。'],
};
const buttons = [...document.querySelectorAll('[data-view]')];
const table = get('analytics-table');
const mapFilter = get('analytics-map');
const modeFilter = get('analytics-mode');
const sourceFilter = get('analytics-source');
const search = get('player-search');
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const dialog = get('player-dialog');
let page = 'maps';
let generation = 0;
let offset = 0;
let searchDelay;
let editing;

async function api(url, body) {
  const response = await fetch('./api/admin/' + url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function setOptions(select, options) {
  const value = select.value;
  select.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
  if (options.some(([id]) => String(id) === value)) select.value = value;
}

function renderTable(columns, rows) {
  const heading = document.createElement('tr');
  for (const column of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = column;
    heading.append(th);
  }
  get('analytics-head').replaceChildren(heading);
  const body = document.createDocumentFragment();
  for (const values of rows) {
    const row = document.createElement('tr');
    for (const value of values) {
      const td = row.insertCell();
      if (value instanceof HTMLElement) td.append(value);
      else td.textContent = value;
    }
    body.append(row);
  }
  get('analytics-body').replaceChildren(body);
  table.hidden = rows.length === 0;
}

function duration(ms) {
  if (ms === null) return '—';
  const minutes = Math.floor(ms / 60000);
  return String(minutes).padStart(2, '0') + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
}

function editButton(player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '编辑';
  button.onclick = () => {
    editing = player.id;
    get('edit-player-id').textContent = player.id;
    get('edit-player-alias').value = player.alias;
    get('edit-player-hidden').checked = Boolean(player.hidden);
    get('edit-player-error').textContent = '';
    dialog.showModal();
  };
  return button;
}

async function load() {
  const version = ++generation;
  if (page === 'maps') return;
  const message = get('analytics-status');
  const pages = get('player-pages');
  message.textContent = '正在加载…';
  table.hidden = true;
  pages.hidden = true;
  try {
    if (page === 'players') {
      const { players, total } = await api('players?' + new URLSearchParams({ q: search.value, offset }));
      if (version !== generation) return;
      renderTable(['玩家编号', '后台备注', '首次开局', '最近活动', '开局数', '通关地图数', '榜单状态', '操作'],
        players.map(user => [user.id, user.alias || '—', dateTime.format(user.firstSeen), dateTime.format(user.lastSeen),
          user.attempts, user.mapsCleared, user.hidden ? '隐藏' : '正常', editButton(user)]));
      message.textContent = total ? '共 ' + total + ' 位玩家' : '暂无符合条件的玩家';
      pages.hidden = total <= 50;
      get('player-page-number').textContent = (Math.floor(offset / 50) + 1) + ' / ' + Math.ceil(total / 50);
      get('previous-players').disabled = offset === 0;
      get('next-players').disabled = offset + 50 >= total;
      return;
    }
    const { maps } = await api('map-stats');
    if (version !== generation) return;
    const visible = page === 'stats' ? maps.filter(map => map.source === sourceFilter.value) : maps;
    setOptions(mapFilter, [['', page === 'ranking' ? '全部地图 · 总榜' : '全部地图'],
      ...visible.map(map => [map.id, map.title])]);
    const selected = visible.filter(map => !mapFilter.value || map.id === mapFilter.value);
    const counts = new Set(selected.map(map => map.difficulty));
    setOptions(modeFilter, [['', '全部难度'], ...[...modeLabels].filter(([count]) => counts.has(count))]);
    if (page === 'stats') {
      const rows = selected.filter(map => !modeFilter.value || Number(modeFilter.value) === map.difficulty);
      renderTable(['地图', '难度', '开局人数', '通关人数', '用户通关率', '开局次数', '平均用时', '最快用时'], rows.map(map => [
        map.title, modeLabels.get(map.difficulty), map.players, map.clearedPlayers,
        map.players ? (100 * map.clearedPlayers / map.players).toFixed(1) + '%' : '—',
        map.attempts, duration(map.avgMs), duration(map.bestMs),
      ]));
      message.textContent = rows.some(row => row.players) ? '统计已记录的开局与通关' : '暂无开局数据';
      return;
    }
    const map = mapFilter.value;
    const { rows } = await api('leaderboard?' + new URLSearchParams({ map }));
    if (version !== generation) return;
    renderTable(['名次', '玩家编号', '后台备注', map ? '最快用时' : '通关地图数'],
      rows.map(row => [row.rank, row.id, row.alias || '—', map ? duration(row.bestMs) : row.mapsCleared]));
    message.textContent = rows.length ? '上榜 ' + rows.length + ' 人，最多显示前 100 名' : '暂无上榜成绩';
  } catch (error) {
    if (version === generation) message.textContent = error.message;
  }
}

function selectPage(next) {
  page = next;
  for (const button of buttons) {
    if (button.dataset.view === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  const showingMaps = page === 'maps';
  get('map-tools').hidden = !showingMaps;
  get('map-workspace').hidden = !showingMaps;
  get('analytics').hidden = showingMaps;
  if (!showingMaps) {
    [get('analytics-title').textContent, get('analytics-description').textContent] = views[page];
    search.hidden = page !== 'players';
    sourceFilter.hidden = page !== 'stats';
    mapFilter.hidden = page === 'players';
    modeFilter.hidden = page !== 'stats';
  }
  void load();
}

for (const button of buttons) {
  button.onclick = () => selectPage(button.dataset.view);
  button.disabled = false;
}
for (const id of ['analytics-source', 'analytics-map', 'analytics-mode']) get(id).onchange = () => void load();
get('refresh-analytics').onclick = () => void load();
search.oninput = () => {
  offset = 0;
  clearTimeout(searchDelay);
  searchDelay = setTimeout(load, 200);
};
get('previous-players').onclick = () => { offset -= 50; void load(); };
get('next-players').onclick = () => { offset += 50; void load(); };
get('cancel-player-edit').onclick = () => dialog.close();
get('save-player').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api('players/' + editing, { alias: get('edit-player-alias').value, hidden: get('edit-player-hidden').checked });
    dialog.close();
    await load();
  } catch (error) {
    get('edit-player-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
