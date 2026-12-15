import { URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
import { testExample } from './test-example.mjs';

for (const compact of [false, true])
  await testExample(
    'elevation-arena',
    `
 const compact=${compact};
 const el=id=>document.getElementById(id);
 const click=id=>el('btn-'+id).click();
 const toggle=id=>el('chk-'+id).click();
 const slider=(id,value)=>{
  const input=el('range-'+id);input.value=value;input.dispatchEvent(new Event('input'));
 };
 function check(ok,name){if(!ok)throw new Error(name+' '+JSON.stringify(observe()));}
 async function frame(){await sample();return observe();}
 function pointer(target,type,u,v,button=0){
  const r=target.getBoundingClientRect();
  target.dispatchEvent(new PointerEvent(type,{pointerId:1,button,bubbles:true,
    clientX:r.left+r.width*u,clientY:r.top+r.height*v}));
 }
 function aim(x,y,z,button=0){
  const [u,v]=project(x,y,z);
  check(u>0&&v>0&&u<1&&v<1,'Target outside screen');
  pointer(canvas,'pointerdown',u,v,button);
  pointer(canvas,'pointerup',u,v,button);
 }
 const hud=el('world-hud');
 const overlay=document.createElement('canvas');
 overlay.width=160;overlay.height=90;
 const ctx2=overlay.getContext('2d',{willReadFrequently:true});
 function visible(target){
  ctx2.clearRect(0,0,160,90);
  ctx2.drawImage(target,0,0,160,90);
  return ctx2.getImageData(0,0,160,90).data.some((a,i)=>i%4===3&&a>0);
 }
 const start=observe();
 check(Math.abs(canvas.width/canvas.height-canvas.clientWidth/canvas.clientHeight)<0.005,'Initial viewport');
 check(start.backend===(mode==='gpu'?'webgpu':'webgl2'),'Actual backend');
 check(start.terrain>0&&start.pom===0.055&&start.wet>0&&start.water&&start.skin,'Terrain, river and skinned hero');
 check(start.cascades===(compact?2:3)&&start.resolution===(compact?1024:2048)&&
   start.ssr&&start.half===compact&&start.steps===(compact?32:48),'Quality');
 check(start.gi&&start.cloud>0&&start.fog&&start.gtao&&start.taa&&!start.fxaa&&start.lut&&start.contact,'Lighting');
 check(start.overlay&&start.uploads>0&&start.minVisibility<255&&visible(hud)&&visible(el('minimap')),'Visibility');
 check(el('hud-top').classList.contains('collapsed')===compact,'HUD');
 if(compact){
  click('toggle-hud');
  check(el('hud-top').getBoundingClientRect().bottom<el('action-bar').getBoundingClientRect().top,'Panel overlap');
  click('toggle-hud');
 }
 const switches=['fog','bars','gi','wet','ssr','taa','gtao','lut'];
 for(const name of switches)toggle(name);
 slider('pom',0);
 const off=await frame();
 check(!off.pom&&!off.wet&&!off.ssr&&!off.taa&&off.fxaa&&!off.gtao&&!off.lut&&!off.gi&&!off.cloud&&!off.fog,'Disable effects');
 check(!visible(hud)&&off.minVisibility===255&&off.uploads>start.uploads,'Clear overlay');
 slider('pom',0.09);
 for(const name of switches)toggle(name);
 const on=await frame();
 check(on.pom===0.09&&on.wet>0&&on.ssr&&on.taa&&!on.fxaa&&on.gtao&&on.lut&&on.gi&&on.cloud>0&&on.time>start.time&&on.fog,'Restore effects');
 check(visible(hud)&&on.minVisibility<255,'Restore overlay');
 slider('tod',0.01);
 const night=await sample();
 let changes=0;
 for(let i=0;i<night.length;i+=4)if(Math.abs(night[i+1]-before[i+1])>12)changes++;
 check(changes>120,'Day/night '+changes);
 slider('tod',0.5);await frame();
 async function ward(x,y,z){
  click('ward');aim(x,y,z);
  const s=await frame();
  check(Math.hypot(s.wardX-x,s.wardZ-z)<0.12&&el('stat-vision').textContent.includes('1 守卫'),'Terrain picking '+x+','+z);
  click('clear-wards');check(Number.isNaN((await frame()).wardX),'Ward removal');
 }
 await ward(0,0,0);
 await ward(-6.6,2.55,-2.4);
 click('shield');
 dispatchEvent(new KeyboardEvent('keydown',{code:'KeyT'}));
 const optics=await frame();
 check(optics.cloak&&optics.shield&&optics.skin,'Cloak and shield');
 click('cloak');click('shield');
 check(!(await frame()).shield,'Shield off');
 aim(1,0.03,1,2);
 const moved=await frame();
 check(Math.hypot(moved.heroX-start.heroX,moved.heroZ-start.heroZ)>0.02,'Right-click movement');
 canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-200}));
 check(Math.abs((await frame()).y-moved.y)>0.01,'Zoom');
 const map=el('minimap');
 pointer(map,'pointerdown',0.7,0.3);pointer(map,'pointerup',0.7,0.3);
 check(Math.abs((await frame()).x-moved.x)>0.4&&!el('chk-lock').checked,'Minimap camera');
 toggle('lock');await frame();
 const width=canvas.width;
 canvas.style.width='75vw';dispatchEvent(new Event('resize'));await frame();
 check(canvas.width<width&&hud.width===canvas.width,'Resize');
 canvas.style.width='';dispatchEvent(new Event('resize'));await frame();
 check(canvas.width===width&&hud.width===width,'Restore');
 click('blackhole');aim(0,0,0);
 check((await frame()).lens,'Black hole lens');
`,
    'Terrain, river, skinning, CSM, GI, cloud shadows, day/night, fog of war, HUD, wards, movement, camera and optical effects',
    '',
    {
      setup: `import {observe,project} from '/tests/observe.ts';
 // Change the layout between the initial measurement and device initialization.
 if(new URLSearchParams(location.search).get('test')==='gpu'){
  const configureAtStartup=GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure=function(config){
   this.canvas.style.height='calc(100vh - 34px)';
   return configureAtStartup.call(this,config);
  };
 }`,
      windowSize: compact ? '560,900' : '1440,900',
    },
  );

// Vite injects this script in the host and the embedded page. Only the host drives the check.
await runBrowserCheck(
  new URL('../apps/examples/elevation-arena/package.json', import.meta.url),
  'tests/embed.html',
  `
 if(window===window.top){
  const child=document.querySelector('iframe');
  let gpu=true;
  addEventListener('message',event=>{
   if(event.source!==child.contentWindow||event.origin!==location.origin||event.data?.type!=='ure:arena-stats')return;
   const info=event.data;
   const doc=child.contentDocument;
   const hidden=doc.defaultView.getComputedStyle(doc.getElementById('hud-top')).display==='none';
   const expected=gpu?'webgpu':'webgl2';
   if(!hidden||info.backend!==expected||!info.gpu||info.drawCalls<=0||
     (gpu&&info.gpu!==doc.getElementById('backend').title)){
     fetch('/__result/fail',{method:'POST',body:'Embed '+JSON.stringify(info)});
   }else if(gpu){
    gpu=false;
    child.src='/index.html?embed=1';
   }else{
    fetch('/__result/pass',{method:'POST',body:'Embedded arena telemetry and hidden HUD on WebGPU and WebGL2'});
   }
  });
  child.src='/index.html?embed=1&backend=webgpu';
 }
`,
);
