const {defaultTiming} = require('./js/catalog')
let levels = require('./js/levels').map(level => ({...defaultTiming,...level}))
const geom = require('./js/geometry')
const practice = require('./js/practice')
const paint = require('./js/paint')
const sound = require('./js/sound')(wx)
const ranking = require('./js/ranking')
const friends = ranking.create(wx,render)
const mapCache = require('./js/map-cache')(wx)
let rankLevels = levels, resumePage
const createReward = require('./js/reward')
const {rewardedVideoAdUnitId} = require('./js/settings')
let ads = createReward(wx,rewardedVideoAdUnitId)
let bannerConfig = {enabled:false,id:''}, reserved = 0, pendingConfig, remote
const canvas = wx.createCanvas()
const ctx = canvas.getContext('2d')
const storageKey = 'huabao.find.v1'
let screen, images = {}, loadId = 0, input, animating = false
let storageReadable = true
let activeAt = null, hidden = false, tick = null
const state = {
  index:0, level:levels[0], found:[], view:geom.view(), modal:'',
  ready:false, error:false, item:0, fx:null, clue:null, progress:{},
  screen:'home', trained:false, fromStart:false, rank:friends.result,
  elapsed:0, limitMs:0, credits:1, adBusy:false, videoAvailable:ads.available, avatar:null,
  prefs:{music:true,effects:true,vibration:true}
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
  const wanted = resumePage || (state.progress[state.level.page] ? state.level.page : null)
  levels = pendingConfig.levels
  resumePage = null
  rankLevels = pendingConfig.stages ? pendingConfig.stages.map(page=>({page})) : levels
  friends.setStages(rankLevels.map(m=>m.page))
  const pos = levels.findIndex(m=>m.page===wanted)
  restore(Math.max(0,pos))
  if (complete() && nextIndex()>=0) restore(nextIndex())
  const {rewarded,banner} = pendingConfig.ads
  ads = createReward(wx,rewarded.enabled ? rewarded.id : '')
  state.videoAvailable = ads.available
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

// 加时和点错扣时只改变时限。排行榜始终统计实际游玩时间。
function clock() {
  const now = Date.now()
  if (activeAt !== null) state.elapsed = Math.min(state.limitMs,state.elapsed+Math.max(0,now-activeAt))
  const playing = state.screen === 'play' && state.ready && !complete()
  const expired = playing && state.elapsed >= state.limitMs
  const justExpired = expired && state.modal !== 'timeout'
  if (justExpired) {
    input = null
    state.modal = 'timeout'
    state.fx = state.clue = null
  }
  activeAt = playing && !expired && !hidden && !state.adBusy ? now : null
  if (activeAt === null) {
    if (tick !== null) clearTimeout(tick)
    tick = null
  } else if (tick === null) {
    // 按下一次秒数变化刷新。设备卡顿后依据时间差校正。
    tick = setTimeout(() => {
      tick = null
      if (clock()) save()
      render()
    }, (state.limitMs-state.elapsed)%1000 || 1000)
    if (tick && tick.unref) tick.unref()
  }
  return justExpired
}
function save() {
  clock()
  if (state.screen === 'play') {
    const names = state.found.map(i => state.level.items[i].name)
    const p = state.progress[state.level.page] || {}
    state.progress[state.level.page] = { ...p,names,view:state.view,elapsed:state.elapsed,
      limitMs:state.limitMs,credits:state.credits,untimed:state.untimed }
  }
  if (!storageReadable) return
  try { wx.setStorageSync(storageKey, { index:state.index, page:resumePage || levels[state.index].page, progress:state.progress, trained:state.trained, prefs:state.prefs }) }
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
  const limitMs = !reset && progress && Number.isSafeInteger(progress.limitMs) && progress.limitMs >= 0
    ? progress.limitMs : level.roundSeconds*1000
  // 旧版一次发放 3 次，保留玩家已经领取的余额。
  const credits = !reset && progress && Number.isInteger(progress.credits) ? geom.clamp(progress.credits,0,3) : 1
  // 首版没有计时，续玩保留进度，未计完整的成绩不参榜。
  const untimed = !!(found.length && progress && (progress.untimed || !Number.isSafeInteger(progress.elapsed)))
  Object.assign(state, {index,level,found,view,elapsed,limitMs,credits,untimed,modal:'',ready:false,error:false,fx:null,clue:null})
}
function open(index,reset=false) {
  const wanted = levels[index].page
  resumePage = null
  applyPending()
  const next = levels.findIndex(m=>m.page===wanted)
  index = next<0 ? state.index : next
  const id = ++loadId
  state.screen = 'play'
  sound.scene('search')
  restore(index,reset)
  const level = state.level
  images = {}
  input = null
  save()
  render()
  if (level.art) {
    mapCache.pages(level).then(pages=>loadPages(id,pages)).catch(()=>imageFailed(id))
    return
  }
  const pages = [level.page]
  for (const item of level.items) {
    if (item.iconPage && pages.indexOf(item.iconPage) < 0) pages.push(item.iconPage)
  }
  loadPages(id,pages.map(page => [page,'assets/p'+page+'.jpg']))
}
function imageFailed(id) {
  if (loadId !== id) return
  input = null
  state.error = true
  render()
}
function loadPages(id,pages) {
  if (id !== loadId) return
  let pending = pages.length
  pages.forEach(([page,src,key]) => {
    const image = wx.createImage()
    image.onload = () => {
      if (loadId !== id) return
      images[page] = image
      if (--pending === 0) {
        input = null
        state.ready = true
        clock()
        render()
        if (state.screen === 'play') {
          if (!complete()) remote.record('start',state.level.page)
          mapCache.prefetch(state.level,levels[state.index+1])
        }
      }
    }
    image.onerror = () => {
      if (key) mapCache.remove(key)
      imageFailed(id)
    }
    image.src = src
  })
}
function complete() { return state.found.length === state.level.items.length }
function loadAvatar() {
  const image = wx.createImage()
  image.onload = () => { state.avatar = image; render() }
  image.onerror = () => { state.avatar = null; render() }
  image.src = 'assets/mascot.jpg'
}
function startPractice(fromStart) {
  const id = ++loadId
  input = null
  images = {}
  Object.assign(state, {
    screen:'tutorial', level:practice, fromStart, ready:false, error:false,
    found:[], item:0, modal:'', fx:null, clue:null, view:geom.view(), credits:1
  })
  sound.scene('search')
  render()
  const success = () => loadPages(id,[
    [practice.page,'tutorial/board.png'],
    [practice.items[0].iconPage,'tutorial/icons.png']
  ])
  const load = wx.loadSubpackage || wx.loadSubPackage
  if (!load) return success()
  try { load.call(wx,{name:'tutorial',success,fail:() => imageFailed(id)}) }
  catch (_) { imageFailed(id) }
}
function exitPractice(finished) {
  const fromStart = state.fromStart
  if (fromStart || finished) state.trained = true
  restore(state.index)
  state.screen = 'home'
  save()
  if (fromStart) return resume()
  home()
}
function vibrate() {
  if (state.prefs.vibration && wx.vibrateShort) wx.vibrateShort({type:'light',fail(){}})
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
  clock()
  save()
  render()
}
function resume() {
  applyPending()
  if (!complete()) return open(state.index)
  const index = nextIndex()
  if (index >= 0) return open(index)
  // 新一轮只清本轮进度，保留每关的历史最佳成绩。
  for (const lev of levels) state.progress[lev.page] = {bestMs:state.progress[lev.page].bestMs}
  open(0,true)
}
function showRank(settings) {
  state.modal = 'rank'
  friends.show(ranking.score(rankLevels,state.progress),layout().sheet.list,screen.pixelRatio,settings)
}
async function watch() {
  const extend = state.modal === 'timeout'
  if (state.screen !== 'play' || state.adBusy || !ads.available || complete()) return
  if (!extend && state.credits !== 0) return
  state.adBusy = true
  sound.suspend(true)
  if (clock()) {
    state.adBusy = false
    sound.suspend(hidden)
    save()
    return render()
  }
  render()
  const result = await ads.play()
  input = null
  state.adBusy = false
  sound.suspend(hidden)
  if (result === 'earned') {
    if (extend) {
      state.limitMs = state.elapsed + state.level.extraSeconds*1000
      state.modal = ''
    } else state.credits = 1
    sound.effect('reward')
    remote.record('reward',state.level.page)
  } else if (wx.showToast) {
    const title = result === 'cancelled' ? (extend?'未看完，暂未加时':'未看完，未获得提示') : '广告暂不可用，请稍后再试'
    wx.showToast({title,icon:'none'})
  }
  save()
  render()
}
function locate() {
  if (state.screen !== 'tutorial') {
    if (state.credits < 1) return
    state.credits--
    remote.record('locate',state.level.page)
  }
  sound.effect('locate')
  state.modal = ''
  state.view = geom.focus(state.level.scene,state.level.items[state.item],1.85)
  state.clue = { i:state.item, end:Date.now()+2900 }
  save()
}
const actionSounds = {
  home:'back', settings:'tap', rank:'rank', access:'tap', more:'page', prev:'page',
  start:'start', guide:'page', practiceAgain:'page', skip:'back', finish:'page',
  restart:'page', next:'page', close:'back', back:'back', item:'card'
}
function doAction(id) {
  const [action,arg] = id.split(':')
  const index = Number(arg)
  if (actionSounds[action]) sound.effect(actionSounds[action])
  if (action === 'home' || (action === 'close' && state.modal === 'timeout')) return home()
  if (action === 'rank' || action === 'access') return showRank(action === 'access' && state.rank.status === 'denied')
  if (action === 'more' || action === 'prev') return friends.flip(action === 'more' ? 'next':'prev')
  if (action === 'close' && state.modal === 'rank') { friends.hide(); applyPending() }
  if (action === 'settings') { state.modal='settings'; return render() }
  if (state.modal === 'settings' && Object.prototype.hasOwnProperty.call(state.prefs,action)) {
    state.prefs[action] = !state.prefs[action]
    sound.configure(state.prefs)
    sound.effect('tap')
    if (action === 'vibration') vibrate()
    save()
    return render()
  }
  if (action === 'start') return state.trained ? resume() : startPractice(true)
  if (action === 'guide') return startPractice(false)
  if (action === 'practiceAgain') return startPractice(state.fromStart)
  if (action === 'finish' || action === 'skip') return exitPractice(action === 'finish')
  if (action === 'restart') return open(state.index,true)
  if (action === 'next') {
    const next = nextIndex()
    return next < 0 ? home() : open(next)
  }
  if (action === 'watch') return watch()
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
    if (complete()) { sound.effect('tap'); state.modal = 'win' }
    else {
      const missing = state.level.items.map((_,i) => i).filter(i => !state.found.includes(i))
      state.item = missing[Math.floor(Math.random()*missing.length)]
      if (state.screen === 'tutorial') { sound.effect('hint'); state.modal = 'hint' }
      else locate()
    }
  }
  if (action === 'locate') {
    if (state.screen === 'tutorial' && state.modal === 'item') {
      sound.effect('hint')
      state.modal = 'hint'
    } else locate()
  }
  state.fx = null
  render()
}

function tap(p,startedOnAd) {
  if (state.adBusy) return
  if (clock()) {
    save()
    return render()
  }
  const l = layout()
  if (state.error && !state.modal && geom.contains(l.board,p)) {
    if (state.screen === 'play') return open(state.index)
    if (state.screen === 'tutorial') return startPractice(state.fromStart)
  }
  const button = l.controls.find(b => geom.contains(b,p))
  if (button && button.id === 'watch' && !startedOnAd) return
  if (button && (state.screen === 'home' || state.ready || button.id === 'home' || button.id === 'skip')) return doAction(button.id)
  if (state.modal) {
    if (state.modal !== 'timeout' && !geom.contains(l.sheet.body,p)) doAction('close')
    return
  }
  if (state.screen === 'home' || !state.ready || !geom.contains(l.board,p)) return
  const i = geom.hitTest(state,l.board,p)
  if (i < 0) {
    sound.effect('miss')
    const penalty = state.screen === 'play' && !complete() ? state.level.missSeconds : 0
    state.fx = { miss:p, penalty, end:Date.now()+(penalty?680:320) }
    if (penalty) {
      state.limitMs = Math.max(state.elapsed,state.limitMs-penalty*1000)
      save()
    }
  } else if (!state.found.includes(i)) {
    state.found.push(i)
    if (state.clue && state.clue.i === i) state.clue = null
    state.fx = { i, end:Date.now()+620 }
    if (state.screen === 'tutorial') {
      if (complete()) {
        state.trained = true
        save()
        state.modal = 'win'
        state.view = geom.view()
        state.fx = state.clue = null
        sound.effect('clear')
      } else sound.effect('found_' + state.found.length)
      vibrate()
      return render()
    }
    if (complete()) {
      clock()
      remote.record('clear',state.level.page)
      const progress = state.progress[state.level.page]
      if (!state.untimed) {
        const ms = Math.max(1,state.elapsed)
        progress.bestMs = Math.min(progress.bestMs || ms,ms)
        friends.sync(ranking.score(rankLevels,state.progress))
      }
      state.modal = 'win'
      state.view = geom.view()
      state.fx = state.clue = null
    }
    save()
    if (complete()) sound.effect(nextIndex() < 0 ? 'all_clear' : 'clear')
    else sound.effect('found_' + ((state.found.length - 1) % 3 + 1))
    vibrate()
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
  const g = gesture(touches), {board:frame,controls} = layout()
  input = { ...g, frame, view:state.view, moved:continued || !!g.distance,
    startedOnAd:controls.some(b => b.id === 'watch' && geom.contains(b,g.p)),
    pan:state.screen !== 'home' && !state.modal && state.ready && geom.contains(frame,g.p) }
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
  if (!press.moved && last && distance(press.p,point(last)) <= 7) tap(press.p,press.startedOnAd)
  else if (press.pan) {
    save()
    if (state.modal === 'timeout') render()
  }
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
for (const key of Object.keys(state.prefs)) {
  if (previous && previous.prefs && typeof previous.prefs[key] === 'boolean') state.prefs[key] = previous.prefs[key]
}
sound.configure(state.prefs)
resize()
restore(previous && Number.isInteger(previous.index) && levels[previous.index] ? previous.index : 0)
if (complete() && nextIndex() >= 0) restore(nextIndex())
if (previous) resumePage = Number.isSafeInteger(previous.page) ? previous.page : state.level.page
remote = require('./js/remote')(wx,config => {
  pendingConfig = config
  if (state.screen === 'home' && state.modal!=='rank') { applyPending(); render() }
})
loadAvatar()
render()
sound.scene('home')
remote.refresh()
module.exports = { state, layout }
