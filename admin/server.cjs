'use strict'
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const {DatabaseSync} = require('node:sqlite')
const {createHash,randomBytes,timingSafeEqual,scrypt} = require('node:crypto')
const derive = require('node:util').promisify(scrypt)
const {isDeepStrictEqual} = require('node:util')
const {normalize,updateLevel,defaultTiming} = require('../minigame/js/catalog')
const art = require('./art.cjs')
const levels = require('../minigame/js/levels')
const staged = [require('./staged/p901.json'),require('./staged/p903.json'),require('./staged/p905.json')]
const readSeed = page=>fs.readFileSync(path.join(__dirname,'staged','p'+page+'.png'))
const seedMaps = staged.map(m=>mapOnly(art.prepare(m,m.page,readSeed(m.page),readSeed(m.page+1))))
const stagedImages = new Set(staged.flatMap(l => [l.page,...l.items.map(i=>i.iconPage)]))
const originalFiles = new Map(seedMaps.flatMap(m=>[[m.art.board,m.page],[m.art.icons,m.page+1]]))

// 草稿和已发布配置只存一份全局时间。旧配置沿用第一关的时间或默认值。
const timingKeys = Object.keys(defaultTiming)
function mapOnly({roundSeconds,extraSeconds,missSeconds,...map}) { return map }
function settings(raw) {
  const legacy = raw.timing === undefined
  const source = legacy ? raw.levels[0] : raw.timing
  const timing = {}
  for (const key of timingKeys) {
    timing[key] = legacy && source[key] === undefined ? defaultTiming[key] : source[key]
    if (!Number.isInteger(timing[key])) throw new Error('全局时间须填写整数秒')
  }
  // 复用小游戏的秒数范围和关卡校验，不接受单关覆盖。
  const checked = normalize({ads:raw.ads,levels:raw.levels.map(map=>({...map,...timing}))})
  return {levels:checked.levels.map(mapOnly),ads:checked.ads,timing}
}

// 网络地图按稳定编号保存。图例和形状来自随服务部署的原稿，编辑框只改变位置与比例。
function normalizeStaged(raw,base) {
  const map = updateLevel(raw,base)
  const [,,width,height] = base.scene
  map.items.forEach((item,i)=>{
    const src = base.items[i]
    if (!src.polygon || isDeepStrictEqual(item.hit,src.hit)) return
    const [x,y,w,h] = item.hit
    const [a,b,c,d] = src.hit
    item.polygon = src.polygon.map(([u,v])=>[
      (x + (u*width-a)*w/c)/width,
      (y + (v*height-b)*h/d)/height
    ])
  })
  return mapOnly(map)
}

const base = '/huabao/'
const initial = settings({levels,ads:{
  banner:{enabled:false,id:'',format:'custom'},rewarded:{enabled:false,id:''}
}})
const events = ['start','clear','locate','reward']
const pages = new Set(levels.map(l => l.page))
const artwork = new Set(levels.flatMap(l => [l.page,...l.items.map(i => i.iconPage).filter(Boolean)]))
const dateKey = (time=Date.now()) => new Date(time+8*3600000).toISOString().slice(0,10)
const empty = () => ({start:0,clear:0,locate:0,reward:0})
function reject(status,message) { throw Object.assign(new Error(message),{status}) }
const digest = value => createHash('sha256').update(value).digest()
const passwordKey = (password,salt) => derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024})

function database(file,storage) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id=1), version INTEGER, revision INTEGER,
      publishedAt TEXT, live TEXT, draft TEXT
    );
    CREATE TABLE IF NOT EXISTS daily (
      day TEXT, page INTEGER, event TEXT, total INTEGER, PRIMARY KEY (day,page,event)
    );
    CREATE TABLE IF NOT EXISTS staged_maps (
      page INTEGER PRIMARY KEY, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS administrator (
      id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, derived BLOB NOT NULL
    );`)
  db.prepare('INSERT OR IGNORE INTO settings VALUES (1,1,1,?,?,NULL)').run(new Date().toISOString(),JSON.stringify(initial))
  const get = db.prepare('SELECT * FROM settings WHERE id=1')
  const seed = db.prepare('INSERT OR IGNORE INTO staged_maps(page,data) VALUES(?,?)')
  const getMap = db.prepare('SELECT data FROM staged_maps WHERE page=?')

  for (const map of staged) seed.run(map.page,JSON.stringify(normalizeStaged(map,map)))
  const hit = db.prepare('INSERT INTO daily VALUES (?,?,?,1) ON CONFLICT(day,page,event) DO UPDATE SET total=total+1')
  const totals = db.prepare('SELECT page,event,sum(total) as n FROM daily GROUP BY page,event')
  const recent = db.prepare('SELECT day,event,sum(total) as n FROM daily WHERE day>=? GROUP BY day,event')
  const statement = {
    draft:db.prepare('UPDATE settings SET version=version+1,draft=? WHERE version=? AND id=1'),
    discard:db.prepare('UPDATE settings SET version=version+1,draft=NULL WHERE version=? AND id=1'),
    publish:db.prepare('UPDATE settings SET version=version+1,revision=revision+1,publishedAt=?,live=?,draft=NULL WHERE version=? AND id=1 AND draft IS NOT NULL')
  }
  function stats() {
    const days = Array.from({length:7},(_,i)=>({date:dateKey(Date.now()-(6-i)*86400000),...empty()}))
    const levels = Object.fromEntries([...pages].map(p=>[p,empty()]))
    for (const row of totals.all()) {
      if (!levels[row.page]) levels[row.page] = empty()
      levels[row.page][row.event] = row.n
    }
    for (const row of recent.all(days[0].date)) {
      const day = days.find(d=>d.date===row.day)
      if (day) day[row.event] = row.n
    }
    return {days,levels}
  }
  const defaults = levels.map(m=>m.page)
  function expand(raw) {
    const config = settings(raw)
    const extra = raw.extra || seedMaps.map(map=>normalizeStaged(JSON.parse(getMap.get(map.page).data),map))
    return {...config,levels:config.levels.concat(extra),order:raw.order || defaults.slice()}
  }
  function state() {
    const {version,revision,publishedAt,live,draft} = get.get()
    const active = JSON.parse(live)
    const config = expand(draft ? JSON.parse(draft) : active)
    const saved = draft && expand(active).levels
    const modified = saved ? config.levels.filter((m,i)=>!isDeepStrictEqual(m,saved[i])).map(m=>m.page) : []
    return {version,revision,publishedAt,dirty:!!draft,config,modified,packagedCount:levels.length,
      active:active.order || defaults,stats:stats()}
  }
  function validateOrder(order,maps) {
    const ids = new Set(maps.map(m=>m.page))
    if (!Array.isArray(order) || !order.length || order.some(p=>!ids.has(p)) || new Set(order).size!==order.length)
      reject(400,'至少保留一个上架关卡，且关卡编号不能重复')
  }
  function saveDraft(version,config) {
    validateOrder(config.order,config.levels)
    const {levels:maps,...rest} = config
    const data = {...rest,levels:maps.slice(0,levels.length),extra:maps.slice(levels.length)}
    const draft = isDeepStrictEqual(config,expand(JSON.parse(get.get().live))) ? null : JSON.stringify(data)
    if (Buffer.byteLength(draft || '')>14*1024*1024) reject(413,'关卡清单超过容量，请精简轮廓数据')
    if (!statement.draft.run(draft,version).changes) reject(409,'版本已更新，请刷新后重试')
    return state()
  }
  function write(action,body) {
    if (!Number.isSafeInteger(body.version)) reject(400,'缺少版本号')
    const row = get.get()
    if (body.version!==row.version) reject(409,'版本已更新，请刷新后重试')
    if (action==='draft') {
      const maps = body.config?.levels
      const base = expand(JSON.parse(row.draft||row.live))
      if (!Array.isArray(maps) || maps.length!==base.levels.length || !body.config.timing ||
        maps.some(map=>timingKeys.some(key=>map?.[key]!==undefined))) reject(400,'关卡或时间设置已变更，请刷新后重试')
      let config
      try {
        config = settings({...body.config,levels:maps.slice(0,levels.length)})
        for (let i=levels.length;i<maps.length;i++) config.levels.push(normalizeStaged(maps[i],base.levels[i]))
        config.order = body.config.order
      } catch (err) { reject(400,err.message) }
      return saveDraft(body.version,config)
    }
    if (action==='publish') {
      if (!row.draft) reject(409,'没有待发布的修改')
      const next = JSON.parse(row.draft)
      const live = JSON.parse(row.live)
      next.stages = [...new Set([...(live.stages||defaults),...(next.order||defaults)])]
      catalog(next)
      if (!statement.publish.run(new Date().toISOString(),JSON.stringify(next),body.version).changes)
        reject(409,'草稿已更新，请刷新后重试')
    } else if (action!=='discard' || !statement.discard.run(body.version).changes) reject(409,'草稿已更新或不存在')
    snapshot = null
    return state()
  }
  let snapshot
  function catalog(raw) {
    const {levels:all,order,timing,ads} = expand(raw)
    const byId = new Map(all.map(m=>[m.page,m]))
    const active = order.map(id=>({...byId.get(id),...timing}))
    const config = {schema:2,stages:raw.stages || defaults,levels:active,ads,timing}
    normalize(config)
    return config
  }
  function published(modern=false) {
    const {live,revision} = get.get()
    if (!snapshot || snapshot.live!==live) {
      const raw = JSON.parse(live)
      const old = settings(raw)
      old.levels = old.levels.map(m=>({...m,...old.timing}))
      const current = catalog(raw)
      snapshot = {live,old,current,ids:new Set(current.levels.map(m=>m.page)),
        hashes:new Set(current.levels.filter(m=>m.art).flatMap(m=>[m.art.board,m.art.icons]))}
    }
    return {revision,config:modern?snapshot.current:snapshot.old}
  }
  function accessible(hash,admin) {
    published(true)
    if (snapshot.hashes.has(hash)) return true
    return admin && state().config.levels.some(m=>m.art && [m.art.board,m.art.icons].includes(hash))
  }
  async function upload({version,replace,level,board,icons}) {
    const current = state()
    if (version!==current.version) reject(409,'版本已更新，请刷新后重试')
    const config = current.config
    const index = config.levels.findIndex(m=>m.page===replace)
    if (replace!=null && index<levels.length) reject(400,'只能替换已存在的网络地图')
    const page = index<0 ? Math.max(905,...config.levels.map(m=>m.page))+2 : replace
    if (!level || typeof board!=='string' || typeof icons!=='string') reject(400,'缺少关卡或图片')
    const files = [board,icons].map(data=>Buffer.from(data,'base64'))
    const map = mapOnly(art.prepare(level,page,...files))
    if (config.levels.some(m=>m.page!==page && (m.title===map.title || m.art?.board===map.art.board)))
      reject(400,'地图标题或原画重复，请检查是否需要替换原图')
    if (index<0) {
      config.levels.push(map)
      config.order.push(page)
    } else {
      const names = new Set(config.levels[index].items.map(it=>it.name))
      if (!map.items.every(it=>names.has(it.name))) reject(400,'更换藏物请作为新关卡上传，避免覆盖玩家进度')
      config.levels[index] = map
    }
    try {
      for (const file of files) await storage.put(file)
    } catch (_) { reject(502,'存储桶写入或回读校验失败，未修改草稿') }
    return saveDraft(version,config)
  }
  const current = db.prepare('SELECT salt,derived FROM administrator WHERE id=1')
  const register = db.prepare('INSERT OR IGNORE INTO administrator VALUES (1,?,?)')
  return {state,write,published,upload,accessible,known(page) { published(true); return pages.has(page)||snapshot.ids.has(page) },record:(page,event)=>hit.run(dateKey(),page,event),close:()=>db.close(),
    credentials:()=>current.get(),register:(salt,key)=>register.run(salt,key).changes}
}

async function readJson(req,max) {
  if (!/^application\/json\b/i.test(req.headers['content-type']||'')) reject(415,'需要 JSON')
  const data = []
  let n = 0
  for await (const chunk of req) {
    n += chunk.length
    if (n>max) reject(413,'请求太大')
    data.push(chunk)
  }
  let value
  try { value = JSON.parse(Buffer.concat(data).toString('utf8')) } catch (_) { reject(400,'无效的 JSON') }
  if (!value || Array.isArray(value) || typeof value !== 'object') reject(400,'请求格式不正确')
  return value
}
function createServer({file,hash,origin,setupHash,setupExpires,cos}) {
  if (!/^[0-9a-f]{64}$/.test(hash||'') || !origin) throw Error('缺少后台登录凭据或站点配置')
  const secure = origin.startsWith('https://')
  if (!secure && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('仅本机开发可使用 HTTP')
  const storage = art.store(file,cos)
  const db = database(file,storage)
  const sessions = new Map(), limits = new Map()
  const secret = Buffer.from(hash,'hex')
  const invitation = /^[0-9a-f]{64}$/.test(setupHash||'') ? Buffer.from(setupHash,'hex') : null
  const validUntil = Number(setupExpires)
  let checking = 0
  async function checkPassword(password,salt) {
    if (checking>=2) reject(429,'请稍后重试')
    checking++
    try { return await passwordKey(password,salt) } finally { checking-- }
  }
  const cleanup = setInterval(()=>{
    for (const [id,expires] of sessions) if (expires<Date.now()) sessions.delete(id)
    for (const [key,bucket] of limits) if (bucket.until<Date.now()) limits.delete(key)
  },60000)
  cleanup.unref()
  function limit(key,allowed,period) {
    let bucket = limits.get(key)
    if (!bucket || bucket.until<Date.now()) {
      bucket = {n:0,until:Date.now()+period}
      limits.set(key,bucket)
    }
    if (++bucket.n>allowed) reject(429,'请求过多，请稍后重试')
  }
  const app = http.createServer(async (req,res)=>{
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    function send(data,status=200,type='application/json; charset=utf-8') {
      res.writeHead(status,{'Content-Type':type})
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data))
    }
    const ip = secure ? req.headers['x-real-ip'] || 'local' : 'local'
    const token = (req.headers.cookie || '').match(/(?:^|;\s*)huabao_session=([a-f0-9]{64})(?:;|$)/)?.[1]
    const cookie = (value,age) => res.setHeader('Set-Cookie','huabao_session='+value+'; Path='+base+'; HttpOnly; SameSite=Strict; Max-Age='+age+(secure?'; Secure':''))
    try {
      const pathname = req.url.split('?')[0]
      if (pathname === base.slice(0,-1)) { res.writeHead(308,{Location:base}); return res.end() }
      if (!pathname.startsWith(base)) reject(404,'未找到')
      const route = pathname.slice(base.length)
      const method = req.method
      const files = new Map([['',['index.html','text/html']],['admin.js',['admin.js','text/javascript']],['admin.css',['admin.css','text/css']]])
      if (method==='GET' && files.has(route)) {
        const [name,type] = files.get(route)
        return send(fs.readFileSync(path.join(__dirname,'public',name)),200,type+'; charset=utf-8')
      }
      if (method==='GET' && route==='api/health') return send({ok:true})
      if (method==='GET' && route==='api/config') return send(db.published())
      if (method==='GET' && route==='api/catalog') return send(db.published(true))
      const image = /^api\/art\/([a-f0-9]{64})\.png$/.exec(route)
      if (method==='GET' && image) {
        if (!db.accessible(image[1],sessions.get(token)>Date.now())) reject(404,'图片不存在')
        const seed = originalFiles.get(image[1])
        const bytes = seed && !cos ? readSeed(seed) : await storage.get(image[1])
        return send(bytes,200,'image/png')
      }
      if (method==='POST' && route==='api/event') {
        limit('event:'+ip,180,60000)
        const {page,event} = await readJson(req,256)
        if (!db.known(page) || !events.includes(event)) reject(400,'无效的关卡或事件')
        db.record(page,event)
        return send({ok:true})
      }
      if (method !== 'GET' && (req.headers['x-huabao']!=='admin' || req.headers.origin && req.headers.origin!==origin)) reject(403,'不允许的来源')
      if (method==='POST' && (route==='api/login' || route==='api/setup')) {
        limit('login:'+ip,10,300000)
        const body = await readJson(req,1024)
        const password = typeof body.password==='string' ? body.password : ''
        const saved = db.credentials()
        if (route==='api/setup') {
          const expired = '设置链接已失效或已使用，请使用管理员密码登录'
          if (saved || !invitation || !(validUntil>Date.now()) || typeof body.token!=='string' ||
              !timingSafeEqual(invitation,digest(body.token))) reject(403,expired)
          if (password.trim().length<12 || password.length>128) reject(400,'密码请使用 12 至 128 个字符')
          const salt = randomBytes(16)
          const key = await checkPassword(password,salt)
          if (Date.now()>=validUntil || !db.register(salt,key)) reject(403,expired)
          sessions.clear()
        } else {
          const matched = saved
            ? timingSafeEqual(saved.derived,await checkPassword(password,saved.salt))
            : timingSafeEqual(secret,digest(password))
          if (!matched) reject(401,'登录密码错误')
        }
        const id = randomBytes(32).toString('hex')
        sessions.delete(token)
        sessions.set(id,Date.now()+8*3600000)
        cookie(id,28800)
        return send({ok:true})
      }
      if (!(sessions.get(token)>Date.now())) reject(401,'请先登录')
      if (method==='POST' && route==='api/logout') {
        sessions.delete(token)
        cookie('',0)
        return send({ok:true})
      }
      if (method==='POST' && route==='api/import') {
        limit('upload:'+ip,30,60000)
        const body = await readJson(req,15*1024*1024)
        if (!(sessions.get(token)>Date.now())) reject(401,'请先登录')
        return send(await db.upload(body))
      }
      if (method==='GET' && route==='api/state') return send(db.state())
      const stagedAsset = /^api\/assets\/p([1-9][0-9]{0,2})\.png$/.exec(route)
      if (method==='GET' && stagedAsset && stagedImages.has(Number(stagedAsset[1]))) {
        return send(fs.readFileSync(path.join(__dirname,'staged','p'+stagedAsset[1]+'.png')),200,'image/png')
      }
      const asset = /^api\/assets\/p([0-9]{1,3})\.jpg$/.exec(route)
      if (method==='GET' && asset && artwork.has(Number(asset[1]))) {
        return send(fs.readFileSync(path.join(__dirname,'../minigame/assets','p'+Number(asset[1])+'.jpg')),200,'image/jpeg')
      }
      if (['PUT api/draft','POST api/publish','POST api/discard'].includes(method+' '+route)) {
        const body = await readJson(req,16*1024*1024)
        if (!(sessions.get(token)>Date.now())) reject(401,'请先登录')
        return send(db.write(route.slice(4),body))
      }
      reject(404,'未找到')
    } catch (err) {
      if (!err.status) console.error('backend request failed',err.code || err.name)
      if (!res.headersSent) send({error:err.status ? err.message : '服务暂时不可用'},err.status || 500)
    }
  })
  app.on('close',()=>{clearInterval(cleanup); db.close()})
  return app
}
async function publishSeeds(file,cos) {
  const storage = art.store(file,cos)
  const db = database(file,storage)
  try {
    const {version,dirty,config} = db.state()
    if (dirty || config.order.length!==5 || config.levels.length!==8) throw Error('当前库有草稿或已扩容，停止初始化')
    for (const map of seedMaps) {
      for (const page of [map.page,map.page+1]) await storage.put(readSeed(page))
      config.order.push(map.page)
    }
    const draft = db.write('draft',{version,config})
    return db.write('publish',{version:draft.version}).active
  } finally { db.close() }
}
module.exports = {createServer,publishSeeds}
if (require.main === module) {
  const {DATA_DIR,ADMIN_TOKEN_SHA256,ORIGIN,PORT,SETUP_SHA256,SETUP_EXPIRES_MS} = process.env
  const app = createServer({file:path.join(DATA_DIR,'huabao.db'),cos:art.bucket(),hash:ADMIN_TOKEN_SHA256,origin:ORIGIN,
    setupHash:SETUP_SHA256,setupExpires:SETUP_EXPIRES_MS})
  app.listen(Number(PORT || 4216),'127.0.0.1')
}
