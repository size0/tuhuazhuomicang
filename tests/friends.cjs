'use strict'
const assert = require('node:assert/strict')

const key = 'huabao_friend_v1'
let stages = require('../minigame/js/levels').map(level=>level.page)
let handle, texts = [], requests = [], crowns = []
const crownColors = ['#ffcf4b','#cdd9df','#e6a06d']
const ctx = new Proxy({
  clearRect() { texts = []; crowns = [] },
  fill() { if (crownColors.includes(this.fillStyle)) crowns.push(this.fillStyle) },
  fillText(str) { texts.push(String(str)) },
  measureText(str) { return { width:Array.from(str).reduce((n,c) => n+(c.charCodeAt(0)<128 ? 7 : 14),0) } }
}, { get: (obj,k) => obj[k] ?? (() => {}) })
const canvas = { width:600,height:596,getContext:() => ctx }
global.wx = {
  getSharedCanvas: () => canvas,
  onMessage: fn => { handle = fn },
  getFriendCloudStorage: opts => { requests.push(opts) }
}
require('../minigame/openData/index.js')
const show = score => {
  handle({type:'show', key, width:600, height:596, score,stages})
  return requests[requests.length-1]
}
function record(nickname,count,ms,extra={}) {
  return { nickname, KVDataList:[{key:'other',value:'{}'}, {
    key, value:JSON.stringify({v:1,total:5,count,ms,...extra})
  }] }
}
const load = show()
assert.deepEqual(load.keyList,[key])
load.success({data:[
  record('丙',4,13000),record('乙',4,12000),record('甲',5,90000),
  record('己',1,11000),record('戊',3,14000),record('丁',3,13000),
  record('异常',6,123), record('异常',3,-1), record('异常',5,1,{v:2}),
  record('异常',5,1,{total:8}), record('异常',3,'123'), null,
  {nickname:'异常',KVDataList:[{key,value:'{'}]}
]})
assert.deepEqual(texts.filter(t => /^[甲乙丙丁戊己异常]+$/.test(t)),['甲','乙','丙','丁','戊'])
assert.ok(texts.some(t => t.startsWith('01:30')))
assert.ok(texts.includes('已通关') && texts.includes('总用时'))
assert.deepEqual(crowns,crownColors)
assert.deepEqual(texts.filter(s=>/^\d+$/.test(s)),['1','2','3','4','5'])
handle({type:'next'})
assert.ok(texts.includes('己') && !texts.includes('甲'))
assert.deepEqual(crowns,[])
assert.ok(texts.includes('6'))
handle({type:'next'})
assert.ok(texts.includes('己'))
handle({type:'prev'})
assert.ok(texts.includes('甲'))
assert.deepEqual(crowns,crownColors)
assert.equal(requests.length,1)
const older = show()
show().success({data:[]})
const blank = texts.slice()
assert.ok(blank.join('').includes('暂无'))
older.success({data:[record('旧',5,2000)]})
assert.deepEqual(texts,blank)
show().fail({errMsg:'auth deny'})
assert.ok(texts.join('').includes('授权'))
show().fail({errMsg:'network error'})
assert.ok(texts.join('').includes('重试'))
const last = show()
handle({type:'hide'})
last.success({data:[record('旧',5,2000)]})
assert.deepEqual(texts,[])
show().success({data:[record('名称很长很长很长很长很长',2,1400)]})
assert.ok(texts.some(t => t.endsWith('…')))
wx.getFriendCloudStorage = () => { throw Error('unsupported') }
show()
assert.ok(texts.join('').includes('重试'))

const tick = () => new Promise(resolve => setImmediate(resolve))
const score = times => ({
  v:1, total:5, times, count:Object.keys(times).length,
  ms:Object.values(times).reduce((sum,n) => sum+n,0)
})
const wrap = data => ({KVDataList:data ? [{key,value:JSON.stringify(data)}] : []})
async function testSync() {
  const writes = [], calls = []
  let remote = null, pendingRead, pendingWrite
  const own = score({6:700,25:200})
  wx.getUserCloudStorage = opts => {
    calls.push('read')
    opts.success(wrap(remote))
  }
  wx.setUserCloudStorage = opts => {
    calls.push('write')
    writes.push(JSON.parse(opts.KVDataList[0].value))
    opts.success({})
  }
  wx.getFriendCloudStorage = opts => {
    calls.push('friends')
    opts.success({data:[record('甲',4,5000)]})
  }
  show(score({}))
  assert.deepEqual(calls.splice(0),['friends'])
  show(own)
  await tick()
  assert.deepEqual(calls.splice(0),['read','write','friends'])
  assert.deepEqual(writes.pop(),own)
  for (remote of [own, {v:1,total:5,count:3,ms:9999}, {v:1,total:5,count:2,ms:500}]) {
    show(own)
    await tick()
    assert.deepEqual(calls.splice(0),['read','friends'])
  }
  remote = score({6:300,25:900,56:800})
  show(own)
  await tick()
  assert.deepEqual(writes.pop(),score({6:300,25:200,56:800}))
  remote = {v:1,total:5,count:1,ms:90}
  show(own)
  await tick()
  assert.deepEqual(writes.pop(),own)
  calls.length = 0
  wx.getUserCloudStorage = opts => { pendingRead = opts }
  show(own)
  await tick()
  pendingRead.fail({})
  await tick()
  assert.ok(texts.includes('成绩未同步') && texts.includes('甲'))
  assert.deepEqual(calls.splice(0),['friends'])
  show(own)
  await tick()
  handle({type:'hide'})
  pendingRead.success(wrap(null))
  await tick()
  assert.deepEqual(calls,[])
  assert.deepEqual(texts,[])

  // 超时后迟到的本人数据不能触发覆盖。
  const original = global.setTimeout
  let expire
  global.setTimeout = fn => { expire = fn }
  show(own)
  await tick()
  global.setTimeout = original
  expire()
  await tick()
  pendingRead.success(wrap(null))
  await tick()
  assert.deepEqual(calls.splice(0),['friends'])
  assert.ok(texts.includes('成绩未同步'))

  // 同步和打开榜单并发时，等第一次写成功才读第二次。
  remote = null
  wx.getUserCloudStorage = opts => { calls.push('read'); opts.success(wrap(remote)) }
  wx.setUserCloudStorage = opts => { calls.push('write'); pendingWrite = opts }
  handle({type:'sync',key,score:own})
  show(own)
  await tick()
  assert.deepEqual(calls.splice(0),['read','write'])
  remote = JSON.parse(pendingWrite.KVDataList[0].value)
  pendingWrite.success()
  await tick()
  assert.deepEqual(calls.splice(0),['read','friends'])
  assert.ok(!texts.includes('成绩未同步'))
  remote = null
  show(own)
  await tick()
  pendingWrite.fail({})
  await tick()
  assert.ok(texts.includes('成绩未同步') && texts.includes('甲'))
  // 上线更多地图以后，旧版成绩仍可合并，合计超过一小时的用时也能完整显示。
  stages = [...stages,...Array.from({length:106},(_,i)=>101+i)]
  delete require.cache[require.resolve('../minigame/openData/index.js')]
  require('../minigame/openData/index.js')
  remote = score({6:700})
  wx.setUserCloudStorage = opts => {
    remote = JSON.parse(opts.KVDataList[0].value)
    opts.success({})
  }
  wx.getFriendCloudStorage = opts => opts.success({data:[
    record('旧包成绩',3,81000),record('新包成绩',16,3723000,{total:20})
  ]})
  show({...score({101:200}),total:stages.length})
  await tick()
  assert.deepEqual(remote.times,{6:700,101:200})
  assert.equal(remote.total,stages.length)
  assert.ok(texts.includes('16 关') && texts.includes('01:02:03') && texts.includes('旧包成绩'))
  let data = [], saves = 0
  wx.getUserCloudStorage = opts => opts.success({KVDataList:data.filter(e=>opts.keyList.includes(e.key))})
  wx.setUserCloudStorage = opts => {
    saves++
    data = opts.KVDataList
    opts.success({})
  }
  const best = {...score(Object.fromEntries(stages.map(k=>[k,240000]))),total:stages.length}
  show(best)
  await tick()
  assert.ok(data.length>1)
  assert.ok(data.every(e=>Buffer.byteLength(e.key+e.value)<=1024))
  assert.equal(JSON.parse(data[0].value).count,111)
  show({...score({101:130000}),total:111})
  await tick()
  assert.equal(saves,2)
  assert.equal(JSON.parse(data[0].value).ms,best.ms-110000)
  data.pop()
  show({...score({101:100000}),total:111})
  await tick()
  assert.equal(saves,2,'missing detail must not overwrite an existing score')
  assert.ok(texts.includes('成绩未同步'))
  let identify, images = [], painted = []
  wx.getFriendCloudStorage = opts => { requests.push(opts) }
  wx.getUserInfo = opts => { identify = opts }
  wx.createImage = () => { const img = {}; images.push(img); return img }
  ctx.drawImage = img => painted.push(img.src)
  const friends = Array.from({length:6},(_,i)=>({
    ...record('同名好友',2,61001+i),openid:'id'+i,avatarUrl:'photo'+i
  }))
  show().success({data:friends})
  assert.deepEqual(identify.openIdList,['selfOpenId'])
  identify.success({data:[{openId:'id5'}]})
  await tick()
  assert.ok(texts.includes('我的排名') && texts.includes('第 6 名') && texts.includes('01:01'))
  assert.ok(!texts.some(t=>t.includes('01:01.')))
  images[0].onerror()
  const mine = images.find(img=>img.src==='photo5')
  mine.onload()
  assert.deepEqual(painted,['photo5'])
  assert.deepEqual(crowns,crownColors)
  handle({type:'next'})
  assert.ok(texts.includes('第 6 名'))
  assert.equal(painted.length,3)
  handle({type:'hide'})
  images[2].onload()
  assert.deepEqual(texts,[])
  show().success({data:friends})
  identify.fail({})
  await tick()
  assert.ok(texts.includes('暂未获取') && !texts.includes('第 6 名'))
  console.log('Friend ranking, avatars, self identity, pagination, cloud merge, failures, timeout and stale callbacks passed')
}
testSync().catch(err => { console.error(err); process.exitCode = 1 })
