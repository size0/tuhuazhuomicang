// 主程序和后台共用关卡校验，保留图例及存档标识。
const originals = require('./levels')
const defaultTiming = {roundSeconds:300,extraSeconds:120,missSeconds:5}
function check(test, message) {
  if (!test) throw new Error(message)
}
function label(value, limit, name) {
  check(typeof value === 'string' && value.trim().length && value.length <= limit &&
    !/[\u0000-\u001f\u007f<>]/.test(value), name+'应为 1 至 '+limit+' 个可见字符')
  return value.trim()
}
function ad(slot,banner) {
  check(slot && typeof slot.enabled === 'boolean' && typeof slot.id === 'string','广告位配置不完整')
  const { enabled } = slot, id = slot.id.trim()
  check((!enabled && !id) || /^adunit-[A-Za-z0-9_-]{6,64}$/.test(id),'启用前请填写有效的广告位 ID')
  if (!banner) return {enabled,id}
  check(['custom','banner'].includes(slot.format),'请选择横幅类型')
  return {enabled,id,format:slot.format}
}
function updateLevel(raw,base) {
  check(raw && raw.page === base.page && Array.isArray(raw.items) && raw.items.length === base.items.length,'关卡或物品数量不匹配')
  const title = label(raw.title,8,'关卡名')
  const timing = {}
  for (const [key,name,min] of [['roundSeconds','倒计时',1],['extraSeconds','广告加时',1],['missSeconds','点错扣时',0]]) {
    const value = raw[key] === undefined ? defaultTiming[key] : raw[key]
    check(Number.isInteger(value) && value >= min && value <= 3600,
      title+'的'+name+'须为 '+min+' 至 3600 的整数秒')
    timing[key] = value
  }
  const [left,top,width,height] = base.scene
  const items = []
  raw.items.forEach((entry,i) => {
    const original = base.items[i], name = original.name
    check(entry && entry.name === name,'物品名称或顺序不匹配')
    const hit = entry.hit
    check(Array.isArray(hit) && hit.length === 4 && hit.every(Number.isInteger),name+' 的坐标需要整数')
    const [x,y,w,h] = hit
    check(x>=left && y>=top && w>0 && h>0 && x+w<=left+width && y+h<=top+height,name+' 的位置超出画面')
    for (const other of items) {
      const [a,b,c,d] = other.hit
      check(x+w<=a || a+c<=x || y+h<=b || b+d<=y,name+' 与'+other.name+' 的点击范围重叠')
    }
    const item = {...original,hit:hit.slice(),tip:label(entry.tip,36,name+' 的提示')}
    const p = entry.anchor
    if (p != null) {
      check(Array.isArray(p) && p.length===2 && p.every(Number.isFinite) &&
        p[0]>=x && p[0]<x+w && p[1]>=y && p[1]<y+h, name+' 的提示点必须在框内')
      item.anchor = p.slice()
    } else delete item.anchor
    items.push(item)
  })
  return {...base,title,items,...timing}
}
// 网络关卡只接受同站图片的内容摘要，禁止在配置中指定下载域名或脚本。
function onlineMap(raw) {
  const {page,scene,art,items} = raw
  check(Number.isSafeInteger(page) && page>=901 && page%2===1 && page<10000000,'地图编号不正确')
  check(Array.isArray(scene) && scene.length===4 && scene[0]===0 && scene[1]===0,'原画须从左上角开始')
  check(art && [art.board,art.icons].every(v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v)),'图片标识无效')
  const size = [scene[2],scene[3],art.width,art.height]
  check(size.every(n=>Number.isInteger(n) && n>0 && n<=4096) && scene[3]/scene[2]<=1.65,'图片尺寸不适合竖屏')
  check(Array.isArray(items) && items.length===12,'网络地图需要 12 件藏物')
  const names = new Set()
  const clean = items.map(it=>{
    const name = label(it.name,16,'藏物名')
    check(!names.has(name),'同一关藏物名称不能重复')
    names.add(name)
    const icon = it.icon
    check(Array.isArray(icon) && icon.length===4 && icon.every(Number.isInteger) &&
      icon[0]>=0 && icon[1]>=0 && icon[2]>0 && icon[3]>0 &&
      icon[0]+icon[2]<=art.width && icon[1]+icon[3]<=art.height,name+' 的图例超出图片')
    const result = {name,icon,iconPage:page+1}
    if (it.polygon) {
      check(Array.isArray(it.polygon) && it.polygon.length>=3 && it.polygon.length<=512 &&
        it.polygon.every(p=>Array.isArray(p) && p.length===2 && p.every(v=>Number.isFinite(v)&&v>=0&&v<=1)),name+' 的轮廓不正确')
      result.polygon = it.polygon
    }
    return result
  })
  return updateLevel(raw,{page,scene,art:{board:art.board,icons:art.icons,width:art.width,height:art.height},items:clean})
}
function normalize(config) {
  if (config && config.schema===2) {
    check(Array.isArray(config.levels) && config.levels.length && config.ads,'暂无可玩关卡')
    const pages = new Set()
    const levels = config.levels.map(raw=>{
      const base = originals.find(m=>m.page===raw.page)
      check(!pages.has(raw.page),'地图编号重复')
      pages.add(raw.page)
      if (base) return updateLevel(raw,base)
      const map = onlineMap(raw)
      // 后台轮廓使用 0 到 1 的比例，命中检测使用原图像素。
      for (const it of map.items) if (it.polygon) {
        it.polygon = it.polygon.map(([u,v])=>[u*map.scene[2],v*map.scene[3]])
      }
      return map
    })
    const stages = config.stages
    check(Array.isArray(stages) && stages.every(n=>Number.isSafeInteger(n) && n>0) &&
      new Set(stages).size===stages.length && levels.every(m=>stages.includes(m.page)),'排行关卡无效')
    return {levels,stages,ads:{banner:ad(config.ads.banner,true),rewarded:ad(config.ads.rewarded,false)}}
  }
  check(config && Array.isArray(config.levels) && config.levels.length === originals.length && config.ads,'请检查关卡与广告设置')
  const levels = originals.map((level,i) => updateLevel(config.levels[i],level))
  const ads = {banner:ad(config.ads.banner,true),rewarded:ad(config.ads.rewarded,false)}
  return {levels,ads}
}
module.exports = {normalize,updateLevel,defaultTiming,onlineMap}
