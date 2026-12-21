const {ink,green,gold,red,mint,round,dot,path,text,spark,cat,white,cx,cy,raised,label} = require('./ink')
const {score,duration} = require('./ranking')
const {seal} = require('./ink')

function book(c) {
  path(c,[[-13,-8],[0,-5],[13,-8],[13,10],[0,13],[-13,10]],green)
  path(c,[[-12,-11],[-5,-13,0,-9],[4,-13,12,-11],[12,6],[5,5,0,9],[-5,5,-12,6]],white)
  path(c,[[0,-9],[0,9]],null,ink,1.5)
  for (const i of [-1,1]) for (const j of [-5,0]) path(c,[[i*4,j],[i*8,j-1]],null,green,1.2)
}
function trophy(c) {
  for (const i of [-1,1]) path(c,[[i*8,-7],[i*14,-7],[i*14,1,i*7,2]],gold)
  path(c,[[-2,4],[2,4],[3,9],[6,10],[7,13],[-7,13],[-6,10],[-3,9]],gold)
  path(c,[[-9,-11],[9,-11],[9,10,-9,10,-9,-11]],gold)
  spark(c,0,-4,4,white)
}
function title(c) {
  c.save()
  c.translate(-14,5)
  c.scale(.93,.93)
  c.rotate(-.035)
  path(c,[[-150,99],[-32,79,145,93],[138,99],[159,104],[57,120,-145,115],[-137,108]],gold,null)
  const chars = require('./settings').title.slice(0,5)
  for (let i=0;i<chars.length;i++) {
    c.save()
    c.translate((i-2)*58,[81,76,82,77,82][i])
    c.rotate([-.13,.05,-.07,.04,.1][i])
    c.font = 'bold 56px sans-serif'
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    c.lineWidth = 10
    c.strokeStyle = ink
    c.strokeText(chars[i],0,3)
    c.lineWidth = 7
    c.strokeStyle = white
    c.strokeText(chars[i],0,0)
    c.fillStyle = i<2 ? green : ink
    c.fillText(chars[i],0,0)
    c.restore()
  }
  seal(c,169,83,1.55)
  c.restore()
}
function gear(c) {
  const teeth = []
  for (let i=0;i<8;i++) {
    for (const [shift,r] of [[-.5,10],[-.24,10],[-.18,13],[.18,13],[.24,10]]) {
      const a=(i+shift)*Math.PI/4
      teeth.push([r*Math.cos(a),r*Math.sin(a)])
    }
  }
  path(c,teeth,mint,ink,1.7)
  dot(c,0,0,4.1,white,ink,1.8)
}
function cover(c,l,state) {
  const {base,k,start,rank,settings} = l.cover
  const completed = state.level.items.length === state.found.length
  const continued = state.index !== 0 || state.found.length || state.elapsed
  const center = l.w/2
  c.save()
  c.translate(center,base)
  c.scale(k,k)
  title(c)
  dot(c,1,236,94,ink)
  dot(c,0,232,94,white,ink,2.5)
  if (state.avatar) {
    c.save()
    dot(c,0,232,87,green)
    c.clip()
    c.drawImage(state.avatar,-87,145,174,174)
    c.restore()
  } else cat(c,-76,172,2.8)
  spark(c,-106,181,11,gold,ink)
  spark(c,108,257,9,gold,ink)
  spark(c,119,238,5,red)
  const subtitle = completed ? '本册已通关' : !state.trained ? '新手关  ·  '+require('./practice').title : '第 '+(state.index+1)+' 关  ·  '+state.level.title
  text(c,subtitle,0,357,16,green,true)
  c.restore()
  raised(c,start,k,gold,19,4)
  text(c,completed?'再玩一轮':continued?'继续游戏':'开始游戏',center-10*k,cy(start),24*k,ink,true)
  const tx = center+62*k, ty = cy(start)
  path(c,[[tx-6*k,ty-8*k],[tx+7*k,ty],[tx-6*k,ty+8*k]],green,ink,1.8*k)
  for (const tile of [rank,settings]) {
    c.save()
    c.translate(cx(tile)-(tile===rank?39:25)*k,cy(tile))
    c.scale(k,k)
    if (tile===rank) trophy(c)
    else gear(c)
    c.restore()
    text(c,tile===rank?'好友排行':'设置',cx(tile)+15*k,cy(tile),17*k,ink,true)
  }
  path(c,[[center+13*k,rank.y+17*k],[center+13*k,rank.y+35*k]],null,'#c6b991',1.5*k)
}

function preferences(c,l,state) {
  const {s,sheet:{body,rows,guide}} = l
  text(c,'设置',cx(body),body.y+32*s,21*s,ink,true)
  rows.forEach((row,i) => {
    const on = state.prefs[['music','effects','vibration'][i]]
    const y=cy(row), x=row.x+row.w-64*s
    text(c,['背景音乐','游戏音效','震动反馈'][i],row.x+11*s,y,17*s,ink,true,'left')
    round(c,{x,y:y-14*s,w:57*s,h:28*s},14*s,on?green:'#e5e4da',ink,1.4*s)
    dot(c,x+(on?43:14)*s,y,10*s,white,ink,1.2*s)
    text(c,on?'开':'关',x+(on?16:41)*s,y,12*s,on?white:'#6c6e65',true)
    if (i<2) path(c,[[row.x+7*s,y+28*s],[row.x+row.w-7*s,y+28*s]],null,'#e6e1ce',s)
  })
  raised(c,guide,s,gold,13)
  c.save()
  c.translate(cx(guide)-53*s,cy(guide))
  c.scale(s,s)
  book(c)
  c.restore()
  text(c,'新手练习关',cx(guide)+15*s,cy(guide),17*s,ink,true)
}

function leaderboard(c,l,state,levels) {
  const {s,sheet} = l, {body:r,list,access} = sheet
  const {rank,progress} = state
  const x = cx(r), y = r.y
  c.save()
  c.translate(x-67*s,y+32*s)
  c.scale(s,s)
  trophy(c)
  c.restore()
  text(c,'微信好友榜',x+10*s,y+32*s,21*s,ink,true)
  text(c,'先比通关数，同关数比各关最佳用时之和',x,y+62*s,13*s,green)
  const summary = score(levels,progress)
  const cleared = '已通关 '+summary.count+' 关'
  const time = duration(summary.ms)
  if (rank.status === 'list') {
    text(c,'正在读取好友成绩…',x,cy(list),15*s,green)
    c.drawImage(rank.canvas,list.x,list.y,list.w,364*s)
    text(c,'只统计从头计时并完成的关卡',x,y+462*s,12*s,'#786b53')
    return
  } else if (rank.status === 'local') {
    round(c,list,12*s,mint)
    text(c,'我的成绩',x-75*s,list.y+30*s,14*s,green,true)
    text(c,'总用时',x+75*s,list.y+30*s,14*s,green,true)
    path(c,[[x,list.y+19*s],[x,list.y+86*s]],null,'#b5d8c7',1.3*s)
    text(c,cleared,x-75*s,list.y+66*s,18*s,ink,true)
    text(c,time,x+75*s,list.y+66*s,18*s,ink,true)
    text(c,'请在手机微信中查看好友排名',x,y+215*s,13*s,green)
    return
  } else {
    const denied = rank.status === 'denied'
    const messages = { denied:'允许微信好友关系后可查看排名',privacy:'查看好友榜需先同意隐私保护指引',error:'好友榜暂时无法加载' }
    text(c,messages[rank.status] || '正在连接微信…',x,cy(list)-28*s,15*s,green,true)
    if (messages[rank.status]) label(c,access,denied?'打开设置':'再试一次',s,gold)
  }
  round(c,{x:list.x,y:y+393*s,w:list.w,h:53*s},11*s,'#fff1bc')
  text(c,'本机',list.x+32*s,y+420*s,15*s,ink,true)
  text(c,cleared,x-32*s,y+420*s,15*s,green,true)
  text(c,time,list.x+list.w-13*s,y+420*s,15*s,ink,true,'right')
  text(c,'只统计从头计时并完成的关卡',x,y+462*s,12*s,'#786b53')
}
module.exports = { cover,preferences,leaderboard }
