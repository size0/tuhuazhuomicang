const { normalize } = require('./catalog')
const { apiBase } = require('./settings')

// 仅首页和启动时刷新。当前关卡始终使用入场时的命中区和提示。
module.exports = function connect(wx,apply) {
  let pending = false, lastRequest = 0, revision = 0
  const cache = 'huabao.classic.config.v1'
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
        url:apiBase+'config',method:'GET',timeout:4500,
        success(res) {
          if (res.statusCode !== 200) return
          try {
            if (accept(res.data)) wx.setStorageSync(cache,res.data)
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
  try { accept(wx.getStorageSync(cache)) } catch (_) { /* 使用包内原图和关卡 */ }
  return {refresh,record}
}
