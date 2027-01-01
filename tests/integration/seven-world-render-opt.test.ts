import { describe, expect, it } from 'vitest';
import {
  MESH_INSTANCE_FLOATS,
  Material,
  packMeshInstanceTRS,
  type InstancedMeshBatch,
  type MeshHandle,
} from '@ure/renderer-core';
import { createCanyonSkyHdr } from '../../apps/seven-world/src/render/canyon-ibl';
import {
  SEVEN_WORLD_QUALITY_CONFIGS,
  cycleSevenWorldQualityTier,
  parseSevenWorldQualityTier,
} from '../../apps/seven-world/src/render/quality-config';
import {
  applyQualityShadowPolicy,
  chunkStaticInstancedBatches,
} from '../../apps/seven-world/src/render/spatial-batch-chunker';

describe('Seven World scene polish & performance helpers', () => {
  it('splits wide cross-lane batches into 3 biome chunks and keeps compact batches unsplit', () => {
    const widePositions = [
      -128, -112, -96, -80, -68, -56, -32, -16, 0, 14, 28, 42, 58, 72, 88, 104, 114, 120,
    ];
    const wideData = new Float32Array(widePositions.length * MESH_INSTANCE_FLOATS);
    widePositions.forEach((x, i) => {
      packMeshInstanceTRS(
        wideData,
        i,
        { x, y: i * 0.1, z: ((i % 5) - 2) * 2 },
        i * 0.2,
        1.2,
        1.5,
        1.1,
      );
    });
    const fakeMesh: MeshHandle = {
      id: 'test.mesh',
      primitiveCount: 1,
      triangleCount: 12,
      vertexCount: 24,
    };
    const mat = new Material({ id: 'test.mat', shadingModel: 'pbr', castShadow: true });
    const wideBatch: InstancedMeshBatch = {
      id: 'sw.test.trees',
      mesh: fakeMesh,
      material: mat,
      instanceData: wideData,
      instanceCount: widePositions.length,
      castShadow: true,
      version: 2,
    };

    const chunks = chunkStaticInstancedBatches([wideBatch], {
      defaultPadRadius: 4.0,
      shadowCategory: 'minor-decor',
    });
    expect(chunks.length).toBe(3);
    const totalCount = chunks.reduce((sum, c) => sum + c.batch.instanceCount, 0);
    expect(totalCount).toBe(widePositions.length);

    for (const c of chunks) {
      const b = c.batch.worldBounds;
      expect(b).toBeDefined();
      if (!b) continue;
      expect(b.isEmpty()).toBe(false);
      expect(Number.isFinite(b.min.x) && Number.isFinite(b.max.x)).toBe(true);
      for (let i = 0; i < c.batch.instanceCount; i++) {
        const base = i * MESH_INSTANCE_FLOATS;
        const tx = c.batch.instanceData[base + 12] ?? 0;
        const ty = c.batch.instanceData[base + 13] ?? 0;
        const tz = c.batch.instanceData[base + 14] ?? 0;
        expect(tx).toBeGreaterThanOrEqual(b.min.x);
        expect(tx).toBeLessThanOrEqual(b.max.x);
        expect(ty).toBeGreaterThanOrEqual(b.min.y);
        expect(ty).toBeLessThanOrEqual(b.max.y);
        expect(tz).toBeGreaterThanOrEqual(b.min.z);
        expect(tz).toBeLessThanOrEqual(b.max.z);
      }
    }

    // Compact batch (<= 16 instances across wide span) stays 1 single bounded chunk.
    const smallPositions = [-120, -40, 0, 40, 118];
    const smallData = new Float32Array(smallPositions.length * MESH_INSTANCE_FLOATS);
    smallPositions.forEach((x, i) => {
      packMeshInstanceTRS(smallData, i, { x, y: 0, z: 0 }, 0, 1, 1, 1);
    });
    const smallChunks = chunkStaticInstancedBatches(
      [
        {
          id: 'sw.test.small',
          mesh: fakeMesh,
          material: mat,
          instanceData: smallData,
          instanceCount: smallPositions.length,
          castShadow: true,
          version: 1,
        },
      ],
      { defaultPadRadius: 3.0, shadowCategory: 'minor-decor' },
    );
    expect(smallChunks.length).toBe(1);
    expect(smallChunks[0]?.batch.worldBounds?.min.x).toBeLessThanOrEqual(-120);
    expect(smallChunks[0]?.batch.worldBounds?.max.x).toBeGreaterThanOrEqual(118);

    applyQualityShadowPolicy(chunks, false);
    expect(chunks.every((c) => c.batch.castShadow === false)).toBe(true);
    applyQualityShadowPolicy(chunks, true);
    expect(chunks.every((c) => c.batch.castShadow === true)).toBe(true);
  });

  it('builds finite outdoor canyon HDR sky environment brighter above horizon than below', () => {
    const hdr = createCanyonSkyHdr(64, 32);
    expect(hdr.data.length).toBe(64 * 32 * 4);
    let upperSum = 0;
    let upperCount = 0;
    let lowerSum = 0;
    let lowerCount = 0;
    for (let y = 0; y < hdr.height; y++) {
      for (let x = 0; x < hdr.width; x++) {
        const o = (y * hdr.width + x) * 4;
        const r = hdr.data[o] ?? -1;
        const g = hdr.data[o + 1] ?? -1;
        const b = hdr.data[o + 2] ?? -1;
        expect(Number.isFinite(r) && r >= 0).toBe(true);
        expect(Number.isFinite(g) && g >= 0).toBe(true);
        expect(Number.isFinite(b) && b >= 0).toBe(true);
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        if (y < hdr.height / 2) {
          upperSum += lum;
          upperCount++;
        } else {
          lowerSum += lum;
          lowerCount++;
        }
      }
    }
    expect(upperSum / upperCount).toBeGreaterThan((lowerSum / lowerCount) * 2.5);
  });

  it('exposes monotonic Seven World quality presets and safe tier cycling', () => {
    const ulow = SEVEN_WORLD_QUALITY_CONFIGS['ultra-low'];
    const low = SEVEN_WORLD_QUALITY_CONFIGS.low;
    const med = SEVEN_WORLD_QUALITY_CONFIGS.balanced;
    const high = SEVEN_WORLD_QUALITY_CONFIGS.high;
    expect(ulow.dprCap).toBeLessThanOrEqual(low.dprCap);
    expect(low.dprCap).toBeLessThanOrEqual(med.dprCap);
    expect(med.dprCap).toBeLessThanOrEqual(high.dprCap);
    expect(ulow.shadowResolution).toBeLessThanOrEqual(low.shadowResolution);
    expect(low.shadowResolution).toBeLessThanOrEqual(med.shadowResolution);
    expect(med.shadowResolution).toBeLessThanOrEqual(high.shadowResolution);
    expect(ulow.csmMaxDistance).toBeLessThanOrEqual(low.csmMaxDistance);
    expect(low.csmMaxDistance).toBeLessThanOrEqual(med.csmMaxDistance);
    expect(med.csmMaxDistance).toBeLessThanOrEqual(high.csmMaxDistance);
    expect(parseSevenWorldQualityTier('ultra-low')).toBe('ultra-low');
    expect(parseSevenWorldQualityTier('low')).toBe('low');
    expect(parseSevenWorldQualityTier('invalid')).toBeNull();
    expect(cycleSevenWorldQualityTier('ultra-low')).toBe('low');
    expect(cycleSevenWorldQualityTier('low')).toBe('balanced');
    expect(cycleSevenWorldQualityTier('balanced')).toBe('high');
    expect(cycleSevenWorldQualityTier('high')).toBe('ultra-low');
  });
});
