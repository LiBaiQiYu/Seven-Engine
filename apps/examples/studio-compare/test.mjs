import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radio, pose, defaults, targetY } from './src/radio.ts';
test('shared buffers retain the baseline triangle count, normals and contact plane', () => {
  const parts = radio();
  let count = 0,
    min = Infinity;
  for (const { geometry: g, name } of parts) {
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal');
    assert.equal(g.index, null);
    assert.equal(p.count, n.count);
    count += p.count / 3;
    for (let i = 0; i < p.count; i++) {
      assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)));
      assert.ok(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) < 0.001);
      if (name !== 'floor') min = Math.min(min, p.getY(i));
    }
    g.dispose();
  }
  assert.equal(count, 69872);
  assert.ok(Math.abs(min) < 1e-5);
});
test('camera orbit maintains radius, portrait framing backs away and light is independent', () => {
  const base = pose(defaults, 1.5);
  const rotated = pose({ ...defaults, yaw: 100, elevation: 30 }, 1.5);
  const radius = ({ eye: [x, y, z] }) => Math.hypot(x, y - targetY, z);
  assert.ok(Math.abs(radius(base) - radius(rotated)) < 1e-8);
  assert.ok(radius(pose(defaults, 0.7)) > radius(base));
  assert.deepEqual(base.light, rotated.light);
});
