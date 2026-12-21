const {ink,green,gold,red,mint,paper,tau,round,dot,path,text,spark,check,lens,bulb,cat,white,cx,cy,raised,label} = require('./ink')
const {project,clamp} = require('./geometry')
const {cover,tutorial,leaderboard} = require('./cover')
const {duration} = require('./ranking')

function background(c,l,state) {
  const {w,h,top,brand,s,capLeft,board} = l
  c.fillStyle = paper
  c.fillRect(0,0,w,h)
  c.beginPath()
  for (let x=0;x<w;x+=21*s) { c.moveTo(x,0); c.lineTo(x,h) }
  for (let y=0;y<h;y+=21*s) { c.moveTo(0,y); c.lineTo(w,y) }
  c.lineWidth = .8*s
  c.strokeStyle = '#efe6ca'
  c.stroke()
  if (state.screen !== 'play') return
  const k = Math.min(s,(capLeft-board.x-47*s)/221)
  const mid = top+brand*.5
  c.save()
  c.translate(cx(l.home),mid)
  c.scale(s,s)
  round(c,{x:-17,y:-17,w:34,h:34},11,white,ink,1.6)
  path(c,[[-8,-1],[0,-9],[8,-1],[8,8],[2,8],[2,3],[-2,3],[-2,8],[-8,8]],gold,ink,1.6)
  path(c,[[-11,0],[0,-10],[11,0]],null,ink,2)
  c.restore()
  c.save()
  c.translate(board.x+49*s,mid)
  c.scale(k,k)
  cat(c,0,-22,.94)
  path(c,[[54,6],[111,2,191,4],[188,8],[196,11],[110,10,56,14]],gold,null)
  const title = require('./settings').title.slice(0,5)
  for (let i=0;i<title.length;i++) {
    c.save()
    c.translate(69+27*i,i%2 ? -1 : -2.5)
    c.rotate([-.075,.045,-.04,.055,-.05][i])
    text(c,title[i],0,0,25,ink,true)
    c.restore()
  }
  require('./ink').seal(c,207,0,1.03)
  c.restore()
}
function topbar(c,l,state) {
  const {s,bar,board} = l, y = cy(bar), right = bar.x+bar.w
  const page = {...bar, h:bar.h+board.h}
  raised(c,page,s,green,12,3)
  text(c,'第 '+(state.index+1)+' 关  '+state.level.title,bar.x+16*s,y+.5*s,state.level.title.length>6?16*s:18*s,white,true,'left')
  const count = state.found.length
  dot(c,right-70*s,y,8*s,gold)
  check(c,right-70*s,y,7.5*s,ink)
  text(c,count+' / '+state.level.items.length,right-36*s,y+.4*s,15*s,white,true)
}
function icon(c,images,page,item,x,y,mw,mh) {
  const [sx,sy,sw,sh] = item.icon
  const ratio = Math.min(mw/sw,mh/sh)
  const w = sw*ratio, h=sh*ratio
  c.save()
  c.translate(x-w/2, y-h/2)
  if (item.iconClip) {
    c.beginPath()
    item.iconClip.forEach(([a,b],i) => {
      if (i) c.lineTo(a*w/100,b*h/100)
      else c.moveTo(a*w/100,b*h/100)
    })
    c.closePath()
    c.clip()
  }
  c.drawImage(images[item.iconPage || page], sx,sy,sw,sh,0,0,w,h)
  c.restore()
}
function ring(c,r,s,ratio) {
  const a = r.w/2+4*s, b = r.h/2+4*s
  c.beginPath()
  for (let j=0;j<=68*ratio;j++) {
    const t = j*tau/62+.8
    const x = cx(r)+a*Math.cos(t)+s*Math.sin(3*t)
    const y = cy(r)+b*Math.sin(t)-1.35*s*Math.cos(t)+.75*s*Math.cos(2*t)
    if (!j) c.moveTo(x,y)
    else c.lineTo(x,y)
  }
  c.strokeStyle = 'rgba(255,255,255,.86)'
  c.lineWidth = 4.7*s
  c.stroke()
  c.strokeStyle = red
  c.lineWidth = 2.8*s
  c.stroke()
}
function scene(c,l,state,images,now) {
  const {board:b, s} = l
  const r = 11*s, x = b.x, y = b.y, w = b.w, h = b.h
  c.beginPath()
  c.moveTo(x,y)
  c.lineTo(x+w,y)
  c.lineTo(x+w,y+h-r)
  c.quadraticCurveTo(x+w,y+h,x+w-r,y+h)
  c.lineTo(x+r,y+h)
  c.quadraticCurveTo(x,y+h,x,y+h-r)
  c.closePath()
  c.fillStyle = '#fff'
  c.fill()
  c.strokeStyle = ink
  c.lineWidth = 1.9*s
  c.stroke()
  c.save()
  c.clip()
  if (state.ready) {
    const lev = state.level, m = project(state,b)
    c.drawImage(images[lev.page],...lev.scene,m.x,m.y,m.w,m.h)
    const fx = state.fx
    for (const i of state.found) {
      const box = m.rect(lev.items[i].hit)
      const t = fx && fx.i === i ? 1-(fx.end-now)/620 : 1
      ring(c,box,s,clamp(t*3,0,1))
      if (t < 1) {
        c.save()
        c.globalAlpha = Math.min(1,(1-t)*2)
        for (let j=0;j<6;j++) {
          const a = tau*j/6+.4
          spark(c,cx(box)+Math.cos(a)*(box.w*.5+(7+18*t)*s),
            cy(box)+Math.sin(a)*(box.h*.5+(7+18*t)*s),6*s,j%2?gold:red,ink)
        }
        c.restore()
      }
    }
    if (fx && fx.miss) {
      const t = clamp((fx.end-now)/320,0,1)
      dot(c,fx.miss.x,fx.miss.y,(22-16*t)*s,null,'rgba(90,94,80,'+t+')',1.9*s)
    }
    if (state.clue) {
      const target = m.rect(lev.items[state.clue.i].hit)
      const rad = Math.max(target.w,target.h)*.54+(16+5*Math.cos(now*.011))*s
      dot(c,cx(target),cy(target),rad,'rgba(255,204,38,.16)',ink,5*s)
      dot(c,cx(target),cy(target),rad,null,gold,3.5*s)
    }
  } else text(c,state.error?'图片未载入，轻点重试':'正在翻开画报…',cx(b),cy(b),16*s,green,true)
  c.restore()
}

function tray(c,l,state,images) {
  const {s,tray:r,zoom,hint,footer,tiles} = l
  const level = state.level, done = state.found.length === level.items.length
  raised(c,r,s,'#fff',13)
  const y = cy(hint)
  lens(c,r.x+23*s,y,1.06*s)
  text(c,'找一找',r.x+42*s,y,19*s,ink,true,'left')
  raised(c,zoom,s,'#f3f6eb',9,1.8)
  if (state.view.z <= 1.01) lens(c,cx(zoom)-s,cy(zoom)-s,.96*s,true)
  else {
    const a = cx(zoom), b = cy(zoom)
    for (const dx of [-1,1]) for (const dy of [-1,1]) {
      path(c,[[a+4*s*dx,b+9*s*dy],[a+9*s*dx,b+9*s*dy],[a+9*s*dx,b+4*s*dy]],null,ink,2*s)
    }
    path(c,[[a-4*s,b],[a+4*s,b]],null,ink,2*s)
  }
  raised(c,hint,s,gold,9,1.8)
  if (done) check(c,hint.x+18*s,y,11*s,green)
  else bulb(c,hint.x+18*s,y,.86*s)
  text(c,done?'完成':'提示',hint.x+49*s,y+.4*s,15*s,ink,true)
  const cols = Math.ceil(tiles.length/2)
  if (c.setLineDash) c.setLineDash([2*s,4*s])
  for (let i=1;i<cols;i++) {
    const x = tiles[i].x
    path(c,[[x,tiles[0].y+4*s],[x,r.y+r.h-13*s]],null,'#e3dfcd',1.1*s)
  }
  path(c,[[r.x+10*s,tiles[cols].y],[r.x+r.w-10*s,tiles[cols].y]],null,'#e3dfcd',1.1*s)
  if (c.setLineDash) c.setLineDash([])
  if (!state.ready) return
  tiles.forEach((tile,i) => {
    const item = level.items[i], x = cx(tile)
    const solved = state.found.includes(i)
    const labelY = tile.y+tile.h-12*s
    const artH = Math.min(tile.h-27*s,46*s)
    const artY = tile.y+(tile.h-17*s)*.5
    if (solved || (state.clue && state.clue.i === i)) {
      round(c,{ x:tile.x+2*s,y:tile.y+2*s,w:tile.w-4*s,h:tile.h-4*s },8*s,solved?'#e6f4e8':'#fff2bb')
    }
    c.save()
    if (solved) c.globalAlpha = .28
    icon(c,images,level.page,item,x,artY,tile.w-13*s,artH)
    c.restore()
    text(c,item.name,x,labelY,Math.min(13*s,(tile.w-7*s)/item.name.length),solved?green:ink,solved)
    if (solved) {
      dot(c,x,artY,10*s,green)
      check(c,x,artY,9*s,'white')
    }
  })
  if (footer > 18*s) {
    const y = r.y+r.h+footer*.5+6*s
    text(c,'双指缩放画面   ·   轻点图例看大图',cx(r),y,12*s,'#766b52')
  }
}
function dialog(c,l,state,images,levels) {
  const {s,sheet} = l, {body:r,close} = sheet
  const x = cx(r), y = r.y
  c.fillStyle = 'rgba(29,34,26,.52)'
  c.fillRect(0,0,l.w,l.h)
  raised(c,r,s,white,20,4)
  const win = state.modal === 'win'
  const reward = state.modal === 'reward'
  dot(c,cx(close),cy(close),13*s,paper,ink,1.4*s)
  for (const d of [-1,1]) path(c,[[cx(close)-4.5*s,cy(close)+4.5*s*d],[cx(close)+4.5*s,cy(close)-4.5*s*d]],null,ink,2*s)
  if (state.modal === 'rank') return leaderboard(c,l,state,levels)
  text(c,reward?'再来 3 次定位':win?'全部找到了！':state.level.items[state.item].name,
    x,y+31*s,21*s,ink,true)
  if (reward) {
    round(c,{x:x-46*s,y:y+66*s,w:92*s,h:65*s},14*s,green,ink,2*s)
    path(c,[[x-9*s,y+85*s],[x+14*s,y+98*s],[x-9*s,y+112*s]],white,ink,1.6*s)
    dot(c,x+44*s,y+125*s,21*s,gold,ink,1.8*s)
    text(c,'+3',x+44*s,y+125*s,18*s,ink,true)
    text(c,'完整看完视频，本关增加 3 次定位',x,y+171*s,15*s,ink,true)
    text(c,state.adMessage || '不看也能继续找，文字提示始终免费',x,y+207*s,13*s,green)
    label(c,sheet.left,'返回提示',s,paper)
    label(c,sheet.right,state.adBusy?'加载中…':'看视频领取',s,gold)
    return
  }
  if (win) {
    const all = levels.every(lev => {
      const p = state.progress[lev.page]
      return p && p.names && p.names.length === lev.items.length
    })
    dot(c,x,y+121*s,56*s,'#fff0b1')
    cat(c,x-50*s,y+76*s,1.92*s)
    spark(c,x-66*s,y+92*s,12*s,gold,ink)
    spark(c,x+66*s,y+144*s,9*s,gold,ink)
    spark(c,x+52*s,y+69*s,6*s,red)
    text(c,all?'恭喜你，整本画报都找齐了！':state.level.title+'  ·  找齐 '+state.found.length+' 件物品',x,y+194*s,16*s,green,true)
    text(c,state.untimed?'旧版续玩，重玩本关可计入排行':'本关用时  '+duration(state.elapsed),x,y+222*s,14*s,ink)
    label(c,sheet.left,'再玩一次',s,paper)
    label(c,sheet.right,all?'回到首页':'下一关',s,gold)
    return
  }
  const item = state.level.items[state.item], hint = state.modal === 'hint'
  icon(c,images,state.level.page,item,x,y+115*s,180*s,105*s)
  const message = hint ? item.tip : '仔细看看，它可能转了个方向。'
  const size = 14*s, max = Math.floor((r.w-36*s)/size)
  const rows = Math.ceil(message.length/max)
  const count = Math.ceil(message.length/rows)
  for (let i=0;i<rows;i++) {
    text(c,message.slice(i*count,(i+1)*count),x,y+(202+21*(i-(rows-1)/2))*s,size,hint?green:ink,hint)
  }
  label(c,sheet.left,'自己找',s,paper)
  label(c,sheet.right,hint?(state.credits?'定位 · 余 '+state.credits+' 次':'获取定位'):'给我提示',s,gold)
}

module.exports = function paint(c,l,state,images,levels,now) {
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.imageSmoothingEnabled = true
  c.imageSmoothingQuality = 'high'
  background(c,l,state)
  if (state.screen === 'tutorial') return tutorial(c,l,state)
  if (state.screen === 'home') {
    cover(c,l,state)
    if (state.modal === 'rank') dialog(c,l,state,images,levels)
    return
  }
  topbar(c,l,state)
  scene(c,l,state,images,now)
  tray(c,l,state,images)
  if (state.modal) dialog(c,l,state,images,levels)
}
