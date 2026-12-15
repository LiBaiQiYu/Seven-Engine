import { fileURLToPath, URL } from 'node:url';
import { testExample } from './test-example.mjs';

const core = fileURLToPath(new URL('../packages/core/src/index.ts', import.meta.url)).replaceAll(
  '\\',
  '/',
);
const setup = `
import { Engine } from '/@fs/${core}';
const edges=['top','right','bottom','left'];
const initialInsets=[17,23,29,31], loadedInsets=[19,25,33,37];
function setInsets(values){
 edges.forEach((edge,i)=>document.documentElement.style.setProperty('--safe-'+edge,values[i]+'px'));
}
setInsets(initialInsets);
let engine, initialVp, startedVp;
const initialize=Engine.prototype.initialize, start=Engine.prototype.start;
Engine.prototype.initialize=function(){
 engine=this;
 initialVp=this.getViewport();
 const pending=initialize.call(this);
 setInsets(loadedInsets);
 // WebGPU may replace the original canvas during initialization.
 const layout=document.createElement('style');
 layout.textContent='body #viewport { height:96vh }';
 document.head.append(layout);
 return pending;
};
Engine.prototype.start=function(){
 startedVp=this.getViewport();
 return start.call(this);
};
`;
for (const [compact, dpr] of [
  [true, 1],
  [true, 3],
  [false, 1],
])
  await testExample(
    'the-seven-world',
    `
 const el=id=>document.getElementById(id);
 const status=()=>el('status-line').textContent;
 const check=(ok,name)=>{if(!ok)throw new Error(name+' '+status()+' '+el('stat-pos').textContent);};
 const click=id=>el('btn-'+id).click();
 const mini=el('minimap-canvas');
 const visible=c=>{
  ctx.clearRect(0,0,64,40);
  ctx.drawImage(c,0,0,64,40);
  return ctx.getImageData(0,0,64,40).data.some((a,i)=>i%4===3&&a>0);
 };
 check(parseInt(el('stat-draws').textContent)>0&&visible(mini)&&visible(el('world-hud')),'HUD');
 check(mini.getBoundingClientRect().width>0&&el('chk-gtao').checked!==${compact},'Responsive');
 async function pointer(target,area=target,button=2){
  const r=area.getBoundingClientRect();
  let pressed;
  for(const type of ['pointermove','pointerdown','pointerup'])
   { target.dispatchEvent(new PointerEvent(type,{pointerId:1,buttons:type==='pointerdown'?(button===2?2:1):0,pointerType:'mouse',button:type==='pointermove'?-1:button,bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));if(type==='pointerdown'){await sample();pressed=status();}}
  return pressed;
 }
 function checkPixels(portrait){
   const rect=canvas.getBoundingClientRect();
   const scale=Math.min(devicePixelRatio,${compact ? 2 : 3});
   check(devicePixelRatio===${dpr}&&(rect.height>rect.width)===portrait,'DPR/orientation');
   check(canvas.width===Math.round(rect.width)*scale&&canvas.height===Math.round(rect.height)*scale,'Physical pixels');
 }
 function checkInsets(vp,values,phase){
   const [top,right,bottom,left]=values;
   check(edges.every((edge,i)=>vp.safeArea[edge]===values[i]),phase+' '+JSON.stringify(vp.safeArea));
   check(vp.safeWidth===vp.logicalWidth-left-right&&vp.safeHeight===vp.logicalHeight-top-bottom,phase+' safe dimensions');
 }
 function checkLayout(values){
   const vp=engine.getViewport();
   checkInsets(vp,values,'running');
   const hud=el('hud-top').getBoundingClientRect();
   const map=el('minimap-panel').getBoundingClientRect();
   check(hud.top===Math.max(12,values[0])&&hud.left===Math.max(12,values[3])&&
     innerWidth-map.right===Math.max(12,values[1]),'CSS insets');
   check(vp.physicalWidth===canvas.width&&vp.physicalHeight===canvas.height,'Backing size');
 }
 checkInsets(initialVp,initialInsets,'initial');
 checkInsets(startedVp,loadedInsets,'loaded');
 check(startedVp.logicalHeight!==initialVp.logicalHeight&&startedVp.logicalHeight===Math.round(canvas.getBoundingClientRect().height),'Loading resize');
 checkLayout(loadedInsets);
 checkPixels(${compact});
 click('cam-bridge');
 await sample();
 const initial=el('stat-pos').textContent.split(' ·')[0];
 await pointer(canvas);
 await sample();
 check(status().includes('右键移动'),'Ground');
 const point=status().match(/[(]([-.0-9]+), ([-.0-9]+)[)]/);
 check(point&&Math.hypot(Number(point[1]),Number(point[2]))<3,'Bridge center');
 await sample();
 check(initial!==el('stat-pos').textContent.split(' ·')[0],'Hero movement');
 click('cmd-stop');check(status().includes('停止'),'Stop');
 click('cmd-amove');await pointer(mini);
 check(status().includes('小地图攻击移动'),'Minimap');
 // Exercise the resize path without claiming a real device rotation.
 if(${compact}){
   for(const height of ['75vw','100vh']){
     const values=height==='75vw'?[32,44,18,27]:[0,0,0,0];
     setInsets(values);
     canvas.style.height=height;
     window.dispatchEvent(new Event('resize'));
     await sample();
     checkPixels(height==='100vh');
     checkLayout(values);
     click('cam-bridge');
     await sample();
     click('cmd-stop');
     check(status().includes('停止'),'Stop before post-resize RMB '+height);
     // Verify post-resize right-click context resolution never drops or stays stuck on Stop
     const rmbOrder=await pointer(canvas,canvas,2);
     await sample();
     check(
       rmbOrder.includes('右键移动')||rmbOrder.includes('右键攻击目标')||rmbOrder.includes('右键跟随友军'),
       'Right-click context after resize '+height+' '+rmbOrder,
     );
     if(rmbOrder.includes('右键移动')){
       const rmbHit=rmbOrder.match(/[(]([-.0-9]+), ([-.0-9]+)[)]/);
       check(rmbHit&&Math.hypot(Number(rmbHit[1]),Number(rmbHit[2]))<3,'RMB bridge center after resize '+height);
     }
     click('cmd-stop');
     // A wave can occupy the bridge. Explicit Move always picks the ground.
     window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyM',key:'m'}));
     await sample();
     window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyM',key:'m'}));
     // Release may select a unit after the movement order has been accepted.
     const order=await pointer(canvas,canvas,0);
     await sample();
     const hit=order.match(/[(]([-.0-9]+), ([-.0-9]+)[)]/);
     check(order.includes('移动指令')&&hit&&Math.hypot(Number(hit[1]),Number(hit[2]))<3,'Bridge after resize '+height+' '+document.elementFromPoint(canvas.clientWidth/2,canvas.clientHeight/2)?.id);
   }
   // Change only the insets, keeping the restored portrait canvas size.
   setInsets(loadedInsets);
   window.dispatchEvent(new Event('resize'));
   await sample();
   checkLayout(loadedInsets);
   click('cmd-stop');
   await pointer(canvas,el('hud-top'));
   await sample();
   check(status().includes('停止'),'HUD blocked ground order');
   click('cmd-amove');await pointer(mini);
   check(status().includes('小地图攻击移动'),'Minimap after resize');
 }
 click('cam-hero');await sample();
 for(const id of ['ssr','taa','gtao','nav-overlay'])el('chk-'+id).click();
 await sample();
 for(const id of ['ssr','taa','gtao','nav-overlay'])el('chk-'+id).click();
 await sample();
`,
    'World HUD, hero orders, bridge picking, minimap, effects and recovery DPR ' + dpr,
    '',
    { setup, dpr, windowSize: compact ? '560,900' : '1440,900' },
  );
