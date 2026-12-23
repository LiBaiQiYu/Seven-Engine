import { describe, expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { Matrix4 } from '@ure/math';
import { ForwardRenderer, MockRenderBackend } from '@ure/renderer-core';
import {
  BirdFeathers,
  type FeatherParents,
} from '../../apps/examples/pelican-ride/src/bird-feathers';
import { createBrassBird } from '../../apps/examples/pelican-ride/src/brass-bird';
import { createCoastBird } from '../../apps/examples/pelican-ride/src/coast-bird';
import { RideMotion } from '../../apps/examples/pelican-ride/src/motion';
import { Workshop } from '../../apps/examples/pelican-ride/src/workshop';

function createRenderer() {
  const backend = new MockRenderBackend();
  backend.initialize(new CapabilityRegistry());
  return { backend, renderer: new ForwardRenderer(backend) };
}

function parentsAt(x: number, y: number, yaw: number): FeatherParents {
  const make = (px: number, py: number, angle: number) => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // Column-major transform matching `Joint.pose`: local Y is up while drawing Y points down.
    return new Matrix4().set(c, s, 0, px, -s, c, 0, -py, 0, 0, 1, 0, 0, 0, 0, 1);
  };
  return {
    torso: make(x, y, yaw),
    neck: make(x + 12, y - 24, yaw * 0.5),
    head: make(x + 28, y - 40, -yaw * 0.25),
  };
}

function expectFiniteInstances(feathers: BirdFeathers): void {
  const batch = feathers.current;
  expect(batch.instanceCount).toBe(feathers.count);
  expect(batch.instanceData).toHaveLength(batch.instanceCount * 20);
  for (let i = 0; i < batch.instanceCount; i++) {
    const base = i * 20;
    for (let j = 0; j < 16; j++) {
      expect(Number.isFinite(batch.instanceData[base + j] ?? Number.NaN)).toBe(true);
    }
    expect(batch.instanceData[base + 19]).toBe(1);
    const tint = batch.instanceData.subarray(base + 16, base + 19);
    expect(Math.min(...tint)).toBeGreaterThan(0.15);
    expect(Math.max(...tint)).toBeLessThanOrEqual(1.15);
  }
}

describe('Pelican instanced plumage', () => {
  it.each(['brass', 'coast'] as const)(
    'packs deterministic translucent feather instances for the %s bird',
    (era) => {
      const first = createRenderer();
      const second = createRenderer();
      try {
        const feathers = new BirdFeathers(first.renderer, era, 12);
        const twin = new BirdFeathers(second.renderer, era, 12);
        expect(feathers.count).toBeGreaterThan(200);
        expect(feathers.material.subsurface?.strength).toBeGreaterThan(0.5);
        expect(feathers.material.cullMode).toBe('none');
        expect(feathers.material.subsurface?.color.r).toBe(1);
        expect(first.renderer.getMeshHandle(feathers.meshId)).toBe(feathers.current.mesh);
        expect(feathers.current.castShadow).toBe(false);

        const parents = parentsAt(40, -120, 0.25);
        const version = feathers.current.version ?? 0;
        feathers.pose(parents, 3.25, 1.4);
        twin.pose(parents, 3.25, 1.4);
        expect(feathers.current.version ?? 0).toBeGreaterThan(version);
        expectFiniteInstances(feathers);
        expect(twin.current.instanceCount).toBe(feathers.current.instanceCount);
        for (let i = 0; i < feathers.current.instanceData.length; i += 13) {
          expect(twin.current.instanceData[i] ?? 0).toBeCloseTo(
            feathers.current.instanceData[i] ?? 0,
            5,
          );
        }

        // Basis columns stay orthonormal after parent placement and wind flutter.
        const world = new Matrix4();
        const data = feathers.current.instanceData;
        for (let i = 0; i < feathers.current.instanceCount; i += 17) {
          const base = i * 20;
          world.set(
            data[base] ?? 0,
            data[base + 4] ?? 0,
            data[base + 8] ?? 0,
            data[base + 12] ?? 0,
            data[base + 1] ?? 0,
            data[base + 5] ?? 0,
            data[base + 9] ?? 0,
            data[base + 13] ?? 0,
            data[base + 2] ?? 0,
            data[base + 6] ?? 0,
            data[base + 10] ?? 0,
            data[base + 14] ?? 0,
            0,
            0,
            0,
            1,
          );
          const e = world.elements;
          const x = [e[0] ?? 0, e[1] ?? 0, e[2] ?? 0] as const;
          const y = [e[4] ?? 0, e[5] ?? 0, e[6] ?? 0] as const;
          const z = [e[8] ?? 0, e[9] ?? 0, e[10] ?? 0] as const;
          const dot = (a: readonly number[], b: readonly number[]) =>
            (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
          expect(dot(x, y)).toBeCloseTo(0, 4);
          expect(dot(x, z)).toBeCloseTo(0, 4);
          expect(dot(y, z)).toBeCloseTo(0, 4);
        }
      } finally {
        first.renderer.dispose();
        first.backend.dispose();
        second.renderer.dispose();
        second.backend.dispose();
      }
    },
  );

  it.each(['brass', 'coast'] as const)(
    'tracks animated %s parents and reacquires its mesh after device recovery',
    (era) => {
      const { backend, renderer } = createRenderer();
      try {
        const feathers = new BirdFeathers(renderer, era, 12);
        const shop = new Workshop(12, era);
        const bird =
          era === 'brass' ? createBrassBird(shop, feathers) : createCoastBird(shop, feathers);
        shop.upload(renderer);
        const ride = RideMotion.story(era);
        ride.advance(era === 'brass' ? 26 : 42, 48);
        const beforeVersion = feathers.current.version ?? 0;
        bird(ride, ride.travelTime);
        expect(feathers.current.version ?? 0).toBe(beforeVersion + 1);
        expectFiniteInstances(feathers);
        const sample =
          (feathers.current.instanceData[12] ?? 0) + (feathers.current.instanceData[13] ?? 0);
        for (let frame = 0; frame < 12; frame++) {
          ride.advance(1 / 30, 48);
          bird(ride, ride.travelTime);
        }
        expectFiniteInstances(feathers);
        const moved =
          Math.abs(
            (feathers.current.instanceData[12] ?? 0) +
              (feathers.current.instanceData[13] ?? 0) -
              sample,
          ) + Math.abs((feathers.current.instanceData[14] ?? 0) - 0);
        expect(moved).toBeGreaterThan(0.01);

        backend.simulateContextLost();
        backend.simulateContextRestored();
        const staleMesh = feathers.current.mesh;
        feathers.refresh(renderer);
        expect(feathers.current.mesh).not.toBe(staleMesh);
        expect(feathers.current.mesh).toBe(renderer.getMeshHandle(feathers.meshId));
        expect(feathers.current.version ?? 0).toBeGreaterThan(beforeVersion + 1);
        bird(ride, ride.travelTime);
        expectFiniteInstances(feathers);
      } finally {
        renderer.dispose();
        backend.dispose();
      }
    },
  );
});
