import { testExample } from './test-example.mjs';

for (const compact of [false, true])
  await testExample(
    'ibl-probe',
    `
 const compact=${compact};
 const el=id=>document.getElementById(id);
 const click=id=>el('btn-'+id).click();
 const row=id=>document.querySelector('[data-id="'+id+'"]');
 const key=k=>dispatchEvent(new KeyboardEvent('keydown',{code:'Key'+k}));
 const slider=(id,v)=>{
   const input=el('range-'+id);
   input.value=v;
   input.dispatchEvent(new Event('input'));
 };
 function check(ok,label){if(!ok)throw new Error(label+' '+JSON.stringify(observe()));}
 async function frame(){await sample();return observe();}
 const home=observe();
 check(home.cascades===1&&home.resolution===(compact?1024:2048)&&home.ssr&&home.half===compact&&
   home.steps===(compact?32:44)&&home.gtao&&home.contact&&home.fog&&home.taa&&!home.fxaa&&home.lights===3,'Defaults');
 check(['hdr','env'].every(id=>row(id).dataset.status==='native')&&['voxel','ssibl'].every(id=>row(id).dataset.status==='missing')&&home.hdrEnv,'Capability labels & HDR IBL');
 row('hdr').click();
 check(!(await frame()).hdrEnv,'HDR IBL toggle off');
 row('hdr').click();
 check((await frame()).hdrEnv,'HDR IBL toggle on');
 const expanded=id=>el('btn-toggle-'+id).getAttribute('aria-expanded')==='true';
 check(expanded('hud')===!compact&&expanded('probe')===!compact,'Initial panels');
 if(compact){
   click('toggle-hud');
   check(expanded('hud')&&!expanded('probe'),'Parameters');
   click('toggle-probe');
   check(!expanded('hud')&&expanded('probe'),'Capabilities');
   const bounds=id=>el(id).getBoundingClientRect();
   check(bounds('hud-params').bottom<bounds('probe-panel').top&&
     bounds('probe-panel').bottom<bounds('action-bar').top,'Panel overlap');
 }
 slider('ibl',1.65);
 row('env').click();
 const off=await frame();
 check(off.ibl===0&&off.ring!==home.ring&&row('env').getAttribute('aria-pressed')==='false','Environment off and ring motion');
 row('env').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
 check((await frame()).ibl===1.65,'IBL restore');
 key('C');row('voxel').click();
 const none=await frame();
 check(!none.contact&&!none.gtao&&!none.cascades,'Group off');
 row('voxel').click();
 const partial=await frame();
 check(!partial.contact&&partial.gtao&&partial.cascades===1,'Partial restore');
 click('contact');key('S');
 check(!(await frame()).cascades&&row('csm').textContent.includes('已关闭'),'Sun off');
 row('csm').click();
 check((await frame()).cascades===1,'Sun restore');
 row('csm').click();
 check((await frame()).cascades===3&&row('csm').textContent.includes('三级 CSM'),'CSM');
 row('csm').click();key('G');key('F');row('ssr').click();row('taa').click();
 const low=await frame();
 check(low.cascades===1&&low.contact&&!low.gtao&&!low.fog&&!low.ssr&&!low.taa&&low.fxaa,'FXAA');
 for(const id of ['gtao','fog','ssr','taa'])click(id);
 slider('azimuth',120);slider('elevation',60);slider('ambient',0.6);slider('sun',4);
 slider('ground',0.65);slider('exposure',0.35);slider('bloom',0.8);
 const pixels=await sample(),lit=observe();
 check(lit.gtao&&lit.fog&&lit.ssr&&lit.taa&&!lit.fxaa&&lit.ambient===0.6&&lit.sun===4&&
   lit.roughness===0.65&&lit.exposure===0.35&&lit.bloom===0.8,'Material and lighting');
 let changed=0;
 for(let i=0;i<pixels.length;i+=4)if(Math.abs(pixels[i+1]-before[i+1])>12)changed++;
 check(changed>100,'Lighting response '+changed);
 const pointer=(type,x)=>canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,clientX:x,clientY:200}));
 pointer('pointerdown',100);pointer('pointermove',300);pointer('pointerup',300);
 check(Math.abs((await frame()).x-home.x)>0.1,'Orbit');
 canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:250}));
 const zoom=await frame();
 check(zoom.distance>home.distance+0.05,'Zoom');
 click('rotate');await frame();key('Q');
 const reset=await frame();
 check(reset.distance<zoom.distance&&!el('btn-rotate').classList.contains('active-cyan'),'Reset');
 const width=canvas.width;
 canvas.style.width='65vw';dispatchEvent(new Event('resize'));await frame();
 check(canvas.width<width,'Resize');
 canvas.style.width='';dispatchEvent(new Event('resize'));await frame();
 check(canvas.width===width,'Restore');
`,
    'Analytic IBL, shadows, GTAO, SSR, TAA/FXAA, fog, studio lighting, orbit and resize',
    '',
    {
      setup: "import {observe} from '/tests/observe.ts';",
      windowSize: compact ? '560,900' : '1440,900',
    },
  );
