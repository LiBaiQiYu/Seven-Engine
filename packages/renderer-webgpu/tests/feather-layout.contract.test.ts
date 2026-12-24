import { describe, expect, it } from 'vitest';
import type { GpuPrimitiveDesc, GpuVertexAttribute } from '@ure/renderer-core';
import type { GpuDeviceLike } from '../src/gpu-types';
import { buildMeshBindGroupEntries, createFallbackCubemap } from '../src/mesh-cubemap';
import { meshLayout } from '../src/mesh-pipeline';
import { createFallbackTexture3D } from '../src/texture3d';
import { WGSL_FEATHER_FRAGMENT } from '../src/wgsl-feather-fragment';
import { WGSL_FEATHER_VERTEX } from '../src/wgsl-feather-vertex';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';

const FLOATS = 40;

function attr(
  location: number,
  components: 1 | 2 | 3 | 4,
  offsetFloats: number,
): GpuVertexAttribute {
  return {
    location,
    components,
    type: 'float32',
    normalized: false,
    strideBytes: FLOATS * 4,
    offsetBytes: offsetFloats * 4,
  };
}

function featherPrimitive(): GpuPrimitiveDesc {
  return {
    topology: 'triangles',
    vertexData: new Float32Array(FLOATS * 4),
    vertexCount: 4,
    triangleCount: 2,
    strideBytes: FLOATS * 4,
    attributes: [
      attr(0, 3, 0),
      attr(1, 3, 3),
      attr(2, 2, 6),
      attr(7, 4, 8),
      attr(8, 4, 12),
      attr(9, 4, 16),
      attr(10, 4, 20),
      attr(11, 4, 24),
      attr(13, 4, 28),
      attr(14, 4, 32),
      attr(15, 4, 36),
    ],
  };
}

describe('WebGPU feather vertex layouts (ADR-0107)', () => {
  it('builds standalone static/skinned feather variants with custom locations 7..15', () => {
    const layout = meshLayout(featherPrimitive());
    expect(layout).not.toBeNull();
    if (!layout) return;
    const featherAttrs = layout.feather.buffers[0]?.attributes.map((a) => a.shaderLocation) ?? [];
    expect(featherAttrs).toEqual([0, 1, 2, 7, 8, 9, 10, 11, 13, 14, 15]);
    expect(layout.feather.feather).toBe(true);
    expect(layout.feather.entry).toBe('vs_feather');
    expect(layout.feather.shadow).toBe('vs_feather_shadow');
    expect(layout.featherSkinned.entry).toBe('vs_feather_skinned');
    expect(layout.featherSkinned.shadow).toBe('vs_feather_shadow_skinned');
    expect(layout.featherSkinned.feather).toBe(true);
    // Skinned variant keeps the skin stream as vertex buffer 1 and defaults afterward.
    expect(layout.featherSkinned.buffers[1]?.attributes.map((a) => a.shaderLocation)).toEqual([
      5, 6,
    ]);
    // Custom locations must not collide with instance slots in the same variant.
    const instanceSlots =
      layout.instanced.buffers[1]?.attributes.map((a) => a.shaderLocation) ?? [];
    expect(instanceSlots).toEqual([7, 8, 9, 10, 11]);
    expect(layout.instanced.entry).toBe('vs_instanced');
  });

  it('supplies zero-stride defaults for absent custom attributes and keeps base layouts stable', () => {
    const partial = featherPrimitive();
    const layout = meshLayout({
      ...partial,
      attributes: partial.attributes.filter(
        (a) => a.location === 0 || a.location === 1 || a.location === 2 || a.location === 7,
      ),
    });
    expect(layout).not.toBeNull();
    if (!layout) return;
    expect(layout.feather.buffers[0]?.attributes.map((a) => a.shaderLocation)).toEqual([
      0, 1, 2, 7,
    ]);
    const fallback = layout.feather.buffers[1]?.attributes.map((a) => a.shaderLocation) ?? [];
    expect(fallback).toEqual([8, 9, 10, 11, 13, 14, 15]);
    expect(layout.needsDefaults).toBe(true);
    // A plain primitive without any custom stream keeps legacy static/skinned paths and no default buffer.
    const plain = meshLayout({
      ...partial,
      attributes: partial.attributes.filter((a) => a.location < 3),
    });
    expect(plain?.static.entry).toBe('vs_main');
    expect(plain?.skinned.entry).toBe('vs_skinned');
    expect(plain?.needsDefaults).toBe(false);
    expect(plain?.feather.buffers.map((b) => b.attributes.map((a) => a.shaderLocation))).toEqual([
      [0, 1, 2],
    ]);
  });

  it('matches GLSL feather channel/select semantics for contour feathers vs scales', () => {
    // Vertex palette matrix [1] is strictly for crown feathers (channel in (1.5, 2.5)), not contour (0).
    expect(WGSL_FEATHER_VERTEX).toContain('else if (channel > 1.5 && channel < 2.5)');
    // Fragment select(falseVal, trueVal, cond) order must match GLSL ternaries.
    expect(WGSL_FEATHER_FRAGMENT).toContain(
      'select(au * 0.85, length(vec2f(uu, (vv - 0.5) * 2.0)), vv > 0.5)',
    );
    expect(WGSL_FEATHER_FRAGMENT).toContain('select(mix(0.74, 0.96, plush), 0.42, scale)');
    expect(WGSL_FEATHER_FRAGMENT).toContain('select(mix(0.62, 0.45, loose), 0.7, scale)');
    expect(WGSL_FEATHER_FRAGMENT).toContain('select(bare * streak, scaleIriMask, scale)');
    expect(WGSL_FEATHER_FRAGMENT).toContain(
      'mix(0.55 * fract(rnd * 5.31) + 0.45 * fract(h2 * 3.7 + h), 0.5, lod * 0.6),\n    0.5,\n    flight || scale,',
    );
  });

  it('unifies fuzz lighting with structural colour, avoids double PI division on SH, and includes extra directional glints', () => {
    // Fuzz must share the full structural colour / glint path instead of returning early with base.rgb flash.
    expect(WGSL_FEATHER_FRAGMENT).not.toContain('let flashF =');
    expect(WGSL_FEATHER_FRAGMENT).not.toContain('let direct = shade(');
    // SH irradiance from ibl-bake is already pre-divided by PI.
    expect(WGSL_FEATHER_FRAGMENT).toContain(
      'let ambientRadiance = select(\n    ambientIrr / 3.14159265,\n    ambientIrr,\n    lights.iblParams.x > 0.5 && lights.irradianceSh[0].w > 0.5,\n  );',
    );
    // Extra directional fill/rim lights contribute directional iridescent glints.
    expect(WGSL_FEATHER_FRAGMENT).toContain('lights.extraDirMeta.x');
    expect(WGSL_FEATHER_FRAGMENT).toContain('lights.extraDirDirs[di]');
    expect(WGSL_FEATHER_FRAGMENT).toContain('lights.extraDirColors[di]');
  });

  it('matches feather group-0 bind group entries to WGSL auto-layout reachable bindings', () => {
    const clean = WGSL_PBR_SHADER.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const bindingByName = new Map<string, number>();
    for (const m of clean.matchAll(/@group\(0\)\s+@binding\((\d+)\)\s+var(?:<[^>]+>)?\s+(\w+)/g)) {
      if (m[2] && m[1]) bindingByName.set(m[2], Number(m[1]));
    }
    // Extract every WGSL function body via balanced braces.
    const fnBodies = new Map<string, string>();
    const fnRe = /\bfn\s+(\w+)\s*\(/g;
    let match: RegExpExecArray | null;
    while ((match = fnRe.exec(clean)) !== null) {
      const name = match[1];
      if (!name) continue;
      let paren = 1;
      let i = fnRe.lastIndex;
      while (i < clean.length && paren > 0) {
        if (clean[i] === '(') paren++;
        else if (clean[i] === ')') paren--;
        i++;
      }
      const open = clean.indexOf('{', i);
      if (open === -1) continue;
      let brace = 1;
      let j = open + 1;
      while (j < clean.length && brace > 0) {
        if (clean[j] === '{') brace++;
        else if (clean[j] === '}') brace--;
        j++;
      }
      fnBodies.set(name, clean.slice(open + 1, j - 1));
    }
    const queue = ['vs_feather', 'vs_feather_skinned', 'fs_feather', 'fs_feather_mrt'];
    const visited = new Set<string>();
    const reachableBindings = new Set<number>();
    while (queue.length > 0) {
      const fnName = queue.shift();
      if (!fnName || visited.has(fnName)) continue;
      visited.add(fnName);
      const body = fnBodies.get(fnName);
      expect(body, `Missing WGSL function ${fnName}`).toBeDefined();
      if (!body) continue;
      for (const [varName, binding] of bindingByName) {
        const refRe = new RegExp(`(?<!\\.)\\b${varName}\\b`);
        if (refRe.test(body)) reachableBindings.add(binding);
      }
      for (const call of body.matchAll(/(?<!\.)\b(\w+)\s*\(/g)) {
        const callee = call[1];
        if (callee && fnBodies.has(callee) && !visited.has(callee)) queue.push(callee);
      }
    }
    const device = {
      limits: { maxTextureDimension2D: 4096 },
      createTexture: () => ({ width: 1, height: 1, createView: () => ({}), destroy: () => {} }),
      createSampler: () => ({}),
      queue: { writeTexture: () => {}, writeBuffer: () => {}, submit: () => {} },
    } as unknown as GpuDeviceLike;
    const tex = { view: {}, sampler: {} };
    const entries = buildMeshBindGroupEntries({
      buffer: {},
      distortion: false,
      lens: false,
      terrain: false,
      feather: true,
      depthSampler: {},
      sceneSampler: {},
      scene: null,
      shadow: {},
      localShadow: {},
      base: tex,
      mr: tex,
      ao: tex,
      emission: tex,
      normal: null,
      overlay: null,
      height: null,
      probes: null,
      lightsBuffer: {},
      cube: createFallbackCubemap(device),
      brdfView: {},
      voxelTex: createFallbackTexture3D(device),
    });
    const entryBindings = entries.map((e) => e.binding).sort((a, b) => a - b);
    const wgslBindings = [...reachableBindings].sort((a, b) => a - b);
    expect(entryBindings).toEqual([0, 9, 10, 14, 15, 19, 20, 21, 24]);
    expect(wgslBindings).toEqual(entryBindings);
  });
});
