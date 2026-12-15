import { testExample } from './test-example.mjs';

for (const compact of [false, true])
  await testExample(
    'playground',
    `
 const api=window.__URE_PLAYGROUND__;
 const stats=()=>api.getStats();
 const el=id=>document.getElementById(id);
 const click=id=>el('btn-'+id).click();
 const toggle=id=>el('chk-'+id).click();
 const change=(id,value,kind='change')=>{
   const input=el(id);input.value=value;input.dispatchEvent(new Event(kind));
 };
 const check=(ok,title)=>{if(!ok)throw new Error(title+' '+JSON.stringify(observe())+' '+el('hud-status').textContent);};
 async function frame(){await sample();return observe();}
 const gpu=mode==='gpu';
 const home=observe(),width=canvas.width;
 const recovery=el('btn-context-lost');
 check(api.getBackendId()===(gpu?'webgpu':'webgl2')&&recovery.disabled===gpu&&canvas.hasAttribute('aria-label'),'Actual backend');
 check(el('hud').classList.contains('collapsed')===${compact},'Panel');
 if(${compact})click('toggle-hud');
 check(home.skin&&home.terrain>0&&!home.flat&&!home.ortho&&stats().skyRendered&&stats().shadowDrawCalls>0&&stats().postProcessActive,'Initial scene');
 toggle('spin');
 change('range-metallic',0.31,'input');change('range-roughness',0.72,'input');
 change('select-tonemap','reinhard');
 toggle('debug-axes');toggle('debug-colliders');
 const edited=await frame();
 check(edited.metallic===0.31&&edited.roughness===0.72&&edited.debug>0&&api.getEnvironment().postProcess.toneMapping==='reinhard','Materials and debug');
 toggle('debug-axes');toggle('debug-colliders');
 change('select-debug-view','normals');
 const normals=await sample();
 change('select-debug-view','depth');
 const depth=await sample();
 let changed=0;
 for(let i=0;i<depth.length;i+=4)if(Math.abs(normals[i+1]-depth[i+1])>12)changed++;
 check(changed>80,'Debug pixels '+changed);
 change('select-debug-view','none');
 for(const id of ['terrain','shadows','sky','particles','post'])toggle(id);
 const flat=await frame();
 check(!flat.terrain&&flat.flat&&!stats().skyRendered&&!stats().shadowDrawCalls&&!stats().instancedBillboardCalls&&!stats().postProcessActive,'Flat scene');
 for(const id of ['terrain','shadows','sky','particles','post'])toggle(id);
 click('burst-particles');
 check((await frame()).terrain>0&&stats().instancedBillboards>0&&stats().postProcessActive,'Particles');
 const pointer=(type,u,v)=>{
  const r=canvas.getBoundingClientRect();
  canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'mouse',isPrimary:true,
   buttons:type==='pointerup'?0:1,clientX:r.left+u*r.width,clientY:r.top+v*r.height}));
 };
 for(const type of ['orthographic','perspective']){
  change('select-camera',type);
  const view=await frame();
  check(view.ortho===(type==='orthographic'),'Camera '+type);
  const [u,v]=project(2.2,0.95,0);
  el('stat-picked').textContent='None';
  pointer('pointerdown',u,v);await nextFrame();
  pointer('pointerup',u,v);await frame();
  check(el('stat-picked').textContent==='Metallic PBR Sphere','Pick '+type+' '+el('stat-picked').textContent);
  canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-100}));
  const zoom=await frame();
  check(Math.abs(view.zoom-zoom.zoom)+Math.abs(view.y-zoom.y)>0.001,'Zoom '+type);
  click('reset-cam');await frame();
 }
 pointer('pointerdown',0.55,0.6);await nextFrame();
 pointer('pointermove',0.72,0.62);await nextFrame();
 pointer('pointerup',0.72,0.62);
 check(Math.abs((await frame()).x-home.x)>0.05,'Orbit');
 click('reset-cam');await frame();
 const bodies=()=>parseInt(el('stat-physics').textContent);
 const count=bodies();
 click('spawn-box');click('spawn-sphere');await frame();
 check(bodies()>=count+2,'Spawn bodies');
 click('reset-phys');click('worker-test');await frame();
 check(el('hud-status').textContent.includes('地形块生成完成'),'Terrain worker');
 for(const [tier,size] of [['performance',512],['quality',2048],['ultra',4096],['balanced',1024]]){
  change('select-quality',tier);await frame();
  check(stats().shadowResolution===size&&stats().postProcessActive===(tier!=='performance')&&
   canvas.width===api.getViewport().physicalWidth&&canvas.height===api.getViewport().physicalHeight&&
   (tier==='performance'?canvas.width<width:canvas.width===width),'Quality '+tier);
 }
 canvas.style.width='75vw';await frame();await frame();
 check(canvas.width<width,'Resize');
 canvas.style.width='';await frame();await frame();
 check(canvas.width===width,'Restore');
 if(gpu){
   check(devices.length===1,'Initial device');
   if(devices[0].features.has('timestamp-query')){
    const s=stats();
    check(s.gpuTimingSupported&&s.gpuFrameTimeMs>0&&s.passTimings.some(p=>p.name==='postprocess'&&p.gpuTimeMs!==null),'GPU timestamps '+s.gpuFrameTimeMs);
    sessionStorage.setItem('gpu',sessionStorage.getItem('gpu')+' GPU '+s.gpuFrameTimeMs.toFixed(2)+'ms');
   }
 }
 const finishProbe=probeRecovery();
 for(let iDevice=0;iDevice<2;iDevice++){
   if(gpu){
     devices[iDevice].destroy();
     await devices[iDevice].lost;
     for(let i=0;i<150&&devices.length<iDevice+2;i++)await new Promise(resolve=>setTimeout(resolve,40));
     check(devices.length===iDevice+2&&devices[iDevice+1]!==devices[iDevice],'New GPU device '+label.title);
   }else{
     const restored=new Promise(resolve=>canvas.addEventListener('webglcontextrestored',resolve,{once:true}));
     click('context-lost');
     check(recovery.disabled,'WebGL2 loss simulation unavailable');
     await restored;
   }
   const rebuilt=await frame();
   check(rebuilt.terrain>0&&rebuilt.skin&&stats().drawCalls>0&&stats().shadowDrawCalls>0&&stats().postProcessActive&&recovery.disabled===gpu,'Rebuilt scene');
 }
 const adapter=devices[0]?.adapterInfo;
 sessionStorage.setItem(mode,sessionStorage.getItem(mode)+finishProbe()+' DPR '+devicePixelRatio+
   (adapter?' '+adapter.vendor+' '+adapter.architecture:''));
 if(gpu){
   // A replacement request may fail after a successful restore. Do not start a retry loop.
   let attempts=0;
   const original=GPU.prototype.requestAdapter;
   GPU.prototype.requestAdapter=async function(){attempts++;return null;};
   try {
    devices[2].destroy();
    await devices[2].lost;
    for(let i=0;i<100&&!label.textContent.includes('失败');i++)await new Promise(resolve=>setTimeout(resolve,40));
    check(attempts===1&&label.textContent.includes('失败')&&api.getBackendId()==='webgpu','Recovery rejection');
   } finally {GPU.prototype.requestAdapter=original;}
 }
`,
    'Playground cameras, picking, PBR, terrain, particles, physics, quality, resize and recovery',
    'gpuTiming=1&',
    {
      windowSize: compact ? '560,900' : '1440,900',
      setup: `import {observe,project,probeRecovery} from '/tests/observe.ts';
 const devices=[];
 if(new URLSearchParams(location.search).get('test')==='gpu'){
  const configure=GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure=function(config){
   if(!devices.includes(config.device))devices.push(config.device);
   return configure.call(this,config);
  };
 }`,
    },
  );
