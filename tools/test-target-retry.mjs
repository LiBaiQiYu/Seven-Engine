import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer} from '/@fs/${core}';
const draw=ForwardRenderer.prototype.renderFrame;
let failure='',rejected=0,armed='';
const create=GPUDevice.prototype.createTexture;
GPUDevice.prototype.createTexture=function(desc){
 if(armed&&desc.label===armed){armed='';throw Error('Injected target failure');}
 return create.call(this,desc);
};
ForwardRenderer.prototype.renderFrame=function(...args){
 this.environment.postProcess.enabled=true;
 if(failure&&this.backend.backendId==='webgpu'){
  const shadows=this.environment.shadows;
  const resolution=shadows.resolution;
  if(failure==='__ure_dir_shadow__')shadows.resolution=512;
  const attempt=args.slice();
  if(failure!=='__ure_dir_shadow__')attempt[1]={...args[1],physicalWidth:args[1].physicalWidth+8};
  armed=failure;
  try{draw.apply(this,attempt);}
  catch(error){if(error.message!=='Injected target failure')throw error;rejected++;}
  finally{shadows.resolution=resolution;}
  if(armed)throw Error('Missing allocation '+armed);
 }
 return draw.apply(this,args);
};
const el=id=>document.getElementById(id);
async function ready(){
 for(let i=0;i<240;i++){
  await new Promise(resolve=>setTimeout(resolve,50));
  const panels=[...document.querySelectorAll('article')];
  if(panels.some(p=>p.dataset.state==='fail'))throw Error(panels.map(p=>p.innerText).join(' / '));
  if(panels.length===2&&panels.every(p=>p.dataset.state==='pass'))return panels;
 }
 throw Error('Frame timeout');
}
async function run(){
 await ready();
 el('shadow').checked=true;
 const results=[];
 let prior;
 async function frame(label){
  el('texture').dispatchEvent(new Event('change',{bubbles:true}));
  const images=(await ready()).map(panel=>{
   const c=panel.querySelector('canvas');
   return c.getContext('2d').getImageData(0,0,c.width,c.height).data;
  });
  const [a,b]=images;
  if(a.length!==b.length)throw Error('Size mismatch');
  let outside=0;
  for(let i=0;i<a.length;i+=4)if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>10)outside++;
  const fraction=4*outside/a.length;
  if(fraction>0.005)throw Error(label+' mismatch '+fraction);
  if(prior)images.forEach((pixels,index)=>{
    if(!pixels.every((v,i)=>v===prior[index][i]))throw Error(label+' changed restored frame '+index);
  });
  results.push(label+' '+(100*fraction).toFixed(4)+'%');
  prior=images;
 }
 await frame('baseline');
 failure='__ure_scene_target__:depth'; await frame('depth');
 failure='__ure_dir_shadow__'; await frame('shadow');
 failure=''; await frame('reuse');
 if(rejected!==2)throw Error('Unexpected rejection count '+rejected);
 return results.join(', ');
}
function send(status,message){fetch('/__result/'+status,{method:'POST',body:String(message)});}
run().then(v=>send('pass',v),e=>send('fail',e));
`;
await runBrowserCheck(
  new URL('../apps/playground/package.json', import.meta.url),
  'parity.html',
  runner,
  60000,
);
