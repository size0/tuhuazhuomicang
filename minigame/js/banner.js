// 微信原生广告在画布上层。只使用能报告实际宽高的横幅，避免遮住图例。
module.exports = function createBanner(wx,onSpace) {
  let active, visible = false, stopped = false, space = 0
  let failedKey, retryAt = 0, closedId

  function reserve(px) {
    if (space === px) return
    space = px
    onSpace(px)
  }
  function release(slot) {
    if (!slot || active !== slot) return
    active = null
    clearTimeout(slot.timer)
    if (slot.ad) {
      for (const name of Object.keys(slot.listeners)) {
        try { slot.ad['off'+name](slot.listeners[name]) } catch (_) {}
      }
      try { slot.ad.destroy() } catch (_) {}
    }
    reserve(0)
  }
  function attach(key,method,id,w,h,top,bottom) {
    const slot = {key,listeners:{},phase:'idle'}
    active = slot
    function fail() {
      if (active !== slot) return
      failedKey = key
      retryAt = Date.now()+30000
      release(slot)
    }
    function close() {
      if (active !== slot) return
      closedId = id
      release(slot)
    }
    function timeout() {
      clearTimeout(slot.timer)
      slot.timer = setTimeout(fail,12000)
    }
    const width = Math.floor(Math.min(w,420))
    const style = {left:(w-width)/2,top:h-bottom-90,width}
    try {
      const options = {adUnitId:id,style}
      if (method === 'createBannerAd') style.height = 90
      else { options.adIntervals = 60; style.fixed = true }
      const ad = slot.ad = wx[method](options)
      if (!ad || !ad.style || typeof ad.destroy !== 'function') return fail()
      function listen(name,fn) {
        if (typeof ad['on'+name] !== 'function') return
        slot.listeners[name] = fn
        ad['on'+name](fn)
      }
      function resize(size) {
        if (active !== slot) return
        const rw = size && size.width, rh = size && size.height
        if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw<=0 || rh<=0) return fail()
        if (rw>w || h-top-bottom-rh-6<544 || rh>(h-top-bottom)*.2) return fail()
        slot.height = Math.ceil(rh)
        try {
          ad.style.left = (w-rw)/2
          ad.style.top = h-bottom-slot.height
        } catch (_) { return fail() }
        slot.refresh()
      }
      slot.refresh = () => {
        if (active !== slot || !slot.loaded || !slot.height) return
        if (slot.phase === 'showing' && !visible) return release(slot)
        if (slot.phase === 'showing' || slot.phase === 'hiding') return
        const shown = slot.phase === 'shown'
        if (shown === visible) {
          clearTimeout(slot.timer)
          return reserve(shown ? slot.height+6 : 0)
        }
        const show = visible
        slot.phase = show ? 'showing' : 'hiding'
        timeout()
        try {
          const result = show ? ad.show() : ad.hide()
          if (!show) reserve(0)
          Promise.resolve(result).then(() => {
            if (active !== slot) return
            clearTimeout(slot.timer)
            slot.phase = show ? 'shown' : 'idle'
            slot.refresh()
          },fail)
        } catch (_) { fail() }
      }
      timeout()
      listen('Error',fail)
      listen('Close',close)
      listen('Hide',() => {
        if (active !== slot || slot.phase !== 'shown') return
        try { if (!ad.isShow || !ad.isShow()) close() } catch (_) { fail() }
      })
      listen('Resize',resize)
      listen('Load',() => {
        if (active !== slot) return
        slot.loaded = true
        if (!slot.height && ad.style.realWidth && ad.style.realHeight) {
          resize({width:ad.style.realWidth,height:ad.style.realHeight})
        } else slot.refresh()
      })
    } catch (_) { fail() }
  }
  function update({enabled,adUnitId,format,w,h,top=0,bottom=0,visible:show}) {
    if (stopped) return
    visible = show === true
    const id = typeof adUnitId === 'string' ? adUnitId.trim() : ''
    const custom = format ? format === 'custom' : typeof wx.createCustomAd === 'function'
    const method = custom ? 'createCustomAd' : 'createBannerAd'
    if (!enabled || !id || id === closedId || typeof wx[method] !== 'function' ||
        ![w,h,top,bottom].every(Number.isFinite) || top<0 || bottom<0 ||
        w<300 || h-top-bottom<598) return release(active)
    const key = [id,method,w,h,top,bottom].join(':')
    if (active && active.key !== key) release(active)
    if (active) return active.refresh()
    if (!visible || (failedKey === key && Date.now()<retryAt)) return
    attach(key,method,id,w,h,top,bottom)
  }
  return {update,destroy() { stopped = true; release(active) }}
}
