import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP11LiveReport, checkP11Report } from './test-p11-graphics-sdk.mjs';

test('archived NVIDIA RTX 4080 P11 standalone JS SDK evidence replays cleanly', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P11-graphics-sdk-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP11Report(report);

  // Counterexample 1: bloated bundle exceeding budget must fail.
  const bloated = globalThis.structuredClone(report);
  bloated.bundles.dual.gzipBytes = 60000;
  assert.throws(() => checkP11Report(bloated), /Dual bundle too large/);

  // Counterexample 2: plain-JS dual-backend drift must fail.
  const drifted = globalThis.structuredClone(report);
  drifted.hardware.parity.webgpuVsWebgl2.maxDiff = 15;
  assert.throws(() => checkP11Report(drifted), /maxDiff too high/);
});

test('standalone ES2022 single-file bundle imports and validates cleanly in plain Node JS', async (t) => {
  const bundleUrl = new URL('../../dist/graphics-sdk/seven-graphics.min.js', import.meta.url);
  if (!existsSync(bundleUrl)) {
    t.skip('dist/graphics-sdk/seven-graphics.min.js not built yet (run pnpm build:graphics-sdk)');
    return;
  }
  const sdk = await import(bundleUrl.href);
  assert.equal(typeof sdk.createGraphics, 'function');
  assert.equal(typeof sdk.createMaterial, 'function');
  assert.equal(typeof sdk.createCamera, 'function');
  assert.equal(typeof sdk.createBox, 'function');

  const mat = sdk.createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 });
  assert.equal(mat.metallic, 0.85);
  assert.equal(mat.roughness, 0.22);

  assert.throws(() => sdk.createMaterial({ roughness: 2 }), /<= 1/);
  await assert.rejects(() => sdk.createGraphics({}), /requires an HTMLCanvasElement/);
});

test('P11 v2 live validator distinguishes hardware vs software SwiftShader honestly', () => {
  const hwReport = {
    schemaVersion: 2,
    timestamp: '2026-12-30T00:00:00.000Z',
    bundles: {
      dual: { fileName: 'seven-graphics.min.js', rawBytes: 313508, gzipBytes: 80963 },
      webgl2: { fileName: 'seven-graphics-webgl2.min.js', rawBytes: 164945, gzipBytes: 41852 },
      webgpu: { fileName: 'seven-graphics-webgpu.min.js', rawBytes: 176827, gzipBytes: 45543 },
    },
    hardware: {
      executionEnvironment: 'hardware',
      hardwareGpuVerified: true,
      autoBackend: 'webgpu',
      autoFallbackUsed: false,
      webgpuUnavailableReason: null,
      devices: { webgl2: 'ANGLE (NVIDIA, RTX 4080)', webgpu: 'NVIDIA GeForce RTX 4080' },
      drawCalls: { auto: 2, webgpu: 2, webgl2: 2 },
      uniqueColors: { auto: 240, webgpu: 240, webgl2: 240 },
      validationErrors: { auto: [], webgpu: [] },
      consoleErrors: [],
      parity: {
        webgpuVsWebgl2: { activePixels: 65536, maxDiff: 7, mae: 0.01, exceed10Pct: 0 },
        autoVsWebgpu: { activePixels: 65536, maxDiff: 0, mae: 0, exceed10Pct: 0 },
      },
    },
  };
  checkP11LiveReport(hwReport, { allowSoftware: false });

  // Hardware mode must reject SwiftShader software devices.
  const spoofedHw = globalThis.structuredClone(hwReport);
  spoofedHw.hardware.devices.webgpu = 'google swiftshader';
  assert.throws(() => checkP11LiveReport(spoofedHw, { allowSoftware: false }), /Software\/missing/);

  // Software mode must pass with hardwareGpuVerified === false and reject true.
  const swReport = globalThis.structuredClone(hwReport);
  swReport.hardware.executionEnvironment = 'software-swiftshader';
  swReport.hardware.hardwareGpuVerified = false;
  swReport.hardware.devices = {
    webgl2: 'ANGLE (Google, SwiftShader driver)',
    webgpu: 'google swiftshader',
  };
  checkP11LiveReport(swReport, { allowSoftware: true, requireWebGpu: true });

  const spoofedSw = globalThis.structuredClone(swReport);
  spoofedSw.hardware.hardwareGpuVerified = true;
  assert.throws(() => checkP11LiveReport(spoofedSw, { allowSoftware: true }), /false/);

  // Software mode accepts explicit clean WebGL2 fallback when requireWebGpu is false.
  const fbReport = globalThis.structuredClone(swReport);
  fbReport.hardware.autoBackend = 'webgl2';
  fbReport.hardware.autoFallbackUsed = true;
  fbReport.hardware.webgpuUnavailableReason = '没有可用的 WebGPU 适配器';
  fbReport.hardware.devices.webgpu = null;
  fbReport.hardware.drawCalls.webgpu = null;
  fbReport.hardware.uniqueColors.webgpu = null;
  fbReport.hardware.parity = {
    autoVsWebgl2: { activePixels: 65536, maxDiff: 0, mae: 0, exceed10Pct: 0 },
  };
  checkP11LiveReport(fbReport, { allowSoftware: true, requireWebGpu: false });
  assert.throws(() => checkP11LiveReport(fbReport, { allowSoftware: true, requireWebGpu: true }));
});
