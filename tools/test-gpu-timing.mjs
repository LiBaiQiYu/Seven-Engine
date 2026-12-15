import { browserApps } from './browser-apps.mjs';
import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const entry = fileURLToPath(
  new URL('../packages/renderer-core/src/index.ts', import.meta.url),
).replaceAll('\\', '/');
const runner = `
import {ForwardRenderer} from '/@fs/${entry}';
const draw=ForwardRenderer.prototype.renderFrame;
const samples=[];
let done=false,frames=0;
function finish(status,message){
 if(done)return;
 done=true;
 fetch('/__result/'+status,{method:'POST',body:message});
}
addEventListener('error',e=>finish('fail',e.message));
addEventListener('unhandledrejection',e=>finish('fail',String(e.reason)));
ForwardRenderer.prototype.renderFrame=function(...args){
 const stats=draw.apply(this,args);
 if(done)return stats;
 const label=document.querySelector('#backend,#stat-backend');
 if(this.backend.backendId!=='webgpu'||label.textContent!=='WebGPU')finish('fail',label.textContent+' '+label.title);
 if(!stats.gpuTimingSupported)finish('fail','timestamp-query not enabled');
 if(++frames>300)finish('fail','No valid GPU timings');
 // Observe the latest published timing each frame. Busy frames may share a readback.
 if(frames>30&&stats.gpuFrameTimeMs!==null&&stats.passTimings.some(p=>p.gpuTimeMs!==null)){
  samples.push(stats.gpuFrameTimeMs);
  if(samples.length===60){
   samples.sort((a,b)=>a-b);
   finish(samples[29]>0?'pass':'fail',label.title+' GPU render passes median '+samples[29].toFixed(3)+'ms, P95 '+samples[56].toFixed(3)+'ms');
  }
 }
 return stats;
};
`;
for (const name of browserApps) {
  console.log(name);
  await runBrowserCheck(
    new URL('../apps/' + name + '/package.json', import.meta.url),
    'index.html?backend=webgpu&gpuTiming=1',
    runner,
    90000,
  );
}
