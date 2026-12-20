import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {contains,locate,hit} from '../game/geometry.js';
import { levels } from '../game/levels.js';
const levelData = await Promise.all(levels.map(async entry => {
 const dir = new URL(`../levels/${entry.folder}/`, import.meta.url);
 const level = JSON.parse(await readFile(new URL('data/level.json', dir)));
 return { entry, dir, level };
}));
test('polygon handles edges and concave cavities',()=>{
 const p=[[0,0],[1,0],[1,.4],[.4,.4],[.4,1],[0,1]];
 assert.equal(contains([.2,.8],p),true);assert.equal(contains([.8,.8],p),false);assert.equal(contains([.4,.7],p),true);
});
test('coordinate conversion follows the transformed image rectangle',()=>{
 for(const rect of [{left:30,top:80,width:345,height:460},{left:-200,top:-500,width:1035,height:1380}]){
  const p=locate(rect.left+.63*rect.width,rect.top+.24*rect.height,rect);assert.ok(Math.abs(p[0]-.63)<1e-10);assert.ok(Math.abs(p[1]-.24)<1e-10);
 }
});
for (const { entry, dir, level } of levelData) {
 test(`${entry.id} targets accept individual hits and reject duplicates and invalid points`,()=>{
  const found = new Set();
  for (const target of level.targets) {
   assert.equal(hit(target.hint_point, level.targets, found)?.id, target.id);
   found.add(target.id);
   assert.equal(hit(target.hint_point, level.targets, found), null);
  }
  assert.equal(found.size, level.target_count);
  for(const p of [[-1,.5],[.5,2],[NaN,.5],[Infinity,0],[0,0]])assert.equal(hit(p,level.targets),null);
 });
 test(`${entry.id} master matches its exported JSON and entry`,async()=>{
  const svg = await readFile(new URL('source/scene_master.svg', dir), 'utf8');
  const source = JSON.parse(svg.match(/<metadata id="level-data"><!\[CDATA\[([\s\S]*?)\]\]><\/metadata>/)[1]);
  assert.deepEqual(source, level);
  assert.equal(level.level_id, entry.id);
  assert.equal(level.name, entry.name);
  assert.equal(new Set(level.targets.map(t=>t.id)).size, level.target_count);
  assert.equal(level.enabled, false);
  assert.equal(level.status, 'draft');
 });
}
test('playable levels have entirely different hidden objects', () => {
 const targets = levelData.flatMap(({ level }) => level.targets);
 assert.equal(new Set(targets.map(target => target.name)).size, targets.length);
 assert.equal(new Set(targets.map(target => target.display_name)).size, targets.length);
});
