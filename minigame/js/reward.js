// 仅在玩家主动调用 play 时创建广告，完成观看也必须等微信的关闭回调确认。
module.exports = function createReward(wx, adUnitId) {
  const id = typeof adUnitId === 'string' ? adUnitId.trim() : ''
  const available = !!(id && wx && typeof wx.createRewardedVideoAd === 'function')
  let cached, busy = false

  function play() {
    if (!available) return Promise.resolve('unavailable')
    if (busy) return Promise.resolve('busy')
    busy = true
    return new Promise(resolve => {
      let ad, done = false, shown = false
      let timer = setTimeout(fail, 20000)

      function finish(status) {
        if (done) return
        done = true
        clearTimeout(timer)
        if (ad) {
          try { ad.offClose(close) } catch (_) { cached = null }
          try { ad.offError(fail) } catch (_) { cached = null }
        }
        if (status === 'unavailable') cached = null
        busy = false
        resolve(status)
      }
      function fail() { finish('unavailable') }
      function close(result) {
        if (shown) finish(result && result.isEnded === true ? 'earned' : 'cancelled')
      }

      async function start() {
        ad = cached || wx.createRewardedVideoAd({ adUnitId:id })
        const methods = ['onClose','offClose','onError','offError','show']
        if (!ad || !methods.every(m => typeof ad[m] === 'function')) return fail()
        cached = ad
        ad.onError(fail)
        if (done) return
        ad.onClose(close)
        if (done) return
        try {
          await ad.show()
        } catch (_) {
          // 预加载未就绪时手动加载一次。过期的请求不得再次弹出广告。
          if (done || typeof ad.load !== 'function') return fail()
          await ad.load()
          if (done) return
          await ad.show()
        }
        if (done) return
        shown = true
        clearTimeout(timer)
        timer = setTimeout(fail, 300000)
      }
      start().catch(fail)
    })
  }
  return { available, play }
}
