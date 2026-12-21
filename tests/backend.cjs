'use strict'
const assert = require('node:assert/strict')
const {createHash,randomBytes} = require('node:crypto')
const {createServer} = require('../admin/server.cjs')
const {once} = require('node:events')

async function run() {
  const password = randomBytes(32).toString('hex')
  const hash = createHash('sha256').update(password).digest('hex')
  const origin = 'http://127.0.0.1:8000'
  const token = randomBytes(32).toString('hex')
  const setupHash = createHash('sha256').update(token).digest('hex')
  const app = createServer({file:':memory:',hash,origin,setupHash,setupExpires:Date.now()+60000})
  app.listen(0,'127.0.0.1')
  await once(app,'listening')
  const address = 'http://127.0.0.1:'+app.address().port+'/huabao/'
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
  try {
    await call('state',null,401)
    await call('assets/p6.jpg',null,401)
    await call('login',{password:'wrong'},401)
    await call('login',{password},403,{origin:'https://example.org'})
    await call('login',{password})
    const {version,config} = await call('state')
    assert.equal(config.levels.length,5)
    const old = await call('config')
    config.levels[0].title = '测试关卡'
    const hit = config.levels[0].items[0].hit
    config.levels[0].items[0].hit = [0,0,1,1]
    await call('draft',{version,config},400)
    config.levels[0].items[0].hit = hit
    config.ads.banner.enabled = true
    await call('draft',{version,config},400)
    config.ads.banner.id = 'adunit-testonly'
    const saved = await call('draft',{version,config})
    assert.equal(saved.dirty,true)
    assert.deepEqual(await call('config'),old)
    await call('publish',{version},409)
    const discarded = await call('discard',{version:saved.version})
    assert.deepEqual(discarded.config,old.config)
    const again = await call('draft',{version:discarded.version,config})
    const live = await call('publish',{version:again.version})
    assert.equal(live.dirty,false)
    assert.equal(live.revision,old.revision+1)
    assert.equal((await call('config')).config.levels[0].title,'测试关卡')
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
    console.log('Login, drafts, publish, stats, logout, one-time setup and bootstrap revocation passed')
  } finally { app.close() }
}
run().catch(err=>{console.error(err);process.exitCode=1})
