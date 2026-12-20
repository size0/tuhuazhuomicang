const paths = ['/game', '/src/runtime', '/src/draw', '/src/draw-ranking', '/src/logic', '/src/daily', '/assets/levels', '/assets/reviewed-levels',
  '/assets/ui-packs', '/assets/ui-home-art', '/assets/ui-elements', '/assets/ui-difficulty-art', '/assets/ui-help-art', '/assets/ui-ranking-art',
  '/assets/daily-layout', '/assets/tutorial-classroom', '/assets/album-atlas', '/src/published-map-format', '/src/published-maps',
  '/src/coop', '/src/coop-config', '/src/rounds', '/src/ranking', '/src/ranking-friends', '/src/sound-effects', '/src/telemetry', '/src/telemetry-config', '/src/account', '/src/game-transport'];
const base = new URL('../', import.meta.url);
const sources = Object.fromEntries(await Promise.all(paths.map(async path => {
  const response = await fetch(new URL('.' + path + '.js', base));
  if (!response.ok) throw new Error('无法读取小游戏模块 ' + path);
  return [path, await response.text()];
})));

const cvs = document.querySelector('canvas');
const notice = document.querySelector('#notice');
let noticeTimer;
const hooks = {};
const query = new URLSearchParams(location.search);
const testMode = query.get('test') === '1';
const storagePrefix = query.get('guide') === '1' ? 'classroom-guide:' : '';
const debug = { frame: null, state: null, audioPlays: 0, playedAudio: [], playedVolumes: [], pausedAudio: [], vibrations: [], modals: [], hooks };
if (testMode) window.test = debug;

let gameCanvasCreated = false;
const wx = {
  createCanvas() {
    if (gameCanvasCreated) return document.createElement('canvas');
    gameCanvasCreated = true;
    return cvs;
  },
  getWindowInfo: () => ({
    windowWidth: cvs.clientWidth, windowHeight: cvs.clientHeight, pixelRatio: devicePixelRatio,
    safeArea: { top: 28, bottom: cvs.clientHeight - 28 },
  }),
  getMenuButtonBoundingClientRect: () => ({ top: 36, height: 30 }),
  getLaunchOptionsSync: () => ({ query: Object.fromEntries(new URLSearchParams(location.search)) }),
  request: ({ url, method, data, header, success, fail, timeout }) => {
    fetch(url, { method, body: JSON.stringify(data), headers: header, signal: AbortSignal.timeout(timeout) })
      .then(response => success({ statusCode: response.status })).catch(fail);
  },
  connectSocket: ({ url }) => {
    const ws = new WebSocket(url);
    return {
      onOpen: callback => ws.addEventListener('open', callback),
      onMessage: callback => ws.addEventListener('message', callback),
      onError: callback => ws.addEventListener('error', callback),
      onClose: callback => ws.addEventListener('close', callback),
      send: ({ data }) => ws.send(data),
      close: ({ code }) => ws.close(code),
    };
  },
  shareAppMessage: ({ title, imageUrl, query }) => {
    const url = new URL(location.href);
    const port = url.searchParams.get('coopPort');
    const endpoint = url.searchParams.get('coopUrl');
    url.search = new URLSearchParams(query).toString();
    if (port) url.searchParams.set('coopPort', port);
    if (testMode) {
      url.searchParams.set('test', '1');
      if (endpoint) url.searchParams.set('coopUrl', endpoint);
      debug.invite = url.href;
      debug.share = { title, imageUrl, query };
    }
    else window.prompt('复制此链接邀请好友参加本机试玩', url.href);
  },
  getStorageSync: key => localStorage.getItem(storagePrefix + key),
  setStorageSync: (key, value) => localStorage.setItem(storagePrefix + key, value),
  loadSubpackage: ({ name, success, fail }) => {
    fetch(new URL(name + '/game.js', base)).then(response => {
      if (!response.ok) throw new Error('无法加载分包');
      success();
    }).catch(fail);
  },
  createImage: () => {
    const image = new Image();
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(image, 'src', {
      get: () => descriptor.get.call(image),
      set: src => descriptor.set.call(image, new URL(src, base).href),
    });
    return image;
  },
  vibrateShort: options => {
    if (testMode) {
      if (!options.type) throw new Error('vibrateShort requires type');
      const problem = debug.vibrationUnavailable ? 'unavailable'
        : options.type === 'medium' ? debug.vibrationMediumError : '';
      if (problem) {
        queueMicrotask(() => options.fail?.({ errMsg: 'vibrateShort:fail ' + problem, errno: 10008 }));
        return;
      }
      debug.vibrations.push(options.type);
      queueMicrotask(() => options.success?.());
      return;
    }
    if (navigator.vibrate?.(15)) options.success?.();
    else options.fail?.({ errMsg: 'vibrateShort:fail unavailable' });
  },
  vibrateLong: options => {
    if (testMode && !debug.longVibrationUnavailable) {
      debug.vibrations.push('long');
      queueMicrotask(() => options.success?.());
    } else if (!testMode && navigator.vibrate?.(400)) options.success?.();
    else options.fail?.({ errMsg: 'vibrateLong:fail unavailable' });
  },
  showToast: ({ title }) => {
    notice.textContent = title;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.textContent = ''; }, 1500);
  },
  createInnerAudioContext: () => {
    const audio = new Audio();
    audio.preload = 'auto';
    return {
      set src(value) { audio.src = new URL(value, base).href; debug.audio = audio; },
      set volume(value) { audio.volume = value; },
      set loop(value) { audio.loop = value; },
      pause: () => { audio.pause(); debug.pausedAudio.push(new URL(audio.src).pathname.split('/').at(-1)); },
      onError: callback => audio.addEventListener('error', callback),
      stop: () => { audio.pause(); audio.currentTime = 0; },
      play: () => {
        debug.audioPlays++;
        debug.playedAudio.push(new URL(audio.src).pathname.split('/').at(-1));
        debug.playedVolumes.push(audio.volume);
        audio.play().catch(() => {});
      },
    };
  },
  showModal: options => {
    if (testMode) debug.modals.push(options);
    else {
      const heading = options.title + '\n\n' + options.content;
      const confirm = options.showCancel === false ? (window.alert(heading), true) : window.confirm(heading);
      options.success?.({ confirm });
    }
  },
};

for (const hook of ['TouchStart', 'TouchMove', 'TouchEnd', 'TouchCancel', 'Hide', 'Show', 'WindowResize']) {
  wx['on' + hook] = listener => { hooks[hook] = listener; };
}
let pointers = new Map();
function touch(event) {
  const rect = cvs.getBoundingClientRect();
  return { clientX: event.clientX - rect.left, clientY: event.clientY - rect.top };
}
cvs.onpointerdown = event => {
  pointers.set(event.pointerId, touch(event));
  cvs.setPointerCapture(event.pointerId);
  hooks.TouchStart({ touches: [...pointers.values()] });
};
cvs.onpointermove = event => {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, touch(event));
  hooks.TouchMove({ touches: [...pointers.values()] });
};
cvs.onpointerup = event => {
  pointers.delete(event.pointerId);
  hooks.TouchEnd({ touches: [...pointers.values()], changedTouches: [touch(event)] });
};
cvs.onpointercancel = () => { pointers.clear(); hooks.TouchCancel(); };
window.addEventListener('resize', () => hooks.WindowResize());
document.addEventListener('visibilitychange', () => {
  pointers.clear();
  if (document.hidden) hooks.Hide();
  else hooks.Show();
});

const cache = new Map();
function load(id) {
  if (cache.has(id)) return cache.get(id);
  const module = { exports: {} };
  const directory = id.slice(0, id.lastIndexOf('/'));
  const require = relative => load(new URL(relative, location.origin + directory + '/').pathname);
  new Function('require', 'module', 'exports', 'wx', sources[id])(require, module, module.exports, wx);
  if (id === '/src/draw' && testMode) {
    const makeRenderer = module.exports.makeRenderer;
    module.exports.makeRenderer = (...args) => {
      const render = makeRenderer(...args);
      return state => {
        debug.state = state;
        debug.frame = render(state);
        return debug.frame;
      };
    };
  }
  cache.set(id, module.exports);
  return module.exports;
}
if (testMode) {
  debug.wx = wx;
  debug.fitImage = load('/src/draw').fitImage;
  const statsPort = query.get('statsPort');
  if (/^\d{4,5}$/.test(statsPort || '')) {
    load('/src/telemetry-config').url = 'http://127.0.0.1:' + statsPort + '/api/game/events';
  }
}
if (location.hostname === '127.0.0.1') {
  const port = query.get('coopPort');
  const endpoint = testMode && query.get('coopUrl');
  load('/src/coop-config').url = endpoint && /^wss:\/\//.test(endpoint) ? endpoint
    : 'ws://127.0.0.1:' + (/^\d{4,5}$/.test(port || '') ? port : '4194') + '/coop';
}
load('/game');
