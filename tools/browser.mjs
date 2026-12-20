import {createRequire} from 'node:module';
import {readdir} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url);
export async function launchBrowser(){
 let pw;
 try{pw=require('playwright');}catch{
  const cache=path.join(process.env.LOCALAPPDATA||'','npm-cache/_npx');
  for(const dir of await readdir(cache).catch(()=>[])){
   try{pw=require(path.join(cache,dir,'node_modules/playwright'));break;}catch{}
  }
 }
 if(!pw)throw Error('Playwright missing. Run npm install --save-dev playwright then install Chrome.');
 return pw.chromium.launch({headless:true,channel:'chrome'});
}
