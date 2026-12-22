const key = 'huabao_friend_v1'
const scope = 'scope.WxFriendInteraction'
function score(levels, progress) {
  const times = {}
  let ms = 0
  for (const lev of levels) {
    const p = progress[lev.page]
    if (p && Number.isSafeInteger(p.bestMs) && p.bestMs > 0) {
      times[lev.page] = p.bestMs
      ms += p.bestMs
    }
  }
  return { v:1, total:levels.length, count:Object.keys(times).length, ms, times }
}
function duration(ms) {
  const sec = Math.floor(ms/1000)
  const pad = n => n < 10 ? '0'+n : String(n)
  if (sec >= 3600) return pad(Math.floor(sec/3600))+':'+pad(Math.floor(sec/60)%60)+':'+pad(sec%60)
  return pad(Math.floor(sec/60))+':'+pad(sec%60)
}
function api(wx, name, data = {}) {
  return new Promise((resolve,reject) => wx[name]({...data,success:resolve,fail:reject}))
}
// 主域仅能绘出共享画布，好友资料及名次留在开放数据域。
function create(wx, refresh) {
  let stages = require('./levels').map(level=>level.page)
  const result = { status:'idle', canvas:null }
  const joined = 'huabao.friends.optIn.v1'
  let context, generation = 0, timer, optedIn = false
  try { optedIn = wx.getStorageSync(joined) === true } catch (_) {}
  function remember(value) {
    optedIn = value
    try { wx.setStorageSync(joined,value) } catch (_) {}
  }
  const local = (() => {
    try {
      const info = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
      return info.platform === 'devtools'
    } catch (_) { return false }
  })()
  function hide() {
    generation++
    clearInterval(timer)
    if (context) {
      try { context.postMessage({type:'hide'}) } catch (_) {}
    }
    result.status = 'idle'
    result.canvas = null
  }
  function update(status) { result.status = status; refresh() }
  // 已加入榜单的玩家通关后静默更新。授权过期时等玩家再次主动打开。
  async function sync(value) {
    if (!optedIn || !value.count || local || !wx.getSetting) return
    try {
      if (wx.getPrivacySetting && (await api(wx,'getPrivacySetting')).needAuthorization) return
      const entry = await api(wx,'getSetting')
      if (!entry.authSetting || entry.authSetting[scope] !== true) return remember(false)
      wx.getOpenDataContext().postMessage({type:'sync',key,score:value,stages})
    } catch (_) { /* 下次打开榜单时再同步 */ }
  }
  async function show(value,area,dpr,settings=false) {
    hide()
    const id = generation
    if (!wx.getOpenDataContext || !wx.authorize || local) return update('local')
    update('loading')
    try {
      if (wx.requirePrivacyAuthorize) await api(wx,'requirePrivacyAuthorize')
    } catch (_) {
      if (id === generation) { remember(false); update('privacy') }
      return
    }
    if (id !== generation) return
    try {
      if (settings) {
        const access = await api(wx,'openSetting')
        if (!access.authSetting[scope]) throw Error('denied')
      } else await api(wx,'authorize',{scope})
    } catch (_) {
      if (id !== generation) return
      remember(false)
      return update('denied')
    }
    if (id !== generation) return
    remember(true)
    try {
      context = wx.getOpenDataContext()
      const canvas = context.canvas
      canvas.width = Math.round(area.w*dpr)
      canvas.height = Math.round(area.h*dpr*364/298)
      context.postMessage({type:'show',key,score:value,stages,width:canvas.width,height:canvas.height})
      result.canvas = canvas
      update('list')
      timer = setInterval(refresh,150)
    } catch (_) { update('error') }
  }
  function flip(type) {
    if (context && result.status === 'list') context.postMessage({type})
  }
  return { result, show, hide, flip, sync, setStages(ids) { stages = ids.slice() } }
}
module.exports = { score, duration, create }
