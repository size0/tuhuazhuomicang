'use strict'

const assert = require('node:assert/strict')
const createBanner = require('../minigame/js/banner')
const tick = () => new Promise(resolve => setImmediate(resolve))
const screen = {enabled:true,visible:true,adUnitId:'adunit-test',w:390,h:844,top:47,bottom:34}

function mock() {
  const calls = [], spaces = []
  function make(format,options) {
    const events = {}
    const ad = {
      format, options, style:options.style, events, shown:0, hidden:0, destroyed:0,
      show() { ad.shown++; return Promise.resolve() },
      hide() { ad.hidden++; return Promise.resolve() },
      destroy() { ad.destroyed++ }
    }
    for (const name of ['Resize','Load','Error','Close','Hide']) {
      ad['on'+name] = fn => { events[name] = fn }
      ad['off'+name] = fn => { if (events[name] === fn) delete events[name] }
    }
    calls.push(ad)
    return ad
  }
  const wx = {createCustomAd:options => make('custom',options),createBannerAd:options => make('banner',options)}
  const service = createBanner(wx,n => spaces.push(n))
  return {wx,calls,spaces,service,update:opts => service.update({...screen,...opts})}
}

async function run() {
  const a = mock()
  for (const opts of [{enabled:false},{adUnitId:' '},{visible:false},{w:290},{w:320,h:568,top:20,bottom:0}]) {
    a.update(opts)
  }
  assert.equal(a.calls.length,0)
  a.update()
  const first = a.calls[0]
  assert.equal(first.format,'custom')
  first.events.Load()
  await tick()
  assert.equal(first.shown,0,'unknown dimensions must not cover gameplay')
  first.events.Resize({width:350,height:70})
  await tick()
  assert.equal(first.style.top,740)
  assert.equal(first.style.left,20)
  assert.deepEqual(a.spaces,[76])
  first.events.Resize({width:330,height:63})
  a.update()
  assert.deepEqual(a.spaces,[76,69])
  assert.equal(first.shown,1)
  a.update({visible:false})
  assert.equal(a.spaces.at(-1),0)
  first.events.Resize({width:355,height:66})
  a.update()
  await tick()
  assert.equal(a.calls.length,1,'reuse a hidden ad')
  assert.equal(first.shown,2)
  assert.equal(a.spaces.at(-1),72)
  const stale = {...first.events}
  a.update({w:430,h:932,bottom:24})
  assert.equal(first.destroyed,1)
  assert.equal(a.spaces.at(-1),0)
  const next = a.calls[1]
  next.events.Resize({width:390,height:85})
  next.events.Load()
  await tick()
  stale.Error()
  stale.Resize({width:340,height:100})
  assert.equal(next.style.top,823)
  assert.equal(next.style.left,20)
  assert.equal(a.spaces.at(-1),91)
  next.events.Close()
  a.update({w:430,h:932,bottom:24})
  assert.equal(a.spaces.at(-1),0)
  assert.equal(a.calls.length,2,'honor user close')
  a.service.destroy()

  const b = mock()
  delete b.wx.createCustomAd
  b.update({format:'custom'})
  assert.equal(b.calls.length,0,'do not send a custom template ID to a different API')
  b.update()
  const legacy = b.calls[0]
  assert.equal(legacy.format,'banner')
  Object.assign(legacy.style,{realHeight:68,realWidth:388})
  legacy.events.Load()
  await tick()
  assert.deepEqual(b.spaces,[74])
  b.update({enabled:false})
  assert.equal(legacy.destroyed,1)
  assert.equal(b.spaces.at(-1),0)
  b.service.destroy()

  const c = mock()
  c.update()
  const before = c.calls[0]
  let finish
  before.show = () => new Promise(resolve => { finish = resolve })
  before.events.Resize({width:360,height:74})
  before.events.Load()
  c.update({visible:false})
  finish()
  await tick()
  assert.equal(before.destroyed,1)
  assert.equal(c.spaces.at(-1) || 0,0)
  c.update()
  c.calls.at(-1).events.Resize({width:410,height:900})
  assert.equal(c.calls.at(-1).destroyed,1)
  c.service.destroy()

  const d = mock()
  const original = Date.now
  try {
    d.update()
    const ad = d.calls[0]
    ad.show = () => Promise.reject(Error('no inventory'))
    ad.events.Load()
    ad.events.Resize({width:360,height:64})
    await tick()
    d.update()
    assert.equal(d.calls.length,1,'throttle failed requests')
    assert.equal(d.spaces.at(-1) || 0,0)
    Date.now = () => original()+60000
    d.update()
    const retry = d.calls[1]
    retry.events.Resize({width:350,height:60})
    retry.events.Load()
    await tick()
    assert.equal(d.spaces.at(-1),66)
    retry.events.Error()
    assert.equal(d.spaces.at(-1),0)
    d.service.destroy()
    d.update()
    assert.equal(d.calls.length,2)
  } finally { Date.now = original }
  const e = mock()
  const originalTimeout = global.setTimeout
  try {
    let expire
    global.setTimeout = fn => { expire = fn }
    e.update({format:'banner'})
    const ad = e.calls[0]
    assert.equal(ad.format,'banner')
    ad.events.Load()
    const late = ad.events.Resize
    expire()
    late({width:330,height:55})
    assert.equal(ad.destroyed,1)
    assert.equal(ad.shown,0,'a late size callback cannot revive an expired ad')
    assert.deepEqual(e.spaces,[])
  } finally { global.setTimeout = originalTimeout }
  console.log('Banner sizing, lifecycle, fallback, stale events and no-fill retry passed')
}
run().catch(err => { console.error(err); process.exitCode = 1 })
