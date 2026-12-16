import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

// Identify the device attached to the scene canvas, not a separate requestAdapter() result.
const app = process.argv.includes('--world') ? 'the-seven-world' : 'examples/gi-taa-showcase';
const core = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer} from '/@fs/${core}';
const requested=new URLSearchParams(location.search).get('backend');
let done=false;
function finish(ok,message){
  if(done)return;
  done=true;
  fetch('/__result/'+(ok?'pass':'fail'),{method:'POST',body:JSON.stringify(message)});
}
addEventListener('error',e=>finish(false,e.message));
addEventListener('unhandledrejection',e=>finish(false,String(e.reason)));
const devices=new WeakMap();
if(requested==='webgpu'){
  if(!globalThis.GPUCanvasContext)finish(false,'WebGPU unavailable');
  else {
    const configure=GPUCanvasContext.prototype.configure;
    GPUCanvasContext.prototype.configure=function(config){
      const result=configure.call(this,config);
      devices.set(this.canvas,config.device);
      return result;
    };
  }
}
const render=ForwardRenderer.prototype.renderFrame;
let frames=0;
ForwardRenderer.prototype.renderFrame=function(...args){
  const stats=render.apply(this,args);
  if(done||++frames<60)return stats;
  const canvas=document.querySelector('#viewport');
  const backend=this.backend.backendId;
  if(!canvas||!stats.drawCalls||backend!==requested){
    finish(false,{requested,backend,draws:stats.drawCalls});
    return stats;
  }
  const info={backend,width:canvas.width,height:canvas.height,draws:stats.drawCalls};
  if(backend==='webgpu'){
    const adapter=devices.get(canvas)?.adapterInfo;
    if(!adapter||adapter.isFallbackAdapter||!adapter.vendor||!adapter.architecture){
      finish(false,'Cannot confirm hardware vendor and architecture on active device');
    }else{
      finish(true,{...info,vendor:adapter.vendor,architecture:adapter.architecture,description:adapter.description});
    }
  }else{
    const gl=canvas.getContext('webgl2');
    const ext=gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer=ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    finish(Boolean(renderer)&&!/swiftshader|llvmpipe|software|basic render/i.test(renderer),{...info,renderer});
  }
  return stats;
};
`;
for (const backend of ['webgl2', 'webgpu']) {
  await runBrowserCheck(
    new URL('../apps/' + app + '/package.json', import.meta.url),
    'index.html?backend=' + backend + '&gpuTiming=1',
    runner,
    90000,
  );
}
