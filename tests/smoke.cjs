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
    fillText: str => { if (options.labels) options.labels.push(str) },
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
        assert.ok(options.disk?.has(file) || fs.existsSync(path.join(root, file)), 'Missing image ' + file)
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
  if (options.disk) {
    const disk = options.disk
    wx.env = {USER_DATA_PATH:'local'}
    wx.getFileSystemManager = ()=>({
      accessSync(path){ if (!disk.has(path)) throw Error('miss') },mkdirSync(){},
      writeFileSync(path,bytes){ disk.set(path,bytes) },unlinkSync(path){ disk.delete(path) },
      readdirSync(){ return [] }
    })
  }
  if (options.createCustomAd) wx.createCustomAd = options.createCustomAd
  if (options.audio) Object.assign(wx, options.audio.api)
  if (options.vibrate) wx.vibrateShort = options.vibrate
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

function pickPractice(game, i) {
  const {state,layout,tap} = game
  const target = require('../minigame/js/geometry').project(state,layout().board).rect([...state.level.items[i].anchor,0,0])
  tap([target.x,target.y])
}

function practiceLoading() {
  const audio = mockAudio(), pending = []
  const pack = require('../minigame/game.json').subpackages.find(p=>p.name==='tutorial')
  assert.ok(fs.existsSync(path.join(root,pack.root,'game.js')))
  audio.api.loadSubpackage = opts => { if (opts.name===pack.name) pending.push(opts) }
  const {press,state,tap,layout} = boot(390,844,47,34,{audio})
  press('start')
  assert.equal(state.level.title,'陶罐跳舞')
  assert.deepEqual(state.level.items.map(item=>item.name),['灯泡','茄子','铅笔'])
  press('item:1')
  assert.equal(state.modal,'')
  pending.shift().fail()
  assert.ok(state.error)
  const b=layout().board
  tap([b.x+25,b.y+25])
  assert.ok(!state.error && !state.ready)
  pending.shift().success()
  assert.ok(state.ready)
  const geom = require('../minigame/js/geometry')
  const hit = (x,y)=>geom.hitTest(state,b,{x:b.x+x*b.w/1178,y:b.y+y*b.h/1335})
  assert.equal(hit(299,1144),-1,'bear foot outside the pencil')
  assert.equal(hit(305,1224),2)
  assert.equal(hit(492,1160),2)
  assert.equal(hit(335,146),0)
  assert.equal(hit(1010,724),1)
  assert.equal(hit(1148,612),1)
  press('skip')
  press('home')
  press('settings')
  press('guide')
  press('skip')
  pending.shift().success()
  assert.equal(state.screen,'home')
  assert.ok(!state.ready)
  console.log('Pottery practice, precise outlines, failed load, retry and late callbacks passed')
}

function settingsAndPractice() {
  const screen = [390,844,47,34]
  const storage = new Map(), requests = [], audio = mockAudio()
  let vibrations = 0
  const opts = {storage,requests,audio,vibrate(){vibrations++}}
  const game = boot(...screen,opts)
  const {state,press,layout} = game
  assert.deepEqual(layout().controls.map(b=>b.id),['start','rank','settings'])
  press('settings')
  press('music')
  audio.events.load.success()
  assert.ok(!audio.played.includes('home'),'a late package cannot turn music back on')
  press('effects')
  press('vibration')
  assert.equal(audio.live.size,0)
  const saved = storage.get('huabao.find.v1')
  assert.deepEqual(saved.prefs,{music:false,effects:false,vibration:false})
  press('close')
  press('start')
  assert.equal(state.level.items.length,3)
  assert.ok(state.ready)
  press('item:2')
  press('locate')
  press('locate')
  pickPractice(game,2)
  assert.deepEqual(state.found,[2])
  press('zoom')
  press('item:0')
  press('locate')
  press('locate')
  pickPractice(game,0)
  press('zoom')
  assert.equal(state.credits,1)
  pickPractice(game,1)
  assert.equal(state.modal,'win')
  assert.equal(vibrations,0)
  assert.deepEqual(state.progress,{})
  assert.ok(requests.every(r=>r.method==='GET'))
  assert.equal(audio.live.size,0)
  press('practiceAgain')
  assert.deepEqual(state.found,[])
  press('skip')
  assert.equal(state.index,0)
  press('hint')
  assert.equal(state.modal,'')
  assert.ok(state.clue)
  press('home')
  const previous = structuredClone(state.progress)
  const after = mockAudio()
  const replay = boot(...screen,{storage,audio:after})
  assert.deepEqual(replay.state.prefs,saved.prefs)
  assert.equal(after.events.load,undefined)
  replay.press('settings')
  replay.press('music')
  after.events.load.success()
  assert.equal(after.played.at(-1),'home')
  replay.press('effects')
  assert.equal(after.played.at(-1),'tap')
  replay.press('guide')
  pickPractice(replay,1)
  replay.press('skip')
  assert.equal(replay.state.screen,'home')
  assert.deepEqual(replay.state.progress,previous)
  replay.press('start')
  assert.equal(replay.state.screen,'play')
  assert.equal(replay.state.credits,0)
  assert.deepEqual(replay.state.view,previous[replay.state.level.page].view)
  console.log('Home, preference persistence, silent practice, hints and progress isolation passed')
}

function mockAudio() {
  const played = [], files = new Set(), live = new Set(), events = {}
  const api = {
    loadSubpackage(opts) {
      if (opts.name==='tutorial') return opts.success()
      events.load = opts
    },
    onHide(fn) { events.hide = fn }, onShow(fn) { events.show = fn },
    onAudioInterruptionBegin(fn) { events.interrupt = fn },
    onAudioInterruptionEnd(fn) { events.restore = fn },
    createInnerAudioContext() {
      const track = {
        paused:true,
        play() {
          files.add(this.src)
          played.push(path.basename(this.src,'.mp3'))
          this.paused = false
          live.add(this)
        },
        pause() { this.paused = true; live.delete(this) },
        stop() { this.pause() }, destroy() { this.pause() },
        onEnded(fn) { this.end = fn }, onError(fn) { this.fail = fn }
      }
      return track
    }
  }
  return { api, events, played, live, files }
}

function audioLifecycle() {
  const audio = mockAudio()
  const { events, played, live } = audio
  const game = boot(390,844,47,34,{audio})
  const pack = require('../minigame/game.json').subpackages.find(p => p.name === events.load.name)
  for (const file of ['game.js','home.mp3','search.mp3']) assert.ok(fs.existsSync(path.join(root,pack.root,file)))
  game.press('start')
  game.press('skip')
  events.hide()
  events.load.success()
  assert.equal(live.size,0, 'late music must not start in the background')
  events.show()
  assert.equal(played.at(-1),'search')
  const music = [...live][0]
  assert.ok(music.loop)
  game.press('zoom')
  assert.equal(played.at(-1),'zoom_in')
  events.interrupt()
  events.hide()
  events.restore()
  assert.equal(live.size,0)
  events.show()
  assert.ok(live.has(music), 'resume the paused track in place')
  game.press('home')
  assert.equal(played.at(-1),'home')
  assert.ok(!live.has(music))
  const fail = mockAudio()
  const other = boot(390,844,47,34,{audio:fail})
  fail.events.load.fail()
  other.press('rank')
  assert.equal(fail.played.at(-1),'rank')
  fail.api.createInnerAudioContext = () => { throw Error('no audio') }
  other.press('close')
  other.press('start')
  other.press('skip')
  assert.ok(other.state.ready)
  console.log('Audio load, suspension, interruption and fallback passed')
}

async function run(width, height, top, bottom) {
  const audio = width === 390 ? mockAudio() : null
  const { state, layout, send, touch, tap, press } = boot(width, height, top, bottom, {audio})
  if (audio) audio.events.load.success()
  noLevelPicker(layout)
  press('rank')
  assert.equal(state.modal, 'rank', 'friends panel should open without the WeChat API')
  press('close')
  assert.equal(state.screen, 'home')
  assert.ok(!state.modal)
  press('start')
  assert.equal(state.screen, 'tutorial')
  press('hint')
  assert.equal(state.modal,'hint')
  press('back')
  for (const i of [0,1,2]) {
    pickPractice({state,layout,tap},i)
    assert.equal(state.found.length,i+1)
  }
  assert.equal(state.modal,'win')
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
  assert.equal(state.modal, 'item')
  assert.equal(state.credits, 1, 'previewing an item must not use a hint')
  press('locate')
  assert.equal(state.modal, '')
  assert.equal(state.credits, 0)
  assert.equal(state.clue.i, 1)
  assert.ok(state.view.z > 1)
  assert.deepEqual(state.found, [])
  press('zoom')
  assert.ok(!layout().controls.some(b=>b.id==='watch' || b.id==='hint'))
  press('item:2')
  assert.ok(!layout().sheet.right,'do not advertise a reward if video is disabled')
  assert.equal(state.credits, 0, 'missing ad must not grant a location')
  assert.ok(!state.clue)
  assert.equal(state.view.z, 1)
  press('close')
  press('home')
  assert.equal(state.screen, 'home')
  press('settings')
  press('guide')
  assert.equal(state.screen, 'tutorial')
  press('skip')
  assert.equal(state.screen, 'home')
  press('start')
  assert.equal(state.screen, 'play')
  assert.equal(state.credits, 0, 'returning from the home screen must not refill credits')

  const b = layout().board
  const beforePinch = audio && audio.played.length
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
  if (audio) assert.equal(audio.played.length,beforePinch,'no sound while dragging or pinching')
  assert.notDeepEqual(state.view, before, 'remaining finger should pan')
  assert.deepEqual(state.found, [])
  press('zoom')
  assert.equal(state.view.z, 1)
  const mid = touch(point(.5, .5))
  send('Start', [mid])
  send('Cancel', [], [mid])
  assert.deepEqual(state.found, [])

  const beforeLevels = audio && audio.played.length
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
    if (audio && index===0) {
      assert.equal(audio.played.at(-1),'miss')
      const count = audio.played.length
      tap(map(...blank))
      assert.equal(audio.played.length,count,'throttle rapid misses')
    }
    assert.deepEqual(state.found, [])
    for (const [i, item] of items.entries()) {
      const [x, y, w, h] = item.hit
      const target = map(...(item.anchor || [x + w / 2, y + h / 2]))
      tap(target)
      assert.ok(state.found.includes(i), state.level.title + ' / ' + item.name)
      if (i + 1 < items.length) {
        if (audio) assert.equal(audio.played.at(-1),'found_'+(i%3+1))
        const count = audio && audio.played.length
        tap(target)
        if (audio) assert.equal(audio.played.length,count,'duplicate sound')
      } else if (audio) assert.equal(audio.played.at(-1),index===4?'all_clear':'clear')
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
  if (audio) {
    for (const name of ['home','search','rank','card','hint','locate','zoom_out','start','back','page','tap']) {
      assert.ok(audio.played.includes(name),name)
    }
    for (const file of audio.files) assert.ok(fs.existsSync(path.join(root,file)),file)
    assert.ok(!audio.played.slice(beforeLevels).includes('search'),'do not restart music between levels')
    assert.ok(audio.live.size<=4)
  }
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

async function levelTiming() {
  const levels = structuredClone(require('../minigame/js/levels'))
  Object.assign(levels[0],{roundSeconds:45,extraSeconds:75,missSeconds:7})
  Object.assign(levels[1],{roundSeconds:90,extraSeconds:30,missSeconds:0})
  const ads = {banner:{enabled:false,id:'',format:'custom'},rewarded:{enabled:true,id:'adunit-testonly'}}
  let close
  const ad = {onClose(fn){close=fn},offClose(){},onError(){},offError(){},async show(){}}
  const storage = new Map([['huabao.classic.config.v1',{revision:8,config:{levels,ads}}]])
  const labels = []
  const game = boot(390,844,47,34,{storage,ad,labels})
  const {state,press,tap,touch,send,layout} = game
  press('start')
  press('skip')
  assert.equal(state.limitMs,45000)
  const b = layout().board, blank = [b.x+b.w*.05,b.y+b.h*.05]
  const geom = require('../minigame/js/geometry')
  assert.equal(geom.hitTest(state,b,{x:blank[0],y:blank[1]}),-1)
  tap(blank)
  assert.equal(state.limitMs,38000)
  assert.ok(labels.includes('−7 秒'))
  press('home')
  press('start')
  assert.equal(state.limitMs,38000)
  const point = touch(blank), other = touch([blank[0]+100,blank[1]+100],1)
  send('Start',[point])
  send('Move',[other])
  send('End',[],[other])
  send('Start',[point,other])
  send('Move',[point,touch([other.clientX+25,other.clientY],1)])
  send('End',[point],[other])
  send('End',[],[point])
  assert.equal(state.limitMs,38000,'pan and pinch do not cost time')
  press('zoom')
  for (let i=0;i<6;i++) tap(blank)
  assert.equal(state.modal,'timeout')
  assert.ok(labels.includes('看广告 +75 秒'))
  press('watch')
  await new Promise(resolve=>setImmediate(resolve))
  close({isEnded:true})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(state.limitMs-state.elapsed,75000)
  const target = geom.project(state,b).rect(state.level.items[0].hit)
  const first = [target.x+target.w/2,target.y+target.h/2]
  const limit = state.limitMs
  tap(first)
  tap(first)
  assert.deepEqual(state.found,[0])
  assert.equal(state.limitMs,limit,'a repeated hit must not cost time')
  press('home')
  for (const [index,initial,after] of [[1,90000,90000],[2,300000,295000]]) {
    storage.set('huabao.find.v1',{index,progress:{},trained:true})
    const next = boot(390,844,47,34,{storage})
    next.press('start')
    assert.equal(next.state.limitMs,initial)
    const frame = next.layout().board
    const miss = Array.from({length:100},(_,j)=>({
      x:frame.x+frame.w*(j%10+.5)/10,y:frame.y+frame.h*(Math.floor(j/10)+.5)/10
    })).find(p=>geom.hitTest(next.state,frame,p)<0)
    next.tap([miss.x,miss.y])
    assert.equal(next.state.limitMs,after)
    next.press('home')
  }
  console.log('Per-level timer, extension, miss penalty, disabled penalty, gestures and legacy defaults passed')
}

async function countdown() {
  const {timers} = require('node:test').mock
  timers.enable({apis:['Date','setTimeout'],now:1_000_000})
  try {
    const screen = [390,844,47,34], storage = new Map(), labels = [], audio = mockAudio()
    const flush = () => new Promise(resolve=>setImmediate(resolve))
    let close, fail
    const ad = {onClose(fn){close=fn},offClose(){},onError(fn){fail=fn},offError(){},async show(){}}
    const game = boot(...screen,{storage,ad,audio,labels})
    const {state,press} = game
    const displayed = () => labels.findLast(s=>/^\d{2}:\d{2}$/.test(s))
    press('start')
    timers.tick(600000)
    assert.equal(displayed(),undefined,'practice has no timer')
    press('skip')
    assert.equal(displayed(),'05:00')
    timers.tick(1000)
    assert.equal(displayed(),'04:59')
    audio.events.hide()
    timers.tick(90000)
    audio.events.show()
    assert.equal(displayed(),'04:59','background time should not count')
    const pick = (g,i) => {
      const item = g.state.level.items[i], [x,y,w,h] = item.hit
      const pos = item.anchor || [x+w/2,y+h/2]
      const b = require('../minigame/js/geometry').project(g.state,g.layout().board).rect([...pos,0,0])
      g.tap([b.x,b.y])
    }
    pick(game,0)
    press('zoom')
    const view = {...state.view}
    press('item:1')
    timers.tick(298999)
    assert.equal(displayed(),'00:01')
    const finger = game.touch([275,550])
    game.send('Start',[finger])
    timers.tick(1)
    game.send('End',[],[finger])
    assert.equal(displayed(),'00:00')
    assert.equal(state.modal,'timeout')
    assert.ok(!state.adBusy)
    game.tap([24,100])
    assert.equal(state.modal,'timeout','backdrop cannot bypass timeout')
    press('close')
    assert.equal(state.screen,'home')
    press('start')
    assert.equal(state.modal,'timeout','resuming an expired game must not reset the timer')
    press('watch')
    await flush()
    close({isEnded:false})
    await flush()
    assert.equal(state.modal,'timeout')
    press('watch')
    await flush()
    fail()
    await flush()
    assert.equal(state.limitMs,300000)
    assert.equal(state.modal,'timeout')
    press('watch')
    await flush()
    timers.tick(15000)
    close({isEnded:true})
    close({isEnded:true})
    await flush()
    assert.equal(state.modal,'')
    assert.equal(displayed(),'02:00')
    assert.equal(state.credits,1)
    assert.deepEqual(state.found,[0])
    assert.deepEqual(state.view,view)
    timers.tick(7000)
    press('home')
    timers.tick(30000)
    const resume = boot(...screen,{storage,ad,labels})
    resume.press('start')
    assert.equal(displayed(),'01:53')
    resume.press('hint')
    resume.press('zoom')
    resume.press('watch')
    await flush()
    timers.tick(18000)
    close({isEnded:true})
    await flush()
    assert.equal(resume.state.credits,1)
    assert.equal(displayed(),'01:53','watching a hint ad must not spend or add time')
    const nearlyDone = structuredClone(storage)
    for (let i=1;i<resume.state.level.items.length;i++) pick(resume,i)
    assert.equal(resume.state.modal,'win')
    assert.equal(resume.state.progress[resume.state.level.page].bestMs,307000)
    timers.tick(200000)
    assert.equal(resume.state.modal,'win')
    const last = boot(...screen,{storage:nearlyDone,labels})
    last.press('start')
    timers.tick(120000)
    assert.equal(last.state.modal,'timeout')
    assert.ok(!last.layout().controls.some(b=>b.id==='watch'))
    last.press('restart')
    assert.equal(displayed(),'05:00')
    assert.deepEqual(last.state.found,[])
    last.press('home')
    console.log('Countdown, paused time, timeout, retries, video extension, restart and ranked time passed')
  } finally {
    timers.reset()
  }
}

async function video() {
  let close, shows = 0
  const ad = { onClose(fn){ close = fn }, offClose(){}, onError(){}, offError(){}, async show(){ shows++ } }
  const storage = new Map()
  const screen = [390,844,47,34]
  const audio = mockAudio()
  const labels = []
  const game = boot(...screen,{storage,ad,audio,labels})
  audio.events.load.success()
  const {press,state,touch,send} = game
  const tick = () => new Promise(resolve => setImmediate(resolve))
  for (const action of ['start','skip']) press(action)
  labels.length = 0
  press('hint')
  assert.equal(state.modal,'')
  assert.ok(state.clue)
  assert.equal(state.credits,0)
  assert.equal(shows,0)
  assert.ok(!game.layout().controls.some(b=>b.id==='watch'))
  const h = game.layout().hint, here = touch([h.x+h.w/2,h.y+h.h/2])
  send('Start',[here])
  state.clue = null
  send('End',[],[here])
  assert.equal(shows,0,'lifting a finger when the label changes must not open an ad')
  press('zoom')
  assert.ok(labels.includes('看广告') && labels.includes('提示 +1'))
  press('watch')
  assert.equal(shows,1)
  assert.equal(state.modal,'')
  await tick()
  audio.events.hide()
  audio.events.show()
  assert.equal(audio.live.size,0,'ad must stay silent despite onShow')
  close({isEnded:false})
  await tick()
  assert.equal(audio.played.at(-1),'search')
  assert.ok(!audio.played.includes('reward'))
  assert.equal(state.credits,0)
  press('watch')
  await tick()
  const finger = touch([275,550])
  send('Start',[finger])
  close({isEnded:true})
  close({isEnded:true})
  await tick()
  send('End',[],[finger])
  assert.equal(state.credits,1)
  assert.ok(labels.includes('1'))
  assert.equal(audio.played.filter(n=>n==='reward').length,1)
  assert.ok(fs.existsSync(path.join(root,'assets/sfx/reward.mp3')))
  assert.equal(state.modal,'')
  assert.equal(state.clue,null,'earned hints are saved until the player wants one')
  const unspent = structuredClone(storage)
  press('item:1')
  assert.ok(!labels.some(t=>state.level.items.some(i=>i.tip && i.tip.startsWith(t) && t.length>4)))
  press('locate')
  assert.equal(state.clue.i,1)
  assert.equal(state.credits,0)
  press('zoom')
  press('item:2')
  press('watch')
  await tick()
  close({isEnded:true})
  await tick()
  assert.equal(state.credits,1)
  assert.equal(state.modal,'item')
  press('locate')
  assert.equal(state.clue.i,2)
  assert.equal(state.credits,0)
  const spent = boot(...screen,{storage})
  spent.press('start')
  assert.equal(spent.state.credits,0)
  const reload = boot(...screen,{storage:unspent})
  reload.press('start')
  assert.equal(reload.state.credits,1)
  unspent.get('huabao.find.v1').progress[state.level.page].credits = 2
  const oldSave = boot(...screen,{storage:unspent})
  oldSave.press('start')
  assert.equal(oldSave.state.credits,2,'existing rewards from older versions should be kept')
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
  assert.match(request.url,/\/api\/catalog$/)
  const levels = structuredClone(require('../minigame/js/levels'))
  const config = { levels, ads:{
    banner:{enabled:true,id:'adunit-testonly',format:'custom'},
    rewarded:{enabled:false,id:''}
  } }
  const before = structuredClone(game.state.level)
  levels[0].title = '配置更新'
  Object.assign(levels[0],{roundSeconds:420,extraSeconds:75,missSeconds:0})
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
  assert.equal(game.state.limitMs,300000,'resuming must preserve the timer saved for the current round')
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

async function onlineMaps() {
  const {prepare} = require('../admin/art.cjs')
  const builtin = require('../minigame/js/levels')
  const file = p=>fs.readFileSync(path.join(__dirname,'../admin/staged/p'+p+'.png'))
  const maps = [901,903,905].map(p=>prepare(require('../admin/staged/p'+p+'.json'),p,file(p),file(p+1)))
  const levels = [...builtin,...maps]
  const ads = {banner:{enabled:false,id:'',format:'custom'},rewarded:{enabled:false,id:''}}
  const config = {levels,ads,schema:2,stages:levels.map(m=>m.page)}
  const progress = Object.fromEntries(builtin.map(m=>[m.page,{names:m.items.map(it=>it.name),bestMs:12000}]))
  const storage = new Map([['huabao.find.v1',{index:4,trained:true,progress}]])
  const disk = new Map(),requests = []
  const screen = [390,844,47,34]
  const game = boot(...screen,{storage,disk,requests})
  const send = (g,revision,levels)=> {
    const q = requests.shift()
    assert.match(q.url,/api\/catalog$/)
    q.success({statusCode:200,data:{revision,config:{...config,levels}}})
    q.complete()
  }
  send(game,2,levels)
  assert.equal(game.state.level.page,901)
  game.press('start')
  const fetchPages = async page=>{
    const downloads = requests.splice(0).filter(r=>r.responseType==='arraybuffer')
    assert.equal(downloads.length,2)
    downloads.forEach((r,i)=>{
      assert.match(r.url,/api\/art\/[a-f0-9]{64}\.png$/)
      r.success({statusCode:200,data:Uint8Array.from(file(page+i)).buffer})
    })
    await new Promise(resolve=>setImmediate(resolve))
  }
  await fetchPages(901)
  for (const [i,m] of maps.entries()) {
    assert.equal(game.state.level.page,m.page)
    assert.equal(game.state.ready,true)
    if (i<2) await fetchPages(m.page+2)
    for (let j=0;j<12;j++) {
      pickPractice(game,j)
      assert.ok(game.state.found.includes(j),m.title+' '+m.items[j].name)
    }
    assert.equal(game.state.modal,'win')
    if (i<2) {game.press('next'); await new Promise(resolve=>setImmediate(resolve))}
  }
  assert.equal(disk.size,6)
  const offline = boot(...screen,{storage,disk})
  assert.equal(offline.state.level.page,905)
  assert.equal(offline.state.found.length,12)
  const reordered = boot(...screen,{storage,disk,requests:[]})
  reordered.press('start')
  reordered.press('home')
  const saved = storage.get('huabao.find.v1')
  saved.page = 903
  storage.set('huabao.find.v1',saved)
  requests.length = 0
  const resumed = boot(...screen,{storage,disk,requests})
  send(resumed,3,[maps[1],maps[0],...builtin])
  assert.equal(resumed.state.level.page,903)
  assert.equal(resumed.state.index,0)
  resumed.press('start')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(resumed.state.ready,true)
  assert.equal(requests.filter(r=>r.responseType).length,0)
  console.log('8 maps, 36 remote targets, prefetch, offline cache and stable progress passed')
}
async function main() {
  await onlineMaps()
  await countdown()
  await levelTiming()
  practiceLoading()
  settingsAndPractice()
  audioLifecycle()
  await run(320, 568, 20, 0)
  await run(390, 844, 47, 34)
  regressions()
  await video()
  await remoteAndBanner()
}
main().catch(err => { console.error(err); process.exitCode = 1 })
