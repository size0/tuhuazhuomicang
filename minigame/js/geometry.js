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

// 点在轮廓内时距离为零，外部取最近边的距离。斜着的铅笔不会误选到旁边的熊脚。
function outlineDistance(points,x,y) {
  let inside = false, nearest = Infinity
  for (let i=0,j=points.length-1;i<points.length;j=i++) {
    const [ax,ay]=points[j], [bx,by]=points[i]
    const dx=bx-ax, dy=by-ay
    if ((ay>y)!==(by>y) && x<ax+(y-ay)*dx/dy) inside=!inside
    const t=clamp(((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy || 1),0,1)
    nearest=Math.min(nearest,Math.hypot(x-ax-t*dx,y-ay-t*dy))
  }
  return inside ? 0 : nearest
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
    const dist = item.polygon
      ? map.scale*outlineDistance(item.polygon,
        (point.x-map.x)/map.scale+state.level.scene[0],(point.y-map.y)/map.scale+state.level.scene[1])
      : Math.sqrt(dx*dx + dy*dy)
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
  const practice = state.screen === 'tutorial'
  const brand = practice ? capBottom-top+51*s : Math.max(48*s, capBottom-top+8*s)
  const width = Math.min(w-26*s, 386*s, (usable-brand-(practice?218:222)*s)/ratio)
  const x = (w-width)/2
  const bar = box(x, top+brand, width, 40*s)
  const board = box(x, bar.y+bar.h, bar.w, bar.w*ratio)
  const space = h-bottom-board.y-board.h
  const gap = clamp((space-185*s)*.21, 9*s, 19*s) + clamp((space-173*s)*.25,3*s,10*s)
  const footer = space > 222*s ? Math.min(space-216*s, 31*s) : 0
  const tray = box(x, board.y+board.h+gap, width, space-gap-footer-8*s)
  if (practice) {
    tray.y = board.y+board.h+13*s
    tray.h = Math.min(165*s,h-bottom-tray.y-12*s)
  }
  const rows = practice ? 1 : 2
  const cols = Math.ceil(state.level.items.length/rows)
  const rowH = (tray.h-(practice?74:50)*s)/rows
  const colW = (tray.w-14*s)/cols
  const controls = []
  function control(id,r) { controls.push({ id, ...r }); return r }
  const all = {w,h,s,top,bottom,capLeft,brand,bar,board,tray,footer,controls}
  if (state.screen === 'home') {
    const safe = capBottom+8*s
    const k = Math.min(s,(h-bottom-safe)/549)
    const base = safe+(h-bottom-safe-549*k)*.43
    const button = (id,dx,y,bw,bh) => control(id,box(w/2+dx*k,base+y*k,bw*k,bh*k))
    const cover = {
      base,k, start:button('start',-132,388,264,62),
      rank:button('rank',-131,472,140,52), settings:button('settings',18,472,113,52)
    }
    if (state.modal === 'settings') {
      controls.length = 0
      const body = box(w/2-153*s,top+(usable-325*s)/2,306*s,325*s)
      const close = control('close',box(body.x+body.w-49*s,body.y+8*s,42*s,42*s))
      const rows = ['music','effects','vibration'].map((id,i) =>
        control(id,box(body.x+20*s,body.y+(60+i*57)*s,266*s,55*s)))
      const guide = control('guide',box(body.x+23*s,body.y+247*s,260*s,52*s))
      return {...all,cover,sheet:{body,close,rows,guide}}
    }
    if (state.modal !== 'rank') return {...all,cover}
    controls.length = 0
    const local = state.rank.status === 'local'
    const height = (local ? 245 : 480)*s
    const body = box(w/2-169*s,top+(usable-height)/2,338*s,height)
    const close = control('close',box(body.x+292*s,body.y+8*s,40*s,40*s))
    const list = box(body.x+19*s,body.y+82*s,300*s,(local ? 105 : 298)*s)
    if (local) return {...all,cover,sheet:{body,close,list}}
    control('prev',box(list.x,list.y+259*s,100*s,39*s))
    control('more',box(list.x+200*s,list.y+259*s,100*s,39*s))
    const access = box(w/2-84*s,list.y+162*s,168*s,43*s)
    if (['denied','error','privacy'].includes(state.rank.status)) control('access',access)
    return {...all,cover,sheet:{body,close,list,access}}
  }
  const home = practice
    ? control('skip',box(x+width-76*s,capBottom+3*s,76*s,44*s))
    : control('home',box(x,top+(brand-42*s)/2,43*s,42*s))
  // 圈选动画还在播放时，不把同一个触点立即变成广告入口。
  const empty = !practice && state.credits === 0 && state.found.length < state.level.items.length
  const hintAction = !empty ? 'hint' : state.videoAvailable && !state.adBusy && !state.clue ? 'watch' : ''
  const hint = box(tray.x+tray.w-84*s,tray.y+6*s,76*s,33*s)
  if (hintAction) control(hintAction,hint)
  const zoom = control('zoom', box(hint.x-46*s,hint.y,39*s,33*s))
  const tiles = state.level.items.map((item,i) => control('item:'+i, box(
    tray.x+7*s+(i%cols)*colW, tray.y+(practice?68:44)*s+Math.floor(i/cols)*rowH, colW, rowH)))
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
    if (state.modal === 'timeout') {
      sheet.left = control(state.videoAvailable?'restart':'home',box(left+17*s,y+sh-65*s,half,44*s))
      sheet.right = control(state.videoAvailable?'watch':'restart',box(left+sw/2+5*s,y+sh-65*s,half,44*s))
      return { ...all,home,zoom,hint,hintAction,tiles,sheet }
    }
    const primary = win ? (practice?'finish':'next') : !empty ? 'locate' : state.videoAvailable ? 'watch' : ''
    sheet.left = control(win && practice?'practiceAgain':win?'restart':'back',
      box(left+17*s,y+sh-65*s,primary?half:sw-34*s,44*s))
    if (primary) sheet.right = control(primary,box(left+sw/2+5*s,y+sh-65*s,half,44*s))
  }
  return { ...all,home,zoom,hint,hintAction,tiles,sheet }
}

module.exports = { clamp, contains, view, between, focus, project, hitTest, layout }
