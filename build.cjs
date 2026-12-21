// 原图只保留一份。关卡与图例共用同一坐标系，构建时校验数据。
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const levels = [6, 49, 25, 5, 56].map(p => require('./levels/p' + p + '.json'))
const assets = path.join(__dirname, 'minigame/assets')
const inside = ([a,b,c,d], [x,y,w,h]) =>
  w > 0 && h > 0 && x >= a && y >= b && x+w <= a+c && y+h <= b+d

for (const {page, title, scene, items} of levels) {
  const paper = [0,0,1290,1612]
  assert(inside(paper, scene), title)
  assert.equal(new Set(items.map(i => i.name)).size, items.length)
  items.forEach(({name, hit, icon, iconPage, anchor, tip}, index) => {
    const msg = title + ' ' + name
    assert(fs.existsSync(path.join(assets, 'p' + (iconPage || page) + '.jpg')), msg)
    assert(inside(scene, hit) && inside(paper, icon) && tip.length, msg)
    const [x,y,w,h] = hit
    if (anchor) assert(inside(hit, [...anchor, 0.1, 0.1]), msg)
    for (const other of items.slice(0, index)) {
      const [a,b,c,d] = other.hit
      assert(x+w <= a || a+c <= x || y+h <= b || b+d <= y, msg + ' / ' + other.name)
    }
  })
  console.log(title, items.length)
}
fs.writeFileSync(path.join(__dirname, 'minigame/js/levels.js'),
  '// Generated from levels/*.json by build.cjs\nmodule.exports = ' + JSON.stringify(levels, null, 2) + '\n')
