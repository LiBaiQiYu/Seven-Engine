import { expect, it } from 'vitest';
import { Quaternion, SeededRandom, Vector3 } from '@ure/math';
import {
  PhysicsWorld,
  SpatialHashBroadPhase,
  createBoxShape,
  createSphereShape,
} from '@ure/physics';

const dt = 1 / 60;
function setup(enabled = true, y = 0, z = 0, x = -1, speed = 120) {
  const world = new PhysicsWorld({ gravity: null, sphereBoxSweep: enabled });
  const box = world.addBody({ id: 'box', type: 'static', shape: createBoxShape(0.05, 1, 1) });
  const ball = world.addBody({
    id: 'ball',
    shape: createSphereShape(0.1),
    linearDamping: 0,
    position: { x, y, z },
    linearVelocity: { x: speed, y: 0, z: 0 },
  });
  return { world, ball, box };
}

it('stops a fast sphere at the entry face and emits one enter followed by exit', () => {
  const { world, ball } = setup();
  const phases: string[] = [];
  world.onCollision((e) => phases.push(e.phase));
  const stats = world.step(dt);
  expect({ contacts: stats.contactCount, x: ball.position.x < 0 }).toEqual({
    contacts: 1,
    x: true,
  });
  expect(ball.position.x).toBeCloseTo(-0.15, 5);
  expect(ball.linearVelocity.x).toBeCloseTo(-30);
  expect(ball.previousPosition.x).toBe(-1);
  expect(world.getCollisionEvents()[0]?.normal.x).toBeCloseTo(1);
  expect(world.getCollisionEvents()[0]?.point.x).toBeCloseTo(-0.05);
  world.step(dt);
  world.step(dt);
  expect(phases).toEqual(['enter', 'exit']);
});

it('rejects misses, exact tangency, and paths through only the expanded AABB corner', () => {
  for (const [y, z] of [
    [1.2, 0],
    [1.1, 0],
    [1.08, 1.08],
  ] as const) {
    const { world, ball } = setup(true, y, z);
    expect(world.step(dt).contactCount).toBe(0);
    expect(ball.position.x).toBeCloseTo(1);
  }
});

it('uses rounded edge and corner contact positions', () => {
  for (const [y, z] of [
    [1.08, 0],
    [1.06, 1.06],
  ] as const) {
    const { world, ball } = setup(true, y, z);
    expect(world.step(dt).contactCount).toBe(1);
    const offset = Math.sqrt(0.01 - (y - 1) ** 2 - Math.max(0, z - 1) ** 2);
    expect(ball.position.x).toBeCloseTo(-0.05 - offset, 5);
    expect(ball.linearVelocity.y).toBeGreaterThan(0);
  }
});

it('allows separation from an initial overlap but blocks deeper motion', () => {
  const leaving = setup(true, 0, 0, -0.14, -120);
  expect(leaving.world.step(dt).contactCount).toBe(0);
  expect(leaving.ball.position.x).toBeCloseTo(-2.14);
  const closing = setup(true, 0, 0, -0.14);
  expect(closing.world.step(dt).contactCount).toBe(1);
  expect(closing.ball.linearVelocity.x).toBeLessThan(0);
  expect(closing.ball.position.x).toBeLessThan(-0.13);
});

it('selects the nearest eligible box independent of insertion order and filters both masks', () => {
  for (const ignore of ['none', 'ball', 'box']) {
    const { world, ball } = setup();
    const nearer = world.addBody({
      id: 'near',
      type: 'static',
      shape: createBoxShape(0.05, 1, 1),
      position: { x: -0.5, y: 0, z: 0 },
      collisionGroup: 2,
    });
    if (ignore === 'ball') ball.collisionMask = 1;
    if (ignore === 'box') nearer.collisionMask = 0;
    expect(world.step(dt).contactCount).toBe(1);
    expect(ball.position.x).toBeCloseTo(ignore === 'none' ? -0.65 : -0.15, 5);
  }
});

it('handles rotated boxes, a reverse approach and the spatial hash', () => {
  const world = new PhysicsWorld({
    gravity: null,
    sphereBoxSweep: true,
    broadPhase: new SpatialHashBroadPhase(0.5),
  });
  const s = Math.SQRT1_2;
  world.addBody({
    id: 'wall',
    type: 'static',
    shape: createBoxShape(0.05, 1, 1),
    rotation: new Quaternion().fromAxisAngle(Vector3.UP, Math.PI / 4),
  });
  const ball = world.addBody({
    id: 'ball',
    shape: createSphereShape(0.1),
    position: { x: s, y: 0, z: -s },
    linearVelocity: { x: -120 * s, y: 0, z: 120 * s },
  });
  expect(world.step(dt).contactCount).toBe(1);
  expect(ball.position.x).toBeCloseTo(0.15 * s, 5);
  expect(ball.linearVelocity.x).toBeGreaterThan(0);
  expect(ball.linearVelocity.z).toBeLessThan(0);
});

it('leaves trigger overlap events discrete and never stops either trigger participant', () => {
  for (const sensor of ['box', 'ball']) {
    const world = new PhysicsWorld({ gravity: null, sphereBoxSweep: true });
    world.addBody({
      id: 'box',
      type: 'static',
      isTrigger: sensor === 'box',
      shape: createBoxShape(0.05, 1, 1),
    });
    const ball = world.addBody({
      id: 'ball',
      type: 'dynamic',
      isTrigger: sensor === 'ball',
      shape: createSphereShape(0.1),
      linearDamping: 0,
      position: { x: -1, y: 0, z: 0 },
      linearVelocity: { x: 120, y: 0, z: 0 },
    });
    const phases: string[] = [];
    world.onTrigger((e) => phases.push(e.phase));
    world.step(dt);
    expect(ball.position.x).toBeCloseTo(1);
    expect(phases).toEqual([]);
    for (const speed of [-60, 0, 60]) {
      ball.linearVelocity.x = speed;
      world.step(dt);
      expect(world.getCollisionEvents()).toHaveLength(0);
      expect(ball.linearVelocity.x).toBe(speed);
    }
    expect(phases).toEqual(['enter', 'stay', 'exit']);
  }
});

it('replays identical seeded inputs and preserves low-speed discrete results', () => {
  function trace(enabled: boolean, speed: number) {
    const random = new SeededRandom(42);
    const { world, ball } = setup(enabled, random.nextRange(-0.5, 0.5), 0, -1, speed);
    const samples = [];
    for (let i = 0; i < 80; i++) {
      world.step(dt);
      samples.push([ball.position.x, ball.linearVelocity.x, world.getCollisionEvents()[0]?.phase]);
    }
    return samples;
  }
  expect(trace(true, 120)).toEqual(trace(true, 120));
  const slow = trace(false, 1);
  expect(slow.some((row) => row[2] === 'enter')).toBe(true);
  expect(trace(true, 1)).toEqual(slow);
});

it('keeps the optional path disabled by default', () => {
  const world = new PhysicsWorld({ gravity: null });
  const other = setup(false);
  for (const body of other.world.getBodies()) world.addBody(body);
  const result = world.step(dt);
  const baseline = setup(false);
  expect(result.contactCount).toBe(baseline.world.step(dt).contactCount);
  expect(other.ball.position.x).toBe(baseline.ball.position.x);
});

it('agrees with an independent dense distance check on oblique seeded paths', () => {
  const rng = new SeededRandom(604);
  const { world, ball } = setup();
  let hits = 0;
  for (let i = 0; i < 160; i++) {
    const y = rng.nextRange(-1.5, 1.5),
      z = rng.nextRange(-1.5, 1.5);
    const dy = rng.nextRange(-2, 2),
      dz = rng.nextRange(-2, 2);
    ball.position.set(-1, y, z);
    ball.linearVelocity.set(120, dy / dt, dz / dt);
    ball.angularVelocity.set(0, 0, 0);
    let entry = -1;
    for (let j = 0; j <= 4096; j++) {
      const t = j / 4096;
      const dx = Math.max(0, Math.abs(-1 + 2 * t) - 0.05);
      const ey = Math.max(0, Math.abs(y + dy * t) - 1);
      const ez = Math.max(0, Math.abs(z + dz * t) - 1);
      if (dx * dx + ey * ey + ez * ez < 0.01) {
        entry = t;
        break;
      }
    }
    const count = world.step(dt).contactCount;
    expect(count).toBe(entry < 0 ? 0 : 1);
    if (entry >= 0) {
      hits++;
      expect(Math.abs(ball.position.x - (-1 + 2 * entry))).toBeLessThan(0.0005);
    }
  }
  expect(hits).toBeGreaterThan(30);
  expect(hits).toBeLessThan(130);
});
