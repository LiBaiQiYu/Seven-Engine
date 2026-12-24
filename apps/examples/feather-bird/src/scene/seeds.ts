import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { ForwardRenderer, MeshHandle, RenderSubmissionItem } from '@ure/renderer-core';
import { Material } from '@ure/renderer-core';
import { colorHex } from '../mathx';
import type { Food } from '../bird/types';
import { addEllipsoid, buildStaticMesh, emptyStaticArrays } from './static-mesh';
import { addTaperedTube, vertexColorPbrMaterial } from './fx';
import { buildLineMesh } from './sketch';

// Seeds on the air: a dark spindle on a fine beak, a parachute of pale hairs.
// Click drops one where you clicked; it drifts down on a lazy breeze. The bird
// may reach out and take it, then it rides on the bill tip for a moment and
// is gone.

const MAX = 6;
const PAPPUS_R = 0.038;
const FIBERS = 44;

interface SeedState {
  id: number;
  position: Vector3;
  velocity: Vector3;
  wind: Vector3 | null;
  age: number;
  spin: number;
  phase: number;
  state: 'drift' | 'carried' | 'gone';
  carryT: number;
  swallowAt: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
  fibreSX: number;
  fibreSY: number;
  fibreSZ: number;
  quat: Quaternion;
  targetQuat: Quaternion;
  matrix: Matrix4;
  fibreMatrix: Matrix4;
  scaleVec: Vector3;
}

export interface Seeds {
  spawn(at: Vector3, wind?: Vector3 | null): void;
  pick(id: number): void;
  swallowed(id: number): void;
  food(): ReadonlyArray<Food>;
  update(
    dt: number,
    t: number,
    billTip: ((out: Vector3) => Vector3) | undefined,
    headPos?: Vector3,
  ): void;
  appendSubmissions(out: RenderSubmissionItem[], warmup?: boolean): void;
  appendSketchSubmissions(out: RenderSubmissionItem[], inkMaterial: Material): void;
  dispose(): void;
}

function buildFiberMesh(): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const top = new Vector3(0, 0.03, 0);
  const tip = new Vector3();
  const p = new Vector3();
  const side = new Vector3();
  const pushVert = (v: Vector3) => {
    pos.push(v.x, v.y, v.z);
    nor.push(0, 1, 0);
    uv.push(0.5, 0.5);
  };
  for (let i = 0; i < FIBERS; i++) {
    const a = (i / FIBERS) * Math.PI * 2 + Math.sin(i * 12.7) * 0.05;
    const lift = 0.35 + 0.12 * Math.sin(i * 3.1);
    const r = PAPPUS_R * (0.9 + 0.15 * Math.sin(i * 7.3));
    tip.set(Math.cos(a) * r, top.y + r * lift, Math.sin(a) * r);
    pushVert(top);
    pushVert(tip);
    for (const tt of [0.6, 0.78, 0.92]) {
      p.copy(top).lerp(tip, tt);
      side.set(-Math.sin(a), 0.3, Math.cos(a)).scale(r * 0.07);
      pushVert(p);
      pushVert(new Vector3(p.x + side.x, p.y + side.y, p.z + side.z));
      pushVert(p);
      pushVert(new Vector3(p.x - side.x, p.y + side.y, p.z - side.z));
    }
  }
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new Mesh('seed.fibres', 'seed.fibres', [
    new MeshPrimitive({
      id: 'seed.fibres:p',
      vertices,
      topology: 'lines',
    }),
  ]);
}

function buildSeedSolidMesh(): Mesh {
  const a = emptyStaticArrays();
  const body = colorHex(0x3a2a1c);
  const beak = colorHex(0xcfc8b4);
  addEllipsoid(a, { x: 0, y: -0.007, z: 0 }, 0.0035, 0.01, 0.0035, body, 10, 8);
  addTaperedTube(a, { x: 0, y: 0, z: 0 }, { x: 0, y: 0.03, z: 0 }, 0.0011, 0.0008, beak, 6);
  return buildStaticMesh('seed.solid', a);
}

export function createSeeds(renderer: ForwardRenderer): Seeds {
  const fiberMesh = buildFiberMesh();
  const solidMesh = buildSeedSolidMesh();
  const fiberMeshHandle: MeshHandle = renderer.uploadMesh(fiberMesh);
  const solidMeshHandle: MeshHandle = renderer.uploadMesh(solidMesh);
  const solidWireHandle: MeshHandle = renderer.uploadMesh(buildLineMesh(solidMesh));
  const fc = colorHex(0xf2f0e6);
  const fibreMat = new Material({
    id: 'seed.fibres.mat',
    shadingModel: 'unlit',
    baseColor: { r: fc.r, g: fc.g, b: fc.b, a: 0.75 },
    alphaMode: 'blend',
    blendMode: 'alpha',
    doubleSided: true,
    depthTest: true,
    depthWrite: false,
    castShadow: false,
    receiveShadow: false,
  });
  const solidMat = vertexColorPbrMaterial('seed.solid.mat', 0.75);

  const seeds: SeedState[] = [];
  const drift = new Vector3();
  const foodOut: SeedState[] = [];
  const tip = new Vector3();
  const axis = new Vector3();
  const up = new Vector3(0, 1, 0);
  const warmupMatrix = new Matrix4();
  let nextId = 1;

  const remove = (s: SeedState): void => {
    s.state = 'gone';
  };

  const spawn = (at: Vector3, wind: Vector3 | null = null): void => {
    let driftCount = 0;
    for (const s of seeds) if (s.state === 'drift') driftCount++;
    if (driftCount >= MAX) {
      const old = seeds.find((s) => s.state === 'drift');
      if (old) remove(old);
    }
    seeds.push({
      id: nextId++,
      position: at.clone(),
      velocity: new Vector3(),
      wind: wind ? wind.clone() : null,
      age: 0,
      spin: (Math.random() - 0.5) * 0.8,
      phase: Math.random() * 100,
      state: 'drift',
      carryT: 0,
      swallowAt: -1,
      rotX: (Math.random() - 0.5) * 0.4,
      rotY: Math.random() * 6.28,
      rotZ: (Math.random() - 0.5) * 0.4,
      scale: 0.01,
      fibreSX: 1,
      fibreSY: 1,
      fibreSZ: 1,
      quat: new Quaternion(),
      targetQuat: new Quaternion(),
      matrix: new Matrix4(),
      fibreMatrix: new Matrix4(),
      scaleVec: new Vector3(1, 1, 1),
    });
  };

  return {
    spawn,
    pick(id: number): void {
      const s = seeds.find((x) => x.id === id && x.state === 'drift');
      if (s) {
        s.state = 'carried';
        s.carryT = 0;
        s.swallowAt = -1;
      }
    },
    swallowed(id: number): void {
      const s = seeds.find((x) => x.id === id && x.state === 'carried');
      if (s && s.swallowAt < 0) s.swallowAt = s.carryT;
    },
    food(): ReadonlyArray<Food> {
      foodOut.length = 0;
      for (const s of seeds) if (s.state === 'drift') foodOut.push(s);
      return foodOut;
    },
    update(dt, t, billTip, headPos): void {
      for (const s of seeds) {
        if (s.state === 'gone') continue;
        s.age += dt;
        if (s.state === 'drift') {
          const k = t * 0.6 + s.phase;
          drift.set(
            Math.sin(k * 0.9) * 0.05 + Math.sin(k * 2.3) * 0.02,
            Math.sin(k * 1.7) * 0.02 - 0.035,
            Math.cos(k * 0.7) * 0.03,
          );
          if (s.wind) drift.add(s.wind);
          s.velocity.lerp(drift, 1 - Math.exp(-dt * 1.5));
          s.position.addScaledVector(s.velocity, dt);
          s.rotY += s.spin * dt;
          s.rotX = Math.sin(k * 1.3) * 0.12;
          s.rotZ = Math.cos(k * 1.1) * 0.12;
          s.scale = Math.min(1, s.scale + dt * 4);
          if (s.position.y < -1.4 || s.age > (s.wind ? 90 : 45) || Math.abs(s.position.x) > 3.2)
            remove(s);
        } else if (s.state === 'carried') {
          s.carryT += dt;
          if (billTip) {
            billTip(tip);
            s.position.copy(tip);
          }
          if (headPos) {
            axis.copy(headPos).sub(s.position);
            if (axis.lengthSq() > 1e-8) {
              axis.normalize();
              s.targetQuat.fromUnitVectors(up, axis);
              s.quat.slerp(s.targetQuat, 1 - Math.exp(-dt * 30));
            }
          }
          const fold = Math.min(1, s.carryT / 0.07);
          const sink = Math.max(0.2, 1 - s.carryT * 1.6);
          s.fibreSX = 1 - 0.85 * fold;
          s.fibreSY = 1 + 0.6 * fold;
          s.fibreSZ = 1 - 0.85 * fold;
          s.scale = sink;
          if (s.swallowAt >= 0) {
            s.scale = Math.max(0, 0.2 * (1 - (s.carryT - s.swallowAt) * 10));
            if (s.carryT - s.swallowAt > 0.1) remove(s);
          }
          if (s.carryT > 3 || !billTip) remove(s);
        }
      }
      for (let i = seeds.length - 1; i >= 0; i--) {
        if (seeds[i]?.state === 'gone') seeds.splice(i, 1);
      }
    },
    appendSubmissions(out, warmup = false): void {
      if (warmup && seeds.length === 0) {
        warmupMatrix.makeScale(0, 0, 0);
        out.push({
          mesh: solidMeshHandle,
          material: solidMat,
          worldMatrix: warmupMatrix,
          castShadow: false,
        });
        out.push({
          mesh: fiberMeshHandle,
          material: fibreMat,
          worldMatrix: warmupMatrix,
          castShadow: false,
          renderOrder: 1,
        });
        return;
      }
      for (const s of seeds) {
        if (s.state === 'gone') continue;
        if (s.state === 'drift') {
          s.quat.fromEuler(s.rotX, s.rotY, s.rotZ);
        }
        s.scaleVec.set(s.scale, s.scale, s.scale);
        s.matrix.compose(s.position, s.quat, s.scaleVec);
        out.push({
          mesh: solidMeshHandle,
          material: solidMat,
          worldMatrix: s.matrix,
          castShadow: false,
        });
        if (s.state === 'carried') {
          s.scaleVec.set(s.scale * s.fibreSX, s.scale * s.fibreSY, s.scale * s.fibreSZ);
        }
        s.fibreMatrix.compose(s.position, s.quat, s.scaleVec);
        out.push({
          mesh: fiberMeshHandle,
          material: fibreMat,
          worldMatrix: s.fibreMatrix,
          castShadow: false,
          renderOrder: 1,
        });
      }
    },
    appendSketchSubmissions(out: RenderSubmissionItem[], inkMaterial: Material): void {
      for (const s of seeds) {
        if (s.state === 'gone') continue;
        if (s.state === 'drift') {
          s.quat.fromEuler(s.rotX, s.rotY, s.rotZ);
        }
        s.scaleVec.set(s.scale, s.scale, s.scale);
        s.matrix.compose(s.position, s.quat, s.scaleVec);
        out.push({
          mesh: solidWireHandle,
          material: inkMaterial,
          worldMatrix: s.matrix,
          renderOrder: 1,
          castShadow: false,
        });
        if (s.state === 'carried') {
          s.scaleVec.set(s.scale * s.fibreSX, s.scale * s.fibreSY, s.scale * s.fibreSZ);
        }
        s.fibreMatrix.compose(s.position, s.quat, s.scaleVec);
        out.push({
          mesh: fiberMeshHandle,
          material: inkMaterial,
          worldMatrix: s.fibreMatrix,
          renderOrder: 1,
          castShadow: false,
        });
      }
    },
    dispose(): void {
      renderer.destroyMesh(fiberMeshHandle.id);
      renderer.destroyMesh(solidMeshHandle.id);
      renderer.destroyMesh(solidWireHandle.id);
    },
  };
}
