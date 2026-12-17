import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';

const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

export function checkP7Report(report) {
  assert.equal(report.schemaVersion, 1);

  // 1. Real hardware & zero WebGPU validation errors
  for (const key of ['webgl2', 'webgpu']) {
    const dev = report.devices?.[key];
    assert.ok(dev && !SOFTWARE_RE.test(dev), `Software/missing device for ${key}: ${dev}`);
  }
  for (const [k, errs] of Object.entries(report.validationErrors ?? {})) {
    assert.deepEqual(errs, [], `WebGPU validation errors in ${k}: ${errs.join('; ')}`);
  }

  // 2. HDR pipeline round-trip sanity
  assert.ok(report.hdrPipeline?.studioHdrBytes > 1000, 'Expected encoded .hdr payload');
  assert.equal(report.hdrPipeline.cubemapMips, 5);
  assert.equal(report.hdrPipeline.brdfLutSize, 64);

  // 3. White furnace IBL energy conservation (G010 / Fdez-Agüera 2019)
  const wf = report.whiteFurnace;
  assert.ok(wf && wf['r0.04'] && wf['r0.5'] && wf['r1'], 'Missing white furnace results');
  // Single-scatter must show expected energy loss at r=1 (~78/255 = 0.31)
  assert.ok(
    wf['r1'].singleLuma <= 115,
    `Expected single-scatter energy loss at r=1 (<= 115), got ${wf['r1'].singleLuma}`,
  );
  // Multi-scatter must recover ~1.0 (>= 248/255) across all roughnesses on BOTH backends
  for (const key of ['r0.04', 'r0.5', 'r1']) {
    const row = wf[key];
    assert.ok(
      row.multiLuma >= 248,
      `WebGL2 multi-scatter white furnace ${key} dropped below 248/255: ${row.multiLuma}`,
    );
    assert.ok(
      row.gpuMultiLuma >= 248,
      `WebGPU multi-scatter white furnace ${key} dropped below 248/255: ${row.gpuMultiLuma}`,
    );
    assert.ok(
      row.coreParityMaxDiff <= 2,
      `Core white furnace ${key} parity exceeded 2/255: ${row.coreParityMaxDiff}`,
    );
    assert.ok(
      row.fullParityMaxDiff <= 2,
      `Full white furnace ${key} parity exceeded 2/255: ${row.fullParityMaxDiff}`,
    );
  }

  // 4. Material spheres, 69,872-tri FM Radio, and Coastal scene parity
  assert.ok(
    report.materialSpheres.rotationDiffMax >= 25,
    `Environment rotation had negligible visual effect: ${report.materialSpheres.rotationDiffMax}`,
  );
  assert.ok(
    report.materialSpheres.hdrVsAnalyticDiffMax >= 25,
    `HDR IBL vs analytic fallback had negligible difference: ${report.materialSpheres.hdrVsAnalyticDiffMax}`,
  );
  assert.equal(report.fmRadio.triangles, 69872);

  for (const [label, diff] of [
    ['materialSpheres.coreGpuVsCoreGl2', report.materialSpheres.coreGpuVsCoreGl2],
    ['materialSpheres.fullGpuVsFullGl2', report.materialSpheres.fullGpuVsFullGl2],
    ['materialSpheres.coreGl2VsFullGl2', report.materialSpheres.coreGl2VsFullGl2],
    ['fmRadio.coreGpuVsCoreGl2', report.fmRadio.coreGpuVsCoreGl2],
    ['fmRadio.fullGpuVsFullGl2', report.fmRadio.fullGpuVsFullGl2],
    ['fmRadio.coreGl2VsFullGl2', report.fmRadio.coreGl2VsFullGl2],
    ['coastal.coreGpuVsCoreGl2', report.coastal.coreGpuVsCoreGl2],
    ['coastal.fullGpuVsFullGl2', report.coastal.fullGpuVsFullGl2],
    ['coastal.coreGl2VsFullGl2', report.coastal.coreGl2VsFullGl2],
  ]) {
    assert.ok(diff && diff.activePixels > 1000, `Empty render in ${label}`);
    assert.ok(
      diff.exceed10Pct <= 0.5,
      `Parity exceeded 0.5% in ${label}: exceed10Pct=${diff.exceed10Pct} (maxDiff=${diff.maxDiff})`,
    );
  }
}

export function printP7Summary(report) {
  console.log('P7 HDR Cubemap IBL & Multi-Scatter Summary');
  console.log(`  Devices : WebGL2=${report.devices.webgl2} | WebGPU=${report.devices.webgpu}`);
  console.log(
    `  HDR Bake: ${report.hdrPipeline.studioHdrBytes} B .hdr -> ${report.hdrPipeline.cubemapSize}x6x${report.hdrPipeline.cubemapMips} cubemap + ${report.hdrPipeline.brdfLutSize}px BRDF LUT (${report.hdrPipeline.bakeTimeMs} ms)`,
  );
  console.log('  White Furnace (center luma / 255):');
  for (const k of ['r0.04', 'r0.5', 'r1']) {
    const r = report.whiteFurnace[k];
    console.log(
      `    ${k.padEnd(5)} : single=${r.singleLuma}, multiGl2=${r.multiLuma}, multiGpu=${r.gpuMultiLuma}, coreMaxDiff=${r.coreParityMaxDiff}, fullMaxDiff=${r.fullParityMaxDiff}`,
    );
  }
  console.log(
    `  Spheres : Core GPU vs GL2 maxDiff=${report.materialSpheres.coreGpuVsCoreGl2.maxDiff} (${report.materialSpheres.coreGpuVsCoreGl2.exceed10Pct.toFixed(3)}% >10), Full GPU vs GL2 maxDiff=${report.materialSpheres.fullGpuVsFullGl2.maxDiff}, rotDiff=${report.materialSpheres.rotationDiffMax}`,
  );
  console.log(
    `  FM Radio: ${report.fmRadio.triangles} tris | Core GPU vs GL2 maxDiff=${report.fmRadio.coreGpuVsCoreGl2.maxDiff} (${report.fmRadio.coreGpuVsCoreGl2.exceed10Pct.toFixed(3)}% >10), Full GPU vs GL2 maxDiff=${report.fmRadio.fullGpuVsFullGl2.maxDiff}`,
  );
  console.log(
    `  Coastal : Core GPU vs GL2 maxDiff=${report.coastal.coreGpuVsCoreGl2.maxDiff} (${report.coastal.coreGpuVsCoreGl2.exceed10Pct.toFixed(3)}% >10), Full GPU vs GL2 maxDiff=${report.coastal.fullGpuVsFullGl2.maxDiff}`,
  );
}

const isCli = process.argv[1]?.endsWith('test-p7-hdr-ibl.mjs');
if (isCli) {
  const replayIdx = process.argv.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = process.argv[replayIdx + 1];
    if (!file) throw new Error('Expected path after --replay');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP7Report(report);
    printP7Summary(report);
  } else {
    const saveIdx = process.argv.indexOf('--save');
    const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
    await runBrowserCheck(
      new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
      'tests/p7-hdr-ibl.html',
      '',
      120000,
      '1280,800',
      {
        onResult(data) {
          const report = JSON.parse(data);
          mkdirSync('dist/graphics', { recursive: true });
          const dir = mkdtempSync('dist/graphics/P7-hdr-ibl-');
          writeFileSync(`${dir}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
          if (savePath) writeFileSync(savePath, `${JSON.stringify(report, null, 2)}\n`);
          console.log('Saved P7 capture:', dir);
          checkP7Report(report);
          printP7Summary(report);
        },
      },
    );
  }
}
