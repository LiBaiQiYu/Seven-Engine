import { it, expect } from 'vitest';
import { Ray, Vector3 } from '@ure/math';
import { SanctuaryDecals } from '../../apps/examples/atmosphere-showcase/src/sanctuary-decals';
import { pickWalkableSurface } from '../../apps/examples/atmosphere-showcase/src/sanctuary-scene';

it('picks the nearest tread even when the floor intersection lies behind the altar', () => {
  const ray = new Ray();
  const hit = new Vector3();
  ray.origin.set(0, 1.96, 0);
  ray.direction.set(0, -1, -4).normalize();
  expect(pickWalkableSurface(ray, hit)).toBe(true);
  expect(hit.y).toBeCloseTo(0.96);
  expect(hit.z).toBeCloseTo(-4);
  ray.origin.x = 5;
  expect(pickWalkableSurface(ray, hit)).toBe(true);
  expect(hit.y).toBeCloseTo(0);
  ray.direction.set(0, 1, 0);
  expect(pickWalkableSurface(ray, hit)).toBe(false);
  ray.direction.set(1, 0, 0);
  expect(pickWalkableSurface(ray, hit)).toBe(false);
});

it('keeps preset decals and retires only the oldest live stamps at capacity and expiry', () => {
  const decals = new SanctuaryDecals([
    { id: 'floor', position: Vector3.ZERO, size: new Vector3(1, 1, 1) },
  ]);
  const list = decals.drawList;
  for (let i = 0; i < 24; i++) decals.stamp('crack', i, 0, 0);
  decals.update(1, 1);
  decals.stamp('puddle', 0, 0, 0);
  expect(list.length).toBe(25);
  expect(list[1]?.id).toBe('stamp-crack-2');
  const newest = list[24];
  decals.update(25, 26);
  expect(decals.drawList).toBe(list);
  expect(list.length).toBe(2);
  expect(list[1]).toBe(newest);
  expect(newest?.age).toBe(25);
  decals.update(1, 27);
  expect(list.map((d) => d.id)).toEqual(['floor']);
  expect(list[0]?.phase).toBe(27);
});
