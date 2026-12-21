const {ink,green,gold,red,mint,paper,round,dot,path,text,spark,check,cat,white,cx,cy,raised,label} = require('./ink')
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
function picture(c, image,source,r,k) {
  c.save()
  round(c,r,9*k,'white')
  c.clip()
  if (image) c.drawImage(image,...source,r.x,r.y,r.w,r.h)
  c.restore()
  round(c,r,9*k,null,ink,1.7*k)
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
function cover(c,l,state) {
  const { base,k,start,guide,rank } = l.cover
  const completed = state.level.items.length === state.found.length
  const continued = state.index !== 0 || state.found.length || state.elapsed
  const center = l.w/2
  c.save()
  c.translate(center,base)
  c.scale(k,k)
  // 封面按当前关卡取景，保留主角，避开相邻页的图例。
  c.save()
  c.translate(0,272)
  c.rotate(.085)
  round(c,{x:-151,y:-124,w:302,h:248},11,green,ink,2.3)
  c.restore()
  c.save()
  c.translate(0,272)
  c.rotate(-.042)
  raised(c,{x:-151,y:-126,w:302,h:252},1,white,12,4)
  const page = state.level.page
  const crop = {
    6:[315,439,828,630], 49:[209,251,1019,775], 25:[115,501,974,741],
    5:[66,557,1008,767], 56:[216,413,1060,806]
  }
  picture(c,page===6?state.cover:state.preview,crop[page],{x:-142,y:-117,w:284,h:216},1)
  for (const d of [-1,1]) {
    c.save()
    c.translate(d*114,-115)
    c.rotate(d*.48)
    path(c,[[-30,-9],[31,-9],[27,-4],[31,0],[28,4],[31,8],[-31,8],[-28,4],[-31,0],[-28,-4]],'rgba(255,211,86,.88)','#b79445',.8)
    c.restore()
  }
  c.restore()
  spark(c,-163,73,10,red,ink)
  spark(c,151,31,10,gold,ink)
  spark(c,171,51,5,red)
  title(c)
  cat(c,-157,317,2.16)
  c.save()
  c.translate(46,380)
  c.rotate(-.04)
  raised(c,{x:-100,y:-20,w:200,h:40},1,green,8)
  text(c,completed?'本册已通关':'第 '+(state.index+1)+' 关  '+state.level.title,0,0,state.level.title.length>6?15:17,white,true)
  c.restore()
  spark(c,158,324,10,gold,ink)
  spark(c,-163,239,12,gold,ink)
  c.restore()
  raised(c,start,k,gold,19,5)
  text(c,completed?'再玩一轮':continued?'继续游戏':'开始游戏',center-11*k,cy(start),25*k,ink,true)
  const tx = center+68*k, ty = cy(start)
  path(c,[[tx-6*k,ty-9*k],[tx+8*k,ty],[tx-6*k,ty+9*k]],green,ink,2*k)
  for (const tile of [guide,rank]) {
    raised(c,tile,k,white,15,3)
    c.save()
    c.translate(tile.x+26*k,cy(tile))
    c.scale(k,k)
    if (tile === guide) book(c)
    else trophy(c)
    c.restore()
    text(c,tile === guide?'新手教程':'好友排行',cx(tile)+15*k,cy(tile),17*k,ink,true)
  }
}

function tutorial(c,l,state) {
  const {card,example,sample,target,skip,finish,k,y} = l.guide
  const step = state.step, x = l.w/2
  const yy = n => y+n*k
  text(c,'新手教程',card.x+3*k,cy(skip),21*k,ink,true,'left')
  text(c,state.fromStart?'跳过  ›':'返回首页',cx(skip),cy(skip),15*k,green,true)
  raised(c,card,k,white,18,4)
  for (let i=0;i<3;i++) {
    round(c,{x:x+(i-1)*32*k-12*k,y:yy(69),w:24*k,h:5*k},3*k,i<=step?green:'#e9e6d9')
  }
  text(c,['先看看要找的物品','找出藏在画里的苹果','找到啦！'][step],x,yy(96),20*k,ink,true)
  text(c,['点一下下方的苹果图例','仔细看看乌龟背上的花纹','红圈标出位置，图例也打勾了'][step],x,yy(122),14*k,green)
  picture(c,state.cover,[730,1046,387,274],example,k)
  if (!state.cover) text(c,state.coverFailed?'图片未载入，轻点重试':'正在翻开画报…',x,cy(example),15*k,green)
  else if (step === 2) {
    dot(c,cx(target),cy(target),37*k,null,white,6*k)
    dot(c,cx(target),cy(target),37*k,null,red,3*k)
    spark(c,cx(target)+43*k,cy(target)-21*k,10*k,gold,ink)
  }
  round(c,sample,12*k,step===2 ? mint : white,step===0 ? gold : green,step===0?4*k:1.8*k)
  if (state.cover) c.drawImage(state.cover,44,606,84,97,x-18*k,sample.y+8*k,36*k,42*k)
  text(c,'苹果',x,sample.y+62*k,15*k,ink,true)
  if (!step) {
    path(c,[[x+88*k,yy(398)],[x+71*k,yy(393),x+54*k,yy(408)]],null,red,3*k)
    path(c,[[x+58*k,yy(396)],[x+54*k,yy(408)],[x+67*k,yy(408)]],null,red,3*k)
  }
  if (step === 2) {
    dot(c,sample.x+sample.w-4*k,sample.y+5*k,12*k,green)
    check(c,sample.x+sample.w-4*k,sample.y+5*k,10*k,white)
    label(c,finish,state.fromStart?'开始找物':'学会了，回首页',k,gold)
  } else {
    text(c,step===0?'双指放大画面，单指拖动查看':'卡住时，点「提示」免费看文字线索',x,yy(485),15*k,ink,true)
    text(c,step===0?'练习不会改变游戏进度':'每关有一次免费定位',x,yy(514),13*k,'#786b53')
  }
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
  if (rank.status === 'list') {
    text(c,'正在读取好友成绩…',x,cy(list),15*s,green)
    c.drawImage(rank.canvas,list.x,list.y,list.w,list.h)
  } else if (rank.status === 'local') {
    round(c,{...list,h:35*s},8*s,mint)
    text(c,'我的最佳成绩',x,list.y+18*s,15*s,green,true)
    levels.forEach((lev,i) => {
      const p = progress[lev.page], ty = list.y+(61+i*43)*s
      text(c,'第 '+(i+1)+' 关  '+lev.title,list.x+8*s,ty,14*s,ink,true,'left')
      text(c,p && p.bestMs ? duration(p.bestMs) : '暂无成绩',list.x+list.w-8*s,ty,14*s,p && p.bestMs ? green : '#827860',false,'right')
    })
    text(c,'请在手机微信中查看好友排名',x,list.y+279*s,13*s,green)
  } else {
    const denied = rank.status === 'denied'
    const messages = { denied:'允许微信好友关系后可查看排名',privacy:'查看好友榜需先同意隐私保护指引',error:'好友榜暂时无法加载' }
    text(c,messages[rank.status] || '正在连接微信…',x,cy(list)-28*s,15*s,green,true)
    if (messages[rank.status]) label(c,access,denied?'打开设置':'再试一次',s,gold)
  }
  const summary = score(levels,progress)
  round(c,{x:list.x,y:y+393*s,w:list.w,h:53*s},11*s,'#fff1bc')
  text(c,'本机',list.x+32*s,y+420*s,15*s,ink,true)
  text(c,summary.count+' / '+levels.length+' 关',x-32*s,y+420*s,16*s,green,true)
  text(c,duration(summary.ms),list.x+list.w-13*s,y+420*s,15*s,ink,true,'right')
  text(c,'只统计从头计时并完成的关卡',x,y+462*s,12*s,'#786b53')
}
module.exports = { cover,tutorial,leaderboard }
