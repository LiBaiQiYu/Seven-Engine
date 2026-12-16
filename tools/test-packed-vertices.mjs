import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {createBoxGeometry,Mesh,MeshPrimitive} from '/@fs/${core.replace('renderer-core', 'geometry')}';
import {ForwardRenderer,meshToGpuMeshDesc} from '/@fs/${core}';
const draw=ForwardRenderer.prototype.renderFrame;
let mode='float';
const previous=new WeakMap();
ForwardRenderer.prototype.renderFrame=function(...args){
 const item=args[2].find(i=>i.material.id==='tiles');
 if(item&&mode.startsWith('position')){
  const box=createBoxGeometry().primitives[0];
  const wide=mode==='position16';
  const data=box.vertices.data.slice();
  const view=new DataView(data.buffer);
  for(let i=0;i<box.vertexCount;i++){
   for(let j=0;j<3;j++){
    const value=box.vertices.data[i*8+j]+0.5;
    if(wide)view.setUint16(i*32+j*2,value*65535,true);
    else view.setUint8(i*32+j,value*255);
   }
  }
  const attributes=box.vertices.attributes.map(a=>a.location===0?
    {...a,type:wide?'uint16':'uint8',normalized:true}:a);
  const primitive=new MeshPrimitive({id:mode,vertices:{...box.vertices,data,attributes},indices:box.indices});
  const geometry=new Mesh(mode,mode,[primitive]);
  const center=geometry.boundingSphere.center;
  if(center.x!==0.5||center.y!==0.5||center.z!==0.5||Math.abs(geometry.boundingSphere.radius-Math.sqrt(.75))>1e-6)
   throw Error('Bad packed bounds '+mode);
  const shift=item.worldMatrix.clone().makeTranslation(-center.x,-center.y,-center.z);
  const mesh=this.uploadMesh(geometry,true);
  args[2]=args[2].map(i=>i===item?{...i,mesh,worldMatrix:i.worldMatrix.clone().multiply(shift)}:i);
 }else if(item&&mode!=='float'){
  const p=meshToGpuMeshDesc(createBoxGeometry()).primitives[0];
  const wide=mode.includes('16'), normalized=!mode.includes('raw');
  const storage=new Float32Array(2+p.vertexCount*7);
  const vertices=storage.subarray(2);
  const bytes=new DataView(vertices.buffer,vertices.byteOffset);
  const scale=normalized?(wide?65535:255):1;
  for(let i=0;i<p.vertexCount;i++){
   vertices.set(p.vertexData.subarray(i*8,i*8+6),i*7);
   for(let j=0;j<2;j++){
    const value=p.vertexData[i*8+6+j]*scale;
    if(wide)bytes.setUint16(i*28+24+j*2,value,true);
    else bytes.setUint8(i*28+24+j,value);
   }
  }
  const attributes=p.attributes.map(a=>a.location===2?
   {...a,type:wide?'uint16':'uint8',normalized,strideBytes:28}:{...a,strideBytes:28});
  const old=previous.get(this);
  if(old)this.backend.destroyMesh(old);
  const dynamic=mode==='update16';
  const mesh=this.backend.createMesh({id:'packed-'+mode,primitives:[{...p,attributes,strideBytes:28,
    dynamic,vertexData:dynamic?new Float32Array(vertices.length):vertices}]});
  if(dynamic)this.backend.updateMeshVertices(mesh,0,vertices);
  if(mode==='retry16'&&this.backend.backendId==='webgpu'){
   const write=GPUQueue.prototype.writeBuffer;
   let rejected=false;
   try{
    GPUQueue.prototype.writeBuffer=function(){throw Error('Injected mesh write failure');};
    this.backend.updateMeshVertices(mesh,0,new Float32Array(vertices.length));
   }catch(error){if(error.message!=='Injected mesh write failure')throw error;rejected=true;}
   finally{GPUQueue.prototype.writeBuffer=write;}
   if(!rejected||!this.backend.updateMeshVertices(mesh,0,vertices.subarray(0,1)))throw Error('Retry failed');
  }
  previous.set(this,mesh);
  args[2]=args[2].map(i=>i===item?{...i,mesh}:i);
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
   for(let i=0;i<pixels.length;i++)if(Math.abs(pixels[i]-prior[index][i])>1)throw Error(label+' differs from float reference '+index+' at '+i);
  });
  results.push(label+' '+(100*fraction).toFixed(4)+'%');
  if(!prior)prior=images;
 }
 for(mode of ['float','norm8','norm16','raw8','raw16','update16','retry16','position8','position16'])await frame(mode);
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
