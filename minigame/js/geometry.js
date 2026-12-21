const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const box = (x, y, w, h) => ({ x, y, w, h })
const contains = (r, p) => p.x >= r.x && p.y >= r.y && p.x <= r.x+r.w && p.y <= r.y+r.h

// 以画框宽高为单位保存左上角偏移，不依赖机型和屏幕分辨率。
function view(z = 1, x = 0, y = 0) {
  z = clamp(z, 1, 4)
  return { z, x:clamp(x, 1-z, 0), y:clamp(y, 1-z, 0) }
}
function between(v, frame, start, end, factor) {
  const z = clamp(v.z * factor, 1, 4)
  const x = (end.x-frame.x)/frame.w - ((start.x-frame.x)/frame.w - v.x) * z/v.z
  const y = (end.y-frame.y)/frame.h - ((start.y-frame.y)/frame.h - v.y) * z/v.z
  return view(z, x, y)
}
function center([x,y,w,h]) { return [x+w/2, y+h/2] }
function focus(scene, item, z) {
  const [x,y] = item.anchor || center(item.hit)
  return view(z, .5 - z*(x-scene[0])/scene[2], .5 - z*(y-scene[1])/scene[3])
}
function project(state, frame) {
  const [sx,sy,sw,sh] = state.level.scene
  const v = state.view, scale = frame.w*v.z/sw
  const x = frame.x+v.x*frame.w, y = frame.y+v.y*frame.h
  const rect = ([a,b,w,h]) => box(x+(a-sx)*scale, y+(b-sy)*scale, w*scale, h*scale)
  return { scale, x, y, w:sw*scale, h:sh*scale, rect }
}

// 框内精确命中优先。细长目标在屏幕上额外留出手指容差，已找到的目标仍占位。
function hitTest(state, frame, point) {
  const map = project(state, frame)
  let nearest = -1, best = Infinity
  state.level.items.forEach((item,i) => {
    const r = map.rect(item.hit)
    if (r.x >= frame.x+frame.w || r.x+r.w <= frame.x ||
        r.y >= frame.y+frame.h || r.y+r.h <= frame.y) return
    const dx = Math.max(Math.abs(point.x-r.x-r.w/2)-r.w/2, 0)
    const dy = Math.max(Math.abs(point.y-r.y-r.h/2)-r.h/2, 0)
    const dist = Math.sqrt(dx*dx + dy*dy)
    const slop = clamp(17-Math.min(r.w,r.h)/2, 5, 12)
    if (dist <= slop && dist < best) { best = dist; nearest = i }
  })
  return nearest
}

function layout(screen, state, levels) {
  const {w,h,top,bottom,capLeft,capBottom} = screen
  const usable = h-bottom-top
  const s = Math.min(w/390, usable/663, 1.55)
  const ratio = state.level.scene[3]/state.level.scene[2]
  const brand = Math.max(48*s, capBottom-top+8*s)
  const width = Math.min(w-26*s, 386*s, (usable-brand-222*s)/ratio)
  const x = (w-width)/2
  const bar = box(x, top+brand, width, 40*s)
  const board = box(x, bar.y+bar.h, bar.w, bar.w*ratio)
  const space = h-bottom-board.y-board.h
  const gap = clamp((space-185*s)*.21, 9*s, 19*s) + clamp((space-173*s)*.25,3*s,10*s)
  const footer = space > 222*s ? Math.min(space-216*s, 31*s) : 0
  const tray = box(x, board.y+board.h+gap, width, space-gap-footer-8*s)
  const cols = Math.ceil(state.level.items.length/2)
  const rowH = (tray.h-50*s)/2
  const colW = (tray.w-14*s)/cols
  const controls = []
  function control(id,r) { controls.push({ id, ...r }); return r }
  const all = {w,h,s,top,bottom,capLeft,brand,bar,board,tray,footer,controls}
  if (state.screen === 'home') {
    const safe = Math.max(capBottom+6*s,top+16*s)
    const k = Math.min(s,(h-bottom-safe)/622)
    const base = safe+(h-bottom-safe-620*k)/2
    const button = (id,dx,y,width,height) => control(id,box(w/2+dx*k,base+y*k,width*k,height*k))
    const cover = {
      base,k, start:button('start',-143,445,286,64),
      guide:button('guide',-143,530,135,54), rank:button('rank',8,530,135,54)
    }
    if (state.modal !== 'rank') return {...all,cover}
    controls.length = 0
    const body = box(w/2-169*s,top+(usable-480*s)/2,338*s,480*s)
    const close = control('close',box(body.x+292*s,body.y+8*s,40*s,40*s))
    const list = box(body.x+19*s,body.y+82*s,300*s,298*s)
    control('prev',box(list.x,list.y+259*s,100*s,39*s))
    control('more',box(list.x+200*s,list.y+259*s,100*s,39*s))
    const access = box(w/2-84*s,list.y+162*s,168*s,43*s)
    if (['denied','error','privacy'].includes(state.rank.status)) control('access',access)
    return {...all,cover,sheet:{body,close,list,access}}
  }
  if (state.screen === 'tutorial') {
    const k = Math.min(s,(h-bottom-capBottom-8*s)/576)
    const y = capBottom+(h-bottom-capBottom-576*k)/2
    const card = box(w/2-169*k,y+51*k,338*k,500*k)
    const example = box(w/2-147*k,y+142*k,294*k,208*k)
    const sample = box(w/2-43*k,y+368*k,86*k,79*k)
    const target = box(w/2-36*k,y+258*k,70*k,75*k)
    const skip = control('skip', box(w/2+88*k,y+1*k,78*k,42*k))
    if (state.step === 0) control('sample',sample)
    if (state.step === 1) control('target',target)
    const finish = box(w/2-123*k,y+468*k,246*k,54*k)
    if (state.step === 2) control('finish',finish)
    if (state.coverFailed) control('retry', example)
    return {...all,guide:{card,example,sample,target,skip,finish,k,y}}
  }
  const home = control('home',box(x,top+(brand-42*s)/2,43*s,42*s))
  const hint = control('hint', box(tray.x+tray.w-84*s,tray.y+6*s,76*s,33*s))
  const zoom = control('zoom', box(hint.x-46*s,hint.y,39*s,33*s))
  const tiles = state.level.items.map((item,i) => control('item:'+i, box(
    tray.x+7*s+(i%cols)*colW, tray.y+44*s+Math.floor(i/cols)*rowH, colW, rowH)))
  const sheet = {}
  if (state.modal) {
    controls.length = 0
    const sh = 312*s
    const sw = Math.min(width-12*s, 330*s)
    const left = (w-sw)/2, y = top+(usable-sh)/2
    sheet.body = box(left,y,sw,sh)
    sheet.close = control('close',box(left+sw-49*s,y+7*s,42*s,42*s))
    const win = state.modal === 'win'
    const half = (sw-45*s)/2
    sheet.left = control(win?'restart':'back',box(left+17*s,y+sh-65*s,half,44*s))
    const primary = win ? 'next' : state.modal === 'reward' ? 'watch' : 'locate'
    sheet.right = control(primary,box(left+sw/2+5*s,y+sh-65*s,half,44*s))
  }
  return { ...all,home,zoom,hint,tiles,sheet }
}

module.exports = { clamp, contains, view, between, focus, project, hitTest, layout }
