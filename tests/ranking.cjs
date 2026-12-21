const assert = require('node:assert/strict')
const ranking = require('../minigame/js/ranking')
const levels = require('../minigame/js/levels')
const record = ranking.score(levels,{6:{bestMs:20111},25:{bestMs:34822},49:{untimed:true}})
assert.deepEqual(record,{v:1,total:5,count:2,ms:54933,times:{6:20111,25:34822}})
const maps = Array.from({length:100},(_,i)=>({page:i+1}))
const saved = Object.fromEntries(maps.slice(0,16).map(lev=>[lev.page,{bestMs:240000}]))
const many = ranking.score(maps,saved)
assert.equal(many.count,16)
assert.equal(ranking.duration(many.ms),'01:04:00')
const posts = []
const storage = new Map()
const context = { canvas:{}, postMessage:data => posts.push(data) }
let allowed = false, privacy = false
const scope = 'scope.WxFriendInteraction'
const wx = {
  getOpenDataContext:()=>context,
  getStorageSync:key=>storage.get(key),
  setStorageSync:(key,value)=>storage.set(key,value),
  getDeviceInfo:()=>({platform:'ios'}),
  getSetting:({success})=>success({authSetting:{[scope]:allowed}}),
  requirePrivacyAuthorize:({success,fail})=>privacy?success():fail(),
  authorize:({success,fail})=>allowed?success():fail(),
  openSetting:({success})=>success({authSetting:{[scope]:allowed}})
}
async function run() {
  const rank = ranking.create(wx,()=>{})
  const area = {w:300,h:298}
  await rank.sync(record)
  await rank.show(record,area,2)
  assert.equal(rank.result.status,'privacy')
  privacy = true
  await rank.show(record,area,2)
  assert.equal(rank.result.status,'denied')
  assert.equal(posts.length,0)
  allowed = true
  await rank.show(record,area,2,true)
  try {
    assert.equal(rank.result.status,'list')
    assert.equal(context.canvas.width,600)
    assert.deepEqual(posts[0].score,record)
    assert.deepEqual(posts[0].stages,levels.map(level=>level.page))
    rank.flip('next')
    assert.equal(posts.at(-1).type,'next')
  } finally { rank.hide() }
  assert.equal(posts.at(-1).type,'hide')
  const reloaded = ranking.create(wx,()=>{})
  await reloaded.sync(record)
  assert.equal(posts.at(-1).type,'sync')
  const n = posts.length
  allowed = false
  await reloaded.sync(record)
  assert.equal(posts.length,n)
  const local = ranking.create({...wx,getDeviceInfo:()=>({platform:'devtools'})},()=>{})
  await local.show(record,area,2)
  assert.equal(local.result.status,'local')
  assert.equal(posts.length,n)
  console.log('Score totals, permissions, reauthorization and development isolation passed')
}
run().catch(err=>{ console.error(err); process.exitCode = 1 })
