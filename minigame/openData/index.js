// 好友信息只在开放数据域处理。主域设置共享画布尺寸，再发来显示或翻页请求。
const canvas = wx.getSharedCanvas()
const ctx = canvas.getContext('2d')
const key = 'huabao_friend_v1', perPage = 5
const ink = '#282b22', green = '#186b54', quiet = '#786f57'
const crownColors = ['#ffcf4b','#cdd9df','#e6a06d']
let rows = [], page = 0, request = 0, timer
let syncFailed = false, queue = Promise.resolve(), writing = false
let stages = []
let profile, avatars = new Map()
function identity(user) {
  return {id:user.openid || user.openId || '',url:user.avatarUrl || ''}
}
function portrait(url,x,y) {
  if (url && !avatars.has(url) && wx.createImage) {
    const cache = avatars
    cache.set(url,null)
    try {
      const image = wx.createImage()
      image.onload = () => {
        if (cache !== avatars) return
        cache.set(url,image)
        if (rows.length) draw()
      }
      image.onerror = () => {}
      image.src = url
    } catch (_) {}
  }
  ctx.save()
  ctx.beginPath()
  ctx.arc(x,y,14,0,Math.PI*2)
  ctx.clip()
  ctx.fillStyle = '#e1f3e9'
  ctx.fillRect(x-14,y-14,28,28)
  const image = avatars.get(url)
  if (image) ctx.drawImage(image,x-14,y-14,28,28)
  else {
    ctx.translate(x,y)
    ctx.beginPath()
    ctx.moveTo(-10,-9)
    ctx.lineTo(-4,-6)
    ctx.lineTo(4,-6)
    ctx.lineTo(10,-9)
    ctx.lineTo(10,3)
    ctx.quadraticCurveTo(0,15,-10,3)
    ctx.closePath()
    ctx.fillStyle = '#fffdf5'
    ctx.fill()
    ctx.strokeStyle = ink
    ctx.lineWidth = 1.4
    ctx.stroke()
    text('•ᴗ•',0,1,10)
  }
  ctx.restore()
}
const positive = n => Number.isSafeInteger(n) && n > 0
// 新增关卡后，旧包保存的较小关卡总数仍有效。
const valid = s => s && s.v === 1 && positive(s.total) && s.total <= stages.length &&
  positive(s.count) && s.count <= s.total && positive(s.ms)
const compare = (a,b) => b.count-a.count || a.ms-b.ms
// 好友只读汇总。成绩较多时把个人明细分开，确保单个键和值合计不超过 1024 字节。
const partSize = 25
const partKey = i => key+'_'+i
function encodeScore(score) {
  const value = JSON.stringify(score)
  if (key.length+value.length <= 1024) return [{key,value}]
  const {times,...summary} = score
  const ids = Object.keys(times)
  const parts = []
  for (let offset=0;offset<ids.length;offset+=partSize) {
    const block = {}
    for (const id of ids.slice(offset,offset+partSize)) block[id] = times[id]
    parts.push({key:partKey(parts.length),value:JSON.stringify(block)})
  }
  return [{key,value:JSON.stringify({...summary,parts:parts.length})},...parts]
}
function readParts(score,entries) {
  if (score.parts === undefined) return true
  if (score.parts !== Math.ceil(score.count/partSize)) return false
  const times = {}
  let ms = 0
  for (let i=0;i<score.parts;i++) {
    const part = entries.find(e=>e && e.key===partKey(i))
    if (!part) return false
    const block = JSON.parse(part.value)
    for (const id of Object.keys(block)) {
      if (!positive(block[id]) || !stages.includes(Number(id)) || times[id]) return false
      times[id] = block[id]
      ms += block[id]
    }
  }
  if (Object.keys(times).length !== score.count || ms !== score.ms) return false
  score.times = times
  return true
}

function parse(friend) {
  if (!friend || !Array.isArray(friend.KVDataList)) return null
  const entry = friend.KVDataList.find(kv => kv && kv.key === key)
  if (!entry) return null
  let score
  try { score = JSON.parse(entry.value) } catch (_) { return null }
  if (!valid(score)) return null
  const nickname = typeof friend.nickname === 'string' ? friend.nickname.trim() : ''
  return { ...identity(friend),name:nickname || '微信好友', count:score.count, ms:score.ms }
}

function merge(local,old) {
  const times = {}
  let ms = 0
  for (const stage of stages) {
    const a = local.times && local.times[stage]
    const b = old && old.times && old.times[stage]
    if (!positive(a) && !positive(b)) continue
    times[stage] = Math.min(positive(a) ? a : Infinity,positive(b) ? b : Infinity)
    ms += times[stage]
  }
  const best = { v:1,total:stages.length,count:Object.keys(times).length,ms,times }
  if (!valid(best)) throw Error('Invalid times')
  // 旧版只有汇总分，不能推断它和本机成绩分别来自哪些关卡。
  return old && compare(best,old) >= 0 ? null : best
}

function cloud(method,options) {
  const write = method === 'setUserCloudStorage'
  return new Promise((resolve,reject) => {
    // 写入超时不代表平台已取消，在收到明确回执以前不再发起并行写。
    const timeout = setTimeout(reject,3500)
    if (write) writing = true
    let settled = false
    function finish(cb,value) {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (write) writing = false
      cb(value)
    }
    try {
      options.success = data => finish(resolve,data)
      options.fail = err => finish(reject,err)
      wx[method](options)
    } catch (err) { finish(reject,err) }
  })
}

function sync(local,id) {
  const stale = () => id !== undefined && id !== request
  queue = queue.then(() => {
    if (stale() || !valid(local) || writing) return false
    const keyList = [key]
    if (stages.length>partSize) {
      for (let i=0;i<Math.ceil(stages.length/partSize);i++) keyList.push(partKey(i))
    }
    return cloud('getUserCloudStorage',{keyList}).then(res => {
      if (stale() || !res || !Array.isArray(res.KVDataList)) return false
      const entry = res.KVDataList.find(item => item && item.key === key)
      const old = entry && JSON.parse(entry.value)
      if (entry && (!valid(old) || !readParts(old,res.KVDataList))) return false
      const best = merge(local,old)
      if (!best) return true
      return cloud('setUserCloudStorage',{KVDataList:encodeScore(best)}).then(() => true)
    })
  }).catch(() => false)
  return queue
}

function duration(ms) {
  const pad = n => n < 10 ? '0'+n : String(n)
  const sec = Math.floor(ms / 1000)
  if (sec >= 3600) return pad(Math.floor(sec/3600))+':'+pad(Math.floor(sec/60)%60)+':'+pad(sec%60)
  return pad(Math.floor(sec / 60)) + ':' + pad(sec % 60)
}

function text(value,x,y,size,color=ink,align='center',maxWidth=0) {
  ctx.font = 'bold '+size+'px sans-serif'
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  if (maxWidth && ctx.measureText(value).width > maxWidth) {
    const chars = Array.from(value).slice(0,20)
    while (chars.length && ctx.measureText(chars.join('')+'…').width > maxWidth) chars.pop()
    value = chars.join('')+'…'
  }
  ctx.fillText(value,x,y)
}

function drawRank(rank,y) {
  if (rank > crownColors.length) return text(String(rank),22,y,13,quiet)
  ctx.save()
  ctx.translate(22,y)
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.55
  ctx.fillStyle = crownColors[rank-1]
  ctx.strokeStyle = ink
  ctx.beginPath()
  ctx.moveTo(-10,10)
  ctx.lineTo(-13,-7)
  ctx.lineTo(-6,-3)
  ctx.lineTo(0,-11)
  ctx.lineTo(6,-3)
  ctx.lineTo(13,-7)
  ctx.lineTo(10,10)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  text(String(rank),0,2,12,ink)
  ctx.restore()
}

function draw(message,detail) {
  ctx.clearRect(0,0,canvas.width,canvas.height)
  ctx.save()
  ctx.scale(canvas.width/300,canvas.height/364)
  ctx.fillStyle = '#fffefa'
  ctx.fillRect(0,0,300,298)
  if (message) {
    text(message,150,133,17,green)
    if (detail) text(detail,150,164,13,quiet)
  } else {
    ctx.fillStyle = '#e5f3e4'
    ctx.fillRect(0,0,300,31)
    text('名次',22,16,12,green)
    text('微信好友',47,16,12,green,'left')
    text('已通关',190,16,12,green)
    text('总用时',290,16,12,green,'right')
    const start = page*perPage, pages = Math.ceil(rows.length/perPage)
    rows.slice(start,start+perPage).forEach((r,i) => {
      const y = 54+45*i, rank = start+i+1
      ctx.fillStyle = '#eee7d2'
      ctx.fillRect(0,y+22,300,1)
      drawRank(rank,y)
      portrait(r.url,58,y)
      text(r.name,78,y,13,ink,'left',79)
      text(r.count+' 关',190,y,13,green)
      text(duration(r.ms),292,y,13,ink,'right',73)
    })
    if (page > 0) text('‹ 上一页',50,279,13,green)
    if (!syncFailed) text((page+1)+' / '+pages,150,279,13,quiet)
    if (page+1 < pages) text('下一页 ›',250,279,13,green)
  }
  if (syncFailed) text('成绩未同步',150,279,12,'#a94a24')
  if (rows.length) {
    const id = profile && profile.id
    const index = id ? rows.findIndex(r=>r.id===id) : -1
    const me = rows[index]
    ctx.fillStyle = '#fff1bc'
    ctx.fillRect(0,311,300,53)
    portrait((me && me.url) || (profile && profile.url),25,337)
    text('我的排名',49,327,12,quiet,'left')
    text(me ? '第 '+(index+1)+' 名' : id ? '暂无排名' : '暂未获取',49,347,14,ink,'left')
    if (me) {
      text('已通关 '+me.count+' 关',166,337,13,green)
      text(duration(me.ms),292,337,13,ink,'right')
    }
  }
  ctx.restore()
}

function load(id) {
  draw('正在读取好友成绩…')
  // 关闭、重开榜单或超时后，先前请求的回调不能盖住新画面。
  function finish(data,err) {
    if (request !== id) return
    request++
    clearTimeout(timer)
    if (!Array.isArray(data)) {
      if (/auth|deny|permission|授权/i.test(err && err.errMsg)) {
        draw('需要好友关系授权','请允许读取好友成绩后再试')
      } else draw('暂时无法读取好友榜','请检查网络后重新打开榜单重试')
      return
    }
    rows = data.map(parse).filter(Boolean).sort(compare)
    if (rows.length) draw()
    else draw('暂无通关成绩','通关后再和好友比一比吧')
  }
  timer = setTimeout(() => finish(null),8000)
  try {
    wx.getFriendCloudStorage({
      keyList:[key],
      success:result => finish(result && result.data),
      fail:err => finish(null,err)
    })
  } catch (err) { finish(null,err) }
}

wx.onMessage(msg => {
  if (!msg) return
  if ((msg.type === 'show' || msg.type === 'sync') && msg.key === key && (!stages.length || msg.stages)) {
    if (!Array.isArray(msg.stages) || !msg.stages.length || !msg.stages.every(positive) ||
        new Set(msg.stages).size !== msg.stages.length) return
    if (msg.stages.length>=stages.length && stages.every(id=>msg.stages.includes(id))) stages = msg.stages.slice()
  }
  if (msg.type === 'sync' && msg.key === key && msg.score && msg.score.count > 0) {
    sync(msg.score)
    return
  }
  if (msg.type === 'hide' || (msg.type === 'show' && msg.key === key)) {
    const id = ++request
    clearTimeout(timer)
    rows = []
    avatars = new Map()
    profile = null
    if (msg.type === 'show' && wx.getUserInfo) {
      const session = avatars
      cloud('getUserInfo',{openIdList:['selfOpenId']}).then(res=>{
        if (session !== avatars || !res || !res.data || !res.data[0]) return
        profile = identity(res.data[0])
        if (rows.length) draw()
      }).catch(()=>{})
    }
    page = 0
    syncFailed = false
    if (msg.type === 'hide') ctx.clearRect(0,0,canvas.width,canvas.height)
    else if (!msg.score || !msg.score.count) load(id)
    else {
      draw('正在同步通关成绩…')
      sync(msg.score,id).then(ok => {
        if (request !== id) return
        syncFailed = !ok
        load(id)
      })
    }
  } else if (rows.length && (msg.type === 'next' || msg.type === 'prev')) {
    const last = Math.ceil(rows.length/perPage)-1
    page = Math.max(0,Math.min(last,page+(msg.type === 'next' ? 1 : -1)))
    draw()
  }
})
