import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { SeededRandom, Vector3 } from '@ure/math';
import {
  RigidBody,
  SpatialHashBroadPhase,
  createSphereShape,
  createBoxShape,
  createPlaneShape,
} from '@ure/physics';

// Use the same bodies, math, cell size and caller-owned output for both versions.
const ref = '48ea5ceee9eae230ace694b75946f3d461152a75';
mkdirSync('dist', { recursive: true });
const path = join(mkdtempSync('dist/hash-'), 'legacy.ts');
writeFileSync(path, execFileSync('git', ['show', ref + ':packages/physics/src/broad-phase.ts']));
const { SpatialHashBroadPhase: Legacy } = await import(pathToFileURL(path).href);

function scene(span) {
  const rng = new SeededRandom(604);
  const bodies = [new RigidBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) })];
  for (let i = 0; i < 128; i++) {
    bodies.push(
      new RigidBody({
        id: String(i),
        shape: i % 2 ? createSphereShape(0.5) : createBoxShape(1.25, 0.5, 0.75),
        position: {
          x: rng.nextRange(-span, span),
          y: rng.nextRange(-span, span),
          z: rng.nextRange(-span, span),
        },
        isTrigger: i % 11 === 0,
        collisionGroup: 1 << (i % 3),
        collisionMask: i % 4 === 0 ? 2 : 7,
      }),
    );
  }
  return bodies;
}

async function sample(run) {
  const session = new Session();
  session.connect();
  try {
    await session.post('HeapProfiler.startSampling', {
      samplingInterval: 4096,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    });
    run(500);
    const { profile } = await session.post('HeapProfiler.stopSampling');
    function sum(node, inside) {
      const active = inside || node.callFrame.functionName === 'computePairs';
      return node.children.reduce((s, child) => s + sum(child, active), active ? node.selfSize : 0);
    }
    return sum(profile.head, false);
  } finally {
    session.disconnect();
  }
}

for (const span of [32, 4, 1]) {
  const bodies = scene(span);
  const before = new Legacy(1),
    after = new SpatialHashBroadPhase(1);
  const a = [],
    b = [];
  let pairs = 0;
  for (let frame = 0; frame < 20; frame++) {
    for (const body of bodies) {
      if (body.isDynamic) {
        body.position.x += 0.125;
        body.updateDerivedState();
      }
    }
    pairs = before.computePairs(bodies, a);
    assert.equal(after.computePairs(bodies, b), pairs);
    for (let i = 0; i < pairs; i++) {
      assert.equal(a[i].bodyA, b[i].bodyA);
      assert.equal(a[i].bodyB, b[i].bodyB);
    }
  }
  const time = (phase, out, n) => {
    const start = performance.now();
    for (let i = 0; i < n; i++) phase.computePairs(bodies, out);
    return Number((((performance.now() - start) * 1000) / n).toFixed(3));
  };
  const A = (n) => time(before, a, n),
    B = (n) => time(after, b, n);
  const n = span === 1 ? 100 : 400;
  A(300);
  B(300);
  const control = [A(n), A(n)];
  const old = [],
    current = [];
  for (let i = 0; i < 5; i++) {
    if (i % 2 === 0) old.push(A(n));
    current.push(B(n));
    if (i % 2 === 1) old.push(A(n));
  }
  const visits = [...before.cells.values()].reduce((s, bucket) => s + bucket.length, 0);
  const capacity = after.capacityBytes;
  const oldBytes = await sample(A);
  const newBytes = await sample(B);
  assert.equal(after.capacityBytes, capacity);
  after.release();
  assert.equal(after.capacityBytes, 0);
  console.log(
    JSON.stringify({
      span,
      pairs,
      n,
      visits,
      buckets: before.cells.size,
      control,
      old,
      current,
      capacity,
      released: after.capacityBytes,
      oldBytes,
      newBytes,
    }),
  );
}
