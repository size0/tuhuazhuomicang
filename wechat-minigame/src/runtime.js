const { createRound, remaining, resolveTargetTap, waitingTargets, applyMiss, missPenaltySeconds } = require('./logic');
const { makeRenderer, layoutFor, fitImage, minimumZoom, clampZoom, clampView, centerMapView, captureMapView,
  isInside } = require('./draw');
const { activeModes, tutorialLevel, tutorialGuideTarget, activeCatalogFor, selectScene, buildLevel, levelFromBoard, readProfile,
  saveProfile, unclearedScenes, resumableBoard, resumableLevel, recordClearedMap, albumMap, snapshot, compatibleTimeLimit,
  restoreRound } = require('./rounds');
const { createCoop, fingerprint, roomPattern } = require('./coop');
const { collectionRanking } = require('./ranking');
const { createFriendsRanking } = require('./ranking-friends');
const { createSoundEffects, createBackgroundMusic } = require('./sound-effects');
const coopConfig = require('./coop-config');
const telemetryConfig = require('./telemetry-config');
const { createTelemetry } = require('./telemetry');
const { createWechatAccount } = require('./account');
const { mapAsset, publishedPaths, revisionHash } = require('./published-map-format');
const { createPublishedMaps, createMapAssets } = require('./published-maps');
const uiPacks = require('../assets/ui-packs');

const tutorialHandPath = 'tutorial/tap-hand.png';
const playPlaquePath = 'home-art/play-plaque.png';
const tutorialHandDelayMs = 2500;
const tutorialIdleDelayMs = 10000;
const trayAnimationMs = 320;
const finishTransitionMs = 850;
const lastHintHoldMs = 1000;
const tapSlop = 12;
const tapLimitMs = 450;
const skillHoldMs = 500;
const albumPullDistance = 66;
const artByScreen = {
  album: ['album-title'],
  pause: ['red-ribbon', 'rabbit'],
  inventory: ['red-ribbon', 'inventory-friends'],
  settings: ['gold-plaque'],
  play: ['red-ribbon', 'rabbit', 'inventory-friends', 'victory-title'],
};
const feedbackKeys = { sound: 'found-sound', music: 'background-music', vibration: 'hit-vibration' };
const volumeKeys = { music: 'music-volume', sound: 'sound-volume' };

function launch(wx, bundled, { offline = false, trial } = {}) {
  // 配置缺失时给出明确提示，避免悄悄退化成"没有在线地图"的假故障。
  if (!offline && !(telemetryConfig?.gameUrl || (telemetryConfig?.env && telemetryConfig?.name))) {
    try {
      console.warn('[图画捉迷藏] 未配置服务地址：src/telemetry-config.js 需要 gameUrl/assetOrigin（自托管）'
        + '或 env/name（云开发）。在线地图、排行榜和统计将不可用。');
    } catch (_) { /* 控制台不可用时忽略 */ }
  }
  const screen = wx.createCanvas();
  const ctx = screen.getContext('2d');
  const images = new Map();
  const remoteImages = new Map();
  const failedThumbnails = new Map();
  const loadingThumbnails = new Set();
  let albumThumbnailLimit = 26;
  let albumThumbnailPaths = [];
  let albumThumbnailTimer;
  let albumCatalogRequest;
  let albumRefreshFeedback;
  let albumAtlas;
  const albumTiles = new Map();
  let albumAtlasLoading;
  let albumAtlasFallbackAt = 0;
  const homeArtwork = {
    design: 'home-art/home-reference.jpg', artwork: offline ? 'assets/home-preview.jpg' : undefined, thumb: bundled[0].thumb,
  };
  const tutorial = tutorialLevel;
  const mapService = offline ? undefined : telemetryConfig;
  const published = createPublishedMaps(wx, mapService, bundled);
  const mapAssets = createMapAssets(wx, mapService);
  let levels = published.levels();
  let definitions = published.definitions();
  const profile = readProfile(wx, definitions);
  const modes = trial
    ? activeModes.filter(mode => bundled.some(level => level.targets.length === mode.count))
    : activeModes;
  if (trial) profile.tutorialDone = true;
  let catalog;
  const friendsRanking = createFriendsRanking(wx, paint);
  const telemetry = createTelemetry(wx, telemetryConfig, profile.player, onCollectionChanged);
  const account = createWechatAccount(wx, telemetryConfig, paint);
  let pendingInvite;
  let serial = 0;
  let selected = profile.tutorialDone ? levels[0] : tutorial;
  let screenName = profile.tutorialDone ? 'home' : 'loading';
  let homeArtReady = false;
  let homeArtPending;
  let homeCatalogRequested = false;
  let difficultyArtReady = false;
  let openingDifficulty = false;
  let warmingDifficultyArt;
  let helpArtPending;
  let openingHelp = false;
  let prefetchedPlan;
  let lastMode;
  let accountRestoreScheduled = false;
  let round = null;
  let view = { zoom: 1, x: 0, y: 0 };
  let initializeMapView = true;
  let resizeMapView;
  let offsets = { catalog: 0 };
  let overlay = null;
  let openingArt;
  let loadingBook;
  let victoryArt;
  let gesture = null;
  let frame;
  let frameRound;
  let tutorialLastFind = 0;
  let queued = false;
  let hidden = false;
  const feedback = { sound: true, music: false, vibration: false };
  let shortVibrationAvailable = true;
  const vibrationFallbacks = new Set();
  let vibrationRequest = 0;
  const volumes = { music: 45, sound: 50 };
  let audioUnlocked = false;
  let pendingStart = 0;
  let retryData;
  let retryDefinition;
  let pausedAt = null;
  let lastRemaining = null;
  let trayShownFound = new Set();
  let trayPending = [];
  let trayMotion = null;
  let trayPreview = null;
  const packages = new Map();
  let lastSave = 0;
  let ranking;
  let rankSyncing = false;
  let rankSyncMessage = '';
  let rankingTab = 'national';
  let albumDetail;
  let finishRevealAt = null;
  let coopState = { phase: 'idle' };
  let pendingRoomShare = null;
  let sharingRoom = false;
  let guestGame;
  let lastInvite;
  let lastVisitor;
  let lastMark;
  let coopToast;
  let tapFeedback;
  const cooperation = createCoop(wx, coopConfig, onCoop);

  for (const [name, key] of Object.entries(feedbackKeys)) {
    try {
      const value = wx.getStorageSync(key);
      if (value === 'on' || value === 'off') feedback[name] = value === 'on';
    } catch (_) {}
  }
  for (const [name, key] of Object.entries(volumeKeys)) {
    try {
      const value = wx.getStorageSync(key);
      if (value === '' || value == null) continue;
      const volume = Number(value);
      if (Number.isInteger(volume) && volume >= 0 && volume <= 100) volumes[name] = volume;
    } catch (_) {}
  }
  const effects = createSoundEffects(wx, volumes.sound / 100);
  const music = createBackgroundMusic(wx, volumes.music / 100, () => loadPackage('music'));

  function playEffect(effect) {
    if (feedback.sound && !hidden) effects.play(effect);
  }

  function syncMusic() {
    music.setPlaying(feedback.music && audioUnlocked && !hidden);
  }

  function vibrate(strength, trySwitch = false) {
    if (!feedback.vibration || hidden || (!trySwitch && !shortVibrationAvailable)) return;
    const request = ++vibrationRequest;
    const enabled = () => feedback.vibration && !hidden && request === vibrationRequest;
    const failures = trySwitch ? [] : null;

    function recordFailure(label, error) {
      if (!failures) return;
      const message = error?.errMsg ?? error?.message ?? '未返回错误信息';
      const code = error?.errno ?? error?.errCode;
      failures.push(label + '：' + String(message).replace(/\s+/g, ' ').slice(0, 96)
        + (typeof code === 'number' || typeof code === 'string' ? ' (' + String(code).slice(0, 16) + ')' : ''));
    }

    function reportUnavailable(title, showDetails = false) {
      if (!enabled()) return;
      feedback.vibration = false;
      try { wx.setStorageSync(feedbackKeys.vibration, 'off'); } catch (_) {}
      paint();
      if (showDetails && typeof wx.showModal === 'function') {
        wx.showModal({ title, content: failures.join('\n'), showCancel: false });
      } else wx.showToast?.({ title, icon: 'none' });
    }

    function shortUnavailable() {
      if (!enabled()) return;
      shortVibrationAvailable = false;
      if (!trySwitch) return;
      const failed = error => {
        recordFailure('长震动', error);
        reportUnavailable(offline ? '当前设备未能触发震动' : '微信未能触发震动', true);
      };
      try {
        wx.vibrateLong({
          success: () => reportUnavailable('短震动未能触发，已测试长震动'),
          fail: failed,
        });
      } catch (error) { failed(error); }
    }

    function shortPulse(type, fallback) {
      if (!enabled()) return;
      const failed = error => {
        recordFailure(type === 'medium' ? '短震动（中档）' : '短震动（轻档）', error);
        fallback();
      };
      const options = {
        type,
        success() {
          if (!enabled()) return;
          shortVibrationAvailable = true;
          if (type === strength) vibrationFallbacks.delete(strength);
          else vibrationFallbacks.add(strength);
        },
        fail: failed,
      };
      try { wx.vibrateShort(options); } catch (error) { failed(error); }
    }

    const alternative = strength === 'light' ? 'medium' : 'light';
    if (!trySwitch && vibrationFallbacks.has(strength)) shortPulse(alternative, shortUnavailable);
    else shortPulse(strength, () => shortPulse(alternative, shortUnavailable));
  }

  const renderer = makeRenderer(ctx, () => {
    const canvas = wx.createCanvas();
    return canvas === screen ? null : canvas;
  });
  const schedule = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : callback => setTimeout(callback, 16);

  function dimensions() {
    const system = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const { windowWidth: width, windowHeight: height, pixelRatio = 1, safeArea } = system;
    let capsule;
    try { capsule = wx.getMenuButtonBoundingClientRect(); } catch (_) {}
    const safeAreaTop = safeArea?.top ?? 0;
    const safeTop = system.contentTop ?? Math.min(60, safeAreaTop);
    const hasCapsule = capsule?.height > 0;
    const headerTop = hasCapsule ? Math.max(safeTop, capsule.top) : safeTop + 5;
    const homeTop = Math.max(safeAreaTop, safeTop, hasCapsule ? capsule.top + capsule.height : 0);
    return {
      width, height, ratio: Math.min(pixelRatio, 3),
      top: headerTop, headerHeight: Math.max(34, capsule?.height || 0), homeTop,
      bottom: safeArea ? Math.max(0, Math.min(50, height - safeArea.bottom)) : 0,
    };
  }
  let size = dimensions();
  let layout = layoutFor(size);

  function resize() {
    account.hideProfileButton();
    if (screenName === 'play' && round?.status === 'playing') {
      const board = frameRound === round && (frame?.viewportBoard ?? frame?.board);
      if (board) resizeMapView = captureMapView(board, view);
      if (gesture?.scroll?.id === 'tray') snapTray();
    } else resetView();
    size = dimensions();
    layout = layoutFor(size);
    saveVolumeGesture(gesture);
    gesture = null;
    frame = null;
    screen.width = Math.round(size.width * size.ratio);
    screen.height = Math.round(size.height * size.ratio);
    ctx.scale(size.ratio, size.ratio);
    paint();
  }

  function startImage(src) {
    const cached = images.get(src);
    if (cached) return cached.promise;
    const asset = {};
    asset.promise = mapAssets.source(src).then(path => new Promise((resolve, reject) => {
      const image = wx.createImage();
      image.onload = () => {
        asset.image = image;
        if (mapAsset(src) || (offline && /^(classic-maps|reviewed-maps|offline-maps|daily)\//.test(src))) {
          const thumb = src.endsWith('/thumb.jpg');
          remoteImages.set(src, thumb);
          const keys = [...remoteImages].filter(([, isThumb]) => isThumb === thumb).map(([key]) => key);
          for (const old of keys.slice(0, Math.max(0, keys.length - (thumb ? albumThumbnailLimit : 6)))) {
            images.delete(old);
            remoteImages.delete(old);
          }
        }
        paint();
        resolve(image);
      };
      image.onerror = () => {
        mapAssets.discard(src);
        reject(new Error('无法加载素材 ' + src));
      };
      image.src = path;
    })).catch(error => {
      images.delete(src);
      throw error;
    });
    images.set(src, asset);
    return asset.promise;
  }
  function picture(src) {
    if (remoteImages.has(src)) {
      const thumb = remoteImages.get(src);
      remoteImages.delete(src);
      remoteImages.set(src, thumb);
    }
    return images.get(src)?.image;
  }

  function mapCatalog() {
    const entries = new Map(activeCatalogFor(levels, profile.clearedMaps, !trial).map(entry => [entry.id, entry]));
    const clearedArchive = [...profile.albumBoards.values()].filter(board => board.revision);
    for (const entry of published.archived()) {
      if (!entries.has(entry.id) && clearedArchive.some(board => board.scene === entry.id && board.revision === entry.revision)) {
        entries.set(entry.id, entry);
      }
    }
    return [...entries.values()];
  }

  function allMapsCleared() {
    return published.canConfirmCompletion && !playableModes().length;
  }

  function playableModes() {
    return modes.filter(mode => unclearedScenes(levels, mode.count, profile.clearedMaps).length > 0);
  }

  async function refreshPublished(force = false) {
    const confirmed = published.canConfirmCompletion;
    const changed = await published.refresh(() => [
      ...Object.values(profile.runs).map(run => run.board), ...profile.albumBoards.values(), selected?.board,
    ], force);
    if (changed) {
      levels = published.levels();
      definitions = published.definitions();
      catalog = undefined;
    }
    if (changed || confirmed !== published.canConfirmCompletion) {
      if (overlay === 'all-maps' && !allMapsCleared()) {
        if (screenName === 'home') void chooseDifficulty();
        else overlay = null;
      }
      if (overlay === 'difficulty') {
        if (allMapsCleared()) overlay = 'all-maps';
      }
      prefetchNextMap();
      paint();
    }
    return changed;
  }

  async function refreshAlbumCatalog(force = false) {
    if (force && albumCatalogRequest) await albumCatalogRequest;
    if (albumCatalogRequest) return albumCatalogRequest;
    if (force && screenName !== 'album') return false;
    albumCatalogRequest = refreshPublished(force).finally(() => {
      albumCatalogRequest = undefined;
      if (screenName === 'album') paint();
    });
    paint();
    return albumCatalogRequest;
  }

  async function pullRefreshAlbum() {
    if (offline || screenName !== 'album' || albumRefreshFeedback?.status === 'loading') return;
    const feedback = albumRefreshFeedback = { status: 'loading' };
    paint();
    const updated = await refreshAlbumCatalog(true);
    feedback.status = updated ? 'done' : 'error';
    if (screenName === 'album') paint();
    if (updated) setTimeout(() => {
      if (albumRefreshFeedback !== feedback) return;
      albumRefreshFeedback = undefined;
      if (screenName === 'album') paint();
    }, 1500);
  }

  async function chooseDifficulty() {
    if (openingArt || openingDifficulty || overlay === 'catalog-loading') return;
    const screen = screenName;
    if (!difficultyArtReady) {
      const previousOverlay = overlay;
      openingDifficulty = true;
      await prepareDifficultyArt();
      openingDifficulty = false;
      if (openingArt || screenName !== screen || overlay !== previousOverlay) return;
    }
    if (playableModes().length) {
      overlay = 'difficulty';
      paint();
      prefetchNextMap();
      void refreshPublished();
      return;
    }
    overlay = 'catalog-loading';
    paint();
    await refreshPublished(true);
    if (screenName !== screen || overlay !== 'catalog-loading') return;
    const playable = playableModes().length > 0;
    overlay = playable ? 'difficulty' : allMapsCleared() ? 'all-maps' : 'catalog-error';
    if (playable) prefetchNextMap();
    paint();
  }

  function prepareDifficultyArt() {
    return warmingDifficultyArt ??= loadUiArt('difficulty-art').then(assets => {
      difficultyArtReady = assets.every(Boolean);
      if (!difficultyArtReady) warmingDifficultyArt = undefined;
    });
  }

  function prepareHelpArt() {
    return helpArtPending ??= loadUiArt('help-art').then(assets => {
      if (assets.some(asset => !asset)) helpArtPending = undefined;
    });
  }

  async function openHelp() {
    if (openingHelp) return;
    openingHelp = true;
    await prepareHelpArt();
    openingHelp = false;
    if (hidden || screenName !== 'home' || overlay || openingArt) return;
    overlay = 'help';
    paint();
  }

  function openWithArt(id, pack, ids, label, open) {
    if (ids.every(name => picture(pack + '/' + name + '.png'))) {
      open();
      return;
    }
    const opening = { id, label, screen: screenName, overlay, round };
    openingArt = opening;
    syncClock();
    paint();
    const timer = setTimeout(() => {
      if (openingArt !== opening) return;
      opening.visible = true;
      paint();
    }, 150);
    void preloadUiArt(pack, ids).then(() => {
      clearTimeout(timer);
      if (openingArt !== opening) return;
      openingArt = null;
      if (!hidden && screenName === opening.screen && overlay === opening.overlay && round === opening.round
        && (id !== 'pause' || round?.status === 'playing')) open();
      syncClock();
      paint();
    });
  }

  function loadPackage(name) {
    if (!wx.loadSubpackage) return Promise.resolve();
    if (packages.has(name)) return packages.get(name);
    const pending = new Promise((resolve, reject) => {
      wx.loadSubpackage({ name, success: resolve, fail: reject });
    }).catch(error => {
      packages.delete(name);
      throw error;
    });
    packages.set(name, pending);
    return pending;
  }

  function remember(at = pausedAt ?? Date.now()) {
    if (!guestGame && round) {
      if (selected.tutorial) {
        if (profile.tutorialDone) delete profile.runs.tutorial;
        else profile.runs.tutorial = snapshot(selected, round, at);
      } else if (selected.board && !selected.albumReplay) profile.runs[selected.modeCount] = snapshot(selected, round, at);
    }
    lastSave = at;
    saveProfile(wx, profile);
  }

  function planMode(count, fresh = false) {
    const saved = profile.runs[count];
    const previous = fresh ? null : resumableLevel(levels, count, profile, definitions);
    if (previous) return { count, level: previous, saved };
    const board = !fresh && resumableBoard(levels, count, profile);
    if (board && typeof board.revision === 'string' && revisionHash.test(board.revision) && board.items?.length) {
      const scene = levels.find(level => level.id === board.scene);
      const level = { ...scene, ...publishedPaths(board.scene, board.revision), revision: board.revision };
      return { count, level, saved, resolve: () => restorePublishedBoard(board) };
    }
    const choice = selectScene(levels, count, [profile.player, Date.now(), ++serial].join(':'), saved?.board?.scene, profile.clearedMaps);
    if (!choice) return { count };
    const { scene, random } = choice;
    if (!scene.revision) return { count, level: buildLevel(scene, count, random) };
    let resolved;
    return { count, level: scene, resolve: async () => {
      if (resolved) return resolved;
      const definition = await loadDefinition(scene.id, scene.revision);
      return resolved ??= buildLevel(definition, count, random);
    } };
  }

  async function loadDefinition(id, revision) {
    const level = await published.definition(id, revision);
    definitions = published.definitions();
    return level;
  }

  async function restorePublishedBoard(board) {
    const level = levelFromBoard(definitions, board);
    if (level) return level;
    const definition = await loadDefinition(board.scene, board.revision);
    return levelFromBoard([definition], board);
  }

  function prefetchNextMap() {
    const canPrefetch = () => !hidden && screenName === 'home' && homeArtReady
      && (!overlay || overlay === 'difficulty') && !pendingInvite;
    if (!canPrefetch() || typeof wx.getNetworkType !== 'function' || !published.canConfirmCompletion) return;
    if (prefetchedPlan && planStillAvailable(prefetchedPlan)) return;
    prefetchedPlan = undefined;
    const available = playableModes();
    const mode = available.find(({ count }) => count === lastMode)
      ?? available.find(({ count }) => profile.runs[count]?.status === 'playing') ?? available[0];
    if (!mode) return;
    const plan = planMode(mode.count);
    if (!plan.level) return;
    if (!plan.level.revision) {
      if (overlay === 'difficulty') onWifi(() => {
        if (canPrefetch() && overlay === 'difficulty') void loadMapPackage(plan.level).catch(() => {});
      });
      return;
    }
    prefetchedPlan = plan;
    const warm = () => {
      if (prefetchedPlan !== plan || !canPrefetch()) return;
      void Promise.all([mapAssets.source(plan.level.artwork, true), mapAssets.source(plan.level.icons, true),
        plan.resolve?.()]).catch(() => {});
    };
    onWifi(warm);
  }

  function onWifi(callback) {
    try {
      wx.getNetworkType?.({ success: ({ networkType }) => { if (networkType === 'wifi') callback(); } });
    } catch (_) {}
  }

  function planStillAvailable({ count, level }) {
    return unclearedScenes(levels, count, profile.clearedMaps)
      .some(map => map.id === (level.board?.scene ?? level.id)
        && (map.revision === level.revision || level.revision === profile.runs[count]?.board?.revision));
  }

  async function openMode(count, fresh = false) {
    if (!modes.some(mode => mode.count === count)) return;
    const warm = prefetchedPlan;
    prefetchedPlan = undefined;
    const reusable = !fresh && warm?.count === count && planStillAvailable(warm);
    let plan = reusable ? warm : planMode(count, fresh);
    if (!plan.level && !published.canConfirmCompletion && overlay !== 'catalog-loading') {
      const screen = screenName;
      overlay = 'catalog-loading';
      paint();
      await refreshPublished(true);
      if (screenName !== screen || overlay !== 'catalog-loading') return;
      plan = planMode(count, fresh);
      if (!plan.level) {
        overlay = allMapsCleared() ? 'all-maps' : published.canConfirmCompletion ? 'difficulty' : 'catalog-error';
        paint();
        return;
      }
    }
    if (plan.level) {
      lastMode = count;
      void start(plan.level, plan.saved, plan.resolve);
    }
  }

  function syncClock(now = Date.now()) {
    if (guestGame) return;
    if (!round || round.status !== 'playing') {
      pausedAt = null;
      return;
    }
    const runs = !hidden && screenName === 'play' && overlay !== 'pause' && overlay !== 'inventory'
      && openingArt?.id !== 'pause';
    if (!runs && pausedAt === null) pausedAt = now;
    if (runs && pausedAt !== null) {
      const delay = now - pausedAt;
      round.started += delay;
      pausedAt = null;
    }
  }

  function coopProgress() {
    const now = round.ended ?? pausedAt ?? Date.now();
    return { status: round.status, found: [...round.found], paused: pausedAt !== null,
      mistakePasses: round.mistakePasses, lastMiss: round.lastMiss, timeLimit: round.timeLimit,
      ms: Math.max(0, Math.min(round.timeLimit * 1000, now - round.started)) };
  }

  function syncCoop(clearMarker = false, guestPulse) {
    if (!round || coopState.role !== 'host') return;
    const progress = coopProgress();
    if (guestPulse) progress.guestPulse = guestPulse;
    cooperation.sync(progress, clearMarker);
  }

  function resetTray() {
    tapFeedback = undefined;
    trayShownFound = new Set(round?.found);
    trayPending = [];
    trayMotion = null;
    trayPreview = null;
    offsets.tray = 0;
    finishRevealAt = null;
  }

  function advanceTray(at) {
    if (trayMotion && at - trayMotion.started < trayAnimationMs) return;
    trayMotion = null;
    while (trayPending.length) {
      const id = trayPending.shift();
      const before = waitingTargets(selected.targets, trayShownFound, selected.targets.length);
      trayShownFound.add(id);
      if (!frame?.trayIds.includes(id)) continue;
      trayMotion = { before, after: waitingTargets(selected.targets, trayShownFound, selected.targets.length),
        id, started: at };
      break;
    }
  }

  function leaveGuest(message) {
    if (guestGame) {
      ++pendingStart;
      ({ selected, round, pausedAt, view, offsets } = guestGame);
      initializeMapView = false;
      resizeMapView = undefined;
      resetTray();
      guestGame = undefined;
      screenName = 'home';
      overlay = null;
      gesture = null;
      syncClock();
    }
    if (message) wx.showModal?.({ title: '好友协作', content: message, showCancel: false });
    paint();
  }

  async function shareRoom() {
    const room = coopState.room;
    const activeRound = round;
    const canShare = () => coopState.phase === 'ready' && coopState.role === 'host' && coopState.room === room
      && round === activeRound && screenName === 'play' && !hidden && !overlay && round?.status === 'playing';
    if (sharingRoom || !canShare()) return;
    sharingRoom = true;
    let imageUrl;
    try {
      await loadPackage('decor');
      imageUrl = 'decor/coop-share.jpg';
    } catch (_) { /* sharing can still use the default card */ }
    sharingRoom = false;
    if (canShare()) wx.shareAppMessage?.({ title: '来这局和我一起找！', imageUrl, query: 'coop=' + room });
  }

  function requestRoomShare() {
    if (!selected.board || guestGame || coopState.role === 'guest'
      || round?.status !== 'playing' || pendingRoomShare === round) return;
    if (coopState.role === 'host' && coopState.phase === 'ready') {
      void shareRoom();
      return;
    }
    pendingRoomShare = round;
    if (coopState.phase === 'connecting' || coopState.phase === 'reconnecting') return;
    lastVisitor = undefined;
    lastMark = undefined;
    coopToast = undefined;
    cooperation.create(selected, coopProgress());
  }

  function joinInvite(query) {
    const invitation = query?.coop;
    if (typeof invitation !== 'string' || !roomPattern.test(invitation)
      || invitation === lastInvite || invitation === coopState.room) return false;
    if (!profile.tutorialDone) {
      pendingInvite = query;
      return false;
    }
    lastInvite = invitation;
    if (guestGame) leaveGuest();
    cooperation.stop();
    cooperation.join(invitation);
    return true;
  }

  function updateGuest(snapshot, live = false) {
    if (!round || round.status !== 'playing' || !snapshot) return;
    const progress = snapshot.progress;
    const now = Date.now();
    const ids = new Set(selected.targets.map(target => target.id));
    const found = new Set(progress.found.filter(id => ids.has(id)));
    const newFinds = live ? [...found].filter(id => !round.found.has(id)) : [];
    trayPending.push(...newFinds);
    round.found = found;
    if (!live) resetTray();
    round.timeLimit = compatibleTimeLimit(selected, progress.timeLimit);
    round.started = now - Math.min(round.timeLimit * 1000, progress.ms);
    const passes = progress.mistakePasses;
    round.mistakePasses = Number.isInteger(passes) ? Math.max(0, Math.min(selected.mistakePasses, passes)) : null;
    const miss = progress.lastMiss;
    if (Number.isSafeInteger(miss?.sequence) && miss.sequence > (round.lastMiss?.sequence ?? 0)
      && (miss.kind === 'protected' || miss.kind === 'penalty')) {
      round.lastMiss = miss;
      if (live) reportMiss(miss.kind);
    }
    round.status = progress.status;
    round.ended = round.status === 'playing' ? null : now;
    pausedAt = progress.paused || round.ended !== null ? now : null;
    if (newFinds.length) playEffect(round.status === 'completed' ? 'complete' : 'friend');
    const pulse = progress.guestPulse;
    if (Number.isSafeInteger(pulse?.stamp) && pulse.stamp > (guestGame.lastPulse ?? 0)) {
      guestGame.lastPulse = pulse.stamp;
      if (live && (pulse.strength === 'light' || pulse.strength === 'medium')) vibrate(pulse.strength);
    }
    if (live && round.status === 'completed' && found.size === ids.size) {
      recordClearedMap(profile, selected, round);
      remember(now);
    }
  }

  async function enterGuest(snapshot) {
    const { level: descriptor } = snapshot;
    if (descriptor.board?.items?.length === 60) {
      cooperation.stop();
      leaveGuest('专家关暂时下架，请邀请好友选择其他难度。');
      return;
    }
    let level = levelFromBoard(definitions, descriptor.board);
    if (!level && descriptor.board?.revision) {
      const room = coopState.room;
      level = await restorePublishedBoard(descriptor.board).catch(() => null);
      if (coopState.room !== room || coopState.phase !== 'ready' || guestGame) return;
    }
    if (!level || fingerprint(level) !== descriptor.fingerprint) {
      cooperation.stop();
      leaveGuest('关卡版本不同。请更新小游戏后重试。');
      return;
    }
    syncClock();
    if (round?.status === 'playing' && pausedAt === null) pausedAt = Date.now();
    remember();
    guestGame = { selected, round, pausedAt, view, offsets };
    const token = ++pendingStart;
    selected = level;
    round = null;
    resetTray();
    pausedAt = null;
    overlay = null;
    gesture = null;
    screenName = 'loading';
    prepareMapLoading(level, token);
    resetView();
    offsets = { catalog: 0 };
    paint();
    const plaqueReady = startImage(playPlaquePath).catch(() => {});
    try {
      await loadMapPackage(level);
      if (token !== pendingStart) return;
      await Promise.all([startImage(level.artwork), startImage(level.icons), plaqueReady]);
    } catch (_) {
      if (token === pendingStart) {
        cooperation.stop();
        leaveGuest('协作素材加载失败，请重试。');
      }
      return;
    }
    if (token !== pendingStart) return;
    round = createRound(level, Date.now());
    updateGuest(coopState.snapshot);
    screenName = 'play';
    paint();
    void preloadUiArt('decor', artByScreen.play);
  }

  function onCoop(state) {
    const previous = coopState;
    coopState = state;
    if (state.phase === 'idle' && previous.role) pendingRoomShare = null;
    if (state.phase === 'ended' || state.phase === 'error') {
      if (pendingRoomShare === round && pendingRoomShare && screenName === 'play' && !hidden) {
        wx.showToast?.({ title: state.message || '暂时无法邀请好友', icon: 'none' });
      }
      pendingRoomShare = null;
      if ((guestGame || previous.role === 'guest') && !(guestGame && round?.status === 'completed')) {
        leaveGuest(state.message);
      }
    } else if (state.role === 'guest' && state.snapshot) {
      if (!guestGame && state.phase === 'ready') void enterGuest(state.snapshot);
      else if (guestGame && state.phase === 'ready') updateGuest(state.snapshot, true);
      else if (round && pausedAt === null) pausedAt = Date.now();
    } else if (state.role === 'host' && state.phase === 'ready' && state.snapshot) {
      const { guestName, guestOnline, marker } = state.snapshot;
      if (guestOnline && guestName && guestName !== lastVisitor) {
        lastVisitor = guestName;
        const toast = { text: guestName + ' 来协助了', until: Date.now() + 3000 };
        coopToast = toast;
        setTimeout(() => { if (coopToast === toast) { coopToast = undefined; paint(); } }, 3000);
      }
      if (marker && marker.stamp !== lastMark) {
        lastMark = marker.stamp;
        const strength = settleTap(marker.x, marker.y, Date.now(), 'friend');
        syncCoop(true, strength ? { stamp: marker.stamp, strength } : undefined);
      }
      if (previous.phase !== 'ready') syncCoop();
      if (pendingRoomShare === round && pendingRoomShare) {
        pendingRoomShare = null;
        void shareRoom();
      }
    }
    paint();
  }

  function tutorialCoaching(now) {
    if (screenName !== 'play' || overlay || !selected.tutorial || round?.status !== 'playing') return null;
    const elapsed = now - round.started;
    const first = tutorialGuideTarget(selected, round);
    if (first) return { target: first, first: true, elapsedMs: elapsed - tutorialHandDelayMs };
    const idle = elapsed - tutorialLastFind - tutorialIdleDelayMs;
    if (idle < 0 || gesture?.onBoard) return null;
    const waiting = waitingTargets(selected.targets, round.found, selected.targets.length);
    const board = frame?.board;
    if (board) {
      const image = fitImage(board);
      const inset = { x: board.x + 12, y: board.y + 12, width: board.width - 24, height: board.height - 24 };
      const visible = waiting.find(({ hint: [x, y] }) => isInside(inset,
        { x: image.x + view.x + x * image.width * view.zoom, y: image.y + view.y + y * image.height * view.zoom }));
      if (visible) return { target: visible, first: false, elapsedMs: idle };
      resetView();
    }
    // The next authored target exists while a tutorial round is still playing.
    return { target: waiting[0], first: false, elapsedMs: idle };
  }

  function paint() {
    if (queued || hidden) return;
    queued = true;
    schedule(() => {
      queued = false;
      if (hidden) return;
      const at = Date.now();
      const now = pausedAt ?? at;
      lastRemaining = screenName === 'play' && round ? remaining(round, now) : null;
      if (!guestGame && round?.status === 'playing' && lastRemaining === 0) {
        round.status = 'timeout';
        round.ended = now;
        screenName = 'result';
        overlay = null;
        remember(now);
      }
      if (screenName === 'play') {
        advanceTray(at);
        if (selected.tutorial && round?.status === 'completed' && !trayMotion) { home(); return; }
      }
      let finishProgress = null;
      const finishing = screenName === 'play' && !selected.tutorial && round?.status === 'completed';
      if (finishing) {
        const elapsed = at - (finishRevealAt ?? round.ended);
        if (elapsed >= finishTransitionMs * .19 && victoryArt === undefined) {
          victoryArt = Boolean(picture('decor/victory-title.png'));
        }
        overlay = null;
        gesture = null;
        if (elapsed >= finishTransitionMs) screenName = 'result';
        else if (elapsed >= 0) finishProgress = elapsed / finishTransitionMs;
      }
      if (openingArt && (screenName !== openingArt.screen || overlay !== openingArt.overlay || round !== openingArt.round)) {
        openingArt = undefined;
      }
      const tutorialGuide = tutorialCoaching(now);
      const hand = tutorialGuide?.elapsedMs >= 0 ? picture(tutorialHandPath) : null;
      if (tutorialGuide) tutorialGuide.hand = hand;
      ctx.save();
      ctx.fillStyle = '#efe1c1';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.translate(layout.x, 0);
      ctx.scale(layout.scale, layout.scale);
      ctx.beginPath(); ctx.rect(0, 0, layout.width, layout.height); ctx.clip();
      frame = renderer({
        ...layout, screenName: screenName === 'home' && !homeArtReady ? 'home-loading' : screenName,
        levels, definitions, homeArtwork, selected, round, view, initializeMapView, resizeMapView, offsets, overlay,
        picture, now, feedback, volumes, offline, displayDensity: Math.min(3, size.ratio * layout.scale),
        accountStatus: account.status, accountProfile: account.profile, accountAvatar: account.avatar,
        accountProfileAvailable: account.profileAvailable,
        requestThumbnails: setAlbumThumbnails, albumCatalogLoading: Boolean(albumCatalogRequest), albumPreview,
        albumPull: gesture?.albumPull ?? 0, albumPullReady: gesture?.albumPull >= albumPullDistance,
        albumRefreshStatus: albumRefreshFeedback?.status,
        modes, catalog: screenName === 'album' ? (catalog ??= mapCatalog()) : undefined,
        profile, ranking, rankingTab, albumDetail, tutorialGuide, tapFeedback, finishProgress, openingArt, loadingBook, victoryArt,
        catalogConfirmed: published.canConfirmCompletion,
        completedMapPool: !trial && screenName === 'result' && round?.status === 'completed' && allMapsCleared(),
        completedTrialSearch: trial && screenName === 'result' && round?.status === 'completed'
          && allMapsCleared() ? trial.searchName : undefined,
        friendRankStatus: friendsRanking.status, rankSyncing,
        rankSyncMessage: telemetry.pending ? '有成绩待上传' : rankSyncMessage || (telemetry.rejected ? '部分局次未通过核验' : ''),
        drawFriends: (list, own, rowHeight) => friendsRanking.draw(ctx, list, own, rowHeight, Math.min(3, size.ratio * layout.scale)),
        skillHelp: gesture?.moved ? null : gesture?.longPressed ?? null,
        trayFound: trayShownFound, trayPreview,
        trayMotion: trayMotion && { ...trayMotion, progress: (at - trayMotion.started) / trayAnimationMs },
        coop: coopState, coopToast: coopToast?.until > Date.now() ? coopToast.text : '', guest: Boolean(guestGame),
      });
      ctx.restore();
      frameRound = round;
      if (screenName === 'play' && (frame.board || frame.viewportBoard)) {
        view = frame.initialMapView ?? view;
        initializeMapView = false;
        resizeMapView = undefined;
      }
      frame.viewport = { x: layout.x, scale: layout.scale };
      const button = frame.accountButton;
      account.showProfileButton(button && { left: layout.x + button.x * layout.scale, top: button.y * layout.scale,
        width: button.width * layout.scale, height: button.height * layout.scale });
      if (!homeCatalogRequested && screenName === 'home' && homeArtReady) {
        homeCatalogRequested = true;
        setTimeout(() => {
          if (screenName !== 'home' || hidden) return;
          prefetchNextMap();
          void refreshPublished();
        }, 0);
      }
      if (!accountRestoreScheduled && (screenName === 'play' || (screenName === 'home' && homeArtReady))) {
        accountRestoreScheduled = true;
        setTimeout(() => account.restore(), 0);
      }
      syncCoop();
      if (hand || (screenName === 'play' && (finishing || trayMotion))) paint();
    });
  }

  function resetView() {
    view = { zoom: 1, x: 0, y: 0 };
    initializeMapView = true;
    resizeMapView = undefined;
  }

  function loadMapPackage(level) {
    const packs = [];
    if (level.layered) packs.push(loadPackage('daily'));
    if (level.packageName && (!level.layered || level.packageName !== 'daily')) packs.push(loadPackage(level.packageName));
    return Promise.all(packs);
  }

  function loadThumbnail(src) {
    const pack = src.split('/', 1)[0];
    const ready = pack === 'reviewed-maps' || pack === 'album-thumbs' ? loadPackage(pack) : Promise.resolve();
    return ready.then(() => startImage(src));
  }

  function prepareMapLoading(level, token) {
    victoryArt = undefined;
    loadingBook = picture('decor/load-book.png');
    if (level.tutorial) return;
    if (level.thumb && !images.has(level.thumb) && !albumPreview(level.thumb)) setTimeout(() => {
      if (pendingStart !== token || screenName !== 'loading' || picture(level.artwork) || albumPreview(level.thumb)) return;
      const pack = level.thumb.split('/', 1)[0];
      if (!offline && !mapAsset(level.thumb) && !packages.has(pack)) return;
      void loadThumbnail(level.thumb).catch(() => {});
    }, mapAsset(level.thumb) && !mapAssets.hasCached(level.thumb) ? 1000 : 120);
  }

  async function openAlbumMap(id) {
    if (!profile.clearedMaps.has(id)) return;
    const board = profile.albumBoards.get(id);
    const header = [...levels, ...published.archived()].find(item => item.id === id && item.revision);
    const remote = header && (board?.revision ? {
      ...header, ...publishedPaths(id, board.revision), revision: board.revision,
    } : header);
    let stored = albumMap(definitions, profile, id);
    const hydrate = remote && !levelFromBoard(definitions, board)
      && (board?.revision || stored?.level?.revision !== remote.revision);
    if (hydrate) stored = { level: remote, found: new Set() };
    if (!stored) return;
    const detail = { ...stored, id, status: 'loading' };
    function ready() {
      const { level } = detail;
      detail.status = 'ready';
      detail.canReplay = !offline && Boolean(level.board) && modes.some(mode => mode.count === level.modeCount)
        && unclearedScenes(levels, level.modeCount).some(scene => scene.id === id && scene.revision === level.revision);
    }
    albumDetail = detail;
    screenName = 'album-detail';
    resetView();
    paint();
    const { level } = detail;
    if (!hydrate && picture(level.artwork) && (!level.layered || !detail.found.size || picture(level.icons))) {
      ready();
      paint();
      return;
    }
    if (level.thumb && !picture(level.artwork) && !images.has(level.thumb)) void loadThumbnail(level.thumb).catch(() => {});
    try {
      await loadMapPackage(level);
      if (albumDetail !== detail || screenName !== 'album-detail') return;
      const art = [startImage(level.artwork)];
      if (level.layered && detail.found.size) art.push(startImage(level.icons));
      if (hydrate) art.push(loadDefinition(id, remote.revision).then(definition => {
        const loaded = albumMap([definition], profile, id);
        if (!loaded) throw new Error('无法还原地图');
        Object.assign(detail, loaded);
      }));
      await Promise.all(art);
      ready();
    } catch (_) { detail.status = 'error'; }
    if (albumDetail === detail && screenName === 'album-detail') paint();
  }

  function home() {
    if (!profile.tutorialDone) return;
    if (guestGame) {
      cooperation.stop();
      leaveGuest();
      return;
    }
    cooperation.stop();
    coopToast = undefined;
    ++pendingStart;
    openingArt = undefined;
    prefetchedPlan = undefined;
    screenName = 'home';
    loadHomeArt();
    overlay = null;
    gesture = null;
    syncClock();
    remember();
    paint();
    prefetchNextMap();
    if (pendingInvite) {
      const invite = pendingInvite;
      pendingInvite = undefined;
      joinInvite(invite);
    }
  }

  async function start(level, saved, resolveDefinition) {
    if (!level) return;
    cooperation.stop();
    coopToast = undefined;
    const token = ++pendingStart;
    retryData = saved;
    retryDefinition = resolveDefinition;
    selected = level;
    round = null;
    resetTray();
    pausedAt = null;
    overlay = null;
    screenName = 'loading';
    prepareMapLoading(level, token);
    gesture = null;
    resetView();
    offsets = { catalog: 0 };
    paint();
    const titleReady = level.tutorial ? loadUiArt('tutorial') : startImage(playPlaquePath).catch(() => {});
    try {
      await loadMapPackage(level);
      if (token !== pendingStart) return;
      const [, , , definition] = await Promise.all([
        startImage(level.artwork), startImage(level.icons), titleReady, resolveDefinition ? resolveDefinition() : level,
      ]);
      if (token !== pendingStart) return;
      if (!definition) throw new Error('无法还原地图');
      selected = level = definition;
    } catch (_) {
      if (token !== pendingStart) return;
      screenName = 'load-error';
      paint();
      return;
    }
    if (token !== pendingStart) return;
    const now = Date.now();
    round = restoreRound(level, saved, now);
    telemetry.start(level, round, saved, now);
    tutorialLastFind = now - round.started;
    resetTray();
    if (level.tutorial && round.status === 'completed') {
      profile.tutorialDone = true;
      home();
      return;
    }
    screenName = round.status === 'playing' ? 'play' : 'result';
    if (round.status === 'completed') victoryArt = Boolean(picture('decor/victory-title.png'));
    syncClock();
    if (level.tutorial) lastSave = now;
    else remember(now);
    paint();
    if (level.tutorial) void startImage(tutorialHandPath).catch(() => {});
    else void preloadUiArt('decor', artByScreen.play);
  }

  function zoomTo(next, point, nextPoint) {
    if (!frame?.board) return;
    const board = frame.board;
    const image = fitImage(board);
    const zoom = clampZoom(board, next);
    const px = (point.x - image.x - view.x) / (image.width * view.zoom);
    const py = (point.y - image.y - view.y) / (image.height * view.zoom);
    view = clampView({
      zoom, x: nextPoint.x - image.x - px * image.width * zoom, y: nextPoint.y - image.y - py * image.height * zoom,
    }, board);
    paint();
  }

  function showHint() {
    const now = Date.now();
    if (guestGame || selected.tutorial || round?.status !== 'playing' || remaining(round, now) === 0
      || round.hints === 0) return;
    const target = selected.targets.find(item => !round.found.has(item.id));
    if (!target) return;
    round.hints--;
    const board = frame.board;
    const image = fitImage(board);
    const point = { x: image.x + view.x + target.hint[0] * image.width * view.zoom,
      y: image.y + view.y + target.hint[1] * image.height * view.zoom };
    if (!isInside(board, point)) {
      view = clampView({ ...view, x: view.x + board.x + board.width / 2 - point.x,
        y: view.y + board.y + board.height / 2 - point.y }, board);
    }
    countTarget(target, now, 'hint');
  }

  function find(point) {
    if (overlay || !frame?.displayed || !round || round.status !== 'playing') return;
    const { x: left, y: top, width, height } = frame.board;
    if (!isInside({ x: left + 3, y: top + 3, width: width - 6, height: height - 6 }, point)) return;
    const now = Date.now();
    if (remaining(round, now) === 0) { paint(); return; }
    const image = frame.displayed;
    const x = (point.x - image.x) / image.width;
    const y = (point.y - image.y) / image.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    const size = { width: image.width * frame.viewport.scale, height: image.height * frame.viewport.scale };
    if (guestGame) {
      const hit = resolveTargetTap(x, y, selected.targets, round.found, selected.inactiveTargets, size);
      if (hit.kind === 'hit' || hit.kind === 'miss') {
        if (hit.snapped) cooperation.mark(...hit.target.hint);
        else cooperation.mark(x, y);
      } else if (hit.kind === 'inactive') showTapFeedback('不在本局清单');
      return;
    }
    settleTap(x, y, now, undefined, size);
  }

  function settleTap(x, y, now, effect, size) {
    if (!round || round.status !== 'playing' || pausedAt !== null || hidden || screenName !== 'play' || remaining(round, now) === 0) return;
    const guide = tutorialGuideTarget(selected, round);
    const hit = resolveTargetTap(x, y, guide ? [guide] : selected.targets, round.found, selected.inactiveTargets, size);
    if (hit.kind === 'hit') return countTarget(hit.target, now, effect);
    if (hit.kind === 'inactive') showTapFeedback('不在本局清单');
    if (hit.kind !== 'miss' || selected.tutorial) return;
    const miss = applyMiss(round, now);
    if (!miss) return;
    round.lastMiss = { sequence: (round.lastMiss?.sequence ?? 0) + 1, kind: miss };
    reportMiss(miss);
    if (miss === 'penalty' && effect !== 'friend') vibrate('medium');
    remember(now);
    paint();
    if (miss === 'penalty') return 'medium';
  }

  function reportMiss(kind) {
    const penalty = kind === 'penalty';
    playEffect(penalty ? 'mistake' : 'hint');
    showTapFeedback(penalty ? '点错 −' + missPenaltySeconds + ' 秒' : '已抵挡这次扣时', penalty);
  }

  function showTapFeedback(text, penalty = false) {
    const message = { text, penalty };
    tapFeedback = message;
    setTimeout(() => {
      if (tapFeedback !== message) return;
      tapFeedback = undefined;
      paint();
    }, 1300);
  }

  function countTarget(target, now, effect = 'find') {
    round.found.add(target.id);
    tapFeedback = undefined;
    if (selected.tutorial) tutorialLastFind = now - round.started;
    trayPending.push(target.id);
    const complete = round.found.size === selected.targets.length;
    const strength = complete ? 'medium' : 'light';
    playEffect(complete ? 'complete' : effect);
    if (effect === 'find') vibrate(strength);
    if (complete) {
      round.status = 'completed';
      round.ended = now;
      if (effect === 'hint') finishRevealAt = now + lastHintHoldMs;
      if (selected.tutorial) profile.tutorialDone = true;
      else {
        if (!selected.albumReplay) recordClearedMap(profile, selected, round);
        telemetry.complete(selected, round);
      }
    }
    remember(now);
    paint();
    return strength;
  }

  function toggleFeedback(name) {
    const enabled = !feedback[name];
    feedback[name] = enabled;
    try { wx.setStorageSync(feedbackKeys[name], enabled ? 'on' : 'off'); } catch (_) {}
    if (name === 'music') syncMusic();
    if (name === 'vibration') {
      vibrationRequest++;
      if (enabled) vibrate('medium', true);
    }
    if (name === 'sound') {
      if (enabled) playEffect('click');
      else effects.stop();
    }
    paint();
  }

  function adjustVolume(slider, x) {
    const value = Math.max(0, Math.min(100, Math.round((x - slider.start) / slider.span * 100)));
    const id = slider.id;
    if (volumes[id] === value) return;
    volumes[id] = value;
    const audio = id === 'music' ? music : effects;
    audio.setVolume(value / 100);
    paint();
  }

  function saveVolumeGesture(current) {
    if (!current?.slider) return false;
    const id = current.slider.id;
    if (volumes[id] === current.initialVolume) return false;
    try { wx.setStorageSync(volumeKeys[id], volumes[id]); } catch (_) {}
    return true;
  }

  function refreshRanking() {
    const request = ranking?.rows ? { ...ranking, error: false } : { loading: true };
    ranking = request;
    return collectionRanking(wx, coopConfig.url, profile, telemetryConfig).then(result => {
      if (ranking !== request) return;
      ranking = !result.rows && request.rows ? { ...request, error: result.error } : result;
      if (result.profile) friendsRanking.update(result.profile);
      if (screenName === 'ranking') paint();
    });
  }

  async function syncRanking() {
    if (rankSyncing || ranking?.loading) return;
    rankSyncing = true;
    paint();
    try {
      rankSyncMessage = await telemetry.reconcile(profile);
      await refreshRanking();
    } catch (_) {
      rankSyncMessage = '同步失败，请稍后重试';
    } finally {
      rankSyncing = false;
      if (screenName === 'ranking') paint();
    }
  }

  function onCollectionChanged(owner) {
    rankSyncMessage = '';
    friendsRanking.update(owner);
    if (screenName === 'ranking' && (ranking?.profile?.count !== owner.count || ranking?.profile?.tag !== owner.tag)) {
      refreshRanking();
      paint();
    }
  }

  function action(id) {
    if (openingArt) {
      if (id === 'cancel-opening') {
        openingArt = null;
        syncClock();
        paint();
      }
      return;
    }
    if (id !== 'sound' && id !== 'music' && id !== 'vibration' && id !== 'hint') playEffect(id === 'start' ? 'open' : 'click');
    if (id.startsWith('tray:')) {
      const target = id.slice(5);
      trayPreview = target === trayPreview || round?.found.has(target) ? null : target;
      paint();
      return;
    }
    trayPreview = null;
    if (id === 'dismiss-tray-preview') { paint(); return; }
    if (id === 'home') {
      friendsRanking.close();
      home();
    } else if (id === 'start') {
      if (!profile.tutorialDone) return;
      void chooseDifficulty();
    } else if (id === 'retry') {
      if (screenName === 'load-error') void start(selected, retryData, retryDefinition);
      else if (selected.board) {
        const count = selected.modeCount;
        if (guestGame) {
          cooperation.stop();
          leaveGuest();
        }
        openMode(count, true);
      }
    } else if (id.startsWith('mode:')) {
      if (profile.tutorialDone) openMode(Number(id.slice(5)));
    } else if (id === 'album') {
      loadAlbumAtlas();
      openWithArt(id, 'decor', artByScreen.album, '正在打开图鉴…', () => {
        screenName = 'album';
        overlay = null;
        offsets.album = 0;
        if (albumRefreshFeedback?.status !== 'loading') albumRefreshFeedback = undefined;
        scheduleAlbumThumbnails();
        paint();
      });
      if (openingArt?.id === 'album') setAlbumThumbnails((catalog ??= mapCatalog()).slice(0, 3).map(entry => entry.thumb));
      void refreshAlbumCatalog();
    } else if (id === 'album-refresh' && screenName === 'album') {
      void pullRefreshAlbum();
    } else if (id.startsWith('album-map:') && screenName === 'album') {
      void openAlbumMap(id.slice('album-map:'.length));
    } else if (id === 'album-back' && screenName === 'album-detail') {
      albumDetail = undefined;
      screenName = 'album';
      scheduleAlbumThumbnails();
      paint();
    } else if (id === 'album-retry' && albumDetail) {
      void openAlbumMap(albumDetail.id);
    } else if (id === 'album-replay' && screenName === 'album-detail' && albumDetail?.canReplay) {
      const level = albumDetail.level;
      albumDetail = undefined;
      void start({ ...level, albumReplay: true });
    } else if (id === 'ranking') {
      if (offline) return;
      rankSyncMessage = '';
      telemetry.flush();
      refreshRanking();
      openWithArt(id, 'ranking-art', Object.keys(uiPacks['ranking-art']), '正在打开排行榜…', () => {
        screenName = 'ranking';
        rankingTab = 'national';
        offsets.ranking = 0;
        paint();
      });
    } else if (screenName === 'ranking' && id === 'ranking-sync') {
      void syncRanking();
    } else if (screenName === 'ranking' && (id === 'ranking-friends' || id === 'ranking-national')) {
      if (id === 'ranking-friends' && friendsRanking.status === 'loading') return;
      rankingTab = id === 'ranking-friends' ? 'friends' : 'national';
      offsets.ranking = 0;
      if (rankingTab === 'friends') friendsRanking.open();
      else {
        friendsRanking.close();
        if (!rankSyncing) refreshRanking();
      }
      paint();
    } else if (id === 'friend') {
      requestRoomShare();
    } else if (id === 'coop-leave') {
      cooperation.stop();
      if (guestGame) leaveGuest();
      else { coopToast = undefined; paint(); }
    } else if (id === 'help') {
      void openHelp();
    } else if (id === 'settings' || id === 'pause' || id === 'inventory') {
      openWithArt(id, 'decor', artByScreen[id], '正在打开…', () => {
        if (id !== 'settings' && round?.status !== 'playing') return;
        overlay = id;
        offsets.catalog = 0;
        syncClock();
        paint();
      });
    } else if (id === 'close-overlay' || id === 'dismiss-help' || id === 'view-reset') {
      if (overlay === 'settings') account.hideProfileButton();
      if (id === 'view-reset' && frame?.board) {
        const board = frame.board;
        view = clampView({ zoom: minimumZoom(board), x: 0, y: 0 }, board);
      }
      overlay = null;
      syncClock();
      paint();
    } else if (feedbackKeys[id]) {
      toggleFeedback(id);
    } else if (id === 'hint') {
      showHint();
    } else if (id === 'wechat-login' && overlay === 'settings') {
      account.signIn();
    } else if (id === 'clear-account-profile' && overlay === 'settings') {
      account.clearProfile();
    }
  }

  // Touch coordinates arrive in logical screen pixels. A drag/pinch never counts as a hit.
  const touchPoint = touch => ({ x: ((touch.clientX ?? touch.pageX) - layout.x) / layout.scale,
    y: (touch.clientY ?? touch.pageY) / layout.scale });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  wx.onTouchStart(event => {
    if (screenName === 'play' && round?.status === 'completed') return;
    const points = event.touches.map(touchPoint);
    if (!points.length) return;
    if (!audioUnlocked) { audioUnlocked = true; syncMusic(); }
    if (gesture) {
      if (points.length > 1) {
        gesture.moved = true;
        if (gesture.scroll?.id === 'album') {
          gesture.albumPull = 0;
          gesture.albumMultiTouch = true;
          paint();
        }
        if (gesture.longPressed) paint();
        if (points.length === 2 && gesture.onBoard) {
          gesture.pinch = Math.max(1, distance(...points));
          gesture.anchor = midpoint(...points);
        }
      }
      return;
    }
    const at = points.length === 2 ? midpoint(...points) : points[0];
    const onBoard = !overlay && (screenName === 'play' || screenName === 'album-detail') && isInside(frame?.board, at)
      && !frame.buttons.some(button => isInside(button, at));
    if (points.length > 1) {
      if (points.length === 2 && onBoard) {
        gesture = { onBoard, at, moved: true, pinch: Math.max(1, distance(...points)), anchor: at };
        if (trayPreview) { trayPreview = null; paint(); }
      }
      return;
    }
    const slider = frame?.sliders?.find(item => isInside(item, at));
    if (slider) {
      gesture = { slider, initialVolume: volumes[slider.id] };
      adjustVolume(slider, at.x);
      return;
    }
    const scroll = frame?.scrollAreas.find(area => isInside(area, at));
    if (onBoard && trayPreview) { trayPreview = null; paint(); }
    const began = gesture = {
      at, started: Date.now(), origin: { ...view }, scroll,
      scrollOrigin: scroll ? Math.min(scroll.maxOffset, (offsets[scroll.id] ?? 0) * (scroll.step ?? 1)) : 0, onBoard,
      moved: false,
    };
    const skill = !overlay && screenName === 'play' && frame?.skills?.find(item => isInside(item, at));
    if (skill) setTimeout(() => {
      if (gesture !== began || began.moved || overlay || screenName !== 'play' || round?.status !== 'playing') return;
      began.longPressed = skill.id;
      trayPreview = null;
      paint();
    }, skillHoldMs);
  });
  wx.onTouchMove(event => {
    if (!gesture || !event.touches.length) return;
    const points = event.touches.map(touchPoint);
    if (gesture.longPressed) {
      if (!gesture.moved && distance(points[0], gesture.at) > tapSlop) {
        gesture.moved = true;
        paint();
      }
      return;
    }
    if (gesture.slider) {
      if (points.length > 1) gesture.moved = true;
      else if (!gesture.moved) adjustVolume(gesture.slider, points[0].x);
      return;
    }
    if (points.length >= 2) {
      gesture.moved = true;
      if (!gesture.pinch || !gesture.onBoard || !frame?.board) return;
      const current = Math.max(1, distance(points[0], points[1]));
      const nextAnchor = midpoint(points[0], points[1]);
      zoomTo(view.zoom * current / gesture.pinch, gesture.anchor, nextAnchor);
      gesture.pinch = current;
      gesture.anchor = nextAnchor;
      return;
    }
    if (gesture.pinch) return;
    const point = points[0];
    if (distance(point, gesture.at) > tapSlop) gesture.moved = true;
    if (gesture.onBoard && gesture.moved && frame?.board) {
      view = clampView({
        ...view, x: gesture.origin.x + point.x - gesture.at.x, y: gesture.origin.y + point.y - gesture.at.y,
      }, frame.board);
      paint();
    }
    if (gesture.scroll?.id === 'friends-ranking' && gesture.moved) {
      friendsRanking.scroll((gesture.scrollY ?? gesture.at.y) - point.y);
      gesture.scrollY = point.y;
      paint();
    } else if (gesture.scroll && gesture.moved) {
      const { id, axis, maxOffset, step = 1 } = frame?.scrollAreas.find(area => area.id === gesture.scroll.id) ?? gesture.scroll;
      if (id === 'tray') trayPreview = null;
      if (id === 'album' && !offline && gesture.scrollOrigin === 0 && !gesture.albumMultiTouch) {
        const pull = point.y - gesture.at.y;
        gesture.albumPull = pull > Math.abs(point.x - gesture.at.x) ? pull : 0;
      }
      offsets[id] = Math.max(0, Math.min(maxOffset, gesture.scrollOrigin - point[axis] + gesture.at[axis])) / step;
      paint();
    }
  });

  function snapTray() {
    const area = frame?.scrollAreas.find(item => item.id === 'tray');
    offsets.tray = area ? Math.min(area.maxOffset / area.step, Math.round(offsets.tray ?? 0)) : 0;
    paint();
  }

  wx.onTouchEnd(event => {
    if (!gesture) return;
    if (gesture.longPressed) {
      gesture = null;
      paint();
      return;
    }
    if (event.touches.length) {
      gesture.moved = true;
      if (gesture.pinch && event.touches.length === 1) {
        gesture.at = touchPoint(event.touches[0]);
        gesture.origin = { ...view };
        gesture.pinch = null;
      }
      return;
    }
    const began = gesture;
    gesture = null;
    if (began.slider) {
      if (!began.moved && event.changedTouches.length) adjustVolume(began.slider, touchPoint(event.changedTouches[0]).x);
      if (saveVolumeGesture(began) && began.slider.id === 'sound') playEffect('click');
      return;
    }
    if (began.moved && began.scroll?.id === 'tray') { snapTray(); return; }
    if (began.moved && began.scroll?.id === 'album') {
      if (began.albumPull >= albumPullDistance) void pullRefreshAlbum();
      scheduleAlbumThumbnails();
      paint();
      return;
    }
    if (began.moved || !event.changedTouches.length) return;
    const point = touchPoint(event.changedTouches[0]);
    const button = frame?.buttons.find(item => isInside(item, point) && isInside(item, began.at));
    if (button?.id === 'map-overview') {
      const board = frame.board;
      view = centerMapView(board, Math.max(view.zoom, board.overviewZoom),
        (point.x - button.x) / button.width, (point.y - button.y) / button.height);
      paint();
    } else if (button) action(button.id);
    else if (began.onBoard && screenName === 'play' && Date.now() - began.started <= tapLimitMs
      && distance(began.at, point) <= tapSlop) find(began.at);
  });
  wx.onTouchCancel(() => {
    saveVolumeGesture(gesture);
    if (gesture?.longPressed) paint();
    if (gesture?.scroll?.id === 'tray') snapTray();
    if (gesture?.scroll?.id === 'album') { scheduleAlbumThumbnails(); paint(); }
    gesture = null;
  });
  wx.onWindowResize?.(resize);
  wx.onHide?.(() => {
    hidden = true;
    openingArt = undefined;
    account.hideProfileButton();
    if (friendsRanking.status === 'ready') friendsRanking.close();
    pendingRoomShare = null;
    effects.stop();
    syncMusic();
    saveVolumeGesture(gesture);
    gesture = null;
    syncClock();
    remember();
    syncCoop();
  });
  wx.onShow?.(options => {
    telemetry.flush();
    hidden = false;
    if (screenName === 'album') {
      void refreshAlbumCatalog();
      scheduleAlbumThumbnails();
    } else if (homeArtReady && screenName === 'home') void refreshPublished();
    syncMusic();
    if (joinInvite(options?.query)) { friendsRanking.close(); return; }
    if (screenName === 'ranking' && rankingTab === 'friends' && friendsRanking.status === 'idle') friendsRanking.open(true);
    syncClock();
    paint();
  });

  resize();
  telemetry.flush();
  function loadUiArt(pack, ids = Object.keys(uiPacks[pack])) {
    return Promise.all(ids.map(id => startImage(pack + '/' + id + '.png').catch(() => {})));
  }

  function preloadUiArt(pack, ids) {
    return loadPackage(pack).then(() => loadUiArt(pack, ids)).catch(() => {});
  }

  function loadHomeArt() {
    const loadHomeThumb = () => loadThumbnail(homeArtwork.thumb).catch(() => {});
    const loadFallback = () => homeArtwork.artwork
      ? startImage(homeArtwork.artwork).catch(loadHomeThumb) : loadHomeThumb();
    homeArtPending ??= Promise.all([loadUiArt('home-art'),
      startImage(homeArtwork.design).catch(loadFallback),
    ]).then(() => {
      homeArtReady = true;
      paint();
      void prepareHelpArt();
      void prepareDifficultyArt();
      onWifi(() => {
        const idleHome = () => !hidden && screenName === 'home' && !overlay && !openingArt;
        setTimeout(() => {
          if (idleHome()) void preloadUiArt('decor', ['album-title', 'load-book', 'gold-plaque']);
        }, 500);
        setTimeout(() => { if (idleHome()) loadAlbumAtlas(); }, 1800);
        if (!offline) setTimeout(() => { if (idleHome()) void preloadUiArt('ranking-art'); }, 1500);
      });
    });
  }

  function loadAlbumAtlas() {
    if (offline || albumAtlasLoading) return;
    albumAtlas ??= require('../assets/album-atlas');
    if (albumAtlas.sheets.every(src => images.get(src)?.image)) return;
    albumAtlasFallbackAt = Date.now() + 1100;
    albumAtlasLoading = loadPackage('album-previews')
      .then(() => Promise.allSettled(albumAtlas.sheets.map(src => startImage(src))))
      .catch(() => {})
      .finally(() => {
        albumAtlasFallbackAt = 0;
        albumAtlasLoading = undefined;
        if (screenName === 'album' || openingArt?.id === 'album') {
          scheduleAlbumThumbnails();
          paint();
        }
      });
  }

  function atlasTile(src) {
    if (!albumAtlas) return;
    if (albumTiles.has(src)) return albumTiles.get(src);
    const asset = mapAsset(src);
    const entry = asset?.name === 'thumb.jpg' && albumAtlas.entries[asset.id];
    let tile;
    if (entry && entry[0] === asset.revision) {
      const { columns, pageSize, tile: size, padding } = albumAtlas;
      const position = entry[1] % pageSize;
      const stride = size + 2 * padding;
      tile = {
        path: albumAtlas.sheets[Math.floor(entry[1] / pageSize)],
        x: position % columns * stride + padding,
        y: Math.floor(position / columns) * stride + padding,
        width: size, height: size,
      };
    }
    albumTiles.set(src, tile);
    return tile;
  }

  function albumPreview(src) {
    const tile = atlasTile(src);
    if (!tile) return;
    const image = picture(tile.path);
    return image && { image, tile };
  }

  function setAlbumThumbnails(paths) {
    if (paths.length === albumThumbnailPaths.length && paths.every((src, index) => src === albumThumbnailPaths[index])) return;
    albumThumbnailPaths = paths;
    albumThumbnailLimit = Math.max(26, paths.length);
    scheduleAlbumThumbnails();
  }

  function scheduleAlbumThumbnails(delay = 45) {
    clearTimeout(albumThumbnailTimer);
    albumThumbnailTimer = setTimeout(loadAlbumThumbnails, delay);
  }

  function loadAlbumThumbnails() {
    if (hidden || (screenName !== 'album' && openingArt?.id !== 'album')
      || (gesture?.scroll?.id === 'album' && gesture.moved) || loadingThumbnails.size) return;
    const now = Date.now();
    let nextRetry = Infinity;
    const ready = [];
    for (const src of albumThumbnailPaths) {
      if (!src || images.has(src)) continue;
      const tile = atlasTile(src);
      if (tile && images.get(tile.path)?.image) continue;
      if (tile && now < albumAtlasFallbackAt) {
        nextRetry = Math.min(nextRetry, albumAtlasFallbackAt);
        continue;
      }
      const failure = failedThumbnails.get(src);
      if (failure?.at > now) {
        nextRetry = Math.min(nextRetry, failure.at);
        continue;
      }
      ready.push(src);
      if (ready.length >= 4) break;
    }
    if (!ready.length && Number.isFinite(nextRetry)) scheduleAlbumThumbnails(nextRetry - now);
    mapAssets.prepareThumbnails(ready);
    for (const src of ready) {
      loadingThumbnails.add(src);
      void loadThumbnail(src).then(() => {
        failedThumbnails.delete(src);
      }).catch(() => {
        const failure = failedThumbnails.get(src);
        const delay = Math.min(12000, (failure?.delay ?? 750) * 2);
        failedThumbnails.set(src, { delay, at: Date.now() + delay });
      }).finally(() => {
        loadingThumbnails.delete(src);
        if (!loadingThumbnails.size) scheduleAlbumThumbnails();
      });
    }
  }
  joinInvite(wx.getLaunchOptionsSync?.()?.query);
  if (profile.tutorialDone) loadHomeArt();
  else void start(tutorial, profile.runs.tutorial);
  setInterval(() => {
    if (!guestGame && !hidden && pausedAt === null && round?.status === 'playing'
      && Date.now() - lastSave >= 5000) remember();
    if (!hidden && pausedAt === null && screenName === 'play' && round?.status === 'playing'
      && remaining(round, Date.now()) !== lastRemaining) paint();
    if (!hidden && !overlay && screenName === 'play' && selected.tutorial && round?.status === 'playing'
      && !gesture?.onBoard && Date.now() - round.started >= (tutorialGuideTarget(selected, round)
        ? tutorialHandDelayMs : tutorialLastFind + tutorialIdleDelayMs)) paint();
  }, 180);
}

module.exports = { launch };

