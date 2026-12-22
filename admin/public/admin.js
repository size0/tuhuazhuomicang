'use strict'

let setupToken = ''
let invalidSetupLink = false
if (location.hash.startsWith('#setup=')) {
  setupToken = location.hash.slice(7)
  history.replaceState(null,'',location.pathname + location.search)
  if (!/^[a-f0-9]{64}$/.test(setupToken)) {
    setupToken = ''
    invalidSetupLink = true
  }
}

const byId = id => document.getElementById(id)
const el = (tag, value) => {
  const node = document.createElement(tag)
  if (value !== undefined) node.textContent = value
  return node
}
function vector(tag, attrs, content) {
  const node = document.createElementNS('http://www.w3.org/2000/svg',tag)
  for (const [name,value] of Object.entries(attrs)) node.setAttribute(name,value)
  if (content !== undefined) node.textContent = content
  return node
}
function icon(name) {
  const svg = vector('svg',{class:'ic','aria-hidden':true})
  svg.append(vector('use',{href:'#'+name}))
  return svg
}

const views = {overview:'运营概览', editor:'关卡管理', ads:'广告设置'}
const metrics = {start:'开始游戏',clear:'完成关卡',locate:'使用定位',reward:'视频奖励'}
const slots = ['banner','rewarded']
const coords = ['x','y','width','height'].map(byId)
const timingFields = ['roundSeconds','extraSeconds','missSeconds'].map(byId)
const picture = byId('picture')
const cache = new Map()
const artByPage = new Map()
let state, draft, changed = false, busy = false, drawing
let view = 'overview', metric = 'start', stage = 0, item = 0
const level = () => draft.levels[stage]
const target = () => level().items[item]
function ordered() {
  const indices = new Map(draft.levels.map((m,i)=>[m.page,i]))
  const active = new Set(draft.order)
  return [...draft.order.map(p=>indices.get(p)),...draft.levels.map((m,i)=>i).filter(i=>!active.has(draft.levels[i].page))]
}
function stageName(i) {
  const m = draft.levels[i], pos = draft.order.indexOf(m.page), live = state.active.indexOf(m.page)
  const status = pos<0 ? (live<0?'已下架':'待下架') : pos!==live || state.modified?.includes(m.page) ? '草稿' : '已发布'
  return (pos<0?'':'第 '+(pos+1)+' 关  ')+m.title+' · '+status
}
const format = n => Number(n || 0).toLocaleString('zh-CN')
const clamp = (n,min,max) => Math.min(max,Math.max(min,n))

async function api(path,method='GET',payload) {
  const options = {method,credentials:'same-origin',cache:'no-store',redirect:'error'}
  if (method !== 'GET') {
    options.headers = {'Content-Type':'application/json','X-Huabao':'admin'}
    options.body = JSON.stringify(payload)
  }
  const response = await fetch('./api/'+path,options)
  const value = await response.json().catch(() => null)
  if (response.status === 403 && path === 'setup') {
    setupToken = ''
    accessForm()
  }
  if (response.status === 401 && path !== 'login' && path !== 'setup') {
    lock()
    throw Error('请重新登录')
  }
  if (!response.ok) throw Error(value?.error || '请求未完成，请稍后再试')
  return value
}

function lock() {
  state = draft = drawing = null
  changed = false
  stage = item = 0
  cache.clear()
  byId('login').hidden = false
  byId('workspace').hidden = true
  byId('password').value = ''
  byId('password').focus()
}
function alertUser(message = '',error = false) {
  if (!state) {
    byId('login-error').textContent = message
    return
  }
  const bar = byId('message')
  bar.textContent = message
  bar.classList.toggle('error',error)
  bar.hidden = !message
  if (error) bar.scrollIntoView({block:'nearest'})
}
function updateToolbar() {
  changed = JSON.stringify(draft) !== JSON.stringify(state.config)
  const pending = changed || state.dirty
  const editing = view !== 'overview' || pending
  byId('status').textContent = changed ? '修改未保存' : state.dirty ? '草稿待发布' : '已发布'
  byId('status').classList.toggle('pending',pending)
  const date = state.publishedAt ? new Date(state.publishedAt).toLocaleString('zh-CN',{hour12:false}) : ''
  byId('revision').textContent = '线上配置 v'+state.revision+(date?'  ·  '+date+' 发布':'')
  byId('refresh').hidden = view !== 'overview' || pending
  for (const id of ['save','discard','publish']) byId(id).hidden = !editing
  byId('discard').textContent = changed ? '放弃修改' : '丢弃草稿'
  byId('save').disabled = !changed
  byId('discard').disabled = !pending
  byId('publish').disabled = changed || !state.dirty
}

function edit() {
  alertUser()
  updateToolbar()
}
function restore(value) {
  state = value
  draft = JSON.parse(JSON.stringify(state.config))
  if (!level()) stage = item = 0
  if (!target()) item = 0
  artByPage.clear()
  cache.clear()
  for (const map of draft.levels) {
    if (!map.art) continue
    artByPage.set(map.page,map.art.board)
    artByPage.set(map.page+1,map.art.icons)
  }
  byId('login').hidden = true
  byId('workspace').hidden = false
}
function navigate(name) {
  view = name
  drawing = null
  alertUser()
  for (const tab of document.querySelectorAll('nav button')) {
    if (tab.dataset.view === name) tab.setAttribute('aria-current','page')
    else tab.removeAttribute('aria-current')
  }
  for (const key of Object.keys(views)) byId(key).hidden = key !== name
  byId('heading').textContent = views[name]
  updateToolbar()
  if (view === 'overview') overview()
  if (view === 'editor') editor()
  if (view === 'ads') advertising()
  window.scrollTo(0,0)
}

async function run(task) {
  if (busy) return
  busy = true
  byId('enter').disabled = true
  byId('workspace').inert = true
  try {
    await task()
  } catch (error) {
    alertUser(error instanceof TypeError ? '连接失败，请检查网络后重试。' : error.message,true)
  } finally {
    busy = false
    byId('enter').disabled = false
    byId('workspace').inert = false
  }
}
function confirmAction(title,description,action,accepted) {
  const dialog = byId('confirm')
  byId('confirm-title').textContent = title
  byId('confirm-body').textContent = description
  byId('confirm-action').textContent = action
  dialog.returnValue = 'cancel'
  dialog.onclose = () => { if (dialog.returnValue === 'yes') accepted() }
  dialog.showModal()
}
async function load() {
  restore(await api('state'))
  navigate('overview')
}
function accessForm() {
  const setup = !!setupToken
  const password = byId('password')
  byId('access-title').textContent = setup ? '首次使用，请设置管理员密码' : '小游戏管理后台'
  byId('password-label').textContent = setup ? '新密码' : '管理员密码'
  password.value = ''
  password.autocomplete = setup ? 'new-password' : 'current-password'
  password.minLength = setup ? 12 : 0
  password.maxLength = setup ? 128 : 256
  password.placeholder = setup ? '请输入 12 至 128 个字符' : '输入管理员密码'
  byId('confirmation').hidden = !setup
  byId('confirm-password').value = ''
  byId('confirm-password').disabled = !setup
  byId('enter').textContent = setup ? '设置密码并登录' : '登录后台'
  if (setup) password.focus()
}
byId('login-form').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    byId('login-error').textContent = ''
    const password = byId('password').value
    if (setupToken) {
      if (password.trim().length < 12 || password.length > 128) throw Error('新密码长度应为 12 至 128 个字符。')
      if (password !== byId('confirm-password').value) {
        byId('confirm-password').focus()
        throw Error('两次输入的密码不一致，请重新确认。')
      }
      await api('setup','POST',{token:setupToken,password})
      setupToken = ''
      accessForm()
    } else {
      await api('login','POST',{password})
      byId('password').value = ''
    }
    await load()
  })
}
byId('logout').onclick = () => {
  const leave = () => run(async () => {
    await api('logout','POST',{})
    lock()
    alertUser()
  })
  if (changed) confirmAction('退出后台？','还没有保存的修改将丢失。','退出',leave)
  else leave()
}
byId('refresh').onclick = () => run(load)
for (const tab of document.querySelectorAll('nav button')) tab.onclick = () => navigate(tab.dataset.view)
window.addEventListener('beforeunload',event => {
  if (changed) { event.preventDefault(); event.returnValue = '' }
})

function submit(action,feedback) {
  run(async () => {
    const payload = {version:state.version}
    if (action === 'draft') payload.config = draft
    restore(await api(action,action === 'draft'?'PUT':'POST',payload))
    navigate(view)
    if (action === 'draft') {
      feedback = state.dirty ? '草稿已保存，点击「发布到小游戏」后生效。' : '与线上一致。'
    }
    alertUser(feedback)
  })
}
byId('save').onclick = () => {
  if (validate()) submit('draft')
}
byId('publish').onclick = () => confirmAction('发布到小游戏？',
  '发布当前草稿中的 '+draft.order.length+' 个上架关卡、顺序、时间和广告配置。玩家下次刷新首页时获取。','确认发布',
  () => submit('publish','配置已发布。'))
byId('discard').onclick = () => {
  if (changed) return confirmAction('放弃未保存的修改？',
    '所有关卡和广告设置将恢复到上次保存的状态。已保存的草稿会保留。','确认放弃',
    () => { restore(state); navigate(view) })
  confirmAction('丢弃已保存的草稿？',
    '本次草稿中的新地图和修改将全部撤销，恢复为线上版本。','确认丢弃',
    () => submit('discard','已恢复线上配置。'))
}

function pageImage(page) {
  if (!cache.has(page)) {
    const image = new Image()
    const pending = new Promise((resolve,reject) => {
      image.onload = () => resolve(image)
      image.onerror = () => { cache.delete(page); reject(Error('图片未加载，请刷新页面重试。')) }
    })
    cache.set(page,pending)
    image.src = artByPage.has(page) ? './api/art/'+artByPage.get(page)+'.png' : './api/assets/p'+page+'.jpg'
  }
  return cache.get(page)
}
function crop(page,rect,clip) {
  const canvas = el('canvas')
  canvas.width = rect[2]
  canvas.height = rect[3]
  pageImage(page).then(image => {
    const ctx = canvas.getContext('2d')
    if (clip) {
      ctx.beginPath()
      clip.forEach(([x,y],i) => ctx[i?'lineTo':'moveTo'](x*canvas.width/100,y*canvas.height/100))
      ctx.closePath()
      ctx.clip()
    }
    ctx.drawImage(image,...rect,0,0,canvas.width,canvas.height)
  }).catch(() => { canvas.replaceWith(el('small','未加载')) })
  return canvas
}

function overview() {
  const {days,levels} = state.stats
  byId('date-range').textContent = days.length ? days[0].date+' 至 '+days[days.length-1].date : ''
  byId('metrics').replaceChildren(...Object.entries(metrics).map(([key,name]) => {
    const button = el('button')
    const total = days.reduce((sum,day) => sum+day[key],0)
    button.dataset.metric = key
    button.append(icon(key),el('span',name),el('strong',format(total)))
    button.onclick = () => { metric = key; chart() }
    return button
  }))
  chart()
  byId('rows').replaceChildren(...ordered().map(i => {
    const map = draft.levels[i]
    const row = el('tr')
    const name = el('td')
    const title = el('div')
    title.append(el('small',stageName(i).replace(map.title,'')),el('strong',map.title))
    name.append(crop(map.page,map.scene),title)
    row.append(name,el('td',map.items.length+' 件'))
    for (const key of Object.keys(metrics)) row.append(el('td',format(levels[map.page]?.[key])))
    const cell = el('td')
    const button = el('button')
    button.className = 'quiet'
    button.setAttribute('aria-label','编辑'+map.title)
    button.append(icon('pencil'),'编辑')
    button.onclick = () => { stage = i; item = 0; navigate('editor') }
    cell.append(button)
    row.append(cell)
    return row
  }))
}

function chart() {
  if (!state || view !== 'overview') return
  for (const button of byId('metrics').children) button.setAttribute('aria-pressed',button.dataset.metric===metric)
  const container = byId('chart')
  const width = Math.max(container.clientWidth,240)
  const days = state.stats.days
  const values = days.map(day => day[metric])
  const max = Math.max(1,...values)
  const svg = vector('svg',{viewBox:'0 0 '+width+' 168',role:'img','aria-label':metrics[metric]+'近 7 日次数 '+values.join('、')})
  for (let y = 32; y <= 134; y+=34) svg.append(vector('line',{x1:0,x2:width,y1:y,y2:y}))
  const points = values.map((v,i) => [24+i*(width-48)/Math.max(1,days.length-1),134-102*v/max])
  if (points.length) {
    svg.append(vector('polyline',{points:points.join(' '),fill:'none',stroke:'#16674f','stroke-width':2.4,'stroke-linejoin':'round'}))
    points.forEach(([x,y],i) => {
      const date = days[i].date.slice(5).replace('-','/')
      const count = format(values[i])
      const label = width < 450 && values[i] >= 10000 ? (values[i]/10000).toFixed(1)+'万' : count
      const dot = vector('circle',{cx:x,cy:y,r:4.5,stroke:'#16674f','stroke-width':2,fill:'#ffcf4b'})
      dot.append(vector('title',{},date+'  '+count+' 次'))
      svg.append(dot,vector('text',{x,y:158,'text-anchor':'middle'},date),vector('text',{x,y:y-12,'text-anchor':'middle',class:'count'},label))
    })
  }
  if (!values.some(Boolean)) svg.append(vector('text',{x:width/2,y:85,'text-anchor':'middle'},'近 7 日暂无「'+metrics[metric]+'」记录'))
  container.replaceChildren(svg)
}
window.addEventListener('resize',chart)

function editor() {
  byId('stage').replaceChildren(...ordered().map(i => new Option(stageName(i),i)))
  byId('stage').value = stage
  byId('import-panel').hidden = true
  const pos = draft.order.indexOf(level().page)
  byId('move-up').disabled = pos<1
  byId('move-down').disabled = pos<0 || pos===draft.order.length-1
  byId('visibility').textContent = pos<0 ? '上架' : '下架'
  byId('visibility').disabled = pos>=0 && draft.order.length===1
  byId('replace-map').hidden = !level().art
  byId('map-status').textContent = (level().art?'网络地图':'内置地图')+' · '+draft.order.length+' 关上架 · 保存草稿并发布后生效'
  byId('title').value = level().title
  for (const field of timingFields) field.value = draft.timing[field.id] ?? ''
  showTiming()
  byId('items').replaceChildren(...level().items.map((entry,i) => {
    const button = el('button')
    button.append(crop(entry.iconPage || level().page,entry.icon,entry.iconClip),entry.name)
    button.onclick = () => { item = i; inspector() }
    return button
  }))
  picture.width = level().scene[2]
  picture.height = level().scene[3]
  inspector()
}
function inspector() {
  const entry = target()
  Array.from(byId('items').children).forEach((button,i) => button.setAttribute('aria-pressed',item===i))
  byId('tip-label').textContent = entry.name+' · 文字提示'
  byId('tip').value = entry.tip
  byId('tip-length').textContent = entry.tip.length+' / 36'
  refreshHit()
}
byId('stage').onchange = event => { stage = Number(event.target.value); item = 0; edit(); editor() }
function invalidTime() {
  return timingFields.find(field => {
    const n = draft.timing[field.id]
    return !Number.isInteger(n) || n < Number(field.min) || n > Number(field.max)
  })
}
function showTiming() {
  const time = seconds => Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
  const {roundSeconds,extraSeconds,missSeconds} = draft.timing
  byId('timing-summary').textContent = invalidTime() ? '请检查秒数' :
    '倒计时 '+time(roundSeconds)+'  ·  加时 '+time(extraSeconds)+'  ·  '+(missSeconds?'扣时填 0 可关闭':'扣时已关闭')
}
for (const field of timingFields) field.oninput = () => {
  draft.timing[field.id] = field.value === '' ? null : field.valueAsNumber
  showTiming()
  edit()
}
byId('title').oninput = event => {
  level().title = event.target.value
  byId('stage').selectedOptions[0].text = stageName(stage)
  edit()
}
byId('tip').oninput = event => {
  target().tip = event.target.value
  byId('tip-length').textContent = target().tip.length+' / 36'
  edit()
}
function hitError(map,entry) {
  const [sx,sy,sw,sh] = map.scene
  const [x,y,w,h] = entry.hit
  if (!entry.hit.every(Number.isInteger) || w<1 || h<1) return '请填写完整的整数坐标，宽高须为正数。'
  if (x<sx || y<sy || x+w>sx+sw || y+h>sy+sh) return '命中框超出原画范围，请调整。'
  for (const other of map.items) {
    const [a,b,c,d] = other.hit
    if (other!==entry && x<a+c && a<x+w && y<b+d && b<y+h) return '命中框与「'+other.name+'」重叠，请调整。'
  }
  return ''
}
function drawPicture(hit) {
  const map = level()
  const [sx,sy,sw,sh] = map.scene
  const [x,y,w,h] = hit
  pageImage(map.page).then(image => {
    if (!state || view !== 'editor' || level() !== map) return
    const ctx = picture.getContext('2d')
    ctx.drawImage(image,...map.scene,0,0,sw,sh)
    if (!hit.every(Number.isInteger) || w<1 || h<1) return
    ctx.save()
    ctx.translate(x-sx,y-sy)
    ctx.beginPath()
    ctx.ellipse(w/2,h/2,w/2+9,h/2+9,0,0,Math.PI*2)
    ctx.lineWidth = 11
    ctx.strokeStyle = 'white'
    ctx.stroke()
    ctx.fillStyle = 'rgba(255,199,19,0.19)'
    ctx.fill()
    ctx.lineWidth = 6
    ctx.strokeStyle = '#ef402c'
    ctx.stroke()
    ctx.setLineDash([7,5])
    ctx.lineWidth = 3
    ctx.strokeRect(0,0,w,h)
    ctx.restore()
  }).catch(error => { if (state && view==='editor') alertUser(error.message,true) })
}
function refreshHit(fromInput=false) {
  const entry = target()
  const saved = state.config.levels[stage].items[item]
  if (!fromInput) coords.forEach((field,i) => { field.value = entry.hit[i] ?? '' })
  byId('hit-error').textContent = hitError(level(),entry)
  byId('undo').disabled = String(entry.hit) === String(saved.hit)
  drawPicture(entry.hit)
}
function updateHit(hit,fromInput=false) {
  const entry = target()
  const original = state.config.levels[stage].items[item]
  entry.hit = hit
  if (original.anchor && hit.every(Number.isInteger) && hit[2]>0 && hit[3]>0) {
    entry.anchor = original.anchor.map((pos,i) => {
      const fraction = (pos-original.hit[i])/original.hit[i+2]
      return hit[i]+clamp(Math.round(hit[i+2]*fraction),0,hit[i+2]-1)
    })
  }
  refreshHit(fromInput)
  edit()
}
byId('undo').onclick = () => updateHit([...state.config.levels[stage].items[item].hit])
for (const field of coords) field.oninput = () => updateHit(coords.map(node => node.value==='' ? null : node.valueAsNumber),true)
function pointer(event) {
  const r = picture.getBoundingClientRect()
  const [sx,sy,sw,sh] = level().scene
  return [sx+clamp(Math.round((event.clientX-r.left)/r.width*sw),0,sw),sy+clamp(Math.round((event.clientY-r.top)/r.height*sh),0,sh)]
}
function selection(event) {
  const [x,y] = pointer(event)
  const [a,b] = drawing.start
  if (Math.abs(x-a)>=5 && Math.abs(y-b)>=5) return [Math.min(x,a),Math.min(y,b),Math.abs(x-a),Math.abs(y-b)]
  const [sx,sy,sw,sh] = level().scene
  const w = clamp(Math.round(target().hit[2])||40,1,sw)
  const h = clamp(Math.round(target().hit[3])||40,1,sh)
  return [clamp(x-Math.round(w/2),sx,sx+sw-w),clamp(y-Math.round(h/2),sy,sy+sh-h),w,h]
}
picture.onpointerdown = event => {
  if (event.button!==0 || drawing) return
  picture.setPointerCapture(event.pointerId)
  drawing = {id:event.pointerId,start:pointer(event)}
}
picture.onpointermove = event => {
  if (drawing?.id===event.pointerId) drawPicture(selection(event))
}
picture.onpointerup = event => {
  if (drawing?.id!==event.pointerId) return
  updateHit(selection(event))
  drawing = null
}
picture.onlostpointercapture = event => {
  if (drawing?.id===event.pointerId) { drawing = null; drawPicture(target().hit) }
}

function advertising() {
  for (const slot of slots) {
    const ad = draft.ads[slot]
    byId(slot+'-enabled').checked = ad.enabled
    byId(slot+'-id').value = ad.id
  }
  byId('banner-format').value = draft.ads.banner.format || 'custom'
}
for (const slot of slots) {
  byId(slot+'-enabled').onchange = event => { draft.ads[slot].enabled = event.target.checked; edit() }
  byId(slot+'-id').oninput = event => { draft.ads[slot].id = event.target.value.trim(); edit() }
}
byId('banner-format').onchange = event => { draft.ads.banner.format = event.target.value; edit() }

function validate() {
  const field = invalidTime()
  if (field) {
    navigate('editor')
    alertUser('全局时间设置中，'+field.labels[0].textContent+'须为 '+field.min+' 至 '+field.max+' 的整数',true)
    field.focus()
    return false
  }
  for (const [i,map] of draft.levels.entries()) {
    const bad = map.items.findIndex(entry => !entry.tip.trim() || entry.tip.length>36 || hitError(map,entry))
    if (!map.title.trim() || map.title.length>8 || bad>=0) {
      stage = i
      item = Math.max(0,bad)
      navigate('editor')
      const why = bad<0 ? '标题须为 1 至 8 字。' : hitError(map,target()) || '文字提示须为 1 至 36 字。'
      alertUser(map.title+(bad<0?'':'「'+target().name+'」')+'需要修改，'+why,true)
      return false
    }
  }
  for (const slot of slots) {
    const {enabled,id} = draft.ads[slot]
    if ((enabled || id) && !/^adunit-[A-Za-z0-9_-]{6,64}$/.test(id)) {
      navigate('ads')
      alertUser('请填写有效的'+(slot==='banner'?'横幅':'激励视频')+'广告位 ID。未配置时请关闭开关。',true)
      byId(slot+'-id').focus()
      return false
    }
  }
  return true
}

run(async () => {
  if (setupToken) { accessForm(); return }
  if (invalidSetupLink) { alertUser('一次性链接格式有误，请重新打开完整链接。'); return }
  try { await load() }
  catch (error) {
    if (error.message !== '请重新登录') throw error
    alertUser()
  }
})

function moveStage(delta) {
  const i = draft.order.indexOf(level().page)
  if (i<0 || i+delta<0 || i+delta>=draft.order.length) return
  draft.order.splice(i,1)
  draft.order.splice(i+delta,0,level().page)
  edit()
  editor()
}
byId('move-up').onclick = ()=>moveStage(-1)
byId('move-down').onclick = ()=>moveStage(1)
byId('visibility').onclick = ()=>{
  const i = draft.order.indexOf(level().page)
  if (i<0) draft.order.push(level().page)
  else if (draft.order.length>1) draft.order.splice(i,1)
  edit()
  editor()
}
let replacePage
function chooseMap(replace) {
  if (changed) return alertUser('请先保存当前修改，再上传地图。',true)
  replacePage = replace ? level().page : null
  byId('import-label').textContent = replace ? '替换《'+level().title+'》并保留原进度' : '添加到草稿末尾'
  byId('import-panel').hidden = false
}
byId('add-map').onclick = ()=>chooseMap(false)
byId('replace-map').onclick = ()=>chooseMap(true)
byId('import-cancel').onclick = ()=>{ byId('import-panel').hidden = true }
function read64(file) {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader()
    reader.onload = ()=>resolve(reader.result.split(',')[1])
    reader.onerror = ()=>reject(Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}
function decodeImage(file) {
  return new Promise((resolve,reject)=>{
    const image = new Image()
    const url = URL.createObjectURL(file)
    image.onload = ()=>{ URL.revokeObjectURL(url); resolve(image) }
    image.onerror = ()=>{ URL.revokeObjectURL(url); reject(Error('请检查原画或图例是否完整')) }
    image.src = url
  })
}
async function mapPackage(files) {
  const pick = name=>files.find(f=>f.name===name || f.webkitRelativePath?.endsWith('/'+name))
  const json = pick('level.json') || files.find(f=>/\.json$/i.test(f.name))
  if (!json || json.size>512*1024) throw Error('请选择含关卡数据的 JSON 文件')
  let map
  try { map = JSON.parse((await json.text()).replace(/^\uFEFF/,'')) } catch (_) { throw Error('关卡 JSON 格式错误') }
  if (!Array.isArray(map.items) || map.items.length!==12) throw Error('每张地图需要 12 件藏物')
  const scene = map.scene || [0,0,map.width,map.height]
  const png = files.filter(f=>/\.png$/i.test(f.name))
  const board = (map.player && pick(map.player)) || pick('玩家图.png') || pick('p'+map.page+'.png') || pick('board.png') ||
    (png.length===2 ? png.find(f=>!/(图例|icons)/i.test(f.name)) : null)
  if (!board || board.size>5*1024*1024) throw Error('请选择玩家图.png，最大 5 MB')
  const atlas = pick('p'+(map.page+1)+'.png') || pick('图例.png') || pick('icons.png') || (png.length===2 && png.find(f=>f!==board))
  const useAtlas = atlas && map.items.every(it=>Array.isArray(it.icon))
  const canvas = el('canvas')
  canvas.width = 768
  canvas.height = 576
  const ctx = canvas.getContext('2d')
  const items = []
  for (const [i,it] of map.items.entries()) {
    let polygon = it.polygon
    if (polygon && polygon.some(([x,y])=>x>1 || y>1)) polygon = polygon.map(([x,y])=>[x/scene[2],y/scene[3]])
    let hit = it.hit
    if (!hit && polygon) {
      const xs = polygon.map(p=>p[0]*scene[2]), ys = polygon.map(p=>p[1]*scene[3])
      hit = [Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)]
    }
    if (!Array.isArray(hit)) throw Error(it.name+' 缺少坐标')
    hit = hit.map(Math.round)
    const anchor = it.anchor || it.hint || [hit[0]+hit[2]/2,hit[1]+hit[3]/2]
    let icon = it.icon
    if (!useAtlas) {
      const source = typeof icon==='string' && icon.trim().startsWith('<svg') ? new Blob([icon],{type:'image/svg+xml'}) :
        (typeof icon==='string' && pick(icon)) || pick('图例/'+(i+1)+'.svg') || pick((i+1)+'.png')
      if (!source || source.size>1024*1024) throw Error('缺少「'+it.name+'」图例，请选择整关文件夹或带坐标的图集')
      const img = await decodeImage(source)
      const x = i%4*192, y = Math.floor(i/4)*192
      const scale = 184/Math.max(img.naturalWidth,img.naturalHeight)
      const w = img.naturalWidth*scale,h = img.naturalHeight*scale
      ctx.drawImage(img,x+(192-w)/2,y+(192-h)/2,w,h)
      icon = [x,y,192,192]
    }
    items.push({name:it.name,hit,anchor,polygon,icon,tip:it.tip||'试着换个角度看看轮廓。'})
  }
  if (useAtlas && atlas.size>5*1024*1024) throw Error('图集最大 5 MB')
  return {level:{title:map.title,scene,items},board:await read64(board),
    icons:useAtlas ? await read64(atlas) : canvas.toDataURL().split(',')[1]}
}
for (const mode of ['folder','file']) {
  const input = byId(mode==='folder'?'map-folder':'map-files')
  byId(mode+'-select').onclick = ()=>input.click()
  input.onchange = ()=>{
    const files = Array.from(input.files)
    input.value = ''
    if (!files.length || changed) return alertUser('请先保存当前修改，再选择文件。',true)
    run(async()=>{
      alertUser('正在校验关卡并上传图片…')
      const data = await mapPackage(files)
      const saved = await api('import','POST',{...data,replace:replacePage,version:state.version})
      stage = replacePage ? saved.config.levels.findIndex(m=>m.page===replacePage) : saved.config.levels.length-1
      item = 0
      restore(saved)
      navigate('editor')
      alertUser('地图已存入草稿。核对原画与 12 件藏物后，点击「发布到小游戏」。')
    })
  }
}
