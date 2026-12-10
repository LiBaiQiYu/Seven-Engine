import { describe, expect, it } from 'vitest';
import {
  ClothSimulator,
  GRASS_INSTANCE_STRIDE,
  GrassTrampleTrail,
  WindField,
  createDynamicTreeGeometry,
  createGrassBladeGeometry,
  scatterGrassField,
} from '@ure/dynamics';
import { Vector3 } from '@ure/math';

describe('@ure/dynamics Natural World Dynamics & Soft-Body Simulation (ADR-0023)', () => {
  it('evaluates unified WindField gusts and decaying localized radial wind impulses deterministically', () => {
    const wind = new WindField({ direction: { x: 1, y: 0, z: 0 }, speed: 5.0, gustStrength: 0.6 });
    const vBase = wind.sampleWind(0, 2, 0, new Vector3());
    expect(vBase.x).toBeGreaterThan(2.0);

    wind.addImpulse({ position: { x: 0, y: 2, z: 0 }, radius: 10, strength: 20, duration: 1.0 });
    wind.update(0.15);
    const vBurst = wind.sampleWind(1.5, 2, 0, new Vector3());
    expect(vBurst.x).toBeGreaterThan(vBase.x + 5.0);

    // Advance past impulse duration -> impulse expires cleanly
    for (let i = 0; i < 20; i++) wind.update(0.06);
    expect(wind.activeImpulses.length).toBe(0);
  });

  it('solves PBD ClothSimulator gravity drape, aerodynamic wind flutter, sphere collisions, and smooth normals', () => {
    const cloth = new ClothSimulator({
      id: 'test-banner',
      cols: 8,
      rows: 8,
      width: 2.0,
      height: 2.0,
      origin: { x: 0, y: 3.0, z: 0 },
      orientation: 'vertical-xy',
      pinPreset: 'top-edge',
      stiffness: 0.92,
      windDrag: 1.4,
    });
    const wind = new WindField({ direction: { x: 0, y: 0, z: 1 }, speed: 8.0 });
    const collider = {
      kind: 'sphere' as const,
      position: { x: 1.0, y: 2.0, z: 0.0 },
      radius: 0.65,
    };

    const topBefore = cloth.getVertexPosition(4, 0, new Vector3());
    for (let i = 0; i < 45; i++) {
      wind.update(1 / 60);
      cloth.step(1 / 60, wind, [collider]);
    }
    const topAfter = cloth.getVertexPosition(4, 0, new Vector3());
    const botAfter = cloth.getVertexPosition(4, 8, new Vector3());

    // Top pinned edge stays strictly anchored
    expect(topAfter.x).toBeCloseTo(topBefore.x, 5);
    expect(topAfter.y).toBeCloseTo(topBefore.y, 5);
    expect(topAfter.z).toBeCloseTo(topBefore.z, 5);

    // Wind along +Z billows free bottom edge forward into +Z
    expect(botAfter.z).toBeGreaterThan(0.25);

    // Sphere collider keeps all free cloth vertices outside radius
    const center = new Vector3(collider.position.x, collider.position.y, collider.position.z);
    const p = new Vector3();
    for (let r = 1; r <= cloth.rows; r++) {
      for (let c = 0; c <= cloth.cols; c++) {
        cloth.getVertexPosition(c, r, p);
        expect(p.distanceTo(center)).toBeGreaterThanOrEqual(collider.radius - 1e-3);
      }
    }

    // All interleaved normals are finite unit vectors
    for (let i = 0; i < cloth.vertexCount; i++) {
      const o = i * 8;
      const len = Math.hypot(
        cloth.vertexData[o + 3] ?? 0,
        cloth.vertexData[o + 4] ?? 0,
        cloth.vertexData[o + 5] ?? 0,
      );
      expect(Number.isFinite(len)).toBe(true);
      expect(len).toBeCloseTo(1.0, 3);
    }
  });

  it('builds curved 3D grass blades, scatters meadows deterministically with masks, and decays trample wakes', () => {
    const blade = createGrassBladeGeometry('test-blade');
    expect(blade.primitives[0]?.vertexCount).toBe(7);
    expect(blade.primitives[0]?.triangleCount).toBe(5);

    const opts = {
      count: 200,
      minX: -10,
      maxX: 10,
      minZ: -10,
      maxZ: 10,
      seed: 1234,
      getHeightAt: (x: number, z: number) => 0.5 + x * 0.02 + z * 0.01,
      canPlaceAt: (x: number, z: number) => Math.hypot(x, z) > 2.5,
    };
    const a = scatterGrassField(opts);
    const b = scatterGrassField(opts);
    expect(a.instanceCount).toBe(200);
    expect(a.instanceData.length).toBe(200 * GRASS_INSTANCE_STRIDE);
    expect(a.instanceData).toEqual(b.instanceData);

    // Every placed blade honors the exclusion mask
    for (let i = 0; i < a.instanceCount; i++) {
      const x = a.instanceData[i * GRASS_INSTANCE_STRIDE] ?? 0;
      const z = a.instanceData[i * GRASS_INSTANCE_STRIDE + 2] ?? 0;
      expect(Math.hypot(x, z)).toBeGreaterThan(2.5);
    }

    const trail = new GrassTrampleTrail({ recoveryRate: 1.5, stampSpacing: 0.5 });
    trail.updatePrimary({ x: 0, y: 0, z: 0 }, 1.2, 0.05);
    trail.updatePrimary({ x: 1.0, y: 0, z: 0 }, 1.2, 0.05);
    expect(trail.interactors[0]?.x).toBeCloseTo(1.0, 5);
    expect(trail.interactors[1]?.radius ?? 0).toBeGreaterThan(0.5);

    // Spring recovery smoothly decays trail radii back to 0 when stationary
    for (let i = 0; i < 60; i++) {
      trail.updatePrimary({ x: 1.0, y: 0, z: 0 }, 1.2, 0.1);
    }
    expect(trail.interactors[1]?.radius).toBe(0);
  });

  it('constructs procedural multi-branch oak, pine, and blossom dynamic tree geometries cleanly', () => {
    for (const archetype of ['oak', 'pine', 'blossom'] as const) {
      const tree = createDynamicTreeGeometry({
        id: `test-${archetype}`,
        archetype,
        height: 6.8,
        seed: 77,
      });
      expect(tree.treeHeight).toBeCloseTo(6.8, 4);
      expect(tree.trunkMesh.primitives[0]?.triangleCount ?? 0).toBeGreaterThan(80);
      expect(tree.canopyMesh.primitives[0]?.triangleCount ?? 0).toBeGreaterThan(400);
      expect(tree.canopyMesh.bounds.max.y).toBeGreaterThan(tree.treeHeight * 0.85);

      // Verify outward CCW triangle winding aligns with stored outward vertex normals
      for (const mesh of [tree.trunkMesh, tree.canopyMesh]) {
        const prim = mesh.primitives[0];
        if (!prim?.indices) continue;
        const v = prim.vertices.data;
        const idx = prim.indices;
        let positive = 0;
        let negative = 0;
        for (let t = 0; t < idx.length; t += 3) {
          const i0 = (idx[t] ?? 0) * 8;
          const i1 = (idx[t + 1] ?? 0) * 8;
          const i2 = (idx[t + 2] ?? 0) * 8;
          const e1x = (v[i1] ?? 0) - (v[i0] ?? 0);
          const e1y = (v[i1 + 1] ?? 0) - (v[i0 + 1] ?? 0);
          const e1z = (v[i1 + 2] ?? 0) - (v[i0 + 2] ?? 0);
          const e2x = (v[i2] ?? 0) - (v[i0] ?? 0);
          const e2y = (v[i2 + 1] ?? 0) - (v[i0 + 1] ?? 0);
          const e2z = (v[i2 + 2] ?? 0) - (v[i0 + 2] ?? 0);
          const fx = e1y * e2z - e1z * e2y;
          const fy = e1z * e2x - e1x * e2z;
          const fz = e1x * e2y - e1y * e2x;
          if (Math.hypot(fx, fy, fz) < 1e-6) continue;
          const nx = (v[i0 + 3] ?? 0) + (v[i1 + 3] ?? 0) + (v[i2 + 3] ?? 0);
          const ny = (v[i0 + 4] ?? 0) + (v[i1 + 4] ?? 0) + (v[i2 + 4] ?? 0);
          const nz = (v[i0 + 5] ?? 0) + (v[i1 + 5] ?? 0) + (v[i2 + 5] ?? 0);
          if (fx * nx + fy * ny + fz * nz >= 0) positive++;
          else negative++;
        }
        expect(positive).toBeGreaterThan(negative * 10);
      }
    }
  });
});
