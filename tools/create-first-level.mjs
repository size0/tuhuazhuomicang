// Run once to build the initial layered SVG. Subsequent edits belong in scene_master.svg.
import {readFile,mkdir,writeFile,copyFile,access} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..','levels/level_0001_woodland_picnic');
let exists=false;try{await access(path.join(root,'source/scene_master.svg'));exists=true;}catch{}
if(exists)throw Error('Master already exists. Edit it directly; never recreate over an existing master.');
for(const d of ['source','export/icons','data','qa'])await mkdir(path.join(root,d),{recursive:true});
const base=process.argv[2];if(!base)throw Error('Pass the generated black-and-white background PNG path');
await copyFile(base,path.join(root,'source/scene_base.png'));
const drawings={
 apple:'<path d="M40 26C15 7 1 30 9 56C18 85 35 84 43 77C59 88 79 68 81 43C83 20 59 12 43 27Z"/><path fill="none" d="M41 28Q36 10 48 3M44 17Q65 0 69 13Q60 24 44 17"/>',
 key:'<path fill="white" fill-rule="evenodd" d="M26 6a20 20 0 1 0 0 40a20 20 0 1 0 0-40ZM26 18a8 8 0 1 1 0 16a8 8 0 1 1 0-16Z"/><path d="M39 39L77 77L84 70L77 63L83 57L74 48L67 55L49 37Z"/>',
 star:'<path d="M45 4L57 31L87 34L64 54L71 84L45 68L18 84L25 54L3 34L33 30Z"/>',
 feather:'<path d="M12 82Q-5 36 72 4Q87 48 12 82Z"/><path fill="none" d="M2 90L66 14M16 70L12 51M27 58L24 38M40 43L39 26M25 63L49 61M40 46L65 41"/>',
 spoon:'<path d="M37 43C12 49 10 20 26 7C42-6 58 10 54 28Q51 40 44 44L70 79Q74 88 65 90Q60 91 56 84Z"/>',
 envelope:'<path d="M4 20H86V76H4Z"/><path fill="none" d="M4 20L45 52L86 20M4 76L31 42M86 76L59 42"/>',
 heart:'<path d="M45 80C27 66 3 48 5 27C7 5 33 4 45 24C59 3 84 8 85 29C86 49 62 67 45 80Z"/>',
 mushroom:'<path d="M34 44L29 82Q45 92 61 82L56 44Z"/><path d="M4 48Q3 3 45 3Q85 4 87 48Q45 60 4 48Z"/><path fill="none" d="M18 33Q20 22 27 21M41 14Q48 10 53 17M63 30Q74 26 76 38M36 39Q43 33 50 39"/>'
};
// Coordinate design in the 1536 × 2048 master, all strokes are pure black.
const placements=[
 ['apple','苹果','food','direct_visible',2,.222,.817,88,-15],
 ['key','钥匙','tool','outline_blend',3,.077,.306,74,28],
 ['star','星星','shape','outline_blend',2,.469,.302,75,12],
 ['feather','羽毛','nature','outline_blend',3,.600,.817,83,-12],
 ['spoon','勺子','tool','outline_blend',2,.636,.648,84,65],
 ['envelope','信封','daily','outline_blend',2,.371,.672,85,-27],
 ['heart','爱心','shape','outline_blend',1,.773,.301,69,10],
 ['mushroom','蘑菇','nature','direct_visible',1,.934,.783,86,8]
];
const targets=[];let groups='';
for(const [name,display_name,category,hide_style,difficulty,cx,cy,size,angle]of placements){
 const x=cx*1536,y=cy*2048,s=size/90,a=angle*Math.PI/180;
 const cv=([px,py])=>{const dx=(px-45)*s,dy=(py-45)*s;return[(x+dx*Math.cos(a)-dy*Math.sin(a))/1536,(y+dx*Math.sin(a)+dy*Math.cos(a))/2048];};
 const outlines={apple:[[5,26],[34,9],[54,1],[79,17],[86,48],[72,79],[40,87],[16,76],[2,49]],key:[[8,5],[31,1],[50,18],[51,34],[89,70],[78,84],[37,47],[14,49],[1,31]],star:[[45,0],[61,27],[90,30],[69,56],[77,89],[45,73],[12,89],[20,56],[0,30],[29,27]],feather:[[0,89],[5,49],[26,24],[75,0],[80,30],[62,58],[17,86]],spoon:[[18,5],[44,0],[59,13],[57,35],[49,45],[76,80],[71,94],[59,94],[32,50],[15,37],[13,20]],envelope:[[0,16],[90,16],[90,80],[0,80]],heart:[[2,12],[22,2],[45,17],[66,2],[88,17],[90,38],[68,65],[45,85],[17,64],[0,35]],mushroom:[[1,52],[1,31],[16,8],[43,0],[69,8],[90,30],[90,53],[63,57],[65,86],[46,94],[24,86],[28,57]]};
 const id=name+'_01';targets.push({id,name,display_name,category,difficulty,hide_style,shape:'polygon',points:outlines[name].map(cv),hint_point:[cx,cy],icon:`export/icons/${id}.svg`,art_bounds:{x:x-size*.85,y:y-size*.85,width:size*1.7,height:size*1.7}});
 groups+=`<g id="${id}" inkscape:groupmode="layer" inkscape:label="藏物 · ${display_name}" data-target="${id}"><g transform="translate(${x} ${y}) rotate(${angle}) scale(${s}) translate(-45 -45)" fill="white" stroke="#111" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round">${drawings[name]}</g></g>\n`;
}
const level={schema_version:'1.0',version:'1.0.0',level_id:'level_0001',name:'林间野餐',theme:'森林野餐',difficulty:2,scene_type:'woodland',target_count:8,time_limit_sec:180,hint_count:3,status:'draft',enabled:false,random_pool:false,image:{width:1536,height:2048,player:'export/player.png',base:'export/base_no_hidden.png',answer:'export/answer_overlay.png',thumb:'export/thumb.png'},targets};
const embedded=(await readFile(base)).toString('base64');
const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="1536" height="2048" viewBox="0 0 1536 2048"><title>林间野餐 · 唯一母版</title><metadata id="level-data"><![CDATA[${JSON.stringify(level,null,2)}]]></metadata><g id="base" inkscape:groupmode="layer" inkscape:label="无隐藏物底图"><image style="filter:grayscale(1)" width="1536" height="2048" xlink:href="data:image/png;base64,${embedded}"/></g>${groups}</svg>`;
await writeFile(path.join(root,'source/scene_master.svg'),svg);
console.log('Created scene_master.svg. Edit this master from now on.');
