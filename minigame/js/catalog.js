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
function normalize(config) {
  check(config && Array.isArray(config.levels) && config.levels.length === originals.length && config.ads,'请检查关卡与广告设置')
  const levels = originals.map((level,i) => updateLevel(config.levels[i],level))
  const ads = {banner:ad(config.ads.banner,true),rewarded:ad(config.ads.rewarded,false)}
  return {levels,ads}
}
module.exports = {normalize,updateLevel,defaultTiming}
