import { describe, expect, it } from 'vitest';
import { ForwardRenderer, MockRenderBackend } from '@ure/renderer-core';
import {
  buildFlameBodyMesh,
  outerFlameRadius,
} from '../../apps/seven-world/src/render/flame/flame-geometry';
import {
  FLAME_PROFILES,
  getFlameProfile,
  resolveFlameAnchors,
  type FlameAnchorSpec,
  type FlameProfileId,
} from '../../apps/seven-world/src/render/flame/flame-profile';
import {
  createFlameShaderExtension,
  writeFlameShaderUniforms,
} from '../../apps/seven-world/src/render/flame/flame-shader';
import { FlameSystem } from '../../apps/seven-world/src/render/flame/flame-system';

const PROFILE_IDS: readonly FlameProfileId[] = [
  'small-torch',
  'large-torch',
  'large-brazier',
  'campfire',
];

describe('Seven World procedural environment flame system', () => {
  it('defines shared profiles for small torch, large torch, large brazier and ground campfire', () => {
    for (const id of PROFILE_IDS) {
      const p = FLAME_PROFILES[id];
      expect(p.id).toBe(id);
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.width).toBeGreaterThan(0.2);
      expect(p.height).toBeGreaterThan(p.width * 0.7);
      expect(p.temperature).toBeGreaterThan(0.8);
      expect(p.brightness).toBeGreaterThan(0.5);
      expect(p.turbulence).toBeGreaterThan(0.5);
      expect(p.sparkRate).toBeGreaterThan(0);
      expect(p.sparkLifeMax).toBeGreaterThan(p.sparkLifeMin);
      expect(p.sparkSize).toBeGreaterThan(0.03);
      expect(p.lighting.intensity).toBeGreaterThan(2);
      expect(p.lighting.range).toBeGreaterThan(5);
      expect(p.lighting.flicker).toBeGreaterThan(0.5);
      expect(p.lighting.flicker).toBeLessThanOrEqual(1.2);
      expect(p.lighting.color.r).toBeGreaterThan(p.lighting.color.g);
      expect(p.lighting.color.g).toBeGreaterThan(p.lighting.color.b);
    }
    expect(FLAME_PROFILES['small-torch'].smokeEnabled).toBe(false);
    expect(FLAME_PROFILES['small-torch'].smokeRate).toBe(0);
    expect(FLAME_PROFILES['large-brazier'].smokeEnabled).toBe(true);
    expect(FLAME_PROFILES['campfire'].smokeRate).toBeGreaterThan(
      FLAME_PROFILES['large-brazier'].smokeRate,
    );
    expect(getFlameProfile(undefined).id).toBe('large-brazier');
    expect(getFlameProfile('campfire').id).toBe('campfire');
  });

  it('builds a merged outer + inner core lathe mesh with finite bounds and unit normals', () => {
    const mesh = buildFlameBodyMesh('test.flame');
    expect(mesh.primitives).toHaveLength(1);
    const prim = mesh.primitives[0];
    expect(prim).toBeDefined();
    if (!prim) return;
    expect(mesh.totalTriangleCount).toBe(300);
    expect(prim.vertexCount).toBe(187);
    expect(prim.indices?.length).toBe(900);
    expect(prim.bounds.min.y).toBeCloseTo(0, 5);
    expect(prim.bounds.max.y).toBeCloseTo(1, 5);
    expect(prim.bounds.max.x).toBeGreaterThan(0.15);
    expect(outerFlameRadius(0.5)).toBeGreaterThan(outerFlameRadius(0));
    expect(outerFlameRadius(0.5)).toBeGreaterThan(outerFlameRadius(0.95));
    const data = prim.vertices.data;
    const stride = prim.vertices.strideBytes / 4;
    let minUvY = Infinity;
    let maxUvY = -Infinity;
    for (let i = 0; i < prim.vertexCount; i++) {
      const o = i * stride;
      const nx = data[o + 3] ?? 0;
      const ny = data[o + 4] ?? 0;
      const nz = data[o + 5] ?? 0;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
      const uvY = data[o + 7] ?? 0;
      if (uvY < minUvY) minUvY = uvY;
      if (uvY > maxUvY) maxUvY = uvY;
    }
    expect(minUvY).toBeCloseTo(0, 5);
    expect(maxUvY).toBeCloseTo(2, 5);
  });

  it('creates one dual-backend shader extension with procedural noise, gradient and LOD', () => {
    const ext = createFlameShaderExtension();
    expect(ext.id).toBe('seven-world.flame-body');
    expect(ext.affectsShadow).toBe(false);
    expect(ext.uniforms).toHaveLength(32);
    const glsl = ext.glsl;
    const wgsl = ext.wgsl;
    expect(glsl?.vertexTransform).toContain('extModel[3].xz');
    expect(glsl?.vertexTransform).not.toContain('dot(extWorldPos.xz');
    expect(glsl?.vertexTransform).toContain('extWorldPos');
    expect(glsl?.fragmentHeader).toContain('flameNoise3');
    expect(glsl?.fragmentSurface).toContain('extEmissive');
    expect(glsl?.fragmentSurface).toContain('flLod');
    expect(glsl?.fragmentSurface).toContain('flRootBlue');
    expect(wgsl?.vertexTransform).toContain('extModel[3].xz');
    expect(wgsl?.vertexTransform).not.toContain('dot(extWorldPos.xz');
    expect(wgsl?.vertexTransform).toContain('extWorldPos');
    expect(wgsl?.fragmentHeader).toContain('fn flameNoise3');
    expect(wgsl?.fragmentSurface).toContain('extEmissive');
    expect(wgsl?.fragmentSurface).toContain('flLod');
    expect(wgsl?.fragmentSurface).toContain('flRootBlue');
    expect(glsl?.fragmentSurface).not.toContain('u_cameraPos');
    expect(wgsl?.fragmentSurface).not.toContain('u.camera');

    writeFlameShaderUniforms(ext.uniforms, 12.5, 1.0, 1.1, 1.15, 3, 4, 5, 42, 70, 0.75);
    expect(ext.uniforms[0]).toBeCloseTo(12.5);
    expect(ext.uniforms[1]).toBeCloseTo(1.0);
    expect(ext.uniforms[2]).toBeCloseTo(1.1);
    expect(ext.uniforms[3]).toBeCloseTo(1.15);
    expect(ext.uniforms[8]).toBeCloseTo(3);
    expect(ext.uniforms[9]).toBeCloseTo(4);
    expect(ext.uniforms[10]).toBeCloseTo(5);
    expect(ext.uniforms[11]).toBeCloseTo(42);
    expect(ext.uniforms[12]).toBeCloseTo(70);
    expect(ext.uniforms[13]).toBeCloseTo(0.75);
  });

  it('shares one instanced mesh material across profiles, pools lights and spawns bounded particles', () => {
    const renderer = new ForwardRenderer(new MockRenderBackend());
    const baseLightCount = renderer.environment.pointLights.length;
    const specs: FlameAnchorSpec[] = [
      { x: 0, y: 1, z: 0, phase: 0.2, profile: 'small-torch' },
      { x: 2, y: 1, z: 0, phase: 1.1, profile: 'large-torch' },
      { x: 4, y: 1, z: 0, phase: 2.3, profile: 'large-brazier' },
      { x: 6, y: 1, z: 0, phase: 3.7, profile: 'campfire' },
      { x: 0, y: 1, z: -6, phase: 4.4, profile: 'large-brazier' },
      { x: 60, y: 1, z: 0, phase: 5.1, profile: 'campfire' },
    ];
    const resolved = resolveFlameAnchors(specs);
    expect(resolved).toHaveLength(6);
    expect(resolved[0]?.profile.id).toBe('small-torch');
    expect(resolved[3]?.profile.id).toBe('campfire');

    const system = new FlameSystem(renderer, specs, { maxLights: 4, lightCutoffDistance: 40 });
    expect(renderer.environment.pointLights.length).toBe(baseLightCount + 4);
    const camera = { x: 3, y: 5, z: 12 };
    const focus = { x: 3, y: 1, z: 0 };
    system.update(0, 0, camera, focus, 0);
    const initial = system.getStats();
    expect(initial.anchors).toBe(6);
    expect(initial.lightPoolSize).toBe(4);
    expect(initial.trianglesPerFlame).toBe(300);
    expect(initial.flameTriangles).toBe(1800);
    expect(initial.flameBatches).toBeGreaterThan(0);
    expect(initial.lod0 + initial.lod1 + initial.lod2).toBe(6);

    const batches = system.getInstancedBatches();
    expect(batches.reduce((n, b) => n + b.instanceCount, 0)).toBe(6);
    const materials = new Set(batches.map((b) => b.material));
    expect(materials.size).toBe(1);
    const mat = batches[0]?.material;
    expect(mat?.shadingModel).toBe('unlit');
    expect(mat?.alphaMode).toBe('blend');
    expect(mat?.blendMode).toBe('premultiplied');
    expect(mat?.cullMode).toBe('back');
    expect(mat?.depthWrite).toBe(false);
    expect(mat?.shaderExtension?.id).toBe('seven-world.flame-body');
    expect(batches.every((b) => b.castShadow === false && b.version === 1)).toBe(true);
    expect(system.getPrewarmInstancedBatches()).toBe(batches);
    expect(system.getPrewarmBillboardBatches().map((b) => b.shadingMode)).toEqual([
      'smoke',
      'spark',
    ]);

    let maxSparks = 0;
    let maxSmoke = 0;
    for (let i = 0; i < 240; i++) {
      system.update(i / 60, 1 / 60, camera, focus, 0.5);
      const s = system.getStats();
      expect(s.sparkCount).toBeLessThanOrEqual(s.sparkCapacity);
      expect(s.smokeCount).toBeLessThanOrEqual(s.smokeCapacity);
      expect(s.activeLights).toBeLessThanOrEqual(4);
      expect(s.lod0 + s.lod1 + s.lod2).toBe(6);
      expect(s.lastUpdateCpuMs).toBeGreaterThanOrEqual(0);
      maxSparks = Math.max(maxSparks, s.sparkCount);
      maxSmoke = Math.max(maxSmoke, s.smokeCount);
    }
    expect(maxSparks).toBeGreaterThan(0);
    expect(maxSmoke).toBeGreaterThan(0);
    expect(maxSparks).toBeLessThanOrEqual(20); // 5 nearby anchors, modest spark budgets
    expect(maxSmoke).toBeLessThanOrEqual(8);

    const billboards = system.getBillboardBatches();
    expect(billboards.length).toBeGreaterThan(0);
    for (const b of billboards) {
      expect(b.instanceCount).toBeGreaterThan(0);
      if (b.shadingMode === 'smoke') {
        expect(b.blendMode).toBe('premultiplied');
        expect(b.velocityData).toBeUndefined();
      } else {
        expect(b.shadingMode).toBe('spark');
        expect(b.blendMode).toBe('additive');
        expect(b.velocityData?.length).toBeGreaterThanOrEqual(b.instanceCount * 3);
      }
    }

    // A camera far from the main cluster puts them into LOD2 while the isolated anchor lights up.
    system.update(5, 1 / 60, { x: 80, y: 5, z: 10 }, { x: 60, y: 1, z: 0 }, 0);
    expect(system.getStats().lod2).toBeGreaterThan(0);
    expect(system.getStats().activeLights).toBeGreaterThan(0);

    // Moving focus far away fades and releases every pooled light.
    for (let i = 0; i < 80; i++) {
      system.update(5 + i / 60, 1 / 60, { x: 500, y: 5, z: 500 }, { x: 500, y: 1, z: 500 }, 0);
    }
    expect(system.getStats().activeLights).toBe(0);
    renderer.dispose();
  });
});
