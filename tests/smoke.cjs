'use strict'

// node tests/smoke.cjs — exercise the real entry point without a WeChat account.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../minigame')

function boot(width, height, top, bottom, options = {}) {
  const info = {
    windowWidth: width, windowHeight: height, screenWidth: width, screenHeight: height,
    pixelRatio: 2, statusBarHeight: top,
    safeArea: { left: 0, right: width, top, bottom: height - bottom, width, height: height - top - bottom }
  }
  const events = {}
  const storage = options.storage || new Map()
  const noop = () => {}
  const ctx = new Proxy({
    measureText: str => ({ width: String(str).length * 12 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop })
  }, { get: (obj, key) => obj[key] ?? noop })
  global.requestAnimationFrame = noop
  global.wx = {
    getSystemInfoSync: () => info, getWindowInfo: () => info,
    getMenuButtonBoundingClientRect: () => ({
      top: top + 4, bottom: top + 36, left: width - 94, right: width - 7, width: 87, height: 32
    }),
    getStorageSync: key => {
      if (options.readFailed) throw Error('storage unavailable')
      return structuredClone(storage.get(key))
    },
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    createCanvas: () => ({ getContext: () => ctx, requestAnimationFrame: noop }),
    createImage: () => ({
      width: 1290, height: 1612,
      set src(file) {
        assert.ok(fs.existsSync(path.join(root, file)), 'Missing image ' + file)
        if (options.queue) options.queue.push(this.onload)
        else this.onload()
      }
    }),
    onHide: noop, onShow: noop, onWindowResize: noop, vibrateShort: noop, showToast: noop
  }
  for (const key of ['Start', 'Move', 'End', 'Cancel']) {
    wx['onTouch' + key] = handler => { events[key] = handler }
  }
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(root + path.sep)) delete require.cache[file]
  }
  if (options.ad) {
    require('../minigame/js/settings').rewardedVideoAdUnitId = 'test-only'
    wx.createRewardedVideoAd = () => options.ad
  }
  if (options.requests) wx.request = request => options.requests.push(request)
  if (options.createCustomAd) wx.createCustomAd = options.createCustomAd
  const game = require('../minigame/game.js')
  assert.equal(game.state.screen, 'home')
  const touch = ([clientX, clientY], identifier = 0) => ({ clientX, clientY, identifier })
  function send(event, touches, changedTouches = touches) {
    events[event]({ touches, changedTouches })
  }
  function tap(point) {
    const finger = touch(point)
    send('Start', [finger])
    send('End', [], [finger])
  }
  function press(id) {
    const button = game.layout().controls.find(b => b.id === id)
    assert.ok(button, 'Missing button ' + id)
    const { x, y, w, h } = button
    const center = [x + w / 2, y + h / 2]
    assert.ok(center[0] > 0 && center[0] < width && center[1] > 0 && center[1] < height - bottom, id)
    tap(center)
  }
  return { ...game, send, touch, tap, press }
}

function noLevelPicker(layout) {
  assert.ok(!layout().controls.some(({ id }) => id === 'menu' || id.startsWith('select:')))
}

async function run(width, height, top, bottom) {
  const { state, layout, send, touch, tap, press } = boot(width, height, top, bottom)
  noLevelPicker(layout)
  press('rank')
  assert.equal(state.modal, 'rank', 'friends panel should open without the WeChat API')
  press('close')
  assert.equal(state.screen, 'home')
  assert.ok(!state.modal)
  press('start')
  assert.equal(state.screen, 'tutorial')
  press('sample')
  press('target')
  press('finish')
  assert.equal(state.screen, 'play')
  assert.equal(state.index, 0)
  noLevelPicker(layout)
  assert.equal(state.credits, 1)
  press('item:0')
  assert.ok(state.modal)
  press('close')
  assert.ok(!state.modal)
  assert.deepEqual(state.found, [])
  press('item:1')
  press('locate')
  assert.equal(state.modal, 'hint')
  assert.equal(state.credits, 1, 'reading a clue must not consume a location')
  press('locate')
  assert.equal(state.credits, 0)
  assert.equal(state.clue.i, 1)
  assert.ok(state.view.z > 1)
  assert.deepEqual(state.found, [])
  press('zoom')
  press('hint')
  press('locate')
  assert.equal(state.modal, 'reward')
  press('watch')
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(['reward', 'hint'].includes(state.modal))
  assert.equal(state.credits, 0, 'missing ad must not grant a location')
  assert.ok(!state.clue)
  assert.equal(state.view.z, 1)
  press('close')
  press('home')
  assert.equal(state.screen, 'home')
  press('guide')
  assert.equal(state.screen, 'tutorial')
  press('skip')
  assert.equal(state.screen, 'home')
  press('start')
  assert.equal(state.screen, 'play')
  assert.equal(state.credits, 0, 'returning from the home screen must not refill credits')

  const b = layout().board
  const point = (x, y) => [b.x + b.w * x, b.y + b.h * y]
  const left = touch(point(.35, .5))
  const right = touch(point(.65, .5), 1)
  const far = touch(point(.82, .5), 1)
  send('Start', [left])
  send('Start', [left, right], [right])
  send('Move', [left, far], [far])
  send('End', [left], [far])
  assert.ok(state.view.z > 1, 'pinch should enlarge the drawing')
  const before = { ...state.view }
  const drag = touch(point(.23, .6))
  send('Move', [drag])
  send('End', [], [drag])
  assert.notDeepEqual(state.view, before, 'remaining finger should pan')
  assert.deepEqual(state.found, [])
  press('zoom')
  assert.equal(state.view.z, 1)
  const mid = touch(point(.5, .5))
  send('Start', [mid])
  send('Cancel', [], [mid])
  assert.deepEqual(state.found, [])

  let total = 0
  for (let index = 0; index < 5; index++) {
    assert.equal(state.index, index)
    assert.equal(state.credits, index === 0 ? 0 : 1)
    noLevelPicker(layout)
    const { scene: [sx, sy, sw, sh], items } = state.level
    const board = layout().board
    const map = (x, y) => [board.x + (x - sx) * board.w / sw, board.y + (y - sy) * board.h / sh]
    assert.equal(state.view.z, 1)
    assert.deepEqual(state.found, [])
    // Pick a blank area well clear of both the targets and finger tolerance.
    const grid = Array.from({ length: 81 }, (_, i) => [sx + (i % 9 + 1) * sw / 10, sy + (Math.floor(i / 9) + 1) * sh / 10])
    const blank = grid.find(([px, py]) => items.every(({ hit: [x, y, w, h] }) =>
      px < x - 90 || px > x + w + 90 || py < y - 90 || py > y + h + 90))
    assert.ok(blank)
    tap(map(...blank))
    assert.deepEqual(state.found, [])
    for (const [i, item] of items.entries()) {
      const [x, y, w, h] = item.hit
      const target = map(...(item.anchor || [x + w / 2, y + h / 2]))
      tap(target)
      assert.ok(state.found.includes(i), state.level.title + ' / ' + item.name)
      if (i + 1 < items.length) tap(target)
      assert.equal(state.found.length, i + 1, 'duplicate tap counted')
    }
    total += items.length
    assert.equal(state.modal, 'win')
    assert.ok(state.progress[state.level.page].bestMs > 0, 'missing best time')
    noLevelPicker(layout)
    if (index < 4) press('next')
  }
  const best = state.progress[state.level.page].bestMs
  press('restart')
  assert.equal(state.index, 4)
  assert.equal(state.progress[state.level.page].bestMs, best, 'replaying must keep the best time')
  assert.deepEqual(state.found, [])
  assert.ok(!state.modal)
  console.log(width + '×' + height + ': home, tutorial, rank, credits, 5 levels, ' + total + ' targets, gestures and replay passed')
}

function regressions() {
  const screen = [390, 844, 47, 34]
  const queue = [], storage = new Map()
  const game = boot(...screen, { queue, storage })
  game.press('start')
  assert.equal(game.state.screen, 'tutorial')
  game.press('skip')
  assert.equal(game.state.screen, 'play')
  assert.ok(!game.state.ready)
  const { x, y, w, h } = game.layout().board
  const target = [x + w * (922 - 180) / 1069, y + h * (1248 - 150) / 1170]
  const finger = game.touch(target)
  game.send('Start', [finger])
  queue.splice(0).forEach(fn => fn())
  assert.ok(game.state.ready)
  game.send('End', [], [finger])
  assert.deepEqual(game.state.found, [])
  game.tap(target)
  assert.deepEqual(game.state.found, [0])
  game.press('home')
  game.press('start')
  queue.splice(0).forEach(fn => fn())
  assert.equal(game.state.screen, 'play')
  assert.deepEqual(game.state.found, [0])
  game.press('zoom')
  const restored = boot(...screen, { storage })
  restored.press('start')
  assert.equal(restored.state.screen, 'play')
  assert.deepEqual(restored.state.found, [0])
  assert.deepEqual(restored.state.view, game.state.view)
  const snapshot = structuredClone(storage)
  const failed = boot(...screen, { storage, readFailed: true })
  failed.press('start')
  failed.press('skip')
  failed.press('zoom')
  assert.deepEqual(storage, snapshot)

  const saved = new Map([['huabao.find.v1', { index: 4, progress: {}, trained: true }]])
  const last = boot(...screen, { storage: saved })
  last.press('start')
  assert.equal(last.state.index, 4)
  last.press('zoom')
  const frame = last.layout().board
  // At 2× the chess piece starts just below the frame, inside normal tap tolerance.
  last.tap([frame.x + frame.w * .34, frame.y + frame.h - 1])
  assert.deepEqual(last.state.found, [], 'invisible piece below the frame')
  console.log('Skip, resume, storage, image readiness and clipped hit tests passed')
}

async function video() {
  let close
  const ad = { onClose(fn){ close = fn }, offClose(){}, onError(){}, offError(){}, async show(){} }
  const storage = new Map()
  const screen = [390,844,47,34]
  const game = boot(...screen,{storage,ad})
  const {press,state,touch,send} = game
  const tick = () => new Promise(resolve => setImmediate(resolve))
  for (const action of ['start','skip','hint','locate','hint','locate','watch']) press(action)
  await tick()
  close({isEnded:false})
  await tick()
  assert.equal(state.credits,0)
  press('watch')
  await tick()
  const finger = touch([275,550])
  send('Start',[finger])
  close({isEnded:true})
  close({isEnded:true})
  await tick()
  send('End',[],[finger])
  assert.equal(state.credits,3)
  assert.equal(state.modal,'hint')
  press('locate')
  assert.equal(state.credits,2)
  const reload = boot(...screen,{storage})
  reload.press('start')
  assert.equal(reload.state.credits,2)
  console.log('Ad cancellation, close gesture, once-only grant and credit persistence passed')
}

async function remoteAndBanner() {
  const screen = [390,844,47,34]
  const storage = new Map(), requests = []
  const tick = () => new Promise(resolve => setImmediate(resolve))
  let banner
  function createCustomAd({adUnitId,style}) {
    banner = {
      adUnitId, style, visible:false,
      onLoad(fn) { this.load = fn },
      onResize(fn) { this.resize = fn },
      async show() { this.visible = true },
      async hide() { this.visible = false },
      destroy() { this.visible = false }
    }
    return banner
  }
  const game = boot(...screen,{storage,requests,createCustomAd})
  const request = requests.shift()
  assert.equal(request.method,'GET')
  assert.match(request.url,/\/api\/config$/)
  const levels = structuredClone(require('../minigame/js/levels'))
  const config = { levels, ads:{
    banner:{enabled:true,id:'adunit-testonly',format:'custom'},
    rewarded:{enabled:false,id:''}
  } }
  const before = structuredClone(game.state.level)
  levels[0].title = '配置更新'
  levels[0].items[0].hit[0] += 1
  game.press('start')
  game.press('skip')
  // A late response may populate the cache, but must not move active targets.
  request.success({statusCode:200,data:{revision:2,config}})
  request.complete()
  assert.deepEqual(game.state.level,before)
  assert.equal(banner,undefined)
  game.press('home')
  assert.deepEqual(game.state.level,levels[0])
  assert.equal(banner,undefined)
  game.press('start')
  assert.equal(banner.adUnitId,config.ads.banner.id)
  banner.load()
  banner.resize({width:340,height:70})
  await tick()
  const {tray} = game.layout()
  assert.equal(banner.visible,true)
  assert.equal(banner.style.top,screen[1]-screen[3]-70)
  assert.ok(tray.y+tray.h < banner.style.top,'banner overlaps item tray')
  game.press('item:1')
  await tick()
  assert.equal(game.state.modal,'item')
  assert.equal(banner.visible,false)
  game.press('close')
  await tick()
  assert.equal(banner.visible,true)
  assert.deepEqual(game.layout().tray,tray)
  game.press('home')
  await tick()
  assert.equal(banner.visible,false)
  const offline = boot(...screen,{storage})
  assert.deepEqual(offline.state.level,levels[0])
  console.log('Remote config, in-level isolation, offline cache and banner layout across dialogs passed')
}

async function main() {
  await run(320, 568, 20, 0)
  await run(390, 844, 47, 34)
  regressions()
  await video()
  await remoteAndBanner()
}
main().catch(err => { console.error(err); process.exitCode = 1 })
