import { URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

export async function testExample(
  name,
  checks,
  summary,
  query = '',
  { setup = '', windowSize, dpr } = {},
) {
  const playground = name === 'playground';
  const standalone = playground || name === 'the-seven-world';
  const runner = `
${setup}
const mode=new URLSearchParams(location.search).get('test')||'default';
if(mode==='fallback')Object.defineProperty(navigator,'gpu',{value:undefined});
if(mode==='denied')Object.defineProperty(navigator,'gpu',{value:{
 requestAdapter:async()=>({requestDevice:async()=>{throw new Error('Device denied');}}),
 getPreferredCanvasFormat:()=> 'bgra8unorm'
}});
const configured=[];
if(mode==='gpu'&&!${playground}){
 const configure=GPUCanvasContext.prototype.configure;
 GPUCanvasContext.prototype.configure=function(config){
  if(!configured.includes(config.device))configured.push(config.device);
  return configure.call(this,config);
 };
}
let finished=false;
function send(status,message){
 if(finished)return;
 finished=true;
 fetch('/__result/'+status,{method:'POST',body:mode+' '+message});
}
addEventListener('error',e=>send('fail',e.message));
addEventListener('unhandledrejection',e=>send('fail',String(e.reason)));
// Read in the same turn as the engine render, before the browser presents the swap chain.
const nextFrame=()=>new Promise(resolve=>{
 const listener=new MutationObserver(()=>{listener.disconnect();resolve();});
 listener.observe(document.querySelector('#stat-fps'),{childList:true});
});
async function run(){
 const expected={default:'WebGL2',gpu:'WebGPU',denied:'WebGL2（回退）',fallback:'WebGL2（回退）'}[mode];
 const label=document.querySelector('${playground ? '#stat-backend' : '#backend'}');
 await nextFrame();
 const canvas=document.querySelector('${playground ? '#ure-canvas' : '#viewport'}');
 const read=document.createElement('canvas');
 read.width=64;read.height=40;
 const ctx=read.getContext('2d',{willReadFrequently:true});
 async function sample(){
  for(let i=0;i<6;i++){
   await nextFrame();
   if(label.textContent!==expected)throw new Error(label.textContent+' '+label.title);
   ctx.drawImage(canvas,0,0,64,40);
   const data=ctx.getImageData(0,0,64,40).data;
   let lo=765,hi=0;
   for(let j=0;j<data.length;j+=4){
    const rgb=data[j]+data[j+1]+data[j+2];
    lo=Math.min(lo,rgb);hi=Math.max(hi,rgb);
   }
   if(hi-lo>40)return data;
  }
  throw new Error('No visible scene');
 }
 const before=await sample();
 if(mode==='default'||mode==='gpu'){
  const timings=[];
  let prev=await new Promise(requestAnimationFrame);
  for(let i=0;i<36;i++){
   const time=await new Promise(requestAnimationFrame);
   if(i>=6)timings.push(time-prev);
   prev=time;
  }
  timings.sort((a,b)=>a-b);
  sessionStorage.setItem(mode,expected+' '+canvas.width+'x'+canvas.height+' frame interval median '+timings[15].toFixed(1)+'ms, p95 '+timings[28].toFixed(1)+'ms');
 }
${checks}
 if(mode==='gpu'&&!${playground}){
  if(configured.length!==1)throw new Error('Missing initial device');
  configured[0].destroy();
  await configured[0].lost;
  for(let i=0;i<250&&configured.length<2;i++)await new Promise(resolve=>setTimeout(resolve,40));
  if(configured.length!==2)throw new Error('Device recovery failed '+label.textContent+' '+label.title);
  await sample();
  if(!canvas.isConnected)throw new Error('Detached canvas');
 }
 if(mode==='fallback')send('pass',${JSON.stringify(summary)}+' on WebGL2, WebGPU and fallback (device denied, API missing). '+sessionStorage.getItem('default')+' / '+sessionStorage.getItem('gpu'));
 else location.replace('?backend=webgpu&'+${JSON.stringify(query)}+'test='+({default:'gpu',gpu:'denied',denied:'fallback'})[mode]);
}
addEventListener('DOMContentLoaded',()=>run().catch(e=>send('fail',String(e))));
`;
  await runBrowserCheck(
    new URL(
      (standalone ? '../apps/' : '../apps/examples/') + name + '/package.json',
      import.meta.url,
    ),
    'index.html' + (query ? '?' + query : ''),
    runner,
    standalone ? 120000 : 60000,
    windowSize,
    { dpr },
  );
}
