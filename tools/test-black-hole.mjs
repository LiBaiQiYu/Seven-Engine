import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer} from '/@fs/${core}';
const draw=ForwardRenderer.prototype.renderFrame;
let radius=0.2,phase=0,swirl=3.4,intensity=1.05;
ForwardRenderer.prototype.renderFrame=function(...args){
 const orb=args[2]?.find(item=>item.material.id==='heat');
 if(orb){
  orb.worldMatrix.makeTranslation(0,0.6,0);
  Object.assign(orb.material,{distortionMode:'vortex',distortionHorizonRadius:radius,distortionPhase:phase,
   distortionSwirl:swirl,distortionRingIntensity:intensity,distortionStrength:2.25,distortionChromatic:0.06,
   distortionRingColor:{r:1,g:0.56,b:0.2,a:1}});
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
 el('effects').checked=el('optics').checked=el('heat').checked=true;
 el('shield').checked=el('pool').checked=el('shock').checked=false;
 const results=[];
 let prior;
 async function frame(label){
  el('heat').dispatchEvent(new Event('change',{bubbles:true}));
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
   let changes=0;
   for(let i=0;i<pixels.length;i+=4)if(Math.abs(pixels[i]-prior[index][i])>5)changes++;
   if(changes<10)throw Error(label+' no effect '+index+' '+changes);
  });
  results.push(label+' '+(100*fraction).toFixed(4)+'%');
  prior=images;
 }
 await frame('arena');
 phase=1.24; await frame('phase');
 swirl=-3.4; await frame('reverse');
 intensity=0; await frame('shadow');
 intensity=1.05;radius=0.31;await frame('large');
 el('reduced').checked=true;await frame('half');
 el('shock').checked=true;await frame('overlap');
 radius=0;await frame('vortex');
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
