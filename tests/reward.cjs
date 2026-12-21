'use strict'

const assert = require('node:assert/strict')
const createReward = require('../minigame/js/reward')
const tick = () => new Promise(resolve => setImmediate(resolve))

function mock() {
  const closes = new Set(), errors = new Set()
  const calls = []
  const ad = {
    onClose(fn) { closes.add(fn) },
    offClose(fn) { closes.delete(fn) },
    onError(fn) { errors.add(fn) },
    offError(fn) { errors.delete(fn) },
    show() { calls.push('show'); return Promise.resolve() },
    load() { calls.push('load'); return Promise.resolve() }
  }
  const wx = { createRewardedVideoAd({adUnitId}) { calls.push(adUnitId); return ad } }
  const reward = createReward(wx,'test-unit')
  const clean = () => assert.equal(closes.size + errors.size,0,'listeners still attached')
  return {wx,ad,reward,calls,closes,errors,clean}
}

async function run() {
  const {reward,wx,calls,closes,errors,clean} = mock()
  for (const absent of [createReward(wx,' '),createReward(undefined,'test'),createReward({},'test')]) {
    assert.equal(absent.available,false)
    assert.equal(await absent.play(),'unavailable')
  }
  assert.deepEqual(calls,[])
  assert.equal(reward.available,true)
  const first = reward.play()
  assert.equal(await reward.play(),'busy')
  await tick()
  const oldClose = [...closes][0], oldError = [...errors][0]
  oldClose({isEnded:true})
  oldClose({isEnded:false})
  oldError()
  assert.equal(await first,'earned')
  clean()
  for (const result of [undefined,null,{}, {isEnded:false},{isEnded:1},{isEnded:'true'}]) {
    const next = reward.play()
    await tick()
    oldError()
    oldClose({isEnded:true})
    const close = [...closes][0]
    close(result)
    close({isEnded:true})
    assert.equal(await next,'cancelled')
    clean()
  }
  assert.equal(calls.filter(x => x === 'test-unit').length,1,'reuse successful instance')
  const failed = reward.play()
  const late = [...closes][0], onError = [...errors][0]
  onError()
  late({isEnded:true})
  assert.equal(await failed,'unavailable')
  clean()

  const retry = mock()
  const show = retry.ad.show
  retry.ad.show = () => {
    retry.calls.push('fail')
    retry.ad.show = show
    return Promise.reject(Error('not ready'))
  }
  const pending = retry.reward.play()
  await tick()
  assert.deepEqual(retry.calls,['test-unit','fail','load','show'])
  const close = [...retry.closes][0]
  close({isEnded:true})
  assert.equal(await pending,'earned')
  retry.clean()

  for (const field of ['createRewardedVideoAd','onClose','show','load']) {
    const broken = mock()
    if (field === 'load') broken.ad.show = () => Promise.reject(Error('not ready'))
    const obj = field === 'createRewardedVideoAd' ? broken.wx : broken.ad
    obj[field] = () => { throw Error('unavailable') }
    assert.equal(await broken.reward.play(),'unavailable')
    broken.clean()
  }
  const loading = mock()
  let resume
  loading.ad.show = () => { loading.calls.push('show'); return Promise.reject(Error('not ready')) }
  loading.ad.load = () => new Promise(resolve => { resume = resolve })
  const playing = loading.reward.play()
  await tick()
  const staleClose = [...loading.closes][0]
  staleClose({isEnded:true})
  const fail = [...loading.errors][0]
  fail()
  resume()
  await tick()
  assert.equal(await playing,'unavailable')
  assert.deepEqual(loading.calls,['test-unit','show'])
  loading.clean()

  const oldTimeout = global.setTimeout
  try {
    let expire, complete
    global.setTimeout = fn => { expire = fn }
    const stalled = mock()
    stalled.ad.show = () => new Promise(resolve => { complete = resolve })
    const attempt = stalled.reward.play()
    const lateClose = [...stalled.closes][0]
    expire()
    assert.equal(await attempt,'unavailable')
    stalled.clean()
    complete()
    await tick()
    lateClose({isEnded:true})
    const retryAfterTimeout = stalled.reward.play()
    complete()
    await tick()
    const watched = [...stalled.closes][0]
    watched({isEnded:true})
    assert.equal(await retryAfterTimeout,'earned')
    stalled.clean()
  } finally {
    global.setTimeout = oldTimeout
  }
  console.log('Rewarded video mock checks passed')
}
run().catch(err => { console.error(err); process.exitCode = 1 })
