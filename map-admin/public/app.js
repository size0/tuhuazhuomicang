import { uploadPackage } from './upload.js';

const get = id => document.getElementById(id);
const mapList = get('map-list');
const dialog = get('import-dialog');
const artwork = get('artwork');
const stage = get('stage');
const viewport = get('viewport');
const marks = get('marks');
const targetList = get('target-list');
const statuses = { draft: '草稿', published: '已发布', updated: '有待发布更新' };
let maps = [];
let chunkedImport = false;
let current = null;
let selectedTarget = null;
const checkedTargets = new Set();
let zoom = 1;
let loadingMap = 0;
let busy = false;

function toast(text, error = false) {
  const status = get('message');
  status.textContent = text;
  status.classList.toggle('error', error);
  status.hidden = !text;
}

async function request(url, data) {
  const binary = data instanceof Uint8Array;
  const response = await fetch('.' + url, data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' },
    body: binary ? data : JSON.stringify(data),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(body?.error || (response.status === 413 ? '请求大小超过云端限制' : body?.message || '请求失败（' + response.status + '）'));
  }
  if (!body) throw new Error('后台返回了无法读取的数据，请重试');
  return body;
}

function renderMaps() {
  if (mapList.getAttribute('aria-busy') === 'true') return;
  const search = get('search').value.trim().toLowerCase();
  const difficulty = get('difficulty').value;
  const visible = maps.filter(map => (!difficulty || map.difficulty === difficulty)
    && (!search || (map.title + ' ' + map.id).toLowerCase().includes(search)));
  get('total').textContent = visible.length + ' 张';
  mapList.replaceChildren();
  if (!visible.length) {
    const text = document.createElement('p');
    text.className = 'muted';
    text.textContent = maps.length ? '没有符合筛选的地图' : '暂无地图';
    mapList.append(text);
  }
  for (const map of visible) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-card';
    button.dataset.mapId = map.id;
    button.classList.toggle('active', map.id === current?.id);
    button.disabled = busy;
    button.setAttribute('aria-pressed', String(map.id === current?.id));
    const image = document.createElement('img');
    image.src = map.thumb;
    image.alt = '';
    image.loading = 'lazy';
    const text = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = map.title;
    const info = document.createElement('small');
    info.textContent = map.difficulty + ' · ' + map.plannedCount + ' 件 · ';
    const status = document.createElement('span');
    status.className = map.status;
    status.textContent = statuses[map.status];
    info.append(status);
    text.append(title, info);
    button.append(image, text);
    button.addEventListener('click', () => openMap(map.id));
    mapList.append(button);
  }
}

function updateControls() {
  get('open-import').disabled = busy;
  get('publish').disabled = busy || current?.status === 'published';
  get('remove-map').disabled = busy || !current;
  get('withdraw').disabled = busy;
  get('withdraw').hidden = !current?.publishedRevision;
  const remove = get('remove-target');
  const selectedCount = checkedTargets.size || Number(Boolean(selectedTarget));
  const keepOne = current && selectedCount >= current.draft.targets.length;
  remove.disabled = busy || !selectedCount || keepOne;
  remove.textContent = keepOne ? '至少保留 1 件藏品' : checkedTargets.size > 1
    ? '批量删除（' + checkedTargets.size + ' 件）' : '删除所选藏品';
  for (const checkbox of targetList.querySelectorAll('input[type="checkbox"]')) {
    checkbox.disabled = busy || current.draft.targets.length <= 1;
  }
  get('publish').textContent = current?.status === 'updated' ? '发布更新' : '发布地图';
}

function setBusy(value) {
  busy = value;
  updateControls();
  for (const button of mapList.querySelectorAll('.map-card')) button.disabled = busy;
}

async function refreshMaps(preferred) {
  ({ maps, chunkedImport = false } = await request('/api/admin/maps'));
  const id = preferred || current?.id || maps[0]?.id;
  mapList.setAttribute('aria-busy', 'false');
  const opening = id ? openMap(id) : null;
  renderMaps();
  await opening;
  if (!current) get('empty').hidden = false;
}

async function openMap(id) {
  const sequence = ++loadingMap;
  try {
    const record = await request('/api/admin/maps/' + id);
    if (sequence !== loadingMap) return;
    const previousId = current?.id;
    current = record;
    const { draft } = current;
    selectedTarget = null;
    checkedTargets.clear();
    artwork.src = draft.artwork;
    get('map-title').textContent = draft.title;
    get('map-info').textContent = [draft.difficulty, draft.plannedCount + ' 件',
      draft.width + ' × ' + draft.height, statuses[current.status]].join(' · ');
    get('target-count').textContent = draft.targets.length + ' 件';
    get('editor').hidden = false;
    get('empty').hidden = true;
    get('show-all').checked = true;
    setZoom(1);
    renderTargets();
    renderMarks();
    for (const button of mapList.querySelectorAll('.map-card')) {
      if (button.dataset.mapId !== previousId && button.dataset.mapId !== id) continue;
      const active = button.dataset.mapId === id;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    updateControls();
  } catch (error) {
    if (sequence === loadingMap) toast(error.message, true);
  }
}

function svg(name, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function renderMarks() {
  const { draft } = current;
  const showAll = get('show-all').checked;
  marks.setAttribute('viewBox', '0 0 ' + draft.width + ' ' + draft.height);
  marks.replaceChildren();
  for (const [index, target] of draft.targets.entries()) {
    if (!showAll && target.id !== selectedTarget) continue;
    const points = target.points.map(([x, y]) => [x * draft.width, y * draft.height].join(',')).join(' ');
    const [cx, cy] = [target.hint[0] * draft.width, target.hint[1] * draft.height];
    const group = svg('g', { class: target.id === selectedTarget ? 'selected' : '', 'data-target-id': target.id });
    const outline = svg('polygon', { points, 'pointer-events': 'all' });
    const label = svg('text', { x: cx, y: cy });
    label.textContent = String(index + 1);
    group.append(outline, svg('circle', { cx, cy, r: 12 }), label);
    if (target.id === selectedTarget) marks.append(group);
    else marks.prepend(group);
  }
}

function renderTargets() {
  const { draft } = current;
  const rows = Math.ceil(draft.targets.length / draft.iconColumns);
  targetList.replaceChildren();
  for (const [index, target] of draft.targets.entries()) {
    const li = document.createElement('li');
    const selection = document.createElement('label');
    selection.className = 'target-checkbox';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.targetId = target.id;
    checkbox.setAttribute('aria-label', '勾选' + target.label);
    checkbox.checked = checkedTargets.has(target.id);
    selection.append(checkbox);
    const button = document.createElement('button');
    button.className = 'target-button';
    button.type = 'button';
    button.dataset.targetId = target.id;
    button.setAttribute('aria-pressed', String(target.id === selectedTarget));
    const number = document.createElement('span');
    number.className = 'target-number';
    number.textContent = String(index + 1);
    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.style.backgroundImage = 'url("' + draft.icons + '")';
    icon.style.backgroundSize = draft.iconColumns * 32 + 'px ' + rows * 32 + 'px';
    icon.style.backgroundPosition = -(index % draft.iconColumns) * 32 + 'px ' + -Math.floor(index / draft.iconColumns) * 32 + 'px';
    const label = document.createElement('span');
    label.textContent = target.label;
    button.append(number, icon, label);
    li.append(selection, button);
    targetList.append(li);
  }
}

function chooseTarget(id) {
  selectedTarget = id;
  for (const button of targetList.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.targetId === id));
  }
  renderMarks();
  updateControls();
  if (zoom > 1) {
    const { hint } = current.draft.targets.find(target => target.id === id);
    viewport.scrollTo(hint[0] * stage.clientWidth - viewport.clientWidth / 2,
      hint[1] * stage.clientHeight - viewport.clientHeight / 2);
  }
}

async function removeSelectedTargets() {
  if (!current || busy) return;
  const { id, draft } = current;
  const selected = draft.targets.filter(target => checkedTargets.size ? checkedTargets.has(target.id) : target.id === selectedTarget);
  if (!selected.length || selected.length === draft.targets.length) return;
  const description = selected.length === 1 ? '「' + selected[0].label + '」' : '选中的 ' + selected.length + ' 件藏品';
  if (!confirm('从「' + draft.title + '」的草稿里删除' + description + '？场景原画会保留。')) return;
  setBusy(true);
  try {
    const updated = await request('/api/admin/maps/' + id + '/targets/remove', {
      revision: draft.revision, targetIds: selected.map(target => target.id),
    });
    await refreshMaps(id);
    toast('已删除' + description + '，草稿剩余 ' + updated.plannedCount + ' 件藏品。');
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(false);
  }
}

function sizeScene() {
  if (!current || get('editor').hidden) return;
  const { width, height } = current.draft;
  const fit = Math.min(viewport.clientWidth - 20, (viewport.clientHeight - 20) * width / height);
  if (fit <= 0) return;
  stage.style.width = Math.floor(fit * zoom) + 'px';
  stage.style.aspectRatio = width + ' / ' + height;
}

function setZoom(value) {
  zoom = Math.max(1, Math.min(4, value));
  get('fit').textContent = Math.round(zoom * 100) + '%';
  get('zoom-out').disabled = zoom === 1;
  get('zoom-in').disabled = zoom === 4;
  sizeScene();
  if (selectedTarget) chooseTarget(selectedTarget);
}

function fileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取 ' + file.name));
    reader.readAsDataURL(file);
  });
}

async function importFiles(selection) {
  if (!selection.length || busy) return;
  const names = ['level.json', 'player.jpg', 'thumb.jpg', 'icons.png'];
  const files = {};
  for (const name of names) {
    const matches = [...selection].filter(file => file.name === name);
    if (matches.length !== 1) {
      toast('请一次导入一张地图，每个文件需要恰好一份。请检查 ' + name, true);
      dialog.close();
      return;
    }
    files[name] = matches[0];
  }
  dialog.close();
  setBusy(true);
  toast('正在校验并导入关卡包…');
  try {
    if (files['level.json'].size > 1024 ** 2) throw new Error('level.json 不应超过 1 MB');
    const level = JSON.parse(await files['level.json'].text());
    const assets = await Promise.all(names.slice(1).map(async name => {
      const file = files[name];
      if (file.size > (name === 'player.jpg' ? 8 : 2) * 1024 ** 2) throw new Error(name + ' 文件太大');
      const image = await createImageBitmap(file).catch(() => { throw new Error(name + ' 无法打开'); });
      image.close();
      return [name, await fileAsBase64(file)];
    }));
    const record = await uploadPackage(request, { level, files: Object.fromEntries(assets) }, chunkedImport);
    await refreshMaps(record.id);
    toast('导入完成，藏点已显示。');
  } catch (error) {
    toast(error instanceof SyntaxError ? 'level.json 格式无效' : error.message, true);
  } finally {
    setBusy(false);
  }
}

async function changeStatus(action) {
  if (!current || busy) return;
  const { id, publishedRevision, draft } = current;
  const withdrawing = action === 'withdraw';
  if (withdrawing && !confirm('从发布清单撤下「' + draft.title + '」？')) return;
  setBusy(true);
  try {
    await request('/api/admin/maps/' + id + '/' + action, { revision: withdrawing ? publishedRevision : draft.revision });
    await refreshMaps(id);
    toast(withdrawing ? '地图已从发布清单撤下，素材保留在关卡库。' : '地图已发布，可以在发布清单中查看。');
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(false);
  }
}

async function removeCurrentMap() {
  if (!current || busy) return;
  const { id, draft, publishedRevision } = current;
  const effect = publishedRevision ? '这张地图会同时下架。' : '';
  if (!confirm('从关卡库删除「' + draft.title + '」？' + effect + '历史通关记录会保留。')) return;
  loadingMap++;
  setBusy(true);
  try {
    await request('/api/admin/maps/' + id + '/remove', { revision: draft.revision, publishedRevision });
    maps = maps.filter(map => map.id !== id);
    current = null;
    selectedTarget = null;
    checkedTargets.clear();
    targetList.replaceChildren();
    marks.replaceChildren();
    artwork.removeAttribute('src');
    get('editor').hidden = true;
    get('empty').hidden = false;
    renderMaps();
    toast('已删除地图「' + draft.title + '」。');
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(false);
  }
}

for (const id of ['folder', 'files']) get(id).addEventListener('change', event => {
  const selection = [...event.target.files];
  event.target.value = '';
  void importFiles(selection);
});
get('open-import').onclick = () => { toast(''); dialog.showModal(); };
get('close-import').onclick = () => dialog.close();
get('pick-folder').onclick = () => get('folder').click();
get('pick-files').onclick = () => get('files').click();
get('search').oninput = renderMaps;
get('difficulty').onchange = renderMaps;
get('show-all').onchange = renderMarks;
get('zoom-in').onclick = () => setZoom(zoom + .5);
get('zoom-out').onclick = () => setZoom(zoom - .5);
get('fit').onclick = () => setZoom(1);
get('publish').onclick = () => changeStatus('publish');
get('withdraw').onclick = () => changeStatus('withdraw');
get('remove-map').onclick = removeCurrentMap;
get('remove-target').onclick = removeSelectedTargets;
targetList.addEventListener('change', event => {
  const checkbox = event.target;
  if (!checkbox.matches('input[type="checkbox"][data-target-id]')) return;
  if (checkbox.checked) checkedTargets.add(checkbox.dataset.targetId);
  else checkedTargets.delete(checkbox.dataset.targetId);
  updateControls();
});
targetList.addEventListener('click', event => {
  const id = event.target.closest('button')?.dataset.targetId;
  if (id) chooseTarget(id);
});
marks.addEventListener('click', event => {
  const id = event.target.closest('g')?.dataset.targetId;
  if (id) chooseTarget(id);
});
new ResizeObserver(sizeScene).observe(viewport);

function loadMapLibrary() {
  refreshMaps().catch(error => {
    mapList.setAttribute('aria-busy', 'false');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重新加载关卡库';
    retry.onclick = () => {
      toast('');
      mapList.setAttribute('aria-busy', 'true');
      retry.disabled = true;
      retry.textContent = '正在加载关卡库…';
      loadMapLibrary();
    };
    mapList.replaceChildren(retry);
    toast(error.message, true);
  });
}

loadMapLibrary();
