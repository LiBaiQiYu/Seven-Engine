import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer} from '/@fs/${core}';
const draw=ForwardRenderer.prototype.renderFrame;
let style='lens',transmission=0.96;
ForwardRenderer.prototype.renderFrame=function(...args){
 const lens=args[2]?.find(item=>item.material.id==='glass');
 if(lens){
   lens.worldMatrix.makeTranslation(0.35,0,0);
   lens.material.refractionStyle=style;
   lens.material.transmission=transmission;
   this.environment.ssr.enabled=true;
   this.environment.ssr.debugView='normals-roughness';
   Object.assign(this.environment.postProcess,{toneMapping:'none',gamma:1,exposure:1});
 }
 return draw.apply(this,args);
};
async function ready(){
 for(let attempt=0;attempt<200;attempt++){
  await new Promise(resolve=>setTimeout(resolve,40));
  const panels=[...document.querySelectorAll('article')];
  if(panels.some(p=>p.dataset.state==='fail'))throw Error(panels.map(p=>p.innerText).join(' / '));
  if(panels.length===2&&panels.every(p=>p.dataset.state==='pass'))return panels;
 }
 throw Error('Missing optical frame');
}
async function run(){
 await ready();
 const optics=document.getElementById('optics');
 document.getElementById('mist').checked=false;
 optics.checked=true;
 const values=[];
 for(const ortho of [false,true]){
  let thresholdGreen;
  document.getElementById('ortho').checked=ortho;
  for(const [kind,t] of [['lens',0.72],['lens',0.721],['lens',0.96],['shield',0.96],['water',0.96]]){
   style=kind;
   transmission=t;
   optics.dispatchEvent(new Event('change',{bubbles:true}));
   const frames=(await ready()).map(panel=>{
    const canvas=panel.querySelector('canvas');
    const {width,height}=canvas;
    const ctx=canvas.getContext('2d');
    const pixel=ctx.getImageData(Math.floor(width/2+height*0.1),Math.floor(height/2),1,1).data;
    return {pixel,data:ctx.getImageData(0,0,width,height).data};
   });
   const [gl,gpu]=frames;
   const label=kind+' '+t+' '+(ortho?'ortho':'perspective');
   const sample=label+' GL '+gl.pixel+' GPU '+gpu.pixel;
   values.push(sample);
   // The right half displays reflectivity, smoothness and reflectivity.
   if(kind==='lens'&&t===0.72)thresholdGreen=gl.pixel[1];
   if(kind==='water'){
    if(gl.pixel[0]<20||gl.pixel[2]<20)throw Error('Water reflection lost: '+sample);
   }else{
    if(gl.pixel[0]>2||gl.pixel[2]>2)throw Error('Unexpected reflection: '+sample);
    if(kind==='lens'&&t>0.72){
     if(gl.pixel[1]-thresholdGreen<12)throw Error('Clear lens marker missing: '+sample);
    }else if(Math.abs(gl.pixel[1]-thresholdGreen)>2)throw Error('Shield marker mismatch: '+sample);
   }
   if(gl.data.length!==gpu.data.length)throw Error('Viewport mismatch: '+sample);
   for(let c=0;c<3;c++)if(Math.abs(gl.pixel[c]-gpu.pixel[c])>2)throw Error(sample);
   let outside=0;
   for(let i=0;i<gl.data.length;i+=4){
    for(let c=0;c<3;c++)if(Math.abs(gl.data[i+c]-gpu.data[i+c])>10){outside++;break;}
   }
   if(outside*4/gl.data.length>0.005)throw Error(sample+' outside '+outside);
  }
 }
 return values.join(' / ');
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
