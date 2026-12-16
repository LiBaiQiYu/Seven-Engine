import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)).replaceAll('\\', '/');
const duration = process.argv.includes('--soak') ? 600000 : 12000;
const runner = `
import {ForwardRenderer} from '/@fs/${root}packages/renderer-core/src/index.ts';
import {BlackHoleController} from '/src/black-hole-ability.ts';
let started=false,done=false,begin=0,prev=0,frames=0;
const duration=${duration};
let adapter='',device;
if(globalThis.GPUCanvasContext){
 const configure=GPUCanvasContext.prototype.configure;
 GPUCanvasContext.prototype.configure=function(config){
  if(this.canvas.id==='viewport'&&!device){
   device=config.device;
   adapter=device.adapterInfo?.description||device.adapterInfo?.architecture||'unknown';
   device.lost.then(info=>finish(false,'Device lost: '+info.message));
   device.addEventListener('uncapturederror',e=>finish(false,e.error.message));
  }
  return configure.call(this,config);
 };
}
const blocks=duration/6000;
const data=Array.from({length:blocks},()=>({pass:[],gpu:[],interval:[]}));
function finish(ok,value){
 if(done)return;
 done=true;
 fetch('/__result/'+(ok?'pass':'fail'),{method:'POST',body:JSON.stringify(value)});
}
addEventListener('error',e=>finish(false,e.message));
addEventListener('unhandledrejection',e=>finish(false,String(e.reason)));
const update=BlackHoleController.prototype.update;
BlackHoleController.prototype.update=function(dt){
 if(!started){started=true;this.castAt(0,0,duration/1000+60);}
 return update.call(this,dt);
};
function summary(rows){
 const result={};
 for(const key of ['pass','gpu','interval']){
  const values=rows.flatMap(row=>row[key]).sort((a,b)=>a-b);
  const at=q=>+values[Math.ceil(q*values.length)-1].toFixed(4);
  result[key]=[at(.5),at(.95),at(.99),+(values.reduce((a,b)=>a+b,0)/values.length).toFixed(4)];
 }
 result.samples=rows.reduce((n,r)=>n+r.pass.length,0);
 return result;
}
const render=ForwardRenderer.prototype.renderFrame;
ForwardRenderer.prototype.renderFrame=function(...args){
 const lens=args[2].find(item=>item.material.id==='mat:arena-blackhole-lens');
 const now=performance.now();
 if(!begin&&lens&&frames>90)begin=now;
 const time=now-begin;
 const index=Math.min(blocks-1,Math.floor(time/6000));
 if(begin&&!lens)finish(false,'Lens disappeared');
 if(begin&&lens)lens.material.distortionHorizonRadius=index%2?0.2:0;
 const stats=render.apply(this,args);
 frames++;
 if(!begin&&frames>180)finish(false,{started,frames,ids:args[2].filter(i=>i.material.isDistortion||i.material.id.includes('hole')).map(i=>i.material.id)});
 if(done||!begin)return stats;
 if(this.backend.backendId!=='webgpu'||!stats.gpuTimingSupported||!stats.distortionCalls)
  finish(false,'Requires WebGPU arena with timestamp-query and active distortion');
 if(time>=duration){
  const canvas=document.getElementById('viewport');
  if(!device||data.some(r=>r.pass.length<30||!r.pass.some(t=>t>0)||new Set(r.gpu).size<2))finish(false,'Insufficient distortion timestamps');
  else finish(true,{adapter,chrome:navigator.userAgent,size:[canvas.width,canvas.height],elapsed:time,frames,
    vortex:summary(data.filter((_,i)=>i%2===0)),blackHole:summary(data.filter((_,i)=>i%2===1)),
    first:summary([data[1]]),last:summary([data.at(-1)])});
 }else if(time%6000>=1000){
  const pass=stats.passTimings.find(p=>p.name==='distortion')?.gpuTimeMs;
  const row=data[index];
  // The engine publishes the latest asynchronous query result; adjacent frames can share it.
  row.interval.push(now-prev);
  if(Number.isFinite(pass)&&pass>=0&&stats.gpuFrameTimeMs>0){
   row.pass.push(pass);row.gpu.push(stats.gpuFrameTimeMs);
  }
 }
 prev=now;
 return stats;
};
`;
await runBrowserCheck(
  new URL('../apps/examples/elevation-arena/package.json', import.meta.url),
  'index.html?backend=webgpu&gpuTiming=1',
  runner,
  duration + 60000,
);
