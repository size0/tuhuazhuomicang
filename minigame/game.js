let levels = require('./js/levels')
const geom = require('./js/geometry')
const paint = require('./js/paint')
const sound = require('./js/sound')(wx)
const ranking = require('./js/ranking')
const friends = ranking.create(wx,render)
const createReward = require('./js/reward')
let ads = createReward(wx,require('./js/settings').rewardedVideoAdUnitId)
let bannerConfig = {enabled:false,id:''}, reserved = 0, pendingConfig, remote
const canvas = wx.createCanvas()
const ctx = canvas.getContext('2d')
const storageKey = 'huabao.find.v1'
let screen, images = {}, loadId = 0, input, animating = false
let storageReadable = true
let activeAt = null, hidden = false
const state = {
  index:0, level:levels[0], found:[], view:geom.view(), modal:'',
  ready:false, error:false, item:0, fx:null, clue:null, progress:{},
  screen:'home', trained:false, step:0, fromStart:false, rank:friends.result,
  elapsed:0, credits:1, adBusy:false, adMessage:'', cover:null, coverFailed:false
}
const banner = require('./js/banner')(wx, px => {
  reserved = px
  input = null
  if (screen) requestAnimationFrame(render)
})
function updateBanner() {
  banner.update({...screen,enabled:bannerConfig.enabled,adUnitId:bannerConfig.id,format:bannerConfig.format,
    visible:!hidden && state.screen==='play' && state.ready && !state.modal && !state.adBusy})
}
function applyPending() {
  if (!pendingConfig) return
  levels = pendingConfig.levels
  state.level = levels[state.index]
  const {rewarded,banner} = pendingConfig.ads
  ads = createReward(wx,rewarded.enabled ? rewarded.id : '')
  bannerConfig = banner
  pendingConfig = null
}
function resize() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
  const w = info.windowWidth, h = info.windowHeight
  const top = Math.max(info.statusBarHeight || 0, info.safeArea ? info.safeArea.top : 0, 4)
  const bottom = info.safeArea ? Math.max(0,h-info.safeArea.bottom) : 0
  let cap
  try { cap = wx.getMenuButtonBoundingClientRect() } catch (_) {}
  const pixelRatio = geom.clamp(info.pixelRatio || 1, 1, 3)
  screen = { w,h,top,bottom, capLeft:cap && cap.left || w-94,
    capBottom:cap && cap.bottom || top+36, pixelRatio }
  canvas.width = Math.round(w*pixelRatio)
  canvas.height = Math.round(h*pixelRatio)
  input = null
}
function layout() {
  const inset = state.screen==='play' && !state.modal ? reserved : 0
  return geom.layout({...screen,bottom:screen.bottom+inset}, state, levels)
}
function render() {
  if (hidden || !screen) return
  updateBanner()
  const now = Date.now()
  if (state.fx && now >= state.fx.end) state.fx = null
  if (state.clue && now >= state.clue.end) state.clue = null
  ctx.save()
  ctx.scale(screen.pixelRatio, screen.pixelRatio)
  paint(ctx, layout(), state, images, levels, now)
  ctx.restore()
  if ((state.fx || state.clue) && !animating) {
    animating = true
    requestAnimationFrame(() => { animating = false; render() })
  }
}

function clock() {
  const now = Date.now()
  if (activeAt !== null) state.elapsed += Math.max(0,now-activeAt)
  activeAt = state.screen === 'play' && state.ready && !hidden && !complete() && !state.adBusy ? now : null
}
function save() {
  clock()
  if (state.screen === 'play') {
    const names = state.found.map(i => state.level.items[i].name)
    const p = state.progress[state.level.page] || {}
    state.progress[state.level.page] = { ...p,names,view:state.view,elapsed:state.elapsed,
      credits:state.credits,untimed:state.untimed }
  }
  if (!storageReadable) return
  try { wx.setStorageSync(storageKey, { index:state.index, progress:state.progress, trained:state.trained }) }
  catch (err) { console.warn('本次进度暂时只保留在内存', err) }
}
function restore(index, reset = false) {
  const level = levels[index], progress = state.progress[level.page]
  const names = !reset && progress && Array.isArray(progress.names) ? progress.names : []
  const found = []
  level.items.forEach((item,i) => { if (names.indexOf(item.name) >= 0) found.push(i) })
  const v = !reset && progress && progress.view
  const view = v && [v.z,v.x,v.y].every(Number.isFinite) ? geom.view(v.z,v.x,v.y) : geom.view()
  const elapsed = !reset && progress && Number.isSafeInteger(progress.elapsed) ? Math.max(0,progress.elapsed) : 0
  const credits = !reset && progress && Number.isInteger(progress.credits) ? geom.clamp(progress.credits,0,3) : 1
  // 首版没有计时，续玩保留进度，未计完整的成绩不参榜。
  const untimed = !!(found.length && progress && (progress.untimed || !Number.isSafeInteger(progress.elapsed)))
  Object.assign(state, {index,level,found,view,elapsed,credits,untimed,modal:'',ready:false,error:false,fx:null,clue:null})
}
function open(index,reset=false) {
  applyPending()
  const id = ++loadId
  state.screen = 'play'
  sound.scene('search')
  restore(index,reset)
  const level = state.level
  images = {}
  input = null
  save()
  render()
  const pages = [level.page]
  for (const item of level.items) {
    if (item.iconPage && pages.indexOf(item.iconPage) < 0) pages.push(item.iconPage)
  }
  let pending = pages.length
  pages.forEach(page => {
    const image = wx.createImage()
    image.onload = () => {
      if (loadId !== id) return
      images[page] = image
      if (--pending === 0) {
        input = null
        state.ready = true
        clock()
        render()
        if (!complete()) remote.record('start',level.page)
      }
    }
    image.onerror = () => {
      if (loadId === id) { input = null; state.error = true; render() }
    }
    image.src = 'assets/p' + page + '.jpg'
  })
}
function complete() { return state.found.length === state.level.items.length }
function loadCover() {
  const cover = wx.createImage()
  state.coverFailed = false
  cover.onload = () => { state.cover = cover; render() }
  cover.onerror = () => { state.coverFailed = true; render() }
  cover.src = 'assets/p6.jpg'
}
function loadPreview() {
  const page = state.level.page
  if (page === 6 || state.previewPage === page) return
  state.preview = null
  state.previewPage = page
  const image = wx.createImage()
  image.onload = () => {
    if (state.previewPage === page) { state.preview = image; render() }
  }
  image.onerror = () => { if (state.previewPage === page) state.previewPage = null }
  image.src = 'assets/p'+page+'.jpg'
}
function nextIndex() {
  for (let i=1;i<=levels.length;i++) {
    const index = (state.index+i)%levels.length
    const level = levels[index], p = state.progress[level.page]
    if (!p || !Array.isArray(p.names) || p.names.length < level.items.length) return index
  }
  return -1
}
function home() {
  save()
  ++loadId
  images = {}
  input = null
  if (complete() && nextIndex() >= 0) restore(nextIndex())
  Object.assign(state,{screen:'home',modal:'',fx:null,clue:null,ready:false})
  sound.scene('home')
  applyPending()
  remote.refresh()
  loadPreview()
  clock()
  save()
  render()
}
function resume() {
  if (!complete()) return open(state.index)
  const index = nextIndex()
  if (index >= 0) return open(index)
  // 新一轮只清本轮进度，保留每关的历史最佳成绩。
  for (const lev of levels) state.progress[lev.page] = {bestMs:state.progress[lev.page].bestMs}
  open(0,true)
}
function showRank(settings) {
  state.modal = 'rank'
  friends.show(ranking.score(levels,state.progress),layout().sheet.list,screen.pixelRatio,settings)
}
async function watch() {
  if (state.adBusy || state.modal !== 'reward' || state.credits !== 0) return
  state.adBusy = true
  sound.suspend(true)
  state.adMessage = '正在加载视频…'
  clock()
  render()
  const result = await ads.play()
  input = null
  state.adBusy = false
  sound.suspend(hidden)
  if (result === 'earned') {
    state.credits += 3
    sound.effect('reward')
    remote.record('reward',state.level.page)
    state.modal = 'hint'
    state.adMessage = ''
  } else {
    state.adMessage = result === 'cancelled' ? '未看完视频，定位次数不变' : '视频暂不可用，仍可免费查看文字提示'
  }
  save()
  render()
}
const actionSounds = {
  home:'back', rank:'rank', access:'tap', more:'page', prev:'page',
  start:'start', guide:'page', retry:'tap', skip:'back', finish:'page',
  restart:'page', next:'page', close:'back', back:'back', item:'card'
}
function doAction(id) {
  const [action,arg] = id.split(':')
  const index = Number(arg)
  if (actionSounds[action]) sound.effect(actionSounds[action])
  if (action === 'home') return home()
  if (action === 'rank' || action === 'access') return showRank(action === 'access' && state.rank.status === 'denied')
  if (action === 'more' || action === 'prev') return friends.flip(action === 'more' ? 'next':'prev')
  if (action === 'close' && state.modal === 'rank') friends.hide()
  if (action === 'start' || action === 'guide') {
    if (action === 'start' && state.trained) return resume()
    state.fromStart = action === 'start'
    state.screen = 'tutorial'
    state.step = 0
  }
  if (action === 'retry') loadCover()
  if ((action === 'sample' || action === 'target') && state.cover) {
    sound.effect(action === 'sample' ? 'card' : 'found_1')
    state.step++
  }
  if (action === 'finish' || action === 'skip') {
    if (state.fromStart || action === 'finish') state.trained = true
    save()
    if (state.fromStart) return resume()
    return home()
  }
  if (action === 'restart') return open(state.index,true)
  if (action === 'next') {
    const next = nextIndex()
    return next < 0 ? home() : open(next)
  }
  if (action === 'watch') return watch()
  if (action === 'back' && state.modal === 'reward') { state.modal='hint'; return render() }
  if (action === 'close' || action === 'back') state.modal = ''
  if (action === 'zoom') {
    sound.effect(state.view.z > 1.01 ? 'zoom_out' : 'zoom_in')
    state.view = state.view.z > 1.01 ? geom.view() : geom.view(2,-.5,-.5)
    state.clue = null
    save()
  }
  if (action === 'item') {
    state.item = index
    if (state.found.includes(index)) {
      state.view = geom.focus(state.level.scene, state.level.items[index], 2)
      state.clue = null
      save()
    } else state.modal = 'item'
  }
  if (action === 'hint') {
    sound.effect(complete() ? 'tap' : 'hint')
    if (complete()) state.modal = 'win'
    else {
      const missing = state.level.items.map((_,i) => i).filter(i => !state.found.includes(i))
      state.item = missing[Math.floor(Math.random()*missing.length)]
      state.modal = 'hint'
    }
  }
  if (action === 'locate') {
    if (state.modal === 'item') {
      sound.effect('hint')
      state.modal = 'hint'
    }
    else if (!state.credits) {
      sound.effect('tap')
      state.adMessage = ''
      state.modal = 'reward'
    }
    else {
      state.credits--
      sound.effect('locate')
      remote.record('locate',state.level.page)
      state.modal = ''
      state.view = geom.focus(state.level.scene, state.level.items[state.item], 1.85)
      state.clue = { i:state.item, end:Date.now()+2900 }
      save()
    }
  }
  state.fx = null
  render()
}

function tap(p) {
  if (state.adBusy) return
  const l = layout()
  if (state.screen === 'play' && state.error && !state.modal && geom.contains(l.board,p)) return open(state.index)
  const button = l.controls.find(b => geom.contains(b,p))
  if (button && (state.screen !== 'play' || state.ready || button.id === 'home')) return doAction(button.id)
  if (state.modal) {
    if (!geom.contains(l.sheet.body,p)) doAction('close')
    return
  }
  if (state.screen !== 'play' || !state.ready || !geom.contains(l.board,p)) return
  const i = geom.hitTest(state,l.board,p)
  if (i < 0) {
    sound.effect('miss')
    state.fx = { miss:p, end:Date.now()+320 }
  } else if (!state.found.includes(i)) {
    state.found.push(i)
    if (state.clue && state.clue.i === i) state.clue = null
    state.fx = { i, end:Date.now()+620 }
    if (complete()) {
      clock()
      remote.record('clear',state.level.page)
      const progress = state.progress[state.level.page]
      if (!state.untimed) {
        const ms = Math.max(1,state.elapsed)
        progress.bestMs = Math.min(progress.bestMs || ms,ms)
        friends.sync(ranking.score(levels,state.progress))
      }
      state.modal = 'win'
      state.view = geom.view()
      state.fx = state.clue = null
    }
    save()
    if (complete()) sound.effect(nextIndex() < 0 ? 'all_clear' : 'clear')
    else sound.effect('found_' + ((state.found.length - 1) % 3 + 1))
    if (wx.vibrateShort) wx.vibrateShort({ type:'light', fail(){} })
  }
  render()
}

// 捏合结束保留单指拖动。曾经出现过第二根手指的手势不会在松开时触发点击。
function point(t) { return { x:t.clientX == null ? t.pageX : t.clientX, y:t.clientY == null ? t.pageY : t.clientY } }
const distance = (a,b) => Math.sqrt((a.x-b.x)**2 + (a.y-b.y)**2)
function gesture(touches) {
  const a = point(touches[0])
  if (touches.length === 1) return { p:a, distance:0 }
  const b = point(touches[1])
  return { p:{x:(a.x+b.x)/2,y:(a.y+b.y)/2}, distance:Math.max(1,distance(a,b)) }
}
function start(touches, continued) {
  const g = gesture(touches), frame = layout().board
  input = { ...g, frame, view:state.view, moved:continued || !!g.distance,
    pan:state.screen === 'play' && !state.modal && state.ready && geom.contains(frame,g.p) }
}
wx.onTouchStart(e => {
  if (state.adBusy) { input = null; return }
  sound.gesture()
  if (e.touches.length) start(e.touches,!!input)
})
wx.onTouchMove(e => {
  if (!input || !e.touches.length) return
  const g = gesture(e.touches)
  if (!!input.distance !== !!g.distance) return start(e.touches,true)
  if (distance(input.p,g.p) > 7) input.moved = true
  if (!input.pan || !input.moved) return
  state.view = geom.between(input.view,input.frame,input.p,g.p,g.distance ? g.distance/input.distance : 1)
  render()
})
wx.onTouchEnd(e => {
  if (!input) return
  if (e.touches.length) return start(e.touches,true)
  const press = input
  input = null
  const last = e.changedTouches && e.changedTouches[0]
  if (!press.moved && last && distance(press.p,point(last)) <= 7) tap(press.p)
  else if (press.pan) save()
})
wx.onTouchCancel(() => { input = null })
wx.onHide(() => { input = null; hidden = true; sound.suspend(true); updateBanner(); save() })
wx.onShow(() => { hidden = false; sound.suspend(state.adBusy); clock(); render(); if (remote) remote.refresh() })
if (wx.onWindowResize) wx.onWindowResize(() => { resize(); render() })

let previous
try { previous = wx.getStorageSync(storageKey) }
catch (err) {
  storageReadable = false
  console.warn('无法读取进度，本次只在内存中保存', err)
}
if (previous && previous.progress && typeof previous.progress === 'object') state.progress = previous.progress
state.trained = !!(previous && previous.trained)
resize()
restore(previous && Number.isInteger(previous.index) && levels[previous.index] ? previous.index : 0)
if (complete() && nextIndex() >= 0) restore(nextIndex())
remote = require('./js/remote')(wx,config => {
  pendingConfig = config
  if (state.screen === 'home') { applyPending(); render() }
})
loadCover()
loadPreview()
render()
sound.scene('home')
remote.refresh()
module.exports = { state, layout }
