import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { ForwardRenderer, Material, RenderSubmissionItem } from '@ure/renderer-core';
import type { Food } from '../bird/types';
import type { BugAssets } from './bug';
import { createBugAssets } from './bug';

// Now and then a gnat drifts into view: it hovers in front of the bird, darts,
// hovers again, and after a while leaves. It is food like a seed, so the bird
// may watch it and, now and then, take it. Mostly it gets away.

const ID0 = 1_000_000; // apart from the seeds' ids
const WING_BEAT = 190;

interface Gnat extends Food {
  id: number;
  position: Vector3;
  velocity: Vector3;
  home: Vector3;
  goal: Vector3;
  age: number;
  life: number;
  dartAt: number;
  phase: number;
  state: 'fly' | 'leave' | 'carried' | 'gone';
  carryT: number;
  swallowAt: number;
  dodgedUntil: number;
  tame: boolean;
  yaw: number;
  rotX: number;
  scale: number;
  quat: Quaternion;
  wingAQuat: Quaternion;
  wingBQuat: Quaternion;
  wingMat: Matrix4;
  wingMatB: Matrix4;
  matrix: Matrix4;
}

export interface Insects {
  spawn(at?: Vector3, tame?: boolean): void;
  owns(id: number): boolean;
  strike(): void;
  pick(id: number): void;
  swallowed(id: number): void;
  food(): ReadonlyArray<Food>;
  update(dt: number, t: number, billTip?: (out: Vector3) => Vector3): void;
  appendSubmissions(out: RenderSubmissionItem[], warmup?: boolean): void;
  appendSketchSubmissions(out: RenderSubmissionItem[], inkMaterial: Material): void;
  dispose(): void;
}

export function createInsects(renderer: ForwardRenderer, around: () => Vector3): Insects {
  const assets: BugAssets = createBugAssets(renderer, {
    id: 'gnat',
    bodyRadius: [0.004, 0.004, 0.011],
    bodyColor: 0x1a1612,
    wingLength: 0.016,
    wingWidth: 0.007,
    wingColor: 0xdde4dc,
    wingAlpha: 0.2,
  });
  const gnats: Gnat[] = [];
  const food: Food[] = [];
  const tip = new Vector3();
  const tmp = new Vector3();
  const toGoal = new Vector3();
  const zero = new Vector3();
  const one = new Vector3(1, 1, 1);
  const zeroScale = new Vector3(0, 0, 0);
  const identity = new Quaternion();
  const wingLocal = new Matrix4();
  const wingLocalB = new Matrix4();
  let nextId = ID0;
  let nextAt = 10 + Math.random() * 3;
  let strikeDue = false;

  const spawn = (at?: Vector3, tame = false): void => {
    const c = around();
    const home = at
      ? at.clone()
      : c
          .clone()
          .add(
            new Vector3(
              (Math.random() - 0.5) * 0.9,
              0.05 + Math.random() * 0.3,
              0.45 + Math.random() * 0.35,
            ),
          );
    const from = home.clone().add(new Vector3(Math.sign(Math.random() - 0.5) * 2.2, 0.6, -0.4));
    gnats.push({
      id: nextId++,
      position: from.clone(),
      velocity: new Vector3(),
      home,
      goal: home.clone(),
      age: 0,
      life: tame ? 16 : 6 + Math.random() * 8,
      dartAt: 0.8,
      phase: Math.random() * 100,
      state: 'fly',
      carryT: 0,
      swallowAt: -1,
      dodgedUntil: 0,
      tame,
      yaw: 0,
      rotX: 0,
      scale: 1,
      quat: new Quaternion(),
      wingAQuat: new Quaternion(),
      wingBQuat: new Quaternion(),
      wingMat: new Matrix4(),
      wingMatB: new Matrix4(),
      matrix: new Matrix4(),
    });
  };

  const remove = (g: Gnat): void => {
    g.state = 'gone';
  };

  return {
    spawn,
    owns: (id: number) => id >= ID0,
    strike(): void {
      strikeDue = true;
    },
    pick(id: number): void {
      const g = gnats.find((x) => x.id === id && (x.state === 'fly' || x.state === 'leave'));
      if (g) {
        g.state = 'carried';
        g.carryT = 0;
      }
    },
    swallowed(id: number): void {
      const g = gnats.find((x) => x.id === id && x.state === 'carried');
      if (g && g.swallowAt < 0) g.swallowAt = g.carryT;
    },
    food(): ReadonlyArray<Food> {
      food.length = 0;
      for (const g of gnats) if (g.state === 'fly' && g.age > g.dodgedUntil) food.push(g);
      return food;
    },
    update(dt, t, billTip): void {
      const strikeStarts = strikeDue;
      strikeDue = false;
      if (t > nextAt && gnats.length === 0) {
        spawn();
        nextAt = t + 20 + Math.random() * 20;
      }
      for (const g of gnats) {
        if (g.state === 'gone') continue;
        g.age += dt;
        if (g.state === 'carried') {
          g.carryT += dt;
          if (billTip) g.position.copy(billTip(tip));
          const k = g.swallowAt >= 0 ? Math.max(0, 1 - (g.carryT - g.swallowAt) * 10) : 1;
          g.scale = k;
          if ((g.swallowAt >= 0 && k <= 0) || g.carryT > 3 || !billTip) remove(g);
          continue;
        }
        if (g.state === 'fly') {
          if (g.age > g.life) {
            g.state = 'leave';
            g.goal
              .copy(g.position)
              .add(new Vector3(Math.sign(g.position.x - g.home.x || 1) * 3, 1.2, -0.5));
          } else if (g.age > g.dartAt) {
            const k = g.tame ? 0.15 : 1;
            g.goal
              .copy(g.home)
              .add(
                new Vector3(
                  (Math.random() - 0.5) * 0.4 * k,
                  (Math.random() - 0.5) * 0.25 * k,
                  (Math.random() - 0.5) * 0.3 * k,
                ),
              );
            g.dartAt = g.age + 0.6 + Math.random() * 1.8;
          }
        }
        if (
          g.state === 'fly' &&
          !g.tame &&
          g.age > g.dodgedUntil &&
          strikeStarts &&
          billTip &&
          billTip(tip).distanceTo(g.position) < 0.7 &&
          Math.random() < 0.75
        ) {
          g.dodgedUntil = g.age + 1.5;
          tmp.copy(g.position).sub(tip);
          if (tmp.lengthSq() > 1e-8) tmp.normalize();
          g.velocity.addScaledVector(tmp, 2.2);
          g.goal.copy(g.position).addScaledVector(tmp, 0.45);
          g.dartAt = g.age + 0.8;
        }
        const k = t * 3 + g.phase;
        tmp.set(
          Math.sin(k * 5.1) + Math.sin(k * 11.7) * 0.5,
          Math.sin(k * 6.3 + 1) + Math.sin(k * 13.1) * 0.4,
          Math.sin(k * 4.7 + 2),
        );
        tmp.scale(0.08);
        tmp.addScaledVector(toGoal.copy(g.goal).sub(g.position), g.state === 'leave' ? 2.5 : 6);
        g.velocity.lerp(tmp, 1 - Math.exp(-dt * 8));
        g.position.addScaledVector(g.velocity, dt);
        if (g.velocity.x * g.velocity.x + g.velocity.z * g.velocity.z > 0.01) {
          const want = Math.atan2(g.velocity.x, g.velocity.z);
          const diff = Math.atan2(Math.sin(want - g.yaw), Math.cos(want - g.yaw));
          g.yaw += diff * (1 - Math.exp(-dt * 4));
        }
        g.rotX = Math.max(-0.35, Math.min(0.35, -g.velocity.y * 0.6));
        g.quat.fromEuler(g.rotX, g.yaw, 0, 'YXZ');
        const beat = Math.sin(t * WING_BEAT + g.phase) * 0.9;
        g.wingAQuat.fromEuler(0, 0, beat);
        g.wingBQuat.fromEuler(0, Math.PI, -beat);
        if (g.state === 'leave' && g.position.distanceTo(g.home) > 2.5) remove(g);
      }
      for (let i = gnats.length - 1; i >= 0; i--) {
        if (gnats[i]?.state === 'gone') gnats.splice(i, 1);
      }
    },
    appendSubmissions(out: RenderSubmissionItem[], warmup = false): void {
      if (warmup && gnats.length === 0) {
        // Zero-scale warm-up draw to create the bug pipelines during the intro warm-up frames.
        assets.bodyMatrix.compose(zero, identity, zeroScale);
        out.push({
          mesh: assets.bodyHandle,
          material: assets.bodyMaterial,
          worldMatrix: assets.bodyMatrix,
          castShadow: false,
        });
        out.push({
          mesh: assets.wingHandle,
          material: assets.wingMaterial,
          worldMatrix: assets.bodyMatrix,
          castShadow: false,
          renderOrder: 2,
        });
        return;
      }
      for (const g of gnats) {
        if (g.state === 'gone' || g.state === 'carried') continue;
        g.matrix.compose(g.position, g.quat, one);
        out.push({
          mesh: assets.bodyHandle,
          material: assets.bodyMaterial,
          worldMatrix: g.matrix,
          castShadow: false,
        });
        // Two wing quads composed under the bug transform.
        wingLocal.compose(zero, g.wingAQuat, one);
        g.wingMat.multiplyMatrices(g.matrix, wingLocal);
        out.push({
          mesh: assets.wingHandle,
          material: assets.wingMaterial,
          worldMatrix: g.wingMat,
          castShadow: false,
          renderOrder: 2,
        });
        wingLocalB.compose(zero, g.wingBQuat, one);
        g.wingMatB.multiplyMatrices(g.matrix, wingLocalB);
        out.push({
          mesh: assets.wingHandle,
          material: assets.wingMaterial,
          worldMatrix: g.wingMatB,
          castShadow: false,
          renderOrder: 2,
        });
      }
    },
    appendSketchSubmissions(out: RenderSubmissionItem[], inkMaterial: Material): void {
      for (const g of gnats) {
        if (g.state === 'gone' || g.state === 'carried') continue;
        g.matrix.compose(g.position, g.quat, one);
        out.push({
          mesh: assets.bodyWireHandle,
          material: inkMaterial,
          worldMatrix: g.matrix,
          renderOrder: 1,
          castShadow: false,
        });
        wingLocal.compose(zero, g.wingAQuat, one);
        g.wingMat.multiplyMatrices(g.matrix, wingLocal);
        out.push({
          mesh: assets.wingWireHandle,
          material: inkMaterial,
          worldMatrix: g.wingMat,
          renderOrder: 1,
          castShadow: false,
        });
        wingLocalB.compose(zero, g.wingBQuat, one);
        g.wingMatB.multiplyMatrices(g.matrix, wingLocalB);
        out.push({
          mesh: assets.wingWireHandle,
          material: inkMaterial,
          worldMatrix: g.wingMatB,
          renderOrder: 1,
          castShadow: false,
        });
      }
    },
    dispose(): void {
      assets.dispose();
    },
  };
}
