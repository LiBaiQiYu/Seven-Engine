import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer,Material} from '/@fs/${core}';
const draw=ForwardRenderer.prototype.renderFrame;
let mode='off',indices;
const previous=new WeakMap();
ForwardRenderer.prototype.renderFrame=function(...args){
 if(args[2].some(i=>i.material.id==='wall')){
  const positions=new Float32Array([-.88,.72,2, .87,.72,2, .87,-.73,2, -.88,-.73,2, -.88,.72,2]);
  if(mode==='off')positions.fill(10);
  const old=previous.get(this);
  if(old)this.backend.destroyMesh(old);
  const mesh=this.backend.createMesh({id:'test-topology-'+mode+(indices?.BYTES_PER_ELEMENT??0),primitives:[{
   topology:mode==='off'?'lines':mode,vertexData:positions,vertexCount:5,triangleCount:0,strideBytes:12,indices,
   attributes:[{location:0,components:3,type:'float32',normalized:false,strideBytes:12,offsetBytes:0}]
  }]});
  previous.set(this,mesh);
  const material=new Material({id:'topology',shadingModel:'unlit',baseColor:{r:0,g:1,b:1,a:1},castShadow:true});
  args[2]=args[2].map(i=>i.material.id==='wall'?{...i,mesh,material,castShadow:true,worldMatrix:i.worldMatrix.clone().identity()}:
   i.material.id==='copper'?{...i,castShadow:false}:i);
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
   let changes=0;
   for(let i=0;i<pixels.length;i+=4)if(Math.abs(pixels[i]-prior[index][i])>12||Math.abs(pixels[i+1]-prior[index][i+1])>12)changes++;
   const height=document.querySelector('article canvas').height;
   if(mode==='points'?changes!==4:changes<height*(mode==='lines'?1.5:2.8))throw Error(label+' missing geometry '+index+' '+changes);
  });
  results.push(label+' '+(100*fraction).toFixed(4)+'%');
  if(mode==='off')prior=images;
 }
 await frame('reference');
 mode='points';await frame(mode);
 mode='lines';await frame(mode);
 mode='line-strip';await frame(mode);
 indices=new Uint16Array([0,1,2,3,4]);await frame('strip16');
 indices=new Uint32Array([0,1,2,3,4]);await frame('strip32');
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
