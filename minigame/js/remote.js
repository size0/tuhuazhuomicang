const { normalize } = require('./catalog')
const { apiBase } = require('./settings')

// 仅首页和启动时刷新。当前关卡始终使用入场时的命中区和提示。
module.exports = function connect(wx,apply) {
  let pending = false, lastRequest = 0, revision = 0
  const cache = 'huabao.classic.config.v2'
  const partSize = 180000
  function remember(body) {
    const text = JSON.stringify(body)
    const count = Math.ceil(text.length/partSize)
    const prior = wx.getStorageSync(cache)
    const slot = prior && prior.slot===1 ? 0 : 1
    for (let i=0;i<count;i++) wx.setStorageSync(cache+'.'+slot+'.'+i,text.slice(i*partSize,(i+1)*partSize))
    wx.setStorageSync(cache,{count,slot})
    if (prior && wx.removeStorageSync) {
      for (let i=0;i<Math.min(100,prior.count);i++)
        wx.removeStorageSync(cache+'.'+prior.slot+'.'+i)
    }
  }
  function accept(body) {
    if (!body || !Number.isSafeInteger(body.revision) || body.revision <= revision) return
    const config = normalize(body.config)
    revision = body.revision
    apply(config)
    return true
  }
  function refresh() {
    if (!wx.request || !apiBase || pending || Date.now()-lastRequest < 15000) return
    pending = true
    lastRequest = Date.now()
    try {
      wx.request({
        url:apiBase+'catalog',method:'GET',timeout:4500,
        success(res) {
          if (res.statusCode !== 200) return
          try {
            if (accept(res.data)) remember(res.data)
          } catch (_) { console.warn('关卡配置未更新，保留可用版本') }
        },
        complete(){ pending = false }
      })
    } catch (_) { pending = false }
  }
  function record(event,page) {
    if (!wx.request || !apiBase) return
    try {
      const info = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
      if (info.platform === 'devtools') return
      wx.request({url:apiBase+'event',method:'POST',timeout:3500,
        header:{'Content-Type':'application/json'},data:{event,page},fail(){}})
    } catch (_) { /* 离线时不阻塞游戏 */ }
  }
  try {
    const meta = wx.getStorageSync(cache)
    if (meta && Number.isInteger(meta.count) && meta.count>0 && meta.count<=100) {
      let data = ''
      for (let i=0;i<meta.count;i++) data += wx.getStorageSync(cache+'.'+meta.slot+'.'+i)
      accept(JSON.parse(data))
    } else {
      const prior = wx.getStorageSync('huabao.classic.config.v1')
      if (prior && prior.config) apply(normalize(prior.config))
    }
  } catch (_) { /* 使用包内原图和关卡 */ }
  return {refresh,record}
}
