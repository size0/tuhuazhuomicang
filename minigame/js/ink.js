const ink = '#282b22', green = '#186b54', gold = '#ffcf4b'
const red = '#eb5137', mint = '#d7f0dd', paper = '#fff7e3'
const tau = Math.PI*2
function finish(c, fill, stroke, width) {
  if (fill) { c.fillStyle = fill; c.fill() }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke() }
}
function round(c,r,radius,fill,stroke,width=1) {
  const {x,y,w,h} = r
  const a = Math.min(radius,w/2,h/2)
  c.beginPath()
  c.moveTo(x+a,y)
  c.lineTo(x+w-a,y)
  c.quadraticCurveTo(x+w,y,x+w,y+a)
  c.lineTo(x+w,y+h-a)
  c.quadraticCurveTo(x+w,y+h,x+w-a,y+h)
  c.lineTo(x+a,y+h)
  c.quadraticCurveTo(x,y+h,x,y+h-a)
  c.lineTo(x,y+a)
  c.quadraticCurveTo(x,y,x+a,y)
  c.closePath()
  finish(c,fill,stroke,width)
}
function dot(c,x,y,r,fill,stroke,width=1) {
  c.beginPath()
  c.arc(x,y,r,0,tau)
  finish(c,fill,stroke,width)
}
function path(c,points,fill,stroke=ink,width=1.8) {
  c.beginPath()
  c.moveTo(points[0][0],points[0][1])
  for (let i=1;i<points.length;i++) {
    const p = points[i]
    if (p.length === 2) c.lineTo(p[0],p[1])
    else if (p.length === 4) c.quadraticCurveTo(...p)
    else c.bezierCurveTo(...p)
  }
  if (fill) c.closePath()
  finish(c,fill,stroke,width)
}
function text(c,str,x,y,size,color=ink,bold=false,align='center') {
  c.fillStyle = color
  c.font = (bold?'bold ':'')+Math.round(size)+'px sans-serif'
  c.textAlign = align
  c.textBaseline = 'middle'
  c.fillText(str,x,y)
}
function spark(c,x,y,r,color,outline) {
  const pts = []
  for (let i=0;i<8;i++) {
    const a = Math.PI*i/4, k = i%2 ? r*.35 : r
    pts.push([x+k*Math.cos(a)*.82,y+k*Math.sin(a)])
  }
  path(c,pts,color,outline || null,r*.14)
}
function check(c,x,y,r,color) {
  path(c,[[x-r*.6,y],[x-r*.12,y+r*.48],[x+r*.68,y-r*.53]],null,color,r*.32)
}
function lens(c,x,y,s,zoom) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  path(c,[[4,4],[10,10]],null,ink,5.3)
  path(c,[[5,5],[10,10]],null,red,2)
  dot(c,-1,-1,7.6,'#ddf4eb',ink,2.1)
  if (zoom) {
    path(c,[[-4,-1],[2,-1]],null,ink,1.7)
    path(c,[[-1,-4],[-1,2]],null,ink,1.7)
  } else path(c,[[-5,-1],[-5,-4,-2,-5]],null,'white',2.2)
  c.restore()
}
function bulb(c,x,y,s) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  path(c,[[-3,5],[-3,1,-7,1,-7,-4],[-7,-13,7,-13,7,-4],[7,1,3,1,3,5]],'#fff9d2')
  path(c,[[-3,8],[3,8]],null,ink,2.3)
  path(c,[[-1,11],[1,11]],null,ink,2)
  path(c,[[0,5],[0,0],[-2,-2],[0,0],[2,-2]],null,ink,1.3)
  path(c,[[-10,-8],[-12,-10]],null,ink,1.5)
  path(c,[[10,-8],[12,-10]],null,ink,1.5)
  c.restore()
}
// 手绘猫咪和放大镜，按 56 × 46 的局部坐标绘制。
function cat(c,x,y,s) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  path(c,[[6,21],[4,12,5,6,8,5],[11,4,17,9,20,12],[27,10,33,12],[39,5,42,5,44,6],
    [47,8,46,17,45,21],[55,37,41,43,25,43],[9,43,-2,36,6,21]],'#fffef6',ink,2.3)
  path(c,[[9,17],[8,9],[15,14]],'#ffa586',null)
  path(c,[[36,14],[42,9],[42,17]],'#ffa586',null)
  path(c,[[12,12],[13,0,34,-2,37,12]],gold,ink,1.9)
  path(c,[[23,3],[23,1],[27,1],[28,3]],gold,ink,1.6)
  path(c,[[11,12],[22,9,38,11],[46,11,43,15],[24,18,10,15],[8,14,11,12]],gold,ink,1.9)
  dot(c,15.6,25,2.5,ink)
  path(c,[[21,29],[23,28,26,29],[24,31,21,29]],ink,ink,1)
  path(c,[[19,32],[21,35,23.5,31],[25,35,28,32]],null,ink,1.6)
  path(c,[[10,31],[13,31]],null,'#fc9780',3.8)
  path(c,[[1,27],[8,29]],null,ink,1.35)
  path(c,[[1,34],[8,32]],null,ink,1.35)
  lens(c,37,26,1.36)
  dot(c,35,24.5,3.55,ink)
  dot(c,36.4,23.5,1.05,'white')
  path(c,[[29,21],[30,18,34,18]],null,'white',2.3)
  path(c,[[40,42],[36,38,40,34,43,35],[45,32,49,35,48,37],[52,41,45,45,40,42]],'#fffef6',ink,1.8)
  c.restore()
}
const white = '#fffefa'
const cx = r => r.x+r.w/2
const cy = r => r.y+r.h/2
function raised(c,r,s,fill,radius=10,depth=2.5) {
  round(c,{...r,x:r.x+1*s,y:r.y+depth*s},radius*s,ink)
  round(c,r,radius*s,fill,ink,1.7*s)
}
function label(c,r,str,s,fill) {
  raised(c,r,s,fill)
  text(c,str,cx(r),cy(r),16*s,fill === green ? white : ink,true)
}
function seal(c,x,y,s) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  c.rotate(.065)
  round(c,{x:-10,y:-18,w:20,h:36},4,'#c9442c',white,1)
  round(c,{x:-8.3,y:-16.3,w:16.6,h:32.6},2.5,null,'#fff0d5',.65)
  text(c,'怀',0,-7,13,white,true)
  text(c,'旧',0,7,13,white,true)
  c.restore()
}
module.exports = { ink,green,gold,red,mint,paper,tau,round,dot,path,text,spark,check,lens,bulb,cat,white,cx,cy,raised,label,seal }
