import { bench, describe } from 'vitest';
import { EcsWorld, defineComponent } from '@ure/ecs';
import { PhysicsWorld, createHeightfieldShape, createSphereShape } from '@ure/physics';
import { generateProceduralHeightmap } from '@ure/terrain';

const Pos = defineComponent<{ x: number; y: number; z: number }>('BenchPos');
const Vel = defineComponent<{ vx: number; vy: number; vz: number }>('BenchVel');
const Stat = defineComponent<{ hp: number; armor: number }>('BenchStat');

describe('@ure/ecs & Heightfield Physics Microbenchmarks', () => {
  const world = new EcsWorld();
  for (let i = 0; i < 1000; i++) {
    const e = world.createEntity();
    world.setComponent(e, Pos, { x: i, y: 0, z: i * 0.5 });
    world.setComponent(e, Vel, { vx: 1, vy: 0, vz: -0.5 });
    if (i % 2 === 0) world.setComponent(e, Stat, { hp: 100, armor: 5 });
  }

  bench('ECS: 1,000 entities 3-component sparse-set query (forEach3)', () => {
    world.forEach3(Pos, Vel, Stat, (_e, p, v, s) => {
      p.x += v.vx * 0.016;
      p.z += v.vz * 0.016;
      s.hp = s.hp > 0 ? s.hp : 100;
    });
  });

  const hm = generateProceduralHeightmap({
    cellsX: 64,
    cellsZ: 64,
    worldWidth: 48,
    worldDepth: 48,
  });
  const hfWorld = new PhysicsWorld();
  hfWorld.addBody({
    id: 'terrain',
    shape: createHeightfieldShape({
      widthSamples: hm.widthSamples,
      depthSamples: hm.depthSamples,
      worldWidth: hm.worldWidth,
      worldDepth: hm.worldDepth,
      originX: hm.originX,
      originZ: hm.originZ,
      heights: hm.heights,
    }),
  });
  for (let i = 0; i < 50; i++) {
    const a = (i / 50) * Math.PI * 2;
    hfWorld.addBody({
      id: `s-${i}`,
      shape: createSphereShape(0.35),
      position: { x: Math.cos(a) * 12, y: 6, z: Math.sin(a) * 12 },
      mass: 1,
    });
  }

  bench('Physics: 50 dynamic spheres on 65x65 HeightfieldCollider (1/60s)', () => {
    hfWorld.step(1 / 60);
  });
});
