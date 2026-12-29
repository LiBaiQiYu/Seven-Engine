import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const root = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');
const runner = `
import { ForwardRenderer } from '/@fs/${root}renderer-core/src/index.ts';
import { getSkySeascape, getSkySingularity } from '/@fs/${root}renderer-core/src/entries/experimental.ts';

const query = new URLSearchParams(location.search);
const fallback = query.has('fallback');
const gpu = !fallback && query.get('backend') === 'webgpu';
const expected = gpu ? 'webgpu' : 'webgl2';
let device;
if (gpu && globalThis.GPUCanvasContext) {
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (options) {
    device = options.device;
    return configure.call(this, options);
  };
}
if (fallback) Object.defineProperty(navigator, 'gpu', { value: undefined });
const el = (id) => document.getElementById(id);
const frame = () => new Promise(requestAnimationFrame);
const send = (status, body) => fetch('/__result/' + status, { method: 'POST', body });
const fail = (e) => send('fail', (fallback ? 'fallback' : expected) + ' ' + String(e));
addEventListener('error', (event) => fail(event.message));
addEventListener('unhandledrejection', (event) => fail(event.reason));
function check(ok, description) {
  if (!ok) throw Error(description);
}
async function until(test, description) {
  for (let i = 0; i < 600; i++) {
    if (document.body.dataset.state === 'error') throw Error(el('status').textContent);
    if (test()) return;
    await frame();
  }
  throw Error('timeout ' + description + ' ' + el('status').textContent);
}

// Read inside the render callback, before the browser discards the drawing buffer.
const draw = ForwardRenderer.prototype.renderFrame;
const shot = document.createElement('canvas');
const ctx = shot.getContext('2d', { willReadFrequently: true });
let frames = 0;
let skins = 0;
let paper, wash, seaMesh, tarmac, mechanism, pilot;
let ocean = false;
let orbit = false;
let probeLens = false;
let unbent;
let vacuum, staticHole, noScatter;
ForwardRenderer.prototype.renderFrame = function (...args) {
  const items=args[2];
  paper=this.environment.postProcess.enabled && this.environment.postProcess.paperSketch>0;
  wash=items.some(item=>item.material.id==='scroll-wet-ink' && item.material.baseColor.a>0);
  seaMesh=items.some(item=>item.material.shadingModel==='water' && item.material.water?.horizonFade>0);
  tarmac=items.some(item=>item.mesh.id==='tarmac' && item.material.normalTexture);
  mechanism=items.filter(item=>item.mesh.id.startsWith('escapement-part-')).length;
  pilot=items.some(item=>item.material.id==='pilot-enamel' && item.material.stylized?.clearcoat>0)
    && this.environment.pointLights.some(light=>light.enabled && light.range>=1100);
  skins=args[2].filter(item=>item.jointMatrices?.length>0).length;
  const canvas = el('surface');
  if (shot.width !== canvas.width) shot.width = canvas.width;
  if (shot.height !== canvas.height) shot.height = canvas.height;
  const lens = getSkySingularity(this.environment.sky);
  if (probeLens) {
    // Hold the camera, stars, disk and rider at the same instant. Only the
    // regular draw below contributes to frame counting and backend parity.
    probeLens = false;
    check(lens?.strength > 0, 'inactive lens at the bend');
    const strength = lens.strength;
    const volume = lens.volume;
    const spin=lens.spin;
    const intensity=lens.intensity;
    check(spin===0.8 && intensity?.length===1200 && intensity.every(x=>x>0&&Number.isFinite(x)), 'invalid Kerr state');
    check(volume?.length===2400 && volume.every((x,i)=>Number.isFinite(x) && (i%6>1||x>0)), 'invalid fluid');
    try {
      lens.volume=new Float64Array(2400);
      draw.apply(this,args);
      ctx.drawImage(canvas,0,0);
      vacuum=pixels();
      lens.volume=volume;
      lens.spin=spin;
      lens.intensity=intensity;
      lens.spin=0;
      draw.apply(this,args);
      ctx.drawImage(canvas,0,0);
      staticHole=pixels();
      lens.spin=spin;
      lens.intensity=undefined;
      draw.apply(this,args);
      ctx.drawImage(canvas,0,0);
      noScatter=pixels();
      lens.intensity=intensity;
      lens.strength = 0;
      draw.apply(this,args);
      ctx.clearRect(0,0,shot.width,shot.height);
      ctx.drawImage(canvas,0,0);
      unbent = pixels();
    } finally {
      lens.strength = strength;
      lens.volume=volume;
      lens.spin=spin;
      lens.intensity=intensity;
    }
  }
  const stats = draw.apply(this, args);
  ocean=stats.skyRendered && !!getSkySeascape(this.environment.sky);
  orbit=stats.skyRendered && !!lens;
  check(this.backend.backendId === expected, 'actual backend ' + this.backend.backendId);
  check(stats.drawCalls > 0 && stats.gpuTextures > 0, 'empty render');
  ctx.clearRect(0, 0, shot.width, shot.height);
  ctx.drawImage(canvas, 0, 0);
  frames++;
  return stats;
};
const pixels = () => ctx.getImageData(0, 0, shot.width, shot.height).data;
function difference(a, b) {
  check(a.length === b.length, 'pixel size changed');
  let outside = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) > 10 || Math.abs(a[i+1] - b[i+1]) > 10 ||
        Math.abs(a[i+2] - b[i+2]) > 10) outside++;
  }
  return outside * 4 / a.length;
}
let worst = 0;
async function compare(key) {
  // Keep full-resolution lossless references across the two navigations.
  // Full-resolution base64 PNGs exceed Chrome's sessionStorage quota.
  const cache=await caches.open('ride-frames');
  if (!gpu) {
    const png=await new Promise(resolve=>shot.toBlob(resolve));
    check(png,'failed to encode '+key);
    await cache.put(key,new Response(png));
    return;
  }
  const data=await cache.match(key);
  check(data,'missing reference '+key);
  const ref = await createImageBitmap(await data.blob());
  check(ref.width === shot.width && ref.height === shot.height, key + ' viewport mismatch');
  const other = document.createElement('canvas');
  other.width = shot.width;
  other.height = shot.height;
  const reference = other.getContext('2d');
  reference.drawImage(ref, 0, 0);
  ref.close();
  await cache.delete(key);
  const fraction = difference(reference.getImageData(0, 0, shot.width, shot.height).data, pixels());
  check(fraction <= 0.005, key + ' fraction outside tolerance ' + fraction);
  worst = Math.max(worst, fraction);
}
async function redraw(id) {
  const before = frames;
  el(id).click();
  await until(() => frames > before, id);
}
async function still() {
  await frame();
  const before = pixels();
  for (let i = 0; i < 4; i++) await frame();
  check(difference(before, pixels()) === 0, 'motion while paused');
}
async function recover() {
  const before = pixels();
  const count = frames;
  if (gpu) {
    const old = device;
    old.destroy();
    await old.lost;
    await until(() => device !== old, 'request replacement device');
  } else {
    const canvas = el('surface');
    const ext = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost',resolve,{once:true}));
    ext.loseContext();
    await lost;
    await frame();
    ext.restoreContext();
  }
  await until(() => frames > count, 'redraw on restore');
  check(difference(before,pixels()) <= 0.005, 'changed on restoration '+(orbit?'orbit':ocean?'coast':'brass')+' '+difference(before,pixels()));
}
const pressed = (id) => el(id).getAttribute('aria-pressed') === 'true';
async function run() {
  await until(() => document.body.dataset.state === 'ready' && frames > 0, 'startup');
  await still();
  const label = fallback ? 'WebGL2（回退）' : gpu ? 'WebGPU' : 'WebGL2';
  check(el('backend').textContent === label, 'backend label ' + el('backend').textContent);
  check(pressed('rock') && !pressed('ink') && !pressed('brass'), 'initial selection');
  check(paper,'missing paper treatment');
  if (!fallback) await compare('rock');
  const rock = pixels();
  // Jump by explicit simulation steps. The driver only submits the final pose.
  let previous = rock;
  let elapsed = 0;
  let inkStart;
  for (const [name, seconds] of [
    ['herd', 5.5], ['sun', 7.5], ['exit', 12], ['transition', 13],
    ['ink-start', 14], ['ink-bridge', 20], ['ink-exit', 26],
      ['clock', 27], ['side',28], ['axle',28.8], ['turn',31], ['tracking',32.5], ['steam',40],
    ['mist',42],['coast',43],['rise',48],['bay',52],['lines',56],
    ['gate',57],['launch',58],['city',61],['bend',66],['disk',72],['return',75],['loop',76],
  ]) {
    const count=frames;
    probeLens=seconds===66;
    for (; elapsed < seconds * 30; elapsed++) el('step').click();
    await until(()=>frames>count,name);
    const current=pixels();
    check(difference(previous,current)>0.01, 'missing scene change '+name);
    if(seconds===14||seconds===20)check(wash&&!paper,'missing ink surge '+seconds);
    if(seconds===32.5)check(mechanism>=6,'missing piston assembly');
    if(seconds===43||seconds===52)check(tarmac&&seaMesh,'missing 3D coast '+seconds);
    if(seconds===66)check(pilot,'missing cockpit finish or moving light');
    if (seconds === 12) {
      // At the widest opening no strip of exposed clear color may remain at the edge.
      const edge=4*(Math.floor(shot.height*0.35)*shot.width+shot.width-2);
      check(current[edge]>100 && current[edge+1]>60,'uncovered right edge');
    }
    check(ocean===(seconds>=42&&seconds<57),'incorrect sea pass at '+seconds);
    check(orbit===(seconds>=57&&seconds<75),'incorrect singularity pass at '+seconds);
    if(seconds===66){
      check(unbent,'missing unbent star field');
      check(vacuum && difference(vacuum,current)>0.005,'fluid does not drive emission');
      check(staticHole && difference(staticHole,current)>0.001,'spin has no effect');
      check(noScatter && difference(noScatter,current)>0.0001,'missing scattered light');
      staticHole=noScatter=vacuum=undefined;
      const end=4*shot.width*Math.floor(shot.height*0.5);
      const warped=difference(unbent.subarray(0,end),current.subarray(0,end));
      unbent=undefined;
      check(warped>0.001,'no visible lensing in the upper sky '+warped);
      if(!fallback){
        await still();
        await recover();
        check(orbit,'lost singularity on restoration');
      }
    }
    if(seconds===28||seconds===48)check(skins===6,'missing limb or scarf palettes at '+seconds);
    if(seconds===58){
      check(pressed('orbit')&&!pressed('coast'),'automatic orbit selection');
      check(el('rate-label').textContent==='推力' && el('reading').textContent==='50','throttle');
    }
    if(seconds===76)check(el('rate-label').textContent==='踏频','cadence label');
    if(seconds===76)check(pressed('rock')&&difference(rock,current)===0,'loop differs from opening');
    if(seconds===43)check(pressed('coast')&&!pressed('brass'),'automatic coast selection');
    if(seconds===28)check(pressed('brass')&&!pressed('ink'),'automatic brass selection');
      if (seconds === 14) {
      check(pressed('ink') && !pressed('rock') && !pressed('brass'), 'automatic ink selection');
      inkStart = current;
    }
    if(!fallback)await compare(name);
    previous=current;
  }
  await redraw('orbit');
  check(pressed('orbit')&&difference(rock,pixels())>0.01,'orbit shortcut');
  await redraw('restart');
  check(difference(rock,pixels())===0, 'restart does not restore initial frame');
  await redraw('ink');
  await still();
  check(pressed('ink') && !pressed('rock') && !pressed('brass'), 'ink selection');
  check(difference(inkStart, pixels()) <= 0.005, 'ink shortcut differs from 14s');
  await redraw('rock');
  check(pressed('rock') && !pressed('ink') && !pressed('brass'), 'rock selection from ink');
  check(difference(rock, pixels()) === 0, 'rock shortcut did not return to 0s');
  await redraw('brass');
  await still();
  check(pressed('brass') && !pressed('rock'), 'brass selection');
  check(difference(rock, pixels()) > 0.01, 'era did not change');
  if (!fallback) await compare('brass');
  const brass = pixels();
  await redraw('step');
  await still();
  check(difference(brass, pixels()) > 0.0001, 'no single step');
  if (!fallback) {
    await compare('step');
    await recover();
    check(skins===6,'lost skin palettes after recovery');
    await redraw('coast');
    await still();
    check(ocean,'missing sea at chapter start');
    const sea=pixels();
    const coastFrame=frames;
    for(let i=0;i<12;i++)el('step').click();
    await until(()=>frames>coastFrame,'ocean animation');
    const changed=pixels();
    let motion=0;
    for(let row=0;row<16;row++){
      const start=4*(Math.floor(shot.height*0.55)+row)*shot.width;
      const end=start+4*Math.floor(shot.width*0.16);
      motion+=difference(sea.subarray(start,end),changed.subarray(start,end));
    }
    check(motion/16>0.02,'static sea '+motion/16);
    await recover();
    check(ocean,'lost sea after recovery');
  }
  await redraw('rock');
  check(pressed('rock') && !pressed('brass'), 'rock selection');
  if (!fallback) await compare('after-recovery');
  el('rpm').value = 96;
  for(let i=0;i<30;i++) el('step').click();
  await until(() => el('reading').textContent === '96', 'cadence');
  await still();
  if (!fallback) await compare('accelerated');
  el('slow').click();
  check(pressed('slow'), 'slow control');
  const before = frames;
  const stopped = pixels();
  el('play').click();
  await until(() => frames >= before + 6, 'play');
  check(difference(stopped, pixels()) > 0.0001, 'no motion');
  el('play').click();
  await still();
  el('slow').click();
  check(!pressed('slow'), 'normal speed');
  check(el('backend').textContent === label, 'backend error ' + el('backend').title);
  if (!gpu && !fallback) location.replace('?backend=webgpu&paused=1');
  else if (gpu) {
    sessionStorage.setItem('worst', (100 * worst).toFixed(4));
    location.replace('?backend=webgpu&paused=1&fallback=1');
  } else {
    await send('pass', 'pelican ride / WebGL2, WebGPU, fallback / rock, ink, brass, coast, orbit, lensing, loop, chapter jumps, recovery, cadence, pause, step, slow, play / worst outside tolerance ' + sessionStorage.getItem('worst') + '%');
  }
}
addEventListener('DOMContentLoaded', () => run().catch(fail));
`;

await runBrowserCheck(
  new URL('../apps/examples/pelican-ride/package.json', import.meta.url),
  'index.html?backend=webgl2&paused=1',
  runner,
  90000,
  '880,590',
  { dpr: 1 },
);
