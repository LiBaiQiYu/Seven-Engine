import { testExample } from './test-example.mjs';

for (const compact of [false, true])
  await testExample(
    'nature-showcase',
    `
 const el=id=>document.getElementById(id);
 const click=id=>el('btn-'+id).click();
 const key=(code,type='keydown')=>dispatchEvent(new KeyboardEvent(type,{code}));
 const range=(name,value)=>{
   const control=el('range-'+name);
   control.value=value;
   control.dispatchEvent(new Event('input'));
 };
 const pointer=(type,x,y)=>{
   const rect=canvas.getBoundingClientRect();
   canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'mouse',isPrimary:true,
     clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height}));
 };
 function changed(a,b,name,min){
   let count=0;
   for(let i=0;i<a.length;i+=4){
     if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>55)count++;
   }
   if(count<min)throw new Error(name+' changed only '+count+' pixels');
 }
 const check=(ok,name)=>{if(!ok)throw new Error(name+' '+JSON.stringify(observe()));};
 const start=observe();
 check((canvas.clientWidth<768)===${compact},'Initial viewport');
 const bar=el('action-bar').getBoundingClientRect();
 check(bar.left>=0&&bar.right<=innerWidth,'Camera controls clipped');
 check(start.blades===${compact ? 11000 : 20000}&&el('stat-grass').textContent.includes('1 DC'),'Grass count');
 check(start.trees===8&&start.shadowed===8&&start.cascades===${compact ? 2 : 3},'Tree shadow submissions');
 check(start.shapes.length===3,'Cloth uploads');
 const patrol=await sample();
 const next=observe();
 check(next.frames>start.frames&&next.time>start.time&&next.x!==start.x,'Patrol');
 check(next.shapes.every((v,i)=>v!==start.shapes[i]),'Cloth movement');
 changed(before,patrol,'Moving meadow',15);
 key('KeyP');
 key('KeyC');
 const clear=await sample();
 check(!observe().clouds,'Clouds off');
 const still=observe();
 await sample();
 check(observe().x===still.x&&observe().z===still.z,'Patrol stop');
 key('KeyB');
 range('wind-dir',-86);
 range('stiff',0.43);
 range('sun',54);
 const storm=await sample();
 check(observe().speed===14.5&&el('val-stiff').textContent==='0.43'&&el('val-sun').textContent==='54°','Storm and sliders');
 changed(clear,storm,'Lighting and storm',200);
 range('wind-speed',6);
 key('Space');
 const gust=await sample();
 const pulse=observe();
 check(pulse.pulses===1&&pulse.wake>1.8&&pulse.speed===6,'Impulse');
 changed(storm,gust,'Gust',40);
 await sample();
 check(observe().wake<pulse.wake,'Wake recovery');
 key('KeyD');
 await sample();
 key('KeyD','keyup');
 check(observe().x>pulse.x,'Keyboard movement');
 pointer('pointerdown',0.35,0.72);
 pointer('pointerup',0.35,0.72);
 check(el('status-line').textContent.includes('正滚向'),'Ground pick');
 const picked=observe();
 await sample();
 check(observe().x<picked.x,'Rolling toward picked ground');
 click('cam-1');
 const follow=await sample();
 changed(gust,follow,'Follow camera',400);
 key('Digit3');
 const cloth=await sample();
 changed(follow,cloth,'Cloth camera',400);
 key('Digit4');
 const tree=await sample();
 changed(cloth,tree,'Tree camera',400);
 pointer('pointerdown',0.3,0.5);
 pointer('pointermove',0.53,0.6);
 pointer('pointerup',0.53,0.6);
 const orbit=await sample();
 changed(tree,orbit,'Orbit',300);
 canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-200}));
 changed(orbit,await sample(),'Zoom',80);
 click('cam-0');
 click('clouds');
 click('patrol');
 const width=canvas.width;
 canvas.style.width='46vw';
 dispatchEvent(new Event('resize'));
 await sample();
 check(canvas.width<width&&observe().clouds,'Resize and clouds');
 canvas.style.width='';
 dispatchEvent(new Event('resize'));
 await sample();
 check(canvas.width===width&&observe().pulses===0,'Restore and gust expiry');
`,
    'Meadow, cloth, tree shadows, grass recovery, gust, picking, camera and resize',
    '',
    {
      setup: "import { observe } from '/tests/observe.ts';",
      windowSize: compact ? '560,900' : '1440,900',
    },
  );
