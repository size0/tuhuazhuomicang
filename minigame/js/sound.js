'use strict'

// 音频加载和解码失败时仍然可以正常找物。
module.exports = function createSound(wx) {
  const active = new Set()
  let track = 'home', music = null, win = null, lastMiss = -Infinity
  let ready = false, loading = false, suspended = false, interrupted = false
  let musicEnabled = true, effectsEnabled = true
  const blocked = () => suspended || interrupted
  const available = typeof wx.createInnerAudioContext === 'function'

  function release(ctx) {
    if (!ctx || (ctx !== music && !active.has(ctx))) return
    if (ctx === music) music = null
    if (ctx === win) {
      win = null
      if (music) {
        try { music.volume = .70 } catch (_) { release(music) }
      }
    }
    active.delete(ctx)
    try { ctx.destroy() } catch (_) {}
  }

  function effect(name) {
    if (!available || !effectsEnabled || blocked()) return
    if (name === 'miss') {
      const now = Date.now()
      if (now - lastMiss < 350) return
      lastMiss = now
    }
    let ctx
    try {
      // 限制连续点击的叠音，并在离开通关页时收掉上一段庆祝声。
      if (win) release(win)
      if (active.size >= 3) release(active.values().next().value)
      ctx = wx.createInnerAudioContext()
      active.add(ctx)
      ctx.onEnded(() => release(ctx))
      ctx.onError(() => release(ctx))
      if (name === 'clear' || name === 'all_clear') {
        win = ctx
        if (music) music.volume = .25
      }
      ctx.volume = .85
      ctx.src = 'assets/sfx/' + name + '.mp3'
      ctx.play()
    } catch (_) { release(ctx) }
  }

  function sync() {
    if (!available) return
    if (blocked()) {
      for (const ctx of active) release(ctx)
      if (music) {
        try { music.pause() } catch (_) { release(music) }
      }
      return
    }
    if (!musicEnabled) return
    if (!ready) {
      if (loading) return
      const load = wx.loadSubpackage || wx.loadSubPackage
      if (load) {
        loading = true
        try {
          load.call(wx, {
            name:'music',
            success() { loading = false; ready = true; sync() },
            fail() { loading = false; console.warn('配乐分包暂不可用，将在下次切换场景时重试') }
          })
        } catch (_) { loading = false }
        return
      }
      ready = true
    }
    try {
      if (music) {
        if (music.paused) music.play()
        return
      }
      const ctx = wx.createInnerAudioContext()
      music = ctx
      ctx.onError(err => {
        if (music !== ctx) return
        console.warn('配乐播放失败',track,err && err.errCode)
        release(ctx)
      })
      if (ctx.onPlay) ctx.onPlay(() => {
        if (music === ctx && blocked()) sync()
      })
      ctx.loop = true
      ctx.volume = win ? .25 : .70
      ctx.src = 'music/' + track + '.mp3'
      ctx.play()
    } catch (_) { release(music) }
  }

  if (wx.onAudioInterruptionBegin && wx.onAudioInterruptionEnd) {
    wx.onAudioInterruptionBegin(() => { interrupted = true; sync() })
    wx.onAudioInterruptionEnd(() => { interrupted = false; sync() })
  }
  function scene(name) {
    if (name !== track) {
      track = name
      release(music)
    }
    sync()
  }
  function suspend(value) { suspended = value; sync() }
  function configure(prefs) {
    const resume = !musicEnabled && prefs.music
    musicEnabled = prefs.music
    effectsEnabled = prefs.effects
    if (!effectsEnabled) for (const ctx of active) release(ctx)
    if (!musicEnabled) release(music)
    if (resume) sync()
  }
  function gesture() {
    if (musicEnabled && ready && (!music || music.paused)) sync()
  }
  return { scene, effect, suspend, gesture, configure }
}
