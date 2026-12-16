import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer} from '/@fs/${core}';
const draw=ForwardRenderer.prototype.renderFrame;
let strength=0,shininess=32,basic=true;
ForwardRenderer.prototype.renderFrame=function(...args){
 if(basic)for(const {material:m} of args[2]){
  m.shadingModel='lit-basic';
  m.specularStrength=strength;
  m.shininess=shininess;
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
 el('shadow').checked=false;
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
   let changes=0;
   for(let i=0;i<pixels.length;i+=4)if(Math.abs(pixels[i]-prior[index][i])>5)changes++;
   if(changes<10)throw Error(label+' no effect '+index+' '+changes);
  });
  results.push(label+' '+(100*fraction).toFixed(4)+'%');
  prior=images;
 }
 await frame('diffuse');
 strength=0.92; await frame('specular');
 shininess=128;await frame('glossy');
 shininess=0;await frame('clamped');
 el('texture').checked=false;await frame('solid');
 el('shadow').checked=true;el('csm').checked=false;await frame('shadow');
 el('csm').checked=true;await frame('cascades');
 basic=false;await frame('pbr');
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
