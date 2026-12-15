import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
import { browserApps } from './browser-apps.mjs';

const root = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');
const runner = `
import {Engine} from '/@fs/${root}core/src/index.ts';
import {ForwardRenderer} from '/@fs/${root}renderer-core/src/index.ts';
const gpu=location.search.includes('backend=webgpu');
const tick=Engine.prototype.tick;
Engine.prototype.tick=function(){return tick.call(this,1/60);};
let seed=37;
Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const draw=ForwardRenderer.prototype.renderFrame;
let frame=0;
const shots=[];
function finish(status,message){fetch('/__result/'+status,{method:'POST',body:message});}
addEventListener('error',e=>finish('fail',e.message));
addEventListener('unhandledrejection',e=>finish('fail',String(e.reason)));
const css=document.createElement('style');
css.textContent='#viewport,#ure-canvas{width:800px!important;height:450px!important}';
document.head.append(css);
async function compare(){
 const fractions=[];
 for(const [key,shot] of shots){
  const ref=new Image();
  ref.src=sessionStorage.getItem(key);
  await ref.decode();
  if(ref.width!==shot.width||ref.height!==shot.height)throw new Error('Viewport mismatch');
  const ctx=shot.getContext('2d');
  const pixels=()=>ctx.getImageData(0,0,shot.width,shot.height).data;
  const b=pixels();
  ctx.clearRect(0,0,shot.width,shot.height);ctx.drawImage(ref,0,0);
  const a=pixels();
  let outside=0;
  for(let i=0;i<a.length;i+=4)if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>10)outside++;
  fractions.push(outside*4/a.length);
 }
 finish(Math.max(...fractions)>0.005?'fail':'pass', 'frames 3/8/16 outside tolerance (%) '+fractions.map(f=>(100*f).toFixed(4)).join('/'));
}
ForwardRenderer.prototype.renderFrame=function(...args){
 const stats=draw.apply(this,args);
 if(![3,8,16].includes(++frame))return stats;
 if(this.backend.backendId!==(gpu?'webgpu':'webgl2')||!stats.drawCalls)throw new Error('Missing scene');
 const canvas=document.querySelector('#viewport,#ure-canvas');
 const shot=document.createElement('canvas');
 shot.width=canvas.width;shot.height=canvas.height;
 shot.getContext('2d').drawImage(canvas,0,0);
 if(gpu)shots.push([String(frame),shot]);else sessionStorage.setItem(String(frame),shot.toDataURL());
 if(frame===16){
  if(gpu)void compare();else queueMicrotask(()=>location.replace('?backend=webgpu'));
 }
 return stats;
};
`;
const failures = [];
for (const name of browserApps) {
  console.log(name);
  try {
    await runBrowserCheck(
      new URL('../apps/' + name + '/package.json', import.meta.url),
      'index.html',
      runner,
      90000,
    );
  } catch (error) {
    failures.push(name + ' ' + String(error));
    console.error(String(error));
  }
}
if (failures.length) throw new Error(failures.join('\n'));
