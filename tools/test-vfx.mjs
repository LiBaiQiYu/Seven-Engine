import { testExample } from './test-example.mjs';

await testExample(
  'vfx-showcase',
  `
 const el=id=>document.getElementById(id);
 const click=id=>el(id).click();
 const key=key=>dispatchEvent(new KeyboardEvent('keydown',{key}));
 const pointer=(type,x,y)=>{
   const rect=canvas.getBoundingClientRect();
   canvas.dispatchEvent(new PointerEvent(type,{
     pointerId:1,pointerType:'mouse',clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height
   }));
 };
 // Compare a local region of the 64x40 readback so moving clouds cannot pass an effect check.
 function pixelChanges(a,b,x0=0,y0=0,x1=64,y1=40){
   let count=0;
   for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
     const i=(64*y+x)*4;
     if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>60)count++;
   }
   return count;
 }
 function changed(a,b,name,min,...region){
   const count=pixelChanges(a,b,...region);
   if(count<min)throw new Error(name+' changed only '+count+' pixels');
 }
 async function frame(instances){
   const data=await sample();
   const stats=el('stat-vfx').textContent;
   if(parseInt(stats,10)!==instances)throw new Error('Expected '+instances+' effects, got '+stats);
   return data;
 }
 // Thin moving strands can fall between readback pixels. Require the full
 // threshold in a single pose on each side of the disabled reference.
 const poses=[before,await frame(3),await frame(3)];
 click('btn-beam-toggle');
 const noBeam=await frame(2);
 function checkBeam(frames,name){
   const counts=frames.map(data=>pixelChanges(data,noBeam,21,8,44,15));
   if(Math.max(...counts)<8)throw new Error(name+' changed only '+counts+' pixels');
 }
 checkBeam(poses,'Beam off');
 key('b');
 const resumed=[await frame(3),await frame(3),await frame(3)];
 checkBeam(resumed,'Beam on');
 const restored=resumed[2];
 click('btn-portal-toggle');
 const noPortal=await frame(2);
 changed(restored,noPortal,'Portal off',16,27,15,38,25);
 key('p');
 const portal=await frame(3);
 changed(noPortal,portal,'Portal on',16,27,15,38,25);

 // Pick two separate ground positions, then combine both spells with a central lightning strike.
 const cast=async (slot,name,x,count)=>{
   key(slot);
   if(x===null)click('btn-cast-now');
   else {
     pointer('pointerdown',x,0.76);
     pointer('pointerup',x,0.76);
   }
   if(!el('status-line').textContent.includes(name))throw new Error('Failed to cast '+name);
   return frame(count);
 };
 const fire=await cast('1','烈焰爆发',0.38,4);
 changed(portal,fire,'Fire',10,18,20,30,35);
 const ice=await cast('2','极寒冰爆',0.62,5);
 changed(fire,ice,'Ice',10,35,20,47,35);
 const bolt=await cast('3','天雷轰击',null,6);
 changed(ice,bolt,'Lightning',8,28,3,37,27);
 pointer('pointerdown',0.4,0.5);
 pointer('pointermove',0.55,0.6);
 pointer('pointerup',0.55,0.6);
 const orbit=await sample();
 changed(bolt,orbit,'Orbit',500);
 canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-350}));
 const zoom=await sample();
 changed(orbit,zoom,'Zoom',350);
 click('btn-cam-cycle');
 changed(zoom,await sample(),'Camera preset',500);
 const width=canvas.width;
 canvas.style.width='60vw';
 dispatchEvent(new Event('resize'));
 await sample();
 if(canvas.width>=width)throw new Error('Viewport did not shrink');
`,
  'Portal, ribbons, fire, ice, lightning, picking, orbit, zoom and resize',
);
