import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const root = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');
const runner = `
import {CapabilityRegistry} from '/@fs/${root}core/src/index.ts';
import {WebGPUBackend} from '/@fs/${root}renderer-webgpu/src/index.ts';
import {ForwardRenderer} from '/@fs/${root}renderer-core/src/index.ts';

async function open(rejectUpload=false){
 const adapter=await navigator.gpu.requestAdapter();
 if(!adapter)throw Error('No GPU adapter');
 const device=await adapter.requestDevice();
 device.pushErrorScope('validation');
 const create=device.createTexture.bind(device);
 let texture, released=false;
 const write=device.queue.writeTexture.bind(device.queue);
 if(rejectUpload)device.queue.writeTexture=(dst,...args)=>{
  if(texture&&dst.texture===texture)throw Error('Injected upload rejection');
  return write(dst,...args);
 };
 // Only the test needs a readback path. Keep production texture usage unchanged.
 device.createTexture=desc=>{
  if(desc.label!=='stream')return create(desc);
  texture=create({...desc,usage:desc.usage|GPUTextureUsage.COPY_SRC});
  if(rejectUpload){
   const destroy=texture.destroy.bind(texture);
   texture.destroy=()=>{released=true;destroy();};
  }
  return texture;
 };
 return {device,get released(){return released;},async check(expected){
  if(!texture||texture.mipLevelCount!==4)throw Error('Missing mip chain');
  const read=device.createBuffer({size:4*256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const enc=device.createCommandEncoder();
  for(let mipLevel=0;mipLevel<4;mipLevel++){
   enc.copyTextureToBuffer({texture,mipLevel},{buffer:read,offset:256*mipLevel,bytesPerRow:256},[1,1]);
  }
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const bytes=new Uint8Array(read.getMappedRange());
  for(let i=0;i<4;i++){
   const actual=bytes.slice(i*256,i*256+4);
   if(!actual.every((v,j)=>v===(j===3?255:expected)))throw Error('Mip '+i+': '+actual+' expected '+expected);
  }
  read.unmap();read.destroy();
  const error=await device.popErrorScope();
  if(error)throw error;
 }};
}
async function run(){
 let active=await open();
 const backend=new WebGPUBackend({device:active.device});
 backend.initialize(new CapabilityRegistry());
 const renderer=new ForwardRenderer(backend);
 const pixels=new Uint8Array(84).subarray(3);
 renderer.uploadTexture({id:'stream',format:'rgb8',width:9,height:3,generateMipmaps:true,data:null});
 try{
  for(const value of [61,192]){
   pixels.fill(value);
   if(!renderer.updateTexture('stream',pixels))throw Error('Write failed');
   pixels.fill(0);
   await active.check(value);
   const lost=new Promise(resolve=>{
    const off=backend.onContextLost(()=>{off();resolve();});
   });
   active.device.destroy();
   await lost;
   if(renderer.updateTexture('stream',pixels))throw Error('Accepted while lost');
   if(value===61){
    const failed=await open(true);
    try{
     let rejected=false;
     try{backend.restoreWithDevice(failed.device);}
     catch(error){if(error.message!=='Injected upload rejection')throw error;rejected=true;}
     if(!rejected||!backend.isContextLost||!failed.released)throw Error('Incomplete rollback');
     const error=await failed.device.popErrorScope();
     if(error)throw error;
    }finally{failed.device.destroy();}
   }
   active=await open();
   backend.restoreWithDevice(active.device);
   await active.check(value);
   if(value===61)active.device.pushErrorScope('validation');
  }
  return '1 rejected upload rolled back, 2 device replacements, RGB8 9x3, all 4 mip levels sampled before and after recovery';
 }finally{
  renderer.dispose();backend.dispose();active.device.destroy();
 }
}
function send(path,value){fetch('/__result/'+path,{method:'POST',body:String(value)});}
run().then(v=>send('pass',v),e=>send('fail',e));
`;
await runBrowserCheck(
  new URL('../apps/playground/package.json', import.meta.url),
  'parity.html',
  runner,
  60000,
);
