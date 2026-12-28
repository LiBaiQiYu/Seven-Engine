import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock, ManualFrameDriver } from '@ure/core';
import {
  FlowField,
  NAV_TOKEN,
  NavGrid,
  NavPathfinder,
  NavigationModule,
  type RvoAgentInput,
  RvoCrowdSolver,
} from '@ure/nav';

describe('@ure/nav: NavGrid, A* + String Pulling, Dynamic Obstacles, FlowField & RVO', () => {
  it('finds smooth corner-safe A* paths around cliffs/walls and supports dynamic reference-counted obstacles', () => {
    // 32x32 grid over [-16, 16]^2 with a vertical cliff wall at x in [-0.5, 0.5], except a ramp gap at z in [6, 10]
    const grid = new NavGrid({
      width: 32,
      height: 32,
      worldWidth: 32,
      worldDepth: 32,
      walkableSampler: (x, z) => !(Math.abs(x) <= 0.6 && (z < 6 || z > 10)),
    });
    const pf = new NavPathfinder(grid);

    // Path from west (-8, 0) to east (8, 0) must detour north through the z=[6,10] ramp gap
    const res = pf.findPath(-8, 0, 8, 0, { smooth: true });
    expect(res.found).toBe(true);
    expect(res.partial).toBe(false);
    expect(res.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(res.waypoints.length).toBeLessThan(12); // String-pulling collapses grid staircase!
    // Must pass near the northern ramp gap
    expect(res.waypoints.some((w) => w.z >= 5.5)).toBe(true);
    const last = res.waypoints[res.waypoints.length - 1];
    expect(last?.x).toBeCloseTo(8, 2);
    expect(last?.z).toBeCloseTo(0, 2);

    // Plug the ramp gap dynamically with two overlapping skill-wall obstacles -> path becomes unreachable/partial
    const v0 = grid.version;
    grid.addDynamicObstacle({ id: 'fissure-a', x: 0, z: 7.2, radius: 1.6 });
    grid.addDynamicObstacle({ id: 'fissure-b', x: 0, z: 8.8, radius: 1.6 });
    expect(grid.version).toBeGreaterThan(v0);

    const blocked = pf.findPath(-8, 0, 8, 0, { snapBlockedEndpoints: true });
    expect(blocked.found).toBe(false);
    expect(blocked.partial).toBe(true);

    // Removing only one obstacle still keeps overlapping cells blocked (reference counted); removing both restores ramp!
    expect(grid.removeDynamicObstacle('fissure-a')).toBe(true);
    expect(grid.isWorldWalkable(0, 8.8)).toBe(false);
    expect(grid.removeDynamicObstacle('fissure-b')).toBe(true);
    expect(grid.isWorldWalkable(0, 8.0)).toBe(true);

    const restored = pf.findPath(-8, 0, 8, 0);
    expect(restored.found).toBe(true);

    // Clicking inside a blocked wall snaps cleanly to the closest walkable edge
    const snapped = pf.findPath(-8, 0, 0, 0, { snapBlockedEndpoints: true });
    expect(snapped.found).toBe(true);
    expect(snapped.waypoints.length).toBeGreaterThan(0);
  });

  it('computes FlowField O(1) steering around walls toward a shared goal', () => {
    const grid = new NavGrid({
      width: 24,
      height: 24,
      worldWidth: 24,
      worldDepth: 24,
      walkableSampler: (x, z) => !(Math.abs(x) < 1.2 && z < 6),
    });
    const ff = new FlowField(grid);
    expect(ff.compute(7, -4)).toBe(true);

    // Simulate a unit starting at (-6, -4) following the flow field around the northern wall gap
    let ux = -6;
    let uz = -4;
    const dir = { x: 0, z: 0 };
    for (let step = 0; step < 120; step++) {
      ff.sampleDirection(ux, uz, dir);
      ux += dir.x * 0.45;
      uz += dir.z * 0.45;
      if (Math.hypot(ux - 7, uz - -4) < 1.2) break;
    }
    expect(Math.hypot(ux - 7, uz - -4)).toBeLessThan(1.5);
  });

  it('resolves head-on reciprocal collision avoidance in RvoCrowdSolver without overlap or deadlock', () => {
    const solver = new RvoCrowdSolver({ timeHorizon: 1.5, neighborDist: 5, sampleSteps: 12 });
    const posA = { x: -3.5, z: 0, vx: 3.0, vz: 0 };
    const posB = { x: 3.5, z: 0, vx: -3.0, vz: 0 };
    const velOut = new Float32Array(4);
    const dt = 1 / 30;
    let minCenterDist = Infinity;

    for (let tick = 0; tick < 90; tick++) {
      const agents: RvoAgentInput[] = [
        {
          id: 'a',
          x: posA.x,
          z: posA.z,
          vx: posA.vx,
          vz: posA.vz,
          prefVx: Math.max(-3.0, Math.min(3.0, (3.5 - posA.x) * 2)),
          prefVz: Math.max(-3.0, Math.min(3.0, -posA.z * 2)),
          radius: 0.5,
          maxSpeed: 3.2,
        },
        {
          id: 'b',
          x: posB.x,
          z: posB.z,
          vx: posB.vx,
          vz: posB.vz,
          prefVx: Math.max(-3.0, Math.min(3.0, (-3.5 - posB.x) * 2)),
          prefVz: Math.max(-3.0, Math.min(3.0, -posB.z * 2)),
          radius: 0.5,
          maxSpeed: 3.2,
        },
      ];
      solver.computeVelocities(agents, velOut);
      posA.vx = velOut[0] ?? 0;
      posA.vz = velOut[1] ?? 0;
      posB.vx = velOut[2] ?? 0;
      posB.vz = velOut[3] ?? 0;
      posA.x += posA.vx * dt;
      posA.z += posA.vz * dt;
      posB.x += posB.vx * dt;
      posB.z += posB.vz * dt;
      minCenterDist = Math.min(minCenterDist, Math.hypot(posA.x - posB.x, posA.z - posB.z));
    }

    // Agents pass each other cleanly without penetrating their combined radius (1.0m) and reach opposite sides!
    expect(minCenterDist).toBeGreaterThan(0.85);
    expect(posA.x).toBeGreaterThan(2.0);
    expect(posB.x).toBeLessThan(-2.0);
  });

  it('registers NavigationModule cleanly via NAV_TOKEN inside Engine lifecycle', async () => {
    const engine = new Engine({
      clock: new ManualClock(0),
      frameDriver: new ManualFrameDriver(),
      config: { logLevel: LogLevel.Warn },
    });
    engine.registerModule(
      new NavigationModule({
        grid: { width: 16, height: 16, worldWidth: 16, worldDepth: 16 },
      }),
    );
    await engine.initialize();
    const nav = engine.resolve(NAV_TOKEN);
    expect(nav.isWalkable(0, 0)).toBe(true);
    const p = nav.findPath(-4, -4, 4, 4);
    expect(p.found).toBe(true);
    engine.dispose();
  });

  it('checks continuous world LOS, clamps blocked points, and avoids RVO corridor oscillation', () => {
    const grid = new NavGrid({
      width: 24,
      height: 24,
      worldWidth: 24,
      worldDepth: 24,
      walkableSampler: (x, z) => !(Math.abs(x) < 0.7 && Math.abs(z) < 0.7),
    });
    expect(grid.hasWorldLineOfSight(-4, 0, 4, 0)).toBe(false);
    expect(grid.hasWorldLineOfSight(-4, 3, 4, 3, 0.5)).toBe(true);
    expect(grid.hasWorldLineOfSight(-4, 0.9, 4, 0.9, 0.5)).toBe(false);

    const clamped = { x: 0, z: 0 };
    expect(grid.clampToWalkable(0, 0, clamped, 6)).toBe(true);
    expect(grid.isWorldWalkable(clamped.x, clamped.z)).toBe(true);

    // Narrow corridor passing with velocity continuity should produce smooth sign changes (low jitter).
    const solver = new RvoCrowdSolver({ timeHorizon: 1.4, neighborDist: 4.5, sampleSteps: 10 });
    const a = { x: -3, z: 0, vx: 3.0, vz: 0 };
    const b = { x: 3, z: 0, vx: -3.0, vz: 0 };
    const out = new Float32Array(4);
    let prevSign = 0;
    let flips = 0;
    for (let t = 0; t < 60; t++) {
      solver.computeVelocities(
        [
          {
            id: 'a',
            x: a.x,
            z: a.z,
            vx: a.vx,
            vz: a.vz,
            prefVx: 3.0,
            prefVz: -a.z,
            radius: 0.55,
            maxSpeed: 3.2,
          },
          {
            id: 'b',
            x: b.x,
            z: b.z,
            vx: b.vx,
            vz: b.vz,
            prefVx: -3.0,
            prefVz: -b.z,
            radius: 0.55,
            maxSpeed: 3.2,
          },
        ],
        out,
      );
      a.vx = out[0] ?? 0;
      a.vz = out[1] ?? 0;
      b.vx = out[2] ?? 0;
      b.vz = out[3] ?? 0;
      a.x += a.vx / 30;
      a.z += a.vz / 30;
      b.x += b.vx / 30;
      b.z += b.vz / 30;
      if (Math.abs(a.vz) > 0.25) {
        const s = Math.sign(a.vz);
        if (prevSign !== 0 && s !== prevSign) flips++;
        prevSign = s;
      }
    }
    expect(flips).toBeLessThanOrEqual(2);
    expect(a.x).toBeGreaterThan(1.5);
    expect(b.x).toBeLessThan(-1.5);

    // Stationary unit holding position still yields softly only if overlapping.
    solver.computeVelocities(
      [
        { id: 'idle', x: 0, z: 0, vx: 0, vz: 0, prefVx: 0, prefVz: 0, radius: 0.6, maxSpeed: 3.0 },
        {
          id: 'mover',
          x: 0.4,
          z: 0,
          vx: -1,
          vz: 0,
          prefVx: -2,
          prefVz: 0,
          radius: 0.6,
          maxSpeed: 3.0,
        },
      ],
      out,
    );
    expect(Math.hypot(out[0] ?? 0, out[1] ?? 0)).toBeLessThanOrEqual(3.0 * 0.45 + 1e-4);
    expect(out[0] ?? 0).toBeLessThan(0);
  });
});
