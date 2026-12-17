import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';
import { FORBIDDEN_DOMAIN_MODULES, measureP6Bundles } from './p6-bundle-measure.mjs';

const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

export function checkP6Report(report) {
  assert.equal(report.schemaVersion, 1);

  // 1. Bundle size & module isolation checks
  const b = report.bundles?.entries;
  assert.ok(b, 'Missing bundle measurements');
  for (const key of [
    'threeR180Cube',
    'sevenFullWebgl2Cube',
    'sevenCoreWebgl2Cube',
    'sevenFullWebgpuCube',
    'sevenCoreWebgpuCube',
  ]) {
    assert.ok(b[key] && b[key].rawBytes > 0 && b[key].gzipBytes > 0, `Invalid bundle entry ${key}`);
  }
  // Core paths must be dramatically smaller than Full AND smaller than Three.js r180
  assert.ok(
    b.sevenCoreWebgl2Cube.gzipBytes < b.sevenFullWebgl2Cube.gzipBytes * 0.3,
    `Core WebGL2 gzip not < 30% of Full (${b.sevenCoreWebgl2Cube.gzipBytes} vs ${b.sevenFullWebgl2Cube.gzipBytes})`,
  );
  assert.ok(
    b.sevenCoreWebgpuCube.gzipBytes < b.sevenFullWebgpuCube.gzipBytes * 0.35,
    `Core WebGPU gzip not < 35% of Full (${b.sevenCoreWebgpuCube.gzipBytes} vs ${b.sevenFullWebgpuCube.gzipBytes})`,
  );
  assert.ok(
    b.sevenCoreWebgl2Cube.gzipBytes < b.threeR180Cube.gzipBytes * 0.3,
    `Core WebGL2 gzip expected well below Three.js r180 (${b.sevenCoreWebgl2Cube.gzipBytes} vs ${b.threeR180Cube.gzipBytes})`,
  );
  // Zero unrelated optional domain modules leaked in Core bundles
  for (const coreKey of ['sevenCoreWebgl2Cube', 'sevenCoreWebgpuCube']) {
    const leaked = (b[coreKey].leakedKeywords ?? []).filter((kw) =>
      FORBIDDEN_DOMAIN_MODULES.includes(kw),
    );
    assert.deepEqual(
      leaked,
      [],
      `Core bundle ${coreKey} leaked unrelated modules: ${leaked.join(', ')}`,
    );
  }

  // 2. Real hardware & zero WebGPU validation errors
  const hw = report.hardware;
  assert.ok(hw, 'Missing hardware results');
  for (const key of ['webgl2', 'webgpu']) {
    const dev = hw.devices?.[key];
    assert.ok(dev && !SOFTWARE_RE.test(dev), `Software/missing device for ${key}: ${dev}`);
  }
  for (const [k, errs] of Object.entries(hw.validationErrors ?? {})) {
    assert.deepEqual(errs, [], `WebGPU validation errors in ${k}: ${errs.join('; ')}`);
  }

  // 3. Peak GPU resource reduction (programs/modules)
  assert.equal(
    hw.cube.coreWebgl2.compiledPrograms,
    1,
    'Minimal PBR cube should compile 1 WebGL2 program',
  );
  assert.equal(
    hw.cube.coreWebgl2.activeRenderTargets,
    0,
    'Minimal PBR cube should allocate 0 offscreen targets',
  );
  assert.equal(
    hw.cube.coreWebgpu.compiledPrograms,
    1,
    'Minimal PBR cube should compile 1 WGSL module',
  );
  assert.equal(
    hw.cube.coreWebgpu.activeRenderTargets,
    0,
    'Minimal PBR cube should allocate 0 offscreen targets',
  );
  assert.equal(
    hw.radio.coreWebgl2Programs,
    3,
    'FM Radio should compile 3 WebGL2 programs (pbr+shadow+post)',
  );
  assert.equal(
    hw.radio.coreWebgpuPrograms,
    3,
    'FM Radio should compile 3 WGSL modules (pbr+shadow+post)',
  );

  // 4. Pixel parity checks: Core matches Full and dual-backend parity holds
  for (const [name, diff] of [
    ['cube.coreGl2VsFullGl2', hw.cube.parity.coreGl2VsFullGl2],
    ['cube.coreGpuVsFullGpu', hw.cube.parity.coreGpuVsFullGpu],
    ['cube.coreGpuVsCoreGl2', hw.cube.parity.coreGpuVsCoreGl2],
    ['radio.coreGl2VsFullGl2', hw.radio.parity.coreGl2VsFullGl2],
    ['radio.coreGpuVsCoreGl2', hw.radio.parity.coreGpuVsCoreGl2],
  ]) {
    assert.ok(diff && diff.activePixels > 1000, `Empty render in ${name}`);
    assert.ok(
      diff.exceed10Pct <= 0.5,
      `Parity exceeded 0.5% in ${name}: exceed10Pct=${diff.exceed10Pct} (maxDiff=${diff.maxDiff})`,
    );
  }
  assert.equal(
    hw.cube.parity.coreGl2VsFullGl2.maxDiff,
    0,
    `Core WebGL2 cube diverged from Full WebGL2: maxDiff=${hw.cube.parity.coreGl2VsFullGl2.maxDiff}`,
  );
  assert.equal(
    hw.radio.parity.coreGl2VsFullGl2.maxDiff,
    0,
    `Core WebGL2 FM Radio diverged from Full WebGL2: maxDiff=${hw.radio.parity.coreGl2VsFullGl2.maxDiff}`,
  );
}

export function printP6Summary(report) {
  const b = report.bundles.entries;
  const hw = report.hardware;
  console.log('P6 Lightweight Seven Graphics Summary');
  console.log('  Bundles (raw / gzip-9):');
  console.log(
    `    Three.js r180 Cube : ${b.threeR180Cube.rawBytes} B / ${b.threeR180Cube.gzipBytes} B`,
  );
  console.log(
    `    Full WebGL2 Cube   : ${b.sevenFullWebgl2Cube.rawBytes} B / ${b.sevenFullWebgl2Cube.gzipBytes} B`,
  );
  console.log(
    `    Core WebGL2 Cube   : ${b.sevenCoreWebgl2Cube.rawBytes} B / ${b.sevenCoreWebgl2Cube.gzipBytes} B`,
  );
  console.log(
    `    Full WebGPU Cube   : ${b.sevenFullWebgpuCube.rawBytes} B / ${b.sevenFullWebgpuCube.gzipBytes} B`,
  );
  console.log(
    `    Core WebGPU Cube   : ${b.sevenCoreWebgpuCube.rawBytes} B / ${b.sevenCoreWebgpuCube.gzipBytes} B`,
  );
  console.log('  Hardware:', hw.devices);
  console.log(
    `  Cold start (Cube)    : GL2 Full=${hw.cube.fullWebgl2.coldStartMs.toFixed(1)}ms (38 progs) -> Core=${hw.cube.coreWebgl2.coldStartMs.toFixed(1)}ms (${hw.cube.coreWebgl2.compiledPrograms} prog)`,
  );
  console.log(
    `  Cold start (Cube)    : GPU Full=${hw.cube.fullWebgpu.coldStartMs.toFixed(1)}ms -> Core=${hw.cube.coreWebgpu.coldStartMs.toFixed(1)}ms (${hw.cube.coreWebgpu.compiledPrograms} mod)`,
  );
  console.log(
    `  Hot frame median/p95 : GL2 Full=${hw.cube.fullWebgl2.hotFrame.medianMs.toFixed(2)}/${hw.cube.fullWebgl2.hotFrame.p95Ms.toFixed(2)}ms | Core=${hw.cube.coreWebgl2.hotFrame.medianMs.toFixed(2)}/${hw.cube.coreWebgl2.hotFrame.p95Ms.toFixed(2)}ms`,
  );
  console.log(
    `  Hot frame median/p95 : GPU Full=${hw.cube.fullWebgpu.hotFrame.medianMs.toFixed(2)}/${hw.cube.fullWebgpu.hotFrame.p95Ms.toFixed(2)}ms | Core=${hw.cube.coreWebgpu.hotFrame.medianMs.toFixed(2)}/${hw.cube.coreWebgpu.hotFrame.p95Ms.toFixed(2)}ms`,
  );
  console.log(
    `  Parity (Cube)        : CoreGL2 vs FullGL2=${hw.cube.parity.coreGl2VsFullGl2.maxDiff}/255 | CoreGPU vs FullGPU=${hw.cube.parity.coreGpuVsFullGpu.maxDiff}/255 | CoreGPU vs CoreGL2=${hw.cube.parity.coreGpuVsCoreGl2.maxDiff}/255`,
  );
  console.log(
    `  Parity (FM Radio)    : CoreGL2 vs FullGL2=${hw.radio.parity.coreGl2VsFullGl2.maxDiff}/255 | CoreGPU vs CoreGL2=${hw.radio.parity.coreGpuVsCoreGl2.maxDiff}/255 (exceed10=${hw.radio.parity.coreGpuVsCoreGl2.exceed10Pct.toFixed(4)}%)`,
  );
}

const isCli = process.argv[1]?.endsWith('test-p6-lightweight.mjs');
if (isCli) {
  const replayIdx = process.argv.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = process.argv[replayIdx + 1];
    if (!file) throw new Error('Expected path after --replay');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP6Report(report);
    printP6Summary(report);
  } else {
    const saveIdx = process.argv.indexOf('--save');
    const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
    const bundles = measureP6Bundles();
    await runBrowserCheck(
      new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
      'tests/p6-lightweight.html',
      '',
      120000,
      '1280,800',
      {
        onResult(data) {
          const hardware = JSON.parse(data);
          const report = { schemaVersion: 1, bundles, hardware };
          mkdirSync('dist/graphics', { recursive: true });
          const dir = mkdtempSync('dist/graphics/P6-lightweight-');
          writeFileSync(`${dir}/report.json`, JSON.stringify(report, null, 2) + '\n');
          if (savePath) writeFileSync(savePath, JSON.stringify(report, null, 2) + '\n');
          console.log('Saved P6 capture:', dir);
          checkP6Report(report);
          printP6Summary(report);
        },
      },
    );
  }
}
