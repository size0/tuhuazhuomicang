import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {contains} from '../game/geometry.js';
import {launchBrowser} from './browser.mjs';
import { levels } from '../game/levels.js';
const selected = levels.find(level => level.id === (process.argv[2] ?? levels[0].id));
if (!selected) throw Error('Unknown level ID');
const root=path.resolve(import.meta.dirname,'..','levels',selected.folder);
const source=path.join(root,'source/scene_master.svg');
const master=await readFile(source,'utf8');
const data=JSON.parse(master.match(/<metadata id="level-data"><!\[CDATA\[([\s\S]*?)\]\]><\/metadata>/)[1]);
if (data.level_id !== selected.id) throw Error('Master metadata does not match the selected level');
if(data.targets.length!==data.target_count)throw Error('Target count mismatch');
const ids=new Set();
for(const t of data.targets){
 if(ids.has(t.id))throw Error('Duplicate target');ids.add(t.id);
 if(t.shape!=='polygon'||t.points.length<3||[...t.points,t.hint_point].some(p=>p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1)))throw Error('Invalid geometry: '+t.id);
 if(!contains(t.hint_point,t.points))throw Error('Hint outside target: '+t.id);
 if(!master.includes(`data-target="${t.id}"`))throw Error('Missing target layer');
}
for(const d of ['export/icons','data','qa'])await mkdir(path.join(root,d),{recursive:true});
const browser=await launchBrowser();
const page=await browser.newPage({viewport:{width:data.image.width,height:data.image.height},deviceScaleFactor:1});
async function raster(svg,output,width=data.image.width){
 await page.setContent('<style>html,body{margin:0;padding:0;background:white}</style>'+svg);
 await page.locator('svg').evaluate((el,w)=>{el.setAttribute('width',w);el.setAttribute('height',w*2048/1536);},width);
 await page.locator('image').evaluateAll(async elements=>{await Promise.all(elements.map(async el=>{const img=new Image();img.src=el.getAttribute('xlink:href')||el.getAttribute('href');await img.decode();}));});
 await page.locator('svg').screenshot({path:output,animations:'disabled'});
}
// Every raster comes from the SAME master. CSS toggles only target layers.
const base=master.replace('</svg>','<style>[data-target]{display:none}</style></svg>');
const marks=data.targets.map((t,i)=>`<polygon points="${t.points.map(([x,y])=>`${x*data.image.width},${y*data.image.height}`).join(' ')}" fill="white" fill-opacity="0.25" stroke="black" stroke-width="5" stroke-dasharray="10 6"/><g transform="translate(${t.hint_point[0]*data.image.width} ${t.hint_point[1]*data.image.height})"><circle r="19" fill="white" stroke="black" stroke-width="3"/><text text-anchor="middle" dy="7" font-family="sans-serif" font-size="23" font-weight="bold">${i+1}</text></g>`).join('');
const answer=master.replace('</svg>',`<g id="answer-annotations">${marks}</g></svg>`);
for(const [name,svg]of [['base_no_hidden',base],['answer_overlay',answer]]){
 await raster(svg,path.join(root,`export/${name}.png`));
}
await raster(master,path.join(root,'export/player.png'));await raster(master,path.join(root,'export/thumb.png'),384);
await browser.close();
for(const t of data.targets){
 const iconId=t.icon_bounds?`reference-${t.id}`:t.id;
 const group=master.match(new RegExp(`<g id="${iconId}"[\\s\\S]*?</g></g>`))?.[0];if(!group)throw Error('Cannot extract icon');
 const b=t.icon_bounds||t.art_bounds;await writeFile(path.join(root,t.icon),`<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="${b.x} ${b.y} ${b.width} ${b.height}">${group}</svg>`);
}
await writeFile(path.join(root,'data/level.json'),JSON.stringify(data,null,2)+'\n');
await writeFile(path.join(root,'data/targets.json'),JSON.stringify(data.targets,null,2)+'\n');
const files=['source/scene_master.svg','source/scene_base.png','export/player.png','export/base_no_hidden.png','export/answer_overlay.png','export/thumb.png','data/level.json'];
const hashes={};for(const f of files)hashes[f]=createHash('sha256').update(await readFile(path.join(root,f))).digest('hex');
await writeFile(path.join(root,'qa/export_manifest.json'),JSON.stringify({master:'source/scene_master.svg',exported_at:new Date().toISOString(),hashes},null,2));
console.log(`Exported 4 PNGs, ${data.target_count} icons, level.json, targets.json and SHA-256 manifest.`);
