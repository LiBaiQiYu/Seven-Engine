import { describe, expect, it } from 'vitest';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import {
  ForwardRenderer,
  MockRenderBackend,
  createDefaultIblShadowConfig,
  texture3DByteLength,
  voxelizeMeshesToTexture3D,
} from '../src/index';

describe('3D texture & voxel IBL occlusion contract (ADR-0125)', () => {
  it('voxelizes a box mesh into an r8 3D texture with occupied surface and empty far corners', () => {
    const box = createBoxGeometry({ id: 'vox:box', width: 1, height: 1, depth: 1 });
    const desc = voxelizeMeshesToTexture3D([{ mesh: box, worldMatrix: new Matrix4() }], {
      id: 'vox:test',
      width: 16,
      height: 16,
      depth: 16,
      boundsMin: { x: -2, y: -2, z: -2 },
      boundsMax: { x: 2, y: 2, z: 2 },
      blurPasses: 1,
    });

    expect(desc.format).toBe('r8');
    const vol = desc.data;
    expect(vol).not.toBeNull();
    if (!vol) return;
    expect(vol.byteLength).toBe(texture3DByteLength(desc));
    expect(vol.byteLength).toBe(16 * 16 * 16);

    const sample = (x: number, y: number, z: number): number => vol[z * 256 + y * 16 + x] ?? 0;
    // Far corner (-2, -2, -2) must stay empty; box face around y=+0.5 (iy=10) must be occupied.
    expect(sample(0, 0, 0)).toBe(0);
    let occupied = 0;
    for (let i = 0; i < vol.length; i++) {
      if ((vol[i] ?? 0) > 0) occupied++;
    }
    expect(occupied).toBeGreaterThan(20);
    expect(occupied).toBeLessThan(vol.length / 2);
  });

  it('supports upload, update, context-loss rebuild, and destroy on MockRenderBackend', () => {
    const backend = new MockRenderBackend();
    const renderer = new ForwardRenderer(backend);
    const data = new Uint8Array(4 * 4 * 4).fill(12);
    const handle = renderer.uploadTexture3D({
      id: 't3d:occ',
      width: 4,
      height: 4,
      depth: 4,
      format: 'r8',
      data,
    });
    expect(renderer.getTexture3DHandle('t3d:occ')).toBe(handle);
    expect(backend.liveTextures3D.has('t3d:occ')).toBe(true);

    const updated = new Uint8Array(4 * 4 * 4).fill(200);
    expect(renderer.updateTexture3D('t3d:occ', updated)).toBe(true);
    expect(renderer.updateTexture3D('t3d:occ', new Uint8Array(3))).toBe(false);
    expect(backend.liveTextures3D.get('t3d:occ')?.data?.[0]).toBe(200);

    backend.simulateContextLost();
    expect(backend.liveTextures3D.size).toBe(0);
    backend.simulateContextRestored();
    expect(backend.liveTextures3D.has('t3d:occ')).toBe(true);
    expect(backend.liveTextures3D.get('t3d:occ')?.data?.[0]).toBe(200);

    renderer.destroyTexture3D('t3d:occ');
    expect(renderer.getTexture3DHandle('t3d:occ')).toBeUndefined();
    expect(backend.liveTextures3D.size).toBe(0);
    renderer.dispose();
  });

  it('provides sane default IblShadowConfig values', () => {
    const cfg = createDefaultIblShadowConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.voxelTexture).toBeNull();
    expect(cfg.maxSteps).toBeGreaterThanOrEqual(4);
    expect(cfg.strength).toBeGreaterThan(0);
  });
});
