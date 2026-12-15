import { URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const app = new URL('../apps/the-seven-world/package.json', import.meta.url);
for (const compact of [false, true]) {
  const seconds = compact ? 10 : 120;
  const dpr = compact ? 2 : 1;
  for (const backend of ['webgl2', 'webgpu']) {
    const runner = `
 import {measure} from '/tests/device-probe.ts';
 function send(status,data){fetch('/__result/'+status,{method:'POST',body:JSON.stringify(data)})}
 measure(${seconds}).then(report=>{
 const vp=report.viewport;
 const ok=report.backend===report.requested && report.label==='${backend === 'webgpu' ? 'WebGPU' : 'WebGL2'}'
 && !report.emptyFrames&&!report.errors.length&&report.intervalsMs.count>0&&vp.dpr===${dpr}
 && vp.orientation==='${compact ? 'portrait' : 'landscape'}'
 && report.quality==='${compact ? 'balanced' : 'quality'}';
 send(ok?'pass':'fail',report);
 },error=>send('fail',String(error)));
 `;
    await runBrowserCheck(
      app,
      'index.html?backend=' + backend + '&gpuTiming=1',
      runner,
      (seconds + 45) * 1000,
      compact ? '560,900' : '1440,900',
      { dpr, lowPower: compact },
    );
  }
}
