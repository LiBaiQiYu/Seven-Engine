import { describe, expect, it } from 'vitest';
import {
  ForwardRenderer,
  MockRenderBackend,
  type InstancedBillboardBatch,
  type RenderSubmissionItem,
  type TextureDesc,
} from '@ure/renderer-core';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import type { SimWorldSnapshot } from '../../apps/seven-world/src/sim/sim-types';
import { AbilityIndicatorLayer } from '../../apps/seven-world/src/render/ability-indicator';
import { CombatVisualsLayer } from '../../apps/seven-world/src/render/combat-visuals';
import { DebugOverlayController } from '../../apps/seven-world/src/render/debug-overlay';
import { createIndicatorTextureAtlas } from '../../apps/seven-world/src/render/indicator-textures';
import { RuneVisualsLayer } from '../../apps/seven-world/src/render/rune-visuals';
import {
  TerrainQuadMesh,
  TerrainRingMesh,
  buildStaticTerrainRingMesh,
  isTerrainSlopedAt,
  sampleTerrainOverlayY,
} from '../../apps/seven-world/src/render/terrain-overlay';
import { VfxParticleBank } from '../../apps/seven-world/src/render/vfx/vfx-particle-bank';
import { createVoidTextureAtlas } from '../../apps/seven-world/src/render/vfx/void-textures';

function makeMockRenderer(): {
  renderer: ForwardRenderer;
  uploadedTextures: Map<string, TextureDesc>;
  updatedVertices: Map<string, Float32Array>;
} {
  const renderer = new ForwardRenderer(new MockRenderBackend());
  const uploadedTextures = new Map<string, TextureDesc>();
  const updatedVertices = new Map<string, Float32Array>();

  const origUploadTexture = renderer.uploadTexture.bind(renderer);
  renderer.uploadTexture = (desc) => {
    uploadedTextures.set(desc.id, desc);
    return origUploadTexture(desc);
  };

  const origUpdateMeshVertices = renderer.updateMeshVertices.bind(renderer);
  renderer.updateMeshVertices = (meshId, primitiveIndex, data) => {
    updatedVertices.set(meshId, new Float32Array(data));
    return origUpdateMeshVertices(meshId, primitiveIndex, data);
  };

  return { renderer, uploadedTextures, updatedVertices };
}

describe('Seven World terrain-conforming indicators & SDF blend rigor', () => {
  const map = compileMap(ARENA_V1_BLUEPRINT);

  it('hugs linear ramps tightly and adds convex crest clearance in sampleTerrainOverlayY', () => {
    const rampX = -87;
    const rampY = map.getHeightAt(rampX, 0);
    const hugY = sampleTerrainOverlayY(map, rampX, 0, 0.052, 0.08);
    expect(hugY).toBeGreaterThan(rampY + 0.05);
    expect(hugY - rampY).toBeLessThan(0.08);

    const crestX = -92;
    const crestY = map.getHeightAt(crestX, 0);
    const crestOverlayY = sampleTerrainOverlayY(map, crestX, 0, 0.052, 0.08);
    expect(crestOverlayY).toBeGreaterThan(crestY + 0.055);
  });

  it('bakes tower range and shop rings onto terrain with zero void overhang', () => {
    const innerTower = map.blueprint.structures.find((s) => s.id === 'blue_inner_1');
    expect(innerTower).toBeDefined();
    if (!innerTower) return;

    const rangeMesh = buildStaticTerrainRingMesh(
      map,
      'test.blue_inner_1.range',
      innerTower.x,
      innerTower.z,
      innerTower.attackRange - 0.42,
      innerTower.attackRange + 0.06,
      0.11,
      96,
      true,
      0.34,
    );
    const rPrim = rangeMesh.primitives[0];
    expect(rPrim).toBeDefined();
    if (!rPrim || !rPrim.indices) return;

    const rData = rPrim.vertices.data;
    const rStride = rPrim.vertices.strideBytes / 4;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < rPrim.indices.length; i++) {
      const vi = rPrim.indices[i];
      if (vi === undefined) continue;
      const vx = rData[vi * rStride] ?? 0;
      const vy = rData[vi * rStride + 1] ?? 0;
      const vz = rData[vi * rStride + 2] ?? 0;
      expect(map.getZoneAt(vx, vz)).not.toBe('void');
      expect(vy).toBeGreaterThan(map.getHeightAt(vx, vz));
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
    }
    expect(minY).toBeLessThan(0.5);
    expect(maxY).toBeGreaterThan(2.4);

    const blueShop = map.blueprint.shopZones.find((s) => s.id === 'blue_shop');
    expect(blueShop).toBeDefined();
    if (!blueShop) return;

    const shopMesh = buildStaticTerrainRingMesh(
      map,
      'test.blue_shop.ring',
      blueShop.x,
      blueShop.z,
      10.02,
      10.52,
      0.08,
      76,
      true,
      0.18,
    );
    const sPrim = shopMesh.primitives[0];
    expect(sPrim).toBeDefined();
    if (!sPrim || !sPrim.indices) return;
    expect(sPrim.indices.length).toBeGreaterThan(0);

    const sData = sPrim.vertices.data;
    const sStride = sPrim.vertices.strideBytes / 4;
    for (let i = 0; i < sPrim.indices.length; i++) {
      const vi = sPrim.indices[i];
      if (vi === undefined) continue;
      const vx = sData[vi * sStride] ?? 0;
      const vz = sData[vi * sStride + 2] ?? 0;
      expect(vx).toBeGreaterThanOrEqual(-map.blueprint.baseEndX - 0.01);
      expect(map.getZoneAt(vx, vz)).not.toBe('void');
    }
  });

  it('drapes dynamic TerrainRingMesh and TerrainQuadMesh over ramps and detects slope accurately', () => {
    expect(isTerrainSlopedAt(map, -50, 0, 1.2)).toBe(false);
    expect(isTerrainSlopedAt(map, -87, 0, 1.2)).toBe(true);
    expect(isTerrainSlopedAt(map, -92, 0, 1.2)).toBe(true);

    const { renderer, updatedVertices } = makeMockRenderer();
    const ring = new TerrainRingMesh(renderer, map, 'test.ring', 32);
    ring.update(-87, 0, 0.81, 0.97, 0.064, 0, 0.08);
    const rBuf = updatedVertices.get('test.ring');
    expect(rBuf).toBeDefined();
    if (rBuf) {
      for (let i = 0; i < rBuf.length; i += 8) {
        const vx = rBuf[i] ?? 0;
        const vy = rBuf[i + 1] ?? 0;
        const vz = rBuf[i + 2] ?? 0;
        expect(vy).toBeGreaterThan(map.getHeightAt(vx, vz) + 0.04);
      }
    }

    const quad = new TerrainQuadMesh(renderer, map, 'test.quad', 3);
    quad.update(-92, 0, 0.9, 0.9, 0.35, 0.09, 0.08);
    const qBuf = updatedVertices.get('test.quad');
    expect(qBuf).toBeDefined();
    if (qBuf) {
      for (let i = 0; i < qBuf.length; i += 8) {
        const vx = qBuf[i] ?? 0;
        const vy = qBuf[i + 1] ?? 0;
        const vz = qBuf[i + 2] ?? 0;
        expect(vy).toBeGreaterThan(map.getHeightAt(vx, vz) + 0.07);
      }
    }
  });

  it('aligns VfxParticleBank ground-channel normals to terrain slope on ramps', () => {
    const { renderer } = makeMockRenderer();
    const tex = renderer.createCheckerTexture('test.vfx.atlas', 8, 2);
    const bank = new VfxParticleBank(tex, map);
    bank.beginFrame();
    bank.pushFrameGround(-50, 0.1, 0, 1.4, 1, 1, 1, 0.8, 0, 0);
    bank.pushFrameGround(-87, map.getHeightAt(-87, 0) + 0.1, 0, 1.4, 1, 1, 1, 0.8, 0, 0);
    const batches: InstancedBillboardBatch[] = [];
    bank.stepAndPack(0.016, 1.0, undefined, batches);
    const ground = batches.find((b) => b.id === 'sw.vfx.bank.ground');
    expect(ground?.velocityData).toBeDefined();
    const nor = ground?.velocityData;
    if (!nor) return;

    // Flat lane: normal strictly straight up.
    expect(Math.abs(nor[0] ?? 1)).toBeLessThan(0.01);
    expect(nor[1] ?? 0).toBeGreaterThan(0.99);
    expect(Math.abs(nor[2] ?? 1)).toBeLessThan(0.01);

    // Base ramp rising toward -X -> dh/dx < 0 -> surface normal tilts toward +X.
    expect(nor[3] ?? 0).toBeGreaterThan(0.2);
    expect(nor[4] ?? 0).toBeGreaterThan(0.9);
    expect(Math.abs(nor[5] ?? 1)).toBeLessThan(0.01);
  });

  it('premultiplies additive void textures and keeps SDF indicator materials on alpha blending', () => {
    const { renderer, uploadedTextures } = makeMockRenderer();
    createVoidTextureAtlas(renderer);
    for (const id of ['sw.vfx.void.maleficeRuneRing', 'sw.vfx.void.hexShield']) {
      const tex = uploadedTextures.get(id);
      expect(tex).toBeDefined();
      if (!tex || !tex.data) continue;
      for (let i = 0; i < tex.data.length; i += 4) {
        const a = tex.data[i + 3] ?? 0;
        expect(tex.data[i] ?? 0).toBeLessThanOrEqual(a);
        expect(tex.data[i + 1] ?? 0).toBeLessThanOrEqual(a);
        expect(tex.data[i + 2] ?? 0).toBeLessThanOrEqual(a);
      }
    }

    const atlas = createIndicatorTextureAtlas(renderer);
    const combat = new CombatVisualsLayer(renderer, map, atlas);
    for (const item of combat.getPrewarmItems()) {
      if (item.material.baseColorTexture && item.material.alphaMode === 'blend') {
        expect(item.material.blendMode ?? 'alpha').toBe('alpha');
      }
    }
    const indicator = new AbilityIndicatorLayer(renderer, map, atlas);
    for (const item of indicator.getPrewarmItems()) {
      if (item.material.baseColorTexture && item.material.alphaMode === 'blend') {
        expect(item.material.blendMode ?? 'alpha').toBe('alpha');
      }
    }
  });

  it('uses alpha-blended SDF textures and zero-GC color/UV updates in RuneVisualsLayer', () => {
    const { renderer } = makeMockRenderer();
    const atlas = createIndicatorTextureAtlas(renderer);
    const runes = new RuneVisualsLayer(renderer, renderer.environment, map, atlas);

    const prewarm = runes.getPrewarmItems();
    const haloPrewarm = prewarm.find((it) => it.mesh.id === 'sw.rune.halo');
    const telePrewarm = prewarm.find((it) => it.mesh.id === 'sw.rune.telegraph');
    expect(haloPrewarm).toBeDefined();
    expect(telePrewarm).toBeDefined();
    expect(haloPrewarm?.material.blendMode).toBe('alpha');
    expect(haloPrewarm?.material.cullMode).toBe('none');
    expect(haloPrewarm?.material.baseColorTexture).toBe(atlas.selectionRing);
    expect(telePrewarm?.material.blendMode).toBe('alpha');
    expect(telePrewarm?.material.cullMode).toBe('none');
    expect(telePrewarm?.material.baseColorTexture).toBe(atlas.rangeBand);

    const [north, south] = map.blueprint.objectiveAnchors;
    expect(north && south).toBeDefined();
    if (!north || !south) return;

    const snap = {
      runes: [
        {
          anchorId: north.id,
          x: north.x,
          z: north.z,
          state: 'telegraph' as const,
          runeKind: 'haste' as const,
          label: '急速',
          colorHex: 0x38bdf8,
          timerSec: 12,
        },
        {
          anchorId: south.id,
          x: south.x,
          z: south.z,
          state: 'active' as const,
          runeKind: 'double_damage' as const,
          label: '双倍',
          colorHex: 0x60a5fa,
          timerSec: 0,
        },
      ],
    } as unknown as SimWorldSnapshot;

    const subs: RenderSubmissionItem[] = [];
    runes.appendSubmissions(subs, snap, 1.5, 0.25, 0);
    const teleSub = subs.find((s) => s.mesh.id === 'sw.rune.telegraph');
    const haloSub = subs.find((s) => s.mesh.id === 'sw.rune.halo');
    expect(teleSub).toBeDefined();
    expect(haloSub).toBeDefined();
    const teleAlpha = teleSub?.material.baseColor.a ?? 1;
    expect(teleAlpha).toBeGreaterThan(0.3);
    expect(teleAlpha).toBeLessThan(1.0);
    expect(teleSub?.material.uvOffset[0] ?? 0).toBeGreaterThan(0);
    expect(haloSub?.material.uvOffset[0] ?? 0).toBeLessThan(0);
    const activeAlpha = haloSub?.material.baseColor.a ?? 0;

    runes.setHoveredAnchorId(south.id);
    subs.length = 0;
    runes.appendSubmissions(subs, snap, 1.5, 0.25, 0);
    const hoveredHalo = subs.find((s) => s.mesh.id === 'sw.rune.halo');
    expect(hoveredHalo?.material.baseColor.a ?? 0).toBeGreaterThan(activeAlpha);
  });

  it('preserves scenic cliffs & outer vistas while keeping playable Fog of War readable', () => {
    const { renderer } = makeMockRenderer();
    const updatedTextures = new Map<string, Uint8Array>();
    const origUpdateTex = renderer.updateTexture.bind(renderer);
    renderer.updateTexture = (id, data) => {
      if (data instanceof Uint8Array) updatedTextures.set(id, new Uint8Array(data));
      return origUpdateTex(id, data);
    };

    const overlay = new DebugOverlayController(renderer, map);
    const floor = overlay.getScenicFloorField();
    const hm = map.heightmap;
    const cellX = hm.worldWidth / overlay.width;
    const cellZ = hm.worldDepth / overlay.height;
    const sampleFloor = (wx: number, wz: number): number => {
      const gx = Math.max(0, Math.min(overlay.width - 1, Math.floor((wx - hm.originX) / cellX)));
      const gz = Math.max(0, Math.min(overlay.height - 1, Math.floor((wz - hm.originZ) / cellZ)));
      return floor[gz * overlay.width + gx] ?? -1;
    };

    // Every playable cell keeps pure tactical Fog of War (floor === 0).
    for (let gz = 0; gz < overlay.height; gz++) {
      const wz = hm.originZ + (gz + 0.5) * cellZ;
      for (let gx = 0; gx < overlay.width; gx++) {
        const wx = hm.originX + (gx + 0.5) * cellX;
        if (map.getZoneAt(wx, wz) !== 'void') {
          expect(floor[gz * overlay.width + gx]).toBe(0);
        }
      }
    }
    // Narrow internal bridge parapets & wingwalls stay unlit in fog.
    expect(sampleFloor(0, 5.5)).toBe(0);
    expect(sampleFloor(12, 6.0)).toBe(0);

    // Mid-cliff ramps smoothly between 0 and 1.
    const midCliff = sampleFloor(-50, -17);
    expect(midCliff).toBeGreaterThan(0);
    expect(midCliff).toBeLessThan(1);

    // Deep cliffs & all 4 perimeter edges clamped by AbyssVistaLayer stay 100% lit (floor === 1).
    expect(sampleFloor(0, -55)).toBe(1);
    expect(sampleFloor(-162, 0)).toBe(1);
    for (let gx = 0; gx < overlay.width; gx++) {
      expect(floor[gx]).toBe(1);
      expect(floor[(overlay.height - 1) * overlay.width + gx]).toBe(1);
    }
    for (let gz = 0; gz < overlay.height; gz++) {
      expect(floor[gz * overlay.width]).toBe(1);
      expect(floor[gz * overlay.width + overlay.width - 1]).toBe(1);
    }

    // Even with zero explored memory, perimeter pixel R is 255.
    map.viewshed.visibility.fill(0);
    overlay.update(1, 0, 0.016, 'blue', 1, 0);
    const px = updatedTextures.get('sw.debug.worldOverlay');
    expect(px).toBeDefined();
    expect(px?.[0]).toBe(255);

    // Day & night fog parameters stay readable & cool-indigo rather than pitch black.
    const ov = renderer.environment.worldOverlay;
    const dayMin = ov.minBrightness;
    expect(dayMin).toBeGreaterThanOrEqual(0.2);
    expect(ov.desaturation).toBeLessThan(0.72);
    expect(ov.unseenTint.b).toBeGreaterThan(ov.unseenTint.g);
    expect(ov.unseenTint.g).toBeGreaterThan(ov.unseenTint.r);
    expect(ov.unseenTint.r).toBeGreaterThan(0);

    overlay.update(2, 0, 0.016, 'blue', 2, 1);
    expect(ov.minBrightness).toBeGreaterThanOrEqual(0.14);
    expect(ov.minBrightness).toBeLessThan(dayMin);
    expect(ov.desaturation).toBeLessThan(0.72);
    expect(ov.unseenTint.b).toBeGreaterThan(ov.unseenTint.g);
    expect(ov.unseenTint.g).toBeGreaterThan(ov.unseenTint.r);
  });
});
