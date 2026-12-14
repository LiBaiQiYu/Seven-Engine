import { testExample } from './test-example.mjs';

for (const compact of [false, true])
  await testExample(
    'atmosphere-showcase',
    `
 const el=id=>document.getElementById(id);
 const click=id=>el('btn-'+id).click();
 const key=key=>dispatchEvent(new KeyboardEvent('keydown',{key}));
 const slider=(name,value)=>{
   const input=el('range-'+name);
   input.value=value;
   input.dispatchEvent(new Event('input'));
 };
 const pointer=(type,x,y)=>{
   const rect=canvas.getBoundingClientRect();
   canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'mouse',isPrimary:true,
     clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height}));
 };
 const check=(ok,name)=>{if(!ok)throw new Error(name+' '+JSON.stringify(observe()));};
 let prior=before;
 async function frame(name,minimum=0){
   const data=await sample();
   let changed=0;
   for(let i=0;i<data.length;i+=4)
     if(Math.abs(data[i]-prior[i])+Math.abs(data[i+1]-prior[i+1])+Math.abs(data[i+2]-prior[i+2])>45)changed++;
   check(changed>=minimum,name+' changed only '+changed+' pixels');
   prior=data;
   return observe();
 }
 const compact=${compact};
 const tiers=['Performance','Balanced','Quality','Ultra'];
 const initial=compact?1:2;
 const checkTier=(n,count)=>{
   const s=observe();
   check(el('btn-quality').textContent===tiers[n]&&s.resolution===[512,1024,2048,4096][n]&&
      s.steps===[0,16,24,36][n]&&s.post===(n!==0)&&s.ssr===(n!==0)&&s.half===(n===1)&&
      s.decals===(n===0?0:count)&&el('btn-vol-toggle').disabled===(n===0),tiers[n]);
 };
 checkTier(initial,6);
 check(observe().contact&&observe().fog&&observe().cascades===3,'Initial shadows');
 key('c');
 check((await frame('Single shadow',10)).cascades===1,'Single shadow');
 click('csm-toggle');
 check((await frame('CSM',10)).cascades===3,'CSM');
 key('x');
 check(!(await frame('Contact off')).contact,'Contact off');
 click('contact-toggle');
 check((await frame('Contact on')).contact,'Contact on');
 key('v');
 check(!(await frame('Fog off',150)).fog,'Fog off');
 click('vol-toggle');
 check((await frame('Fog on',150)).fog,'Fog on');
 key('b');
 check((await frame('Scattering only',500)).debug,'Scattering only');
 slider('azimuth',-18);slider('elevation',46);
 slider('density',0.014);slider('scatter',1.6);
 await frame('Sun and density',100);
 click('vol-debug');
 check(!(await frame('Final',500)).debug,'Final');
 key('r');
 check(!(await frame('SSR off')).ssr,'SSR off');
 click('ssr-toggle');
 check((await frame('SSR on')).ssr,'SSR on');
 key('q');
 await frame('Stair camera',350);
 async function paint(n,brush,pattern,x,y,z){
   if(n%2)key(String(n));else click('brush-'+brush);
   const [u,v]=project(x,y,z);
   check(u>0&&u<1&&v>0&&v<1,'Offscreen '+brush+' '+u+','+v);
   pointer('pointerdown',u,v);pointer('pointerup',u,v);
   const s=await frame(brush);
   const d=stamp('stamp-'+brush+'-'+n);
   check(s.decals===6+n&&d?.pattern===pattern&&Math.abs(d.x-x)<0.06&&Math.abs(d.z-z)<0.06&&
     Math.abs(d.y-y-(brush==='puddle'?0.08:0.1))<0.001&&
     (brush!=='puddle'||d.wet>0.8),brush+' '+JSON.stringify(d));
 }
 pointer('pointerdown',0.45,0.66);pointer('pointercancel',0.45,0.66);pointer('pointerup',0.45,0.66);
 check((await frame('Cancel')).decals===6,'Cancelled stamp');
 await paint(1,'rune','rune-circle',-0.6,0.24,-1.3);
 await paint(2,'scorch','scorch',0.5,0.48,-2.2);
 await paint(3,'crack','crack',-0.5,0.72,-3.1);
 await paint(4,'puddle','puddle',0,0,-0.45);
 pointer('pointerdown',0.4,0.5);pointer('pointermove',0.55,0.6);pointer('pointerup',0.55,0.6);
 check((await frame('Orbit',250)).decals===10,'Unexpected stamp');
 canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:350}));
 await frame('Zoom',100);
 click('cam-cycle');await frame('Overview',300);
 const width=canvas.width;
 for(let i=1;i<=4;i++){
   click('quality');
   const n=(initial+i)%4;
   await frame(tiers[n]);
   checkTier(n,10);
   if(n===0){
     pointer('pointerdown',0.5,0.72);pointer('pointerup',0.5,0.72);
     check(!el('status-line').textContent.includes('已投射'),'Disabled stamp');
   }
   check(n===0?canvas.width<width:canvas.width===width,'Quality viewport');
 }
 canvas.style.width='65vw';dispatchEvent(new Event('resize'));
 await frame('Resize');
 check(canvas.width<width,'Resize');
 canvas.style.width='';dispatchEvent(new Event('resize'));
 await frame('Restore');
 check(canvas.width===width,'Restore');
 `,
    'CSM, contact shadows, volumetric light, SSR, projected decals, camera, quality and resize',
    '',
    {
      setup: "import { observe,project,stamp } from '/tests/observe.ts';",
      windowSize: compact ? '560,900' : '1440,900',
    },
  );
