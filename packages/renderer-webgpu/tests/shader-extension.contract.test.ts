import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  SHADER_EXT_FRAGMENT_VARS,
  SHADER_EXT_REFRACTION_FRAGMENT_VARS,
  SHADER_EXT_VERTEX_VARS,
  type RenderCameraView,
  createDefaultEnvironment,
  createShaderExtension,
} from '@ure/renderer-core';
import { WebGPUBackend } from '../src';
import { EXT_FULL_MESH_FLOATS, EXT_OFFSET_FLOATS, FULL_MESH_FLOATS } from '../src/mesh-uniforms';
import {
  WGSL_EXT_FS_HEADER_MARKER,
  WGSL_EXT_FS_HOOK_MARKER,
  WGSL_EXT_LENS_FS_HOOK_MARKER,
  WGSL_EXT_UNLIT_FS_HOOK_MARKER,
  WGSL_EXT_VS_HEADER_MARKER,
  WGSL_EXT_VS_HOOK_MARKER,
  packShaderExtUniforms,
  patchWgslPbrShader,
  patchWgslShadowShader,
} from '../src/shader-ext-wgsl';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';
import { WGSL_SHADOW_DEPTH_SHADER } from '../src/wgsl-shaders';
import { createMockWebGpuDevice } from './mock-device';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 1.2, 3.5);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 16 / 9, 0.1, 100, 'zero-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 100,
  };
}

describe('WebGPU MaterialShaderExtension contract (ADR-0112)', () => {
  it('patches WGSL mesh and shadow shaders cleanly for shell-fur extrusion and alpha discard', () => {
    const shellExt = createShaderExtension({
      id: 'demo.shell-fur',
      uniforms: [0.015, 14, 0.25, 1],
      wgsl: {
        vertexHeader: 'fn shellLayer(i: f32, n: f32) -> f32 { return i / max(n, 1.0); }',
        vertexTransform:
          'let h = shellLayer(u_ext[0].z, u_ext[0].y);\nextWorldPos += extLocalNormal * (h * u_ext[0].x);',
        fragmentHeader: 'fn strandDensity(uv: vec2f) -> f32 { return fract(uv.x * 19.0); }',
        fragmentSurface:
          'if (strandDensity(extUv) < u_ext[0].z) { extAlpha = 0.0; }\nextRoughness = 0.85;',
      },
    });

    const pbr = patchWgslPbrShader(WGSL_PBR_SHADER, shellExt);
    expect(pbr).not.toContain(WGSL_EXT_VS_HEADER_MARKER);
    expect(pbr).not.toContain(WGSL_EXT_VS_HOOK_MARKER);
    expect(pbr).not.toContain(WGSL_EXT_FS_HEADER_MARKER);
    expect(pbr).not.toContain(WGSL_EXT_FS_HOOK_MARKER);
    expect(pbr).toContain('fn shellLayer(');
    expect(pbr).toContain('extOut=ExtVert(extWorldPos,extLocalNormal);');
    expect(pbr).toContain('fn strandDensity(');
    expect(pbr).toContain('if(extAlpha<u.params.w){discard;}');

    const shadow = patchWgslShadowShader(WGSL_SHADOW_DEPTH_SHADER, shellExt);
    expect(shadow).not.toContain(WGSL_EXT_VS_HEADER_MARKER);
    expect(shadow).not.toContain(WGSL_EXT_VS_HOOK_MARKER);
    expect(shadow).toContain('let extModel=model;');
    expect(shadow).toContain('fn shellLayer(');
    expect(shadow).toContain('extOut=extWorldPos;');

    expect(EXT_OFFSET_FLOATS).toBe(FULL_MESH_FLOATS);
    expect(EXT_FULL_MESH_FLOATS).toBe(FULL_MESH_FLOATS + 32);
    const dst = new Float32Array(EXT_FULL_MESH_FLOATS);
    packShaderExtUniforms(dst, EXT_OFFSET_FLOATS, shellExt);
    expect(dst[EXT_OFFSET_FLOATS]).toBeCloseTo(0.015);
    expect(dst[EXT_OFFSET_FLOATS + 1]).toBe(14);
    expect(dst[EXT_OFFSET_FLOATS + 31]).toBe(0);
  });

  it('caches shader modules per id, uploads extended uniforms, and hits prewarm with zero sync compiles', async () => {
    const { device, context } = createMockWebGpuDevice();
    const shaderLabels: string[] = [];
    const origCreateShaderModule = device.createShaderModule.bind(device);
    device.createShaderModule = (desc) => {
      if (desc.label) shaderLabels.push(desc.label);
      return origCreateShaderModule(desc);
    };
    const writtenLengths: number[] = [];
    const origWriteBuffer = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buf, offset, data, dataOffset, size) => {
      if (data instanceof Float32Array) {
        writtenLengths.push(size !== undefined ? size : data.length);
      }
      return origWriteBuffer(buf, offset, data, dataOffset, size);
    };
    let syncCalls = 0;
    const origSync = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      syncCalls++;
      return origSync(desc);
    };
    device.createRenderPipelineAsync = (desc) => Promise.resolve(origSync(desc));

    const backend = new WebGPUBackend({ device, context, presentationFormat: 'bgra8unorm' });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = true;
    env.sky.enabled = false;
    env.postProcess.enabled = false;

    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'ext.box' }));

    const swayExt = createShaderExtension({
      id: 'test.sway',
      affectsShadow: true,
      uniforms: [0.05, 0.02, -3, 0.2],
      wgsl: {
        vertexTransform: 'extWorldPos.y += u_ext[0].x * max(0.0, extWorldPos.x - u_ext[0].z);',
      },
    });
    const eyeExt = createShaderExtension({
      id: 'test.eye-glint',
      affectsShadow: false,
      wgsl: {
        fragmentSurface:
          'extEmissive += vec3f(0.5, 0.6, 0.7) * max(dot(extNormal, extViewDir), 0.0);',
      },
    });
    const matA = new Material({ id: 'branch.a', shadingModel: 'pbr', shaderExtension: swayExt });
    const matB = matA.clone(); // shares test.sway cache id with independent uniforms
    const matEye = new Material({
      id: 'eye.mat',
      shadingModel: 'pbr',
      castShadow: false,
      shaderExtension: eyeExt,
    });

    const items = [
      { mesh: box, material: matA, worldMatrix: new Matrix4(), castShadow: true },
      { mesh: box, material: matB, worldMatrix: new Matrix4(), castShadow: true },
      { mesh: box, material: matEye, worldMatrix: new Matrix4(), castShadow: false },
    ];
    const pre = await renderer.prewarm({ items, includeShadows: true });
    expect(pre.cancelled).toBe(false);
    expect(pre.failedPipelines).toBe(0);
    expect(syncCalls).toBe(0);

    // Exactly one mesh module per id and one shadow module only for affectsShadow:true.
    expect(shaderLabels.filter((l) => l === 'ure.wgsl.pbr.ext:test.sway')).toHaveLength(1);
    expect(shaderLabels.filter((l) => l === 'ure.wgsl.shadow.ext:test.sway')).toHaveLength(1);
    expect(shaderLabels.filter((l) => l === 'ure.wgsl.pbr.ext:test.eye-glint')).toHaveLength(1);
    expect(shaderLabels.filter((l) => l === 'ure.wgsl.shadow.ext:test.eye-glint')).toHaveLength(0);

    // Mutating uniforms must not trigger recompilation or sync pipeline creation.
    swayExt.uniforms[0] = 0.25;
    if (matB.shaderExtension) matB.shaderExtension.uniforms[0] = -0.15;
    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(makeCamera(), vp, items);
    expect(syncCalls).toBe(0);
    expect(shaderLabels.filter((l) => l === 'ure.wgsl.pbr.ext:test.sway')).toHaveLength(1);
    expect(writtenLengths).toContain(EXT_FULL_MESH_FLOATS);

    renderer.dispose();
    backend.dispose();
  });

  it('exposes every canonical vertex/fragment hook variable and u_ext binding (ADR-0143)', () => {
    const probe = createShaderExtension({
      id: 'gpu.parity-probe',
      wgsl: { vertexTransform: '/*__VS__*/', fragmentSurface: '/*__FS__*/' },
    });
    const pbr = patchWgslPbrShader(WGSL_PBR_SHADER, probe);
    const shadow = patchWgslShadowShader(WGSL_SHADOW_DEPTH_SHADER, probe);
    for (const v of SHADER_EXT_VERTEX_VARS) {
      expect(pbr, `WebGPU pbr vertex missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
      expect(shadow, `WebGPU shadow vertex missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
    }
    for (const v of SHADER_EXT_FRAGMENT_VARS) {
      expect(pbr, `WebGPU pbr/unlit fragment missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
    }
    expect(pbr).toContain('let u_ext=u.ext;');
    expect(shadow).toContain('let u_ext=shadowU.ext;');
  });

  it('patches WGSL lens shader with optical refraction hook variables and prewarms with zero sync compiles (ADR-0149)', async () => {
    const lensExt = createShaderExtension({
      id: 'test.lens-raymarch',
      affectsShadow: false,
      uniforms: [0.3, 0.5, 0.7, 1.0],
      wgsl: {
        fragmentHeader: 'fn lensBias(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }',
        fragmentSurface:
          'extTransmission = lensBias(u_ext[0].x + extScreenUv.x * 0.1);\nextThickness = 0.4 + extFragDepth * 0.0 + extSceneDepth * 0.0;\nextEmissive += vec3f(0.1, 0.2, 0.4);',
      },
    });
    const patched = patchWgslPbrShader(WGSL_PBR_SHADER, lensExt, true);
    expect(patched).not.toContain(WGSL_EXT_LENS_FS_HOOK_MARKER);
    expect(patched).not.toContain(WGSL_EXT_FS_HOOK_MARKER);
    expect(patched).not.toContain(WGSL_EXT_UNLIT_FS_HOOK_MARKER);
    expect(patched).toContain('fn lensBias(');
    // Lens-only extension snippet must NOT be injected into PBR/unlit surface() hook!
    expect(patched.match(/extTransmission = lensBias/g)).toHaveLength(1);
    for (const v of SHADER_EXT_REFRACTION_FRAGMENT_VARS) {
      expect(patched, `WebGPU lens missing ${v}`).toMatch(new RegExp(`\\b${v}\\b`));
    }
    const pbrOnly = patchWgslPbrShader(WGSL_PBR_SHADER, lensExt, false);
    expect(pbrOnly).not.toContain(WGSL_EXT_LENS_FS_HOOK_MARKER);
    expect(pbrOnly).not.toContain('let extFragDepth=fragLinear;');
    expect(pbrOnly.match(/extTransmission = lensBias/g)).toHaveLength(2); // PBR + unlit only, never shade_lens

    const { device, context } = createMockWebGpuDevice();
    let syncCalls = 0;
    const origSync = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      syncCalls++;
      return origSync(desc);
    };
    device.createRenderPipelineAsync = (desc) => Promise.resolve(origSync(desc));
    const backend = new WebGPUBackend({ device, context, presentationFormat: 'bgra8unorm' });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    env.refraction.enabled = true;
    env.refraction.quality = 'full';
    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'ext.lens.box' }));
    const mat = new Material({
      id: 'ext.lens.mat',
      shadingModel: 'pbr',
      transmission: 0.72,
      refractionDepthPrePass: false,
      cullMode: 'front',
      depthTest: false,
      depthWrite: false,
      castShadow: false,
      shaderExtension: lensExt,
    });
    const items = [{ mesh: box, material: mat, worldMatrix: new Matrix4(), castShadow: false }];
    const pre = await renderer.prewarm({ items, includeShadows: false });
    expect(pre.failedPipelines).toBe(0);
    expect(syncCalls).toBe(0);
    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(makeCamera(), vp, items);
    expect(syncCalls).toBe(0);
    renderer.dispose();
    backend.dispose();
  });
});
