import {launchBrowser} from './browser.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import { levels, levelUrl } from '../game/levels.js';
const entry = levels.find(level => level.id === (process.argv[2] ?? levels[0].id));
if (!entry) throw Error('Unknown level ID');
const prefix = `levels/${entry.folder}/`;
const suffix = entry.id === levels[0].id ? '' : `-${entry.id}`;
const browser=await launchBrowser();
const page=await browser.newPage({viewport:{width:1440,height:1100}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await mkdir('output/playwright',{recursive:true});
const base='http://127.0.0.1:4173';
const checks=[];
try{
 await page.goto(new URL(levelUrl(entry.id), base).href);await page.getByRole('button',{name:'开始寻找',exact:true}).waitFor();
 const level=await page.evaluate(async prefix=>await(await fetch(prefix+'data/level.json')).json(),prefix);
 const progress = count => `已找到 ${count} / ${level.target_count}`;
 assert.equal(level.level_id, entry.id);
 assert.equal(await page.locator('#level-title').innerText(), entry.name);
 assert.equal(await page.locator('#answer-link').getAttribute('href'), prefix+level.image.answer);
 const items = page.locator('#targets img');
 await Promise.all((await items.all()).map(icon => icon.evaluate(img => img.decode())));
 assert.equal(await items.count(), level.target_count);
 const pixelQA=await page.evaluate(async prefix=>{
  const level=await(await fetch(prefix+'data/level.json')).json();
  async function read(file){const img=new Image();img.src=prefix+file;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return{width:c.width,height:c.height,bytes:ctx.getImageData(0,0,c.width,c.height).data};}
  const a=await read(level.image.base),b=await read(level.image.player),ans=await read(level.image.answer),thumb=await read(level.image.thumb);
  let colored=0,diff=0,outside=0,answerDiff=0;const perTarget=level.targets.map(()=>0);
  for(let i=0;i<a.bytes.length;i+=4){
   if(Math.max(b.bytes[i],b.bytes[i+1],b.bytes[i+2])-Math.min(b.bytes[i],b.bytes[i+1],b.bytes[i+2])>1)colored++;
   if(b.bytes[i]!==ans.bytes[i]||b.bytes[i+1]!==ans.bytes[i+1]||b.bytes[i+2]!==ans.bytes[i+2])answerDiff++;
   if(a.bytes[i]===b.bytes[i]&&a.bytes[i+1]===b.bytes[i+1]&&a.bytes[i+2]===b.bytes[i+2])continue;
   diff++;const x=(i/4)%a.width,y=Math.floor(i/4/a.width);
   const idx=level.targets.findIndex(t=>{const r=t.art_bounds;return x>=r.x&&x<=r.x+r.width&&y>=r.y&&y<=r.y+r.height;});
   if(idx<0)outside++;else perTarget[idx]++;
  }
  return{width:a.width,height:a.height,playerSize:[b.width,b.height],answerSize:[ans.width,ans.height],thumb:[thumb.width,thumb.height],colored,diff,outside,answerDiff,perTarget};
 },prefix);
 console.log('Pixel QA:',JSON.stringify(pixelQA));
 assert.equal(pixelQA.colored,0);assert.equal(pixelQA.outside,0);assert.ok(pixelQA.diff>1000);assert.ok(pixelQA.answerDiff>1000);assert.ok(pixelQA.perTarget.every(n=>n>10));assert.deepEqual(pixelQA.playerSize,[1536,2048]);checks.push('黑白图片、三图同尺寸、场景在藏物区域外逐像素一致');
 await page.getByRole('button',{name:'开始寻找',exact:true}).click();
 await page.screenshot({path:`output/playwright/desktop${suffix}.png`,fullPage:true});
 async function clickTarget(t){const r=await page.locator('#scene').boundingBox();await page.mouse.click(r.x+t.hint_point[0]*r.width,r.y+t.hint_point[1]*r.height);}
 await clickTarget(level.targets[0]);await clickTarget(level.targets[0]);assert.equal(await page.locator('#progress').innerText(),progress(1));checks.push('重复点击不重复计数');
 await page.locator('#plus').click();assert.equal(await page.locator('#scale').innerText(),'140%');
 const r=await page.locator('#viewport').boundingBox();await page.mouse.move(r.x+r.width*.6,r.y+r.height*.6);await page.mouse.down();await page.mouse.move(r.x+r.width*.4,r.y+r.height*.4,{steps:5});await page.mouse.up();assert.equal(await page.locator('#progress').innerText(),progress(1));checks.push('放大与拖动不会误判为点击');
 await page.locator('#fit').click();
 for(const t of level.targets.slice(1))await clickTarget(t);
 assert.match(await page.locator('#status').innerText(),/全部找到了/);assert.equal(await page.locator('.target.done').count(),level.target_count);checks.push(`${level.target_count} 个目标实际点击通关`);
 const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);await download.saveAs(`output/playwright/playtest-automated${suffix}.json`);checks.push('试玩记录可导出');
 await page.locator('#restart').click();assert.equal(await page.locator('#progress').innerText(),progress(0));
 for(let i=0;i<3;i++){await page.locator('#hint').click();assert.match(await page.locator('#status').innerText(),/高亮/);}
 assert.equal(await page.locator('#hint').isDisabled(),true);assert.equal(await page.locator('#progress').innerText(),progress(0));checks.push('提示限用三次且不会自动计为找到');
 await page.setViewportSize({width:390,height:844});await page.locator('#restart').click();await page.screenshot({path:`output/playwright/mobile${suffix}.png`,fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 for(const t of level.targets){await page.locator('#viewport').scrollIntoViewIfNeeded();await clickTarget(t);}assert.match(await page.locator('#status').innerText(),/全部找到了/);checks.push('390px 手机布局无横向溢出，全部命中');
 await page.clock.install();await page.locator('#restart').click();await page.clock.runFor(level.time_limit_sec*1000+100);assert.match(await page.locator('#status').innerText(),/时间到了/);await clickTarget(level.targets[0]);assert.equal(await page.locator('#progress').innerText(),progress(0));checks.push(`${level.time_limit_sec}秒超时结束，结束后点击不计数`);
 if (entry.id !== levels[0].id) {
  const navLink = level => page.getByRole('link', { name: `${levels.indexOf(level) + 1}. ${level.name}`, exact: true });
  const currentLink = page.locator('#level-nav a[aria-current="page"]');
  for (const other of levels.filter(level => level.id !== entry.id)) {
   await navLink(other).click();
   await page.getByRole('button', { name: '开始寻找', exact: true }).waitFor();
   assert.equal(await page.locator('#level-title').innerText(), other.name);
   assert.equal(await page.locator('#data-link').getAttribute('href'), `levels/${other.folder}/data/level.json`);
  }
  await navLink(entry).click();
  await page.getByRole('button',{name:'开始寻找',exact:true}).waitFor();
  assert.equal(await currentLink.innerText(), `${levels.indexOf(entry) + 1}. ${entry.name}`);
  assert.equal(await page.locator('#level-title').innerText(), entry.name);
  assert.equal(await page.locator('#progress').innerText(), `已找到 0 / ${level.target_count}`);
  checks.push('依次切换其余关卡再返回，标题、资源和进度正确');
 }
 assert.deepEqual(errors,[]);
 await writeFile(prefix+'qa/review_result.json',JSON.stringify({level_version:level.version,automated_result:'pass',checks,pixelQA,console_errors:errors,human_playtest:{status:'pending',testers:0,required_minimum:3},release_ready:false},null,2));
 console.log(JSON.stringify({result:'PASS',checks,pixelQA},null,2));
}finally{await browser.close();}
