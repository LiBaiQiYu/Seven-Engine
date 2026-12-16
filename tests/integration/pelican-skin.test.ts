import { describe, it, expect, vi } from 'vitest';
import { CpuSkinner } from '@ure/animation';
import { CapabilityRegistry } from '@ure/core';
import { ForwardRenderer, MockRenderBackend } from '@ure/renderer-core';
import { Workshop } from '../../apps/examples/pelican-ride/src/workshop';
import { RideMotion, rideSpec } from '../../apps/examples/pelican-ride/src/motion';
import { createCoastBird } from '../../apps/examples/pelican-ride/src/coast-bird';
import { createBrassBird } from '../../apps/examples/pelican-ride/src/brass-bird';

describe('Pelican GPU rig inputs', () => {
  it.each(['brass', 'coast'] as const)(
    'deforms the actual %s vertices and keeps joints attached',
    (era) => {
      const backend = new MockRenderBackend();
      backend.initialize(new CapabilityRegistry());
      const renderer = new ForwardRenderer(backend);
      const upload = vi.spyOn(renderer, 'uploadMesh');
      try {
        const shop = new Workshop(12, era);
        const pose = era === 'brass' ? createBrassBird(shop) : createCoastBird(shop);
        const items = shop.upload(renderer);
        for (const [mesh] of upload.mock.calls) {
          for (const primitive of mesh.primitives) {
            if (!primitive.vertices.data.every(Number.isFinite))
              throw Error('Invalid vertex in ' + mesh.id);
          }
        }
        const cpu = new CpuSkinner();
        const ride = RideMotion.story(era);
        ride.advance(era === 'brass' ? 28 : 42, 48);
        pose(ride, ride.travelTime);
        const rig = items
          .filter((item) => item.jointMatrices)
          .map((item) => {
            const mesh = upload.mock.calls.find(([m]) => m.id === item.mesh.id)?.[0];
            const primitive = mesh?.primitives[0],
              palette = item.jointMatrices;
            if (!primitive?.skinning || !palette) throw Error('Missing skinned primitive');
            const { weights, joints } = primitive.skinning;
            let blended = 0;
            for (let i = 0; i < weights.length; i += 4) {
              let sum = 0;
              for (let j = i; j < i + 4; j++) {
                const weight = weights[j] ?? NaN;
                if (weight < 0 || (joints[j] ?? Infinity) >= palette.length / 16)
                  throw Error('Invalid skin');
                sum += weight;
                if (weight > 0 && weight < 1) blended++;
              }
              if (!(Math.abs(sum - 1) < 1e-6)) throw Error('Unnormalized vertex');
            }
            expect(blended).toBeGreaterThan(0);
            const { data, strideBytes, vertexCount } = primitive.vertices;
            const input = {
              restVertices: data,
              joints,
              weights,
              strideFloats: strideBytes / 4,
              vertexCount,
            };
            return { item, input, palette, out: new Float32Array(data.length) };
          });
        expect(rig).toHaveLength(6);
        expect(new Set(rig.map((r) => r.palette)).size).toBe(6);
        const spec = rideSpec(era);
        let maxError = 0;
        for (let frame = 0; frame < 90; frame++) {
          ride.advance(1 / 60, 48);
          pose(ride, ride.travelTime);
          for (const { item, palette, input, out } of rig) {
            cpu.skin(input, palette, out);
            if (!out.every(Number.isFinite)) throw Error('Nonfinite skin');
            const e = item.worldMatrix.elements;
            const z = e[14] ?? 0;
            if (palette.length === 112) continue;
            const leg = z > 0 ? ride.near : ride.far;
            const knee = Math.abs(z) === 45;
            const x = knee ? leg.kneeX : era === 'coast' ? 418 : 375;
            const y = knee ? leg.kneeY : era === 'coast' ? 346 : 205;
            const at = knee ? spec.thigh : era === 'coast' ? 156 : 77;
            // Opposite points on a skinned cross-section must straddle the IK target.
            const stride = input.strideFloats;
            const index = input.restVertices.findIndex((v, i) => i % stride === 0 && v === at);
            if (index < 0) throw Error('Missing contact ring');
            const mid = (axis: number) =>
              ((out[index + axis] ?? NaN) + (out[index + 6 * stride + axis] ?? NaN)) * 0.5;
            maxError = Math.max(
              maxError,
              Math.hypot((e[12] ?? 0) + mid(0) - x, (e[13] ?? 0) + mid(1) + y),
            );
          }
        }
        expect(maxError).toBeLessThan(0.0001);
      } finally {
        upload.mockRestore();
        renderer.dispose();
        backend.dispose();
      }
    },
  );
});
