'use strict'
const assert = require('node:assert/strict')
const {createHash,randomBytes} = require('node:crypto')
const {mkdtempSync,rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const {createServer} = require('../admin/server.cjs')
const {once} = require('node:events')
const {DatabaseSync} = require('node:sqlite')

async function run() {
  const password = randomBytes(32).toString('hex')
  const hash = createHash('sha256').update(password).digest('hex')
  const origin = 'http://127.0.0.1:8000'
  const token = randomBytes(32).toString('hex')
  const setupHash = createHash('sha256').update(token).digest('hex')
  const dir = mkdtempSync(join(tmpdir(),'huabao-test-'))
  const file = join(dir,'test.db')
  let app, address
  async function start() {
    app = createServer({file,hash,origin,setupHash,setupExpires:Date.now()+60000})
    app.listen(0,'127.0.0.1')
    await once(app,'listening')
    address = 'http://127.0.0.1:'+app.address().port+'/huabao/'
  }
  async function close() {
    if (app?.listening) await new Promise(resolve=>app.close(resolve))
  }
  let cookie = ''
  async function call(name,body,code=200,overrides={}) {
    const method = !body?'GET':name==='draft'?'PUT':'POST'
    const res = await fetch(address+'api/'+name,{method,headers:{
      'Content-Type':'application/json','X-Huabao':'admin',cookie,origin,...overrides
    },body:body && JSON.stringify(body)})
    assert.equal(res.status,code,name)
    if (['login','setup'].includes(name) && code===200) cookie = res.headers.get('set-cookie').split(';')[0]
    return res.json()
  }
  async function asset(name,type) {
    const res = await fetch(address+'api/assets/'+name,{headers:{cookie}})
    assert.equal(res.status,200,name)
    assert.equal(res.headers.get('content-type').split(';')[0],type)
    return Buffer.from(await res.arrayBuffer())
  }
  try {
    await start()
    await call('state',null,401)
    await call('assets/p6.jpg',null,401)
    for (const page of [901,902,903,904,905,906]) await call('assets/p'+page+'.png',null,401)
    await call('login',{password:'wrong'},401)
    await call('login',{password},403,{origin:'https://example.org'})
    await call('login',{password})
    assert.equal((await asset('p6.jpg','image/jpeg')).readUInt16BE(0),0xffd8)
    for (const page of [901,902,903,904,905,906]) {
      const bytes = await asset('p'+page+'.png','image/png')
      assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
      const expected = {905:[1182,1330],906:[384,288]}[page] || (page%2?[1200,1360]:[880,660])
      assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],expected)
    }
    await call('assets/p901.jpg',null,404)
    await call('assets/p907.png',null,404)
    const initial = await call('state')
    assert.equal(initial.packagedCount,5)
    assert.equal(initial.config.levels.length,8)
    const old = await call('config')
    assert.equal(old.config.levels.length,5)
    assert.deepEqual(initial.config.timing,{roundSeconds:300,extraSeconds:120,missSeconds:5})
    assert.deepEqual(old.config.timing,initial.config.timing)
    assert.deepEqual(initial.config.levels.slice(0,5).map(map=>({...map,...initial.config.timing})),old.config.levels)
    for (const level of initial.config.levels) {
      for (const key of Object.keys(initial.config.timing)) assert.ok(!Object.hasOwn(level,key))
    }
    for (const [key,value] of [['roundSeconds',0],['roundSeconds',3601],['extraSeconds','90'],
      ['extraSeconds',1.25],['missSeconds',-3],['missSeconds',null]]) {
      const invalid = structuredClone(initial.config)
      invalid.timing[key] = value
      await call('draft',{version:initial.version,config:invalid},400)
    }
    const legacy = structuredClone(initial.config)
    delete legacy.timing
    await call('draft',{version:initial.version,config:legacy},400)
    for (const index of [0,5]) {
      const override = structuredClone(initial.config)
      override.levels[index].roundSeconds = 410
      await call('draft',{version:initial.version,config:override},400)
    }
    const staged = initial.config.levels.slice(5)
    assert.deepEqual(staged.map(l=>[l.page,l.title]),[[901,'乐谱飞啦'],[903,'狮王理发'],[905,'洗衣店奇遇']])
    for (const map of staged) {
      assert.equal(map.items.length,12)
      assert.ok(map.items.every(it=>it.iconPage===map.page+1))
    }
    // 五关旧页面和错误物品顺序都不能覆盖后台待打包的地图。
    await call('draft',{version:initial.version,config:old.config},400)
    const wrong = structuredClone(initial.config)
    wrong.levels[6].items.reverse()
    await call('draft',{version:initial.version,config:wrong},400)
    const edit = structuredClone(initial.config)
    edit.levels[5].title = '乐谱试改'
    const pinwheel = edit.levels[6].items[0]
    pinwheel.tip = '看吹风机的叶片。'
    pinwheel.hit[0] += 5
    pinwheel.anchor[0] += 5
    const pending = await call('draft',{version:initial.version,config:edit})
    assert.equal(pending.dirty,true)
    assert.ok(pending.version>initial.version)
    assert.equal(pending.config.levels[5].title,edit.levels[5].title)
    assert.deepEqual(pending.config.timing,initial.config.timing)
    assert.ok(!Object.hasOwn(pending.config.levels[5],'roundSeconds'))
    const moved = pending.config.levels[6].items[0]
    assert.equal(moved.tip,pinwheel.tip)
    assert.deepEqual(moved.hit,pinwheel.hit)
    assert.deepEqual(moved.anchor,pinwheel.anchor)
    assert.equal(moved.polygon.length,pinwheel.polygon.length)
    for (const [i,[x,y]] of moved.polygon.entries()) {
      const [u,v] = pinwheel.polygon[i]
      assert.ok(Math.abs((x-u)*1200-5)<0.01 && Math.abs(y-v)<0.00001)
    }
    await call('draft',{version:initial.version,config:initial.config},409)
    assert.equal((await call('catalog')).config.levels.length,5)
    assert.deepEqual(await call('config'),old)
    // 重启并重新登录，确认后台编辑独立持久化。
    await close()
    await start()
    await call('login',{password})
    const {version,config} = await call('state')
    assert.equal(version,pending.version)
    assert.deepEqual(config,pending.config)
    config.levels[0].title = '测试关卡'
    Object.assign(config.timing,{roundSeconds:210,extraSeconds:45,missSeconds:0})
    const hit = config.levels[0].items[0].hit
    config.levels[0].items[0].hit = [0,0,1,1]
    await call('draft',{version,config},400)
    config.levels[0].items[0].hit = hit
    config.ads.banner.enabled = true
    await call('draft',{version,config},400)
    config.ads.banner.id = 'adunit-testonly'
    const saved = await call('draft',{version,config})
    assert.equal(saved.dirty,true)
    assert.deepEqual(saved.config.timing,config.timing)
    assert.deepEqual(await call('config'),old)
    await call('publish',{version},409)
    // 内置地图和网络地图现在共用一份可丢弃草稿。
    config.levels[5].items[0].tip = '留意指向地板的尖角。'
    const mixed = await call('draft',{version:saved.version,config})
    assert.equal(mixed.dirty,true)
    assert.equal(mixed.config.levels[5].items[0].tip,config.levels[5].items[0].tip)
    assert.equal(mixed.config.levels[0].title,'测试关卡')
    const discarded = await call('discard',{version:mixed.version})
    assert.deepEqual(discarded.config.ads,old.config.ads)
    assert.deepEqual(discarded.config.timing,old.config.timing)
    assert.deepEqual(discarded.config.levels.slice(0,5),initial.config.levels.slice(0,5))
    assert.deepEqual(discarded.config.levels.slice(5),initial.config.levels.slice(5))
    config.order.push(901,903,905)
    const again = await call('draft',{version:discarded.version,config})
    const live = await call('publish',{version:again.version})
    assert.equal(live.dirty,false)
    assert.equal(live.revision,old.revision+1)
    assert.deepEqual(live.config.levels.slice(5),mixed.config.levels.slice(5))
    const modern = await call('catalog')
    assert.deepEqual(modern.config.levels.map(m=>m.page),config.order)
    assert.equal(modern.config.levels[5].title,'乐谱试改')
    assert.ok(modern.config.levels.every(m=>m.roundSeconds===210 && m.missSeconds===0))
    await call('event',{event:'start',page:905})
    const published = await call('config')
    assert.equal(published.config.levels.length,5)
    assert.equal(published.config.levels[0].title,'测试关卡')
    assert.deepEqual(published.config.timing,config.timing)
    const expected = config.levels.slice(0,5).map(map=>({...map,...config.timing}))
    assert.deepEqual(published.config.levels,expected)
    assert.deepEqual(require('../minigame/js/catalog').normalize(published.config).levels,expected)
    assert.deepEqual(published.config.ads,config.ads)
    // 测试库核对只保存一份时间，再模拟旧版逐关配置和未设置时间的配置。
    const fixture = new DatabaseSync(file)
    try {
      const stored = JSON.parse(fixture.prepare('SELECT live FROM settings').get().live)
      assert.deepEqual(stored.timing,config.timing)
      assert.deepEqual(stored.levels,config.levels.slice(0,5))
      const replace = fixture.prepare('UPDATE settings SET live=? WHERE id=1')
      const legacyLevels = structuredClone(expected)
      legacyLevels[1].roundSeconds = 359
      replace.run(JSON.stringify({levels:legacyLevels,ads:config.ads}))
      assert.deepEqual(await call('config'),published)
      replace.run(JSON.stringify({levels:stored.levels,ads:config.ads}))
      assert.deepEqual((await call('state')).config.timing,initial.config.timing)
      replace.run(JSON.stringify(stored))
    } finally { fixture.close() }
    await call('event',{page:6,event:'invalid'},400)
    await call('event',{page:6,event:'locate'})
    const stats = (await call('state')).stats
    assert.equal(stats.days.length,7)
    assert.equal(stats.days[6].locate,1)
    assert.equal(stats.levels[6].locate,1)
    await call('logout',{})
    await call('state',null,401)
    await call('login',{password})
    const oldCookie = cookie
    const next = randomBytes(24).toString('hex')
    await call('setup',{token:'invalid',password:next},403)
    await call('setup',{token,password:'short'},400)
    await call('setup',{token,password:next})
    await call('state',null,401,{cookie:oldCookie})
    await call('state')
    await call('setup',{token,password:next},403)
    await call('logout',{})
    await call('login',{password},401)
    await call('login',{password:next})
    await call('state')
    console.log('Login, staged maps, assets, restart, drafts, publish, stats, logout, one-time setup and bootstrap revocation passed')
  } finally {
    await close()
    rmSync(dir,{recursive:true,force:true})
  }
}
run().catch(err=>{console.error(err);process.exitCode=1})
