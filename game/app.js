import {hit,locate} from './geometry.js';
import { levels, levelUrl } from './levels.js';
import { playFoundSound, prepareSound, setupSoundToggle } from './sound.js';
const $=id=>document.getElementById(id);
const requestedId = new URLSearchParams(location.search).get('level');
const selected = levels.find(entry => entry.id === requestedId) ?? levels[0];
const dir = `levels/${selected.folder}/`;
for (const [index, entry] of levels.entries()) {
  const link = document.createElement('a');
  link.href = levelUrl(entry.id);
  link.textContent = `${index + 1}. ${entry.name}`;
  if (entry.id === selected.id) link.setAttribute('aria-current', 'page');
  $('level-nav').append(link);
}
let level,found=new Set(),running=false,remaining=180,hints=3,started=0,events=[],timer,zoom=1,tx=0,ty=0;
const pointers=new Map();let gesture=null;
const notify=message=>$('status').textContent=message;
function clock(){ $('timer').textContent=`${Math.floor(remaining/60).toString().padStart(2,'0')}:${(remaining%60).toString().padStart(2,'0')}`; }
function transform(){
  const r=$('viewport').getBoundingClientRect();
  tx=Math.max(r.width*(1-zoom),Math.min(0,tx));ty=Math.max(r.height*(1-zoom),Math.min(0,ty));
  $('scene').style.transform=`translate(${tx}px,${ty}px) scale(${zoom})`;$('scale').textContent=`${Math.round(zoom*100)}%`;
}
function setZoom(value,anchor){
  const r=$('viewport').getBoundingClientRect(),ax=anchor?.[0]??r.width/2,ay=anchor?.[1]??r.height/2;
  const next=Math.max(1,Math.min(3,value));tx=ax-(ax-tx)*next/zoom;ty=ay-(ay-ty)*next/zoom;zoom=next;transform();
}
function mark(target,type){
  const svg = 'http://www.w3.org/2000/svg';
  const outline = document.createElementNS(svg, 'polygon');
  outline.setAttribute('points', target.points.map(([x,y]) => `${x*level.image.width},${y*level.image.height}`).join(' '));
  outline.setAttribute('class', type);
  if (type === 'found-mark') {
    const markGroup = document.createElementNS(svg, 'g');
    const halo = outline.cloneNode();
    halo.setAttribute('class', 'found-mark-halo');
    markGroup.append(halo, outline);
    $('marks').append(markGroup);
    return markGroup;
  }
  $('marks').append(outline);
  return outline;
}
function render(){
  $('progress').textContent=`已找到 ${found.size} / ${level.target_count}`;
  $('targets').replaceChildren(...level.targets.map(t=>{
    const el=document.createElement('div');el.className='target'+(found.has(t.id)?' done':'');el.dataset.id=t.id;
    const icon=document.createElement('img');icon.src=dir+t.icon;icon.alt='';const label=document.createElement('span');label.textContent=t.display_name;el.append(icon,label);return el;
  }));$('hint').disabled=!running||hints===0;$('hint').innerHTML=`✧ 给我一点提示 <span>${hints} 次</span>`;
}
function end(won){
  running=false;clearInterval(timer);$('hint').disabled=true;
  events.push({type:won?'complete':'timeout',elapsed_ms:Date.now()-started});
  notify(won?`全部找到了！用时 ${level.time_limit_sec-remaining} 秒。可以导出本次记录。`:'时间到了，先看看清单，再挑战一次吧。');
  $('start').textContent=won?'已通关':'时间到';$('start').disabled=true;
}
function begin(){
  prepareSound();
  clearInterval(timer);found=new Set();remaining=level.time_limit_sec;hints=level.hint_count;events=[];started=Date.now();running=true;
  $('marks').replaceChildren();$('cover').hidden=true;$('start').textContent='寻找中';$('start').disabled=true;
  zoom=1;tx=ty=0;transform();clock();render();notify('寻找开始。点击画面中与清单相同的物品。');
  timer=setInterval(()=>{remaining=Math.max(0,level.time_limit_sec-Math.floor((Date.now()-started)/1000));clock();if(!remaining)end(false);},200);
}
function tap(e){
  if(!running)return;
  if(Date.now()-started>=level.time_limit_sec*1000){remaining=0;clock();end(false);return;}
  const point=locate(e.clientX,e.clientY,$('scene').getBoundingClientRect());const t=hit(point,level.targets,found);
  events.push({type:t?'found':'miss',target_id:t?.id??null,point,elapsed_ms:Date.now()-started});
  if(t){
    found.add(t.id);
    mark(t,'found-mark');
    void playFoundSound();
    render();
    notify(`找到了：${t.display_name}。还剩 ${level.target_count-found.size} 件。`);
    if(found.size===level.target_count)end(true);
  }
  else notify('这里没有新的目标，再观察一下物品轮廓。');
}
$('start').onclick=begin;$('restart').onclick=()=>level&&begin();
setupSoundToggle($('sound-toggle'));
$('hint').onclick=()=>{
  if(!running||hints===0)return;const t=level.targets.find(t=>!found.has(t.id));if(!t)return;
  hints--;events.push({type:'hint',target_id:t.id,elapsed_ms:Date.now()-started});
  setZoom(2);const r=$('viewport').getBoundingClientRect();tx=r.width/2-t.hint_point[0]*r.width*zoom;ty=r.height/2-t.hint_point[1]*r.height*zoom;transform();
  const el=mark(t,'hint-mark');setTimeout(()=>el.remove(),2600);render();notify(`留意高亮区域中的「${t.display_name}」。点击它才算找到。`);
};
$('plus').onclick=()=>setZoom(zoom+.4);$('minus').onclick=()=>setZoom(zoom-.4);$('fit').onclick=()=>{zoom=1;tx=ty=0;transform();};
const v=$('viewport');
v.onpointerdown=e=>{
  v.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===1)gesture={x:e.clientX,y:e.clientY,tx,ty,moved:false,pinch:false};
  if(pointers.size===2){const p=[...pointers.values()];gesture.pinch=true;gesture.moved=true;gesture.distance=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);gesture.zoom=zoom;}
};
v.onpointermove=e=>{
  if(!pointers.has(e.pointerId)||!gesture)return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===2){const p=[...pointers.values()],r=v.getBoundingClientRect();setZoom(gesture.zoom*Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)/Math.max(1,gesture.distance),[(p[0].x+p[1].x)/2-r.left,(p[0].y+p[1].y)/2-r.top]);return;}
  if(gesture.pinch)return;
  const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;if(Math.hypot(dx,dy)>7)gesture.moved=true;
  if(gesture.moved){tx=gesture.tx+dx;ty=gesture.ty+dy;transform();}
};
v.onpointerup=e=>{if(!gesture)return;if(!gesture.moved&&!gesture.pinch&&pointers.size===1)tap(e);pointers.delete(e.pointerId);if(!pointers.size)gesture=null;};
v.onpointercancel=e=>{pointers.delete(e.pointerId);gesture=null;};
v.onwheel=e=>{e.preventDefault();const r=v.getBoundingClientRect();setZoom(zoom+(e.deltaY<0?.15:-.15),[e.clientX-r.left,e.clientY-r.top]);};
window.addEventListener('resize',transform);
$('download').onclick=()=>{
  if(!level)return;
  const record={schema_version:1,level_id:level.level_id,level_version:level.version,exported_at:new Date().toISOString(),started_at:started?new Date(started).toISOString():null,completed:found.size===level.target_count,found:[...found],hints_used:level.hint_count-hints,events};
  const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='playtest-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
try{
  const res=await fetch(dir+'data/level.json');if(!res.ok)throw Error('关卡数据读取失败');level=await res.json();
  if (level.level_id !== selected.id) throw Error('关卡文件与入口不一致');
  $('picture').src=dir+level.image.player;await $('picture').decode();
  $('picture').alt = `${level.name}找物场景`;
  $('level-title').textContent = level.name;
  $('cover-title').textContent = level.name;
  $('target-count').textContent = `${level.target_count} 件`;
  $('answer-link').href = dir + level.image.answer;
  $('data-link').href = dir + 'data/level.json';
  document.title = `${level.name} · 图画捉迷藏`;
  $('marks').setAttribute('viewBox',`0 0 ${level.image.width} ${level.image.height}`);remaining=level.time_limit_sec;hints=level.hint_count;
  $('level-settings').textContent=`${level.target_count} 件藏物 · ${level.time_limit_sec} 秒 · ${level.hint_count} 次提示`;
  render();clock();$('start').disabled=false;$('start').textContent='开始寻找';notify('点击「开始寻找」开始计时。');
}catch(err){notify('加载失败，请使用 README 中的本地服务启动方式。');console.error(err);}
