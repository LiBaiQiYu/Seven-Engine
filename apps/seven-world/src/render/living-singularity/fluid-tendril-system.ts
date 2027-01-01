import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
} from '@ure/renderer-core';
import { deformLocalPoint } from './body-deformation';
import { createFluidMembraneShaderExtension } from './fluid-membrane-shader';
import type { FluidFlowSnapshot } from './fluid-motion-field';
import type { InterpolatedInertiaState } from './inertia-controller';
import type { MotionKinematicsSnapshot } from './motion-dynamics';

const STRAND_COUNT = 8;
const NODES_PER_STRAND = 8;
const VERTS_PER_STRAND = NODES_PER_STRAND * 2;
const TRIS_PER_STRAND = (NODES_PER_STRAND - 1) * 2;
const TOTAL_VERTS = STRAND_COUNT * VERTS_PER_STRAND;
const TOTAL_INDICES = STRAND_COUNT * TRIS_PER_STRAND * 3;

interface StrandSpec {
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorZ: number;
  readonly thickness: number;
  readonly morphAmp: number;
  readonly restDirX: number;
  readonly restDirY: number;
  readonly restDirZ: number;
  readonly segLen: number;
  readonly baseWidth: number;
  readonly sideAxisX: number;
  readonly sideAxisY: number;
  readonly sideAxisZ: number;
  readonly mass: number;
  readonly stiffness: number;
  readonly damping: number;
  readonly inertiaGain: number;
  readonly dragGain: number;
  readonly turnLagGain: number;
  readonly waveFreq: number;
  readonly wavePhase: number;
}

/** 8 heterogeneous tendrils/membranes with distinct mass, stiffness, damping, inertia & phase. */
const STRAND_SPECS: readonly StrandSpec[] = [
  // 0: Primary scythe head-crest trailing zero-G veil (viewer's LEFT +X/-Z)
  {
    anchorX: 0.24,
    anchorY: 2.86,
    anchorZ: -0.1,
    thickness: 0.38,
    morphAmp: 0.9,
    restDirX: 0.78,
    restDirY: -0.18,
    restDirZ: -0.6,
    segLen: 0.17,
    baseWidth: 0.19,
    sideAxisX: 0,
    sideAxisY: 1,
    sideAxisZ: 0,
    mass: 0.85,
    stiffness: 15.5,
    damping: 0.91,
    inertiaGain: 0.42,
    dragGain: 1.55,
    turnLagGain: 0.46,
    waveFreq: 2.15,
    wavePhase: 0,
  },
  // 1: Upper forked crest filament (light, high whip mobility)
  {
    anchorX: 0.14,
    anchorY: 2.66,
    anchorZ: -0.1,
    thickness: 0.3,
    morphAmp: 0.95,
    restDirX: 0.85,
    restDirY: 0.04,
    restDirZ: -0.52,
    segLen: 0.16,
    baseWidth: 0.13,
    sideAxisX: 0,
    sideAxisY: 1,
    sideAxisZ: 0,
    mass: 0.65,
    stiffness: 13.0,
    damping: 0.89,
    inertiaGain: 0.5,
    dragGain: 1.85,
    turnLagGain: 0.55,
    waveFreq: 2.65,
    wavePhase: 1.2,
  },
  // 2: Left shoulder sweeping dorsal wisp
  {
    anchorX: 0.66,
    anchorY: 2.24,
    anchorZ: -0.16,
    thickness: 0.3,
    morphAmp: 0.88,
    restDirX: 0.82,
    restDirY: -0.12,
    restDirZ: -0.56,
    segLen: 0.165,
    baseWidth: 0.17,
    sideAxisX: 0,
    sideAxisY: 1,
    sideAxisZ: 0,
    mass: 0.95,
    stiffness: 14.5,
    damping: 0.9,
    inertiaGain: 0.45,
    dragGain: 1.7,
    turnLagGain: 0.5,
    waveFreq: 1.95,
    wavePhase: 2.1,
  },
  // 3: Left forearm-to-claw perforated web membrane (+X, stiffer/heavier)
  {
    anchorX: 0.82,
    anchorY: 1.66,
    anchorZ: 0.12,
    thickness: 0.46,
    morphAmp: 0.72,
    restDirX: 0.16,
    restDirY: -0.88,
    restDirZ: 0.44,
    segLen: 0.13,
    baseWidth: 0.25,
    sideAxisX: 0.35,
    sideAxisY: 0,
    sideAxisZ: -0.94,
    mass: 1.25,
    stiffness: 20.0,
    damping: 0.87,
    inertiaGain: 0.32,
    dragGain: 1.2,
    turnLagGain: 0.36,
    waveFreq: 2.4,
    wavePhase: 2.9,
  },
  // 4: Right forearm-to-claw elongated perforated dripping web (-X, softer/longer)
  {
    anchorX: -1.04,
    anchorY: 1.62,
    anchorZ: 0.08,
    thickness: 0.32,
    morphAmp: 0.92,
    restDirX: -0.26,
    restDirY: -0.86,
    restDirZ: 0.42,
    segLen: 0.145,
    baseWidth: 0.29,
    sideAxisX: 0.38,
    sideAxisY: 0,
    sideAxisZ: 0.92,
    mass: 1.0,
    stiffness: 16.5,
    damping: 0.88,
    inertiaGain: 0.4,
    dragGain: 1.48,
    turnLagGain: 0.44,
    waveFreq: 2.28,
    wavePhase: 3.7,
  },
  // 5: Left rear vortex outer gossamer ribbon (+X/-Z)
  {
    anchorX: 0.42,
    anchorY: 0.88,
    anchorZ: -0.1,
    thickness: 0.28,
    morphAmp: 0.94,
    restDirX: 0.78,
    restDirY: -0.45,
    restDirZ: -0.42,
    segLen: 0.17,
    baseWidth: 0.22,
    sideAxisX: 0,
    sideAxisY: 1,
    sideAxisZ: 0,
    mass: 0.8,
    stiffness: 11.8,
    damping: 0.9,
    inertiaGain: 0.56,
    dragGain: 2.05,
    turnLagGain: 0.62,
    waveFreq: 1.72,
    wavePhase: 4.5,
  },
  // 6: Right front vortex gossamer curl (-X/+Z)
  {
    anchorX: -0.44,
    anchorY: 0.92,
    anchorZ: 0.16,
    thickness: 0.28,
    morphAmp: 0.96,
    restDirX: -0.74,
    restDirY: -0.48,
    restDirZ: 0.46,
    segLen: 0.17,
    baseWidth: 0.24,
    sideAxisX: 0,
    sideAxisY: 1,
    sideAxisZ: 0,
    mass: 0.88,
    stiffness: 11.0,
    damping: 0.91,
    inertiaGain: 0.6,
    dragGain: 2.18,
    turnLagGain: 0.68,
    waveFreq: 2.08,
    wavePhase: 5.3,
  },
  // 7: Lower right curling skirt lace membrane (bridges tail hook & vortex)
  {
    anchorX: -0.58,
    anchorY: 0.56,
    anchorZ: 0.32,
    thickness: 0.22,
    morphAmp: 1.0,
    restDirX: -0.52,
    restDirY: -0.35,
    restDirZ: -0.78,
    segLen: 0.14,
    baseWidth: 0.26,
    sideAxisX: 0.15,
    sideAxisY: 0.98,
    sideAxisZ: 0.1,
    mass: 0.72,
    stiffness: 10.2,
    damping: 0.92,
    inertiaGain: 0.66,
    dragGain: 2.35,
    turnLagGain: 0.74,
    waveFreq: 1.86,
    wavePhase: 6.1,
  },
];

interface StrandState {
  readonly pos: Float32Array;
  readonly prev: Float32Array;
  readonly prevRender: Float32Array;
  initialized: boolean;
}

/**
 * Headless zero-GC fixed-step XPBD/Verlet simulation for Enigma's 8 heterogeneous
 * tendrils/membranes. Roots lock to the deformed body via `deformLocalPoint(...)`
 * while mid/tip nodes respond to world acceleration surge, drag, and angular sweep.
 */
export class FluidTendrilSimulation {
  public readonly strands: StrandState[] = [];
  public readonly positions = new Float32Array(TOTAL_VERTS * 3);
  public readonly normals = new Float32Array(TOTAL_VERTS * 3);
  public readonly uvs = new Float32Array(TOTAL_VERTS * 2);
  public readonly interleaved = new Float32Array(TOTAL_VERTS * 8);
  public readonly indices = new Uint16Array(TOTAL_INDICES);
  private readonly anchorLocal = { x: 0, y: 0, z: 0 };

  public constructor() {
    let idxCursor = 0;
    for (let s = 0; s < STRAND_COUNT; s++) {
      this.strands.push({
        pos: new Float32Array(NODES_PER_STRAND * 3),
        prev: new Float32Array(NODES_PER_STRAND * 3),
        prevRender: new Float32Array(NODES_PER_STRAND * 3),
        initialized: false,
      });
      const baseV = s * VERTS_PER_STRAND;
      for (let n = 0; n < NODES_PER_STRAND; n++) {
        const vFrac = n / (NODES_PER_STRAND - 1);
        const uvOff = (baseV + n * 2) * 2;
        this.uvs[uvOff] = 0;
        this.uvs[uvOff + 1] = vFrac;
        this.uvs[uvOff + 2] = 1;
        this.uvs[uvOff + 3] = vFrac;
        if (n < NODES_PER_STRAND - 1) {
          const a = baseV + n * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          this.indices[idxCursor++] = a;
          this.indices[idxCursor++] = b;
          this.indices[idxCursor++] = c;
          this.indices[idxCursor++] = b;
          this.indices[idxCursor++] = d;
          this.indices[idxCursor++] = c;
        }
      }
    }
  }

  public reset(): void {
    for (let s = 0; s < this.strands.length; s++) {
      const st = this.strands[s];
      if (st) st.initialized = false;
    }
  }

  public stepFixed(
    originX: number,
    originY: number,
    originZ: number,
    yaw: number,
    simTimeSec: number,
    heroScale: number,
    fixedDt: number,
    castEnergy: number,
    channelEnergy: number,
    kin: MotionKinematicsSnapshot | null,
    inertia: InterpolatedInertiaState | null,
    tipLagFactor = 1.0,
    activeStrandCount = STRAND_COUNT,
  ): void {
    const dt = Math.min(0.033, Math.max(0.001, fixedDt));
    const dt2 = dt * dt;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const spreadBoost = 1 + castEnergy * 0.25 + channelEnergy * 0.55;

    const wVx = kin?.worldVx ?? 0;
    const wVz = kin?.worldVz ?? 0;
    const wAx = kin?.worldAx ?? 0;
    const wAz = kin?.worldAz ?? 0;
    const angVel = kin?.angularVel ?? 0;

    for (let s = 0; s < STRAND_COUNT; s++) {
      const spec = STRAND_SPECS[s];
      const st = this.strands[s];
      if (!spec || !st) continue;

      if (s >= activeStrandCount) {
        st.prevRender.set(st.pos);
        continue;
      }

      const isArmWeb = s === 3 || s === 4;
      const baseAx = spec.anchorX * (isArmWeb ? spreadBoost : 1);
      const baseAy = spec.anchorY + (isArmWeb ? channelEnergy * 0.35 : 0);
      const baseAz = spec.anchorZ;

      // Lock strand root directly to the deformed body surface!
      if (inertia) {
        deformLocalPoint(
          baseAx,
          baseAy,
          baseAz,
          spec.thickness,
          spec.morphAmp,
          inertia,
          tipLagFactor,
          this.anchorLocal,
        );
      } else {
        this.anchorLocal.x = baseAx;
        this.anchorLocal.y = baseAy;
        this.anchorLocal.z = baseAz;
      }

      const axW = originX + (this.anchorLocal.x * cosY + this.anchorLocal.z * sinY) * heroScale;
      const ayW = originY + this.anchorLocal.y * heroScale;
      const azW = originZ + (-this.anchorLocal.x * sinY + this.anchorLocal.z * cosY) * heroScale;

      const rdx = (spec.restDirX * cosY + spec.restDirZ * sinY) * spreadBoost;
      const rdz = (-spec.restDirX * sinY + spec.restDirZ * cosY) * spreadBoost;
      const rdy = spec.restDirY;
      const segLen = spec.segLen * heroScale;

      const jumpDistSq =
        (axW - (st.pos[0] ?? 0)) ** 2 +
        (ayW - (st.pos[1] ?? 0)) ** 2 +
        (azW - (st.pos[2] ?? 0)) ** 2;
      if (!st.initialized || jumpDistSq > 16) {
        st.initialized = true;
        for (let n = 0; n < NODES_PER_STRAND; n++) {
          const px = axW + rdx * segLen * n;
          const py = ayW + rdy * segLen * n;
          const pz = azW + rdz * segLen * n;
          const o = n * 3;
          st.pos[o] = px;
          st.pos[o + 1] = py;
          st.pos[o + 2] = pz;
          st.prev[o] = px;
          st.prev[o + 1] = py;
          st.prev[o + 2] = pz;
          st.prevRender[o] = px;
          st.prevRender[o + 1] = py;
          st.prevRender[o + 2] = pz;
        }
        continue;
      }

      st.prevRender.set(st.pos);
      st.pos[0] = axW;
      st.pos[1] = ayW;
      st.pos[2] = azW;
      st.prev[0] = axW;
      st.prev[1] = ayW;
      st.prev[2] = azW;

      const invMass = 1 / spec.mass;
      for (let n = 1; n < NODES_PER_STRAND; n++) {
        const o = n * 3;
        const frac = n / (NODES_PER_STRAND - 1);
        const px = st.pos[o] ?? axW;
        const py = st.pos[o + 1] ?? ayW;
        const pz = st.pos[o + 2] ?? azW;
        const vx = (px - (st.prev[o] ?? px)) * spec.damping;
        const vy = (py - (st.prev[o + 1] ?? py)) * spec.damping;
        const vz = (pz - (st.prev[o + 2] ?? pz)) * spec.damping;
        st.prev[o] = px;
        st.prev[o + 1] = py;
        st.prev[o + 2] = pz;

        // Ambient zero-G wave + rest spring
        const wave = Math.sin(
          simTimeSec * (spec.waveFreq + channelEnergy * 2.6) + n * 0.82 + spec.wavePhase,
        );
        const wave2 = Math.cos(
          simTimeSec * (spec.waveFreq * 0.74) + n * 0.65 + spec.wavePhase * 1.3,
        );
        const targetX = axW + rdx * segLen * n;
        const targetY = ayW + rdy * segLen * n;
        const targetZ = azW + rdz * segLen * n;
        const freeScale = 0.25 + frac * 1.15;

        // World acceleration surge (backward on accel, FORWARD overshoot on SuddenStop!)
        const rx = px - originX;
        const rz = pz - originZ;
        // Cross product omega x r = (0, angVel, 0) x (rx, 0, rz) = (angVel * rz, 0, -angVel * rx)
        // Fluid lags opposite to rotational sweep -> subtract tangent velocity
        const tanX = -angVel * rz * spec.turnLagGain;
        const tanZ = angVel * rx * spec.turnLagGain;

        const fx =
          (targetX - px) * spec.stiffness +
          wave * 1.65 +
          (-wVx * spec.dragGain - wAx * spec.inertiaGain + tanX) * freeScale;
        const fy = (targetY - py) * spec.stiffness + wave2 * 0.85;
        const fz =
          (targetZ - pz) * spec.stiffness +
          wave2 * 1.45 +
          (-wVz * spec.dragGain - wAz * spec.inertiaGain + tanZ) * freeScale;

        st.pos[o] = px + vx + fx * invMass * dt2;
        st.pos[o + 1] = py + vy + fy * invMass * dt2;
        st.pos[o + 2] = pz + vz + fz * invMass * dt2;
      }

      // 3 XPBD distance + soft bend constraint iterations (prevents tearing/snapping!)
      for (let iter = 0; iter < 3; iter++) {
        for (let n = 1; n < NODES_PER_STRAND; n++) {
          const p0 = (n - 1) * 3;
          const p1 = n * 3;
          const dx = (st.pos[p1] ?? 0) - (st.pos[p0] ?? 0);
          const dy = (st.pos[p1 + 1] ?? 0) - (st.pos[p0 + 1] ?? 0);
          const dz = (st.pos[p1 + 2] ?? 0) - (st.pos[p0 + 2] ?? 0);
          const len = Math.hypot(dx, dy, dz);
          if (len > 1e-5) {
            const compliance = 0.08;
            const diff = ((len - segLen) / len) * (1 / (1 + compliance));
            st.pos[p1] = (st.pos[p1] ?? 0) - dx * diff;
            st.pos[p1 + 1] = (st.pos[p1 + 1] ?? 0) - dy * diff;
            st.pos[p1 + 2] = (st.pos[p1 + 2] ?? 0) - dz * diff;
          }
          // Soft 2-hop bend resistance keeps fluid ribbons graceful rather than kinked
          if (n >= 2) {
            const pPrev = (n - 2) * 3;
            const bdx = (st.pos[p1] ?? 0) - (st.pos[pPrev] ?? 0);
            const bdy = (st.pos[p1 + 1] ?? 0) - (st.pos[pPrev + 1] ?? 0);
            const bdz = (st.pos[p1 + 2] ?? 0) - (st.pos[pPrev + 2] ?? 0);
            const bLen = Math.hypot(bdx, bdy, bdz);
            const minBend = segLen * 1.45;
            if (bLen > 1e-5 && bLen < minBend) {
              const push = ((minBend - bLen) / bLen) * 0.22;
              st.pos[p1] = (st.pos[p1] ?? 0) + bdx * push;
              st.pos[p1 + 1] = (st.pos[p1 + 1] ?? 0) + bdy * push;
              st.pos[p1 + 2] = (st.pos[p1 + 2] ?? 0) + bdz * push;
            }
          }
        }
      }
    }
  }

  /** Build interpolated ribbon vertex buffer for rendering (zero heap allocations). */
  public buildRenderGeometry(
    yaw: number,
    heroScale: number,
    alpha: number,
    activeStrandCount = STRAND_COUNT,
  ): void {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let s = 0; s < STRAND_COUNT; s++) {
      const spec = STRAND_SPECS[s];
      const st = this.strands[s];
      if (!spec || !st) continue;
      const visible = s < activeStrandCount;
      const sx = spec.sideAxisX * cosY + spec.sideAxisZ * sinY;
      const sy = spec.sideAxisY;
      const sz = -spec.sideAxisX * sinY + spec.sideAxisZ * cosY;
      const baseV = s * VERTS_PER_STRAND;

      for (let n = 0; n < NODES_PER_STRAND; n++) {
        const o = n * 3;
        const cx = (st.prevRender[o] ?? 0) + ((st.pos[o] ?? 0) - (st.prevRender[o] ?? 0)) * t;
        const cy =
          (st.prevRender[o + 1] ?? 0) + ((st.pos[o + 1] ?? 0) - (st.prevRender[o + 1] ?? 0)) * t;
        const cz =
          (st.prevRender[o + 2] ?? 0) + ((st.pos[o + 2] ?? 0) - (st.prevRender[o + 2] ?? 0)) * t;
        const vFrac = n / (NODES_PER_STRAND - 1);
        const halfW = visible
          ? spec.baseWidth *
            heroScale *
            (1 - vFrac * 0.7) *
            (0.76 + 0.3 * Math.sin(vFrac * Math.PI))
          : 0;

        let nx = 0;
        let ny = 1;
        let nz = 0;
        if (visible) {
          const nextO = n < NODES_PER_STRAND - 1 ? o + 3 : o - 3;
          const sign = n < NODES_PER_STRAND - 1 ? 1 : -1;
          const pxN =
            (st.prevRender[nextO] ?? cx) +
            ((st.pos[nextO] ?? cx) - (st.prevRender[nextO] ?? cx)) * t;
          const pyN =
            (st.prevRender[nextO + 1] ?? cy) +
            ((st.pos[nextO + 1] ?? cy) - (st.prevRender[nextO + 1] ?? cy)) * t;
          const pzN =
            (st.prevRender[nextO + 2] ?? cz) +
            ((st.pos[nextO + 2] ?? cz) - (st.prevRender[nextO + 2] ?? cz)) * t;
          const tx = (pxN - cx) * sign;
          const ty = (pyN - cy) * sign;
          const tz = (pzN - cz) * sign;
          nx = ty * sz - tz * sy;
          ny = tz * sx - tx * sz;
          nz = tx * sy - ty * sx;
          const nLen = Math.hypot(nx, ny, nz);
          if (nLen > 1e-5) {
            nx /= nLen;
            ny /= nLen;
            nz /= nLen;
          } else {
            nx = 0;
            ny = 1;
            nz = 0;
          }
        }

        const vA = (baseV + n * 2) * 3;
        const vB = vA + 3;
        this.positions[vA] = cx - sx * halfW;
        this.positions[vA + 1] = cy - sy * halfW;
        this.positions[vA + 2] = cz - sz * halfW;
        this.positions[vB] = cx + sx * halfW;
        this.positions[vB + 1] = cy + sy * halfW;
        this.positions[vB + 2] = cz + sz * halfW;

        this.normals[vA] = nx;
        this.normals[vA + 1] = ny;
        this.normals[vA + 2] = nz;
        this.normals[vB] = nx;
        this.normals[vB + 1] = ny;
        this.normals[vB + 2] = nz;

        const iA = (baseV + n * 2) * 8;
        const iB = iA + 8;
        this.interleaved[iA] = this.positions[vA] ?? 0;
        this.interleaved[iA + 1] = this.positions[vA + 1] ?? 0;
        this.interleaved[iA + 2] = this.positions[vA + 2] ?? 0;
        this.interleaved[iA + 3] = nx;
        this.interleaved[iA + 4] = ny;
        this.interleaved[iA + 5] = nz;
        this.interleaved[iA + 6] = 0;
        this.interleaved[iA + 7] = vFrac;

        this.interleaved[iB] = this.positions[vB] ?? 0;
        this.interleaved[iB + 1] = this.positions[vB + 1] ?? 0;
        this.interleaved[iB + 2] = this.positions[vB + 2] ?? 0;
        this.interleaved[iB + 3] = nx;
        this.interleaved[iB + 4] = ny;
        this.interleaved[iB + 5] = nz;
        this.interleaved[iB + 6] = 1;
        this.interleaved[iB + 7] = vFrac;
      }
    }
  }

  /** Legacy single-step convenience helper used by existing unit tests. */
  public update(
    originX: number,
    originY: number,
    originZ: number,
    yaw: number,
    simTimeSec: number,
    heroScale: number,
    dt: number,
    castEnergy: number,
    channelEnergy: number,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.stepFixed(
      originX,
      originY,
      originZ,
      yaw,
      simTimeSec,
      heroScale,
      safeDt > 0 ? safeDt : 1 / 60,
      castEnergy,
      channelEnergy,
      null,
      null,
    );
    this.buildRenderGeometry(yaw, heroScale, 1);
  }
}

interface MembraneSlot {
  readonly sim: FluidTendrilSimulation;
  readonly mesh: MeshHandle;
  readonly material: Material;
}

/**
 * Pooled GPU renderer for 8 heterogeneous XPBD/Verlet fluid tendrils and membranes.
 */
export class FluidTendrilSystem {
  private readonly slots: MembraneSlot[] = [];
  private readonly identity = new Matrix4();

  public constructor(renderer: ForwardRenderer, fluidFieldTex: TextureHandle, maxSlots = 2) {
    const baseExt = createFluidMembraneShaderExtension();
    for (let i = 0; i < maxSlots; i++) {
      const sim = new FluidTendrilSimulation();
      sim.update(0, 0, 0, 0, 0, 1, 0.016, 0, 0);
      const id = `sw.ls.v3.membranes.${i}`;
      const meshDesc = new Mesh(id, id, [
        new MeshPrimitive({
          id: `${id}.prim`,
          vertices: createInterleavedVertexBuffer(sim.positions, sim.normals, sim.uvs),
          indices: sim.indices,
        }),
      ]);
      const mesh = renderer.uploadMesh(meshDesc, true);
      const firstSlot = this.slots[0];
      const material =
        i === 0 || !firstSlot
          ? new Material({
              id: `sw.ls.v3.mat.membrane.${i}`,
              shadingModel: 'pbr',
              baseColorTexture: fluidFieldTex,
              transmission: 0.46,
              ior: 1.32,
              refractionThickness: 0.35,
              chromaticDispersion: 0.18,
              roughness: 0.06,
              metallic: 0.18,
              fresnelRimColor: { r: 0.22, g: 0.52, b: 1.0, a: 1 },
              fresnelRimIntensity: 0.2,
              fresnelPower: 3.1,
              refractionTint: { r: 0.22, g: 0.12, b: 0.44, a: 1 },
              refractionDepthPrePass: false,
              doubleSided: true,
              depthTest: true,
              depthWrite: false,
              castShadow: false,
              receiveShadow: false,
              shaderExtension: baseExt,
            })
          : firstSlot.material.clone(`sw.ls.v3.mat.membrane.${i}`);
      this.slots.push({ sim, mesh, material });
    }
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const first = this.slots[0];
    return first
      ? [
          {
            mesh: first.mesh,
            material: first.material,
            worldMatrix: this.identity,
            castShadow: false,
          },
        ]
      : [];
  }

  public getSimulation(slotIndex: number): FluidTendrilSimulation | undefined {
    return this.slots[slotIndex]?.sim;
  }

  public submitSlot(
    renderer: ForwardRenderer,
    out: RenderSubmissionItem[],
    slotIndex: number,
    yaw: number,
    simTimeSec: number,
    heroScale: number,
    alpha: number,
    castEnergy: number,
    channelEnergy: number,
    stealthFactor: number,
    stasisFactor: number,
    hitFlash: number,
    flow: FluidFlowSnapshot,
    inertia: InterpolatedInertiaState,
    activeStrandCount: number,
    refractionEnabled: boolean,
  ): void {
    const slot = this.slots[slotIndex];
    if (!slot || !refractionEnabled || activeStrandCount <= 0) return;
    slot.sim.buildRenderGeometry(yaw, heroScale, alpha, activeStrandCount);
    renderer.updateMeshVertices(slot.mesh.id, 0, slot.sim.interleaved);
    const ext = slot.material.shaderExtension;
    if (ext) {
      ext.uniforms[0] = simTimeSec;
      ext.uniforms[1] = castEnergy;
      ext.uniforms[2] = channelEnergy;
      ext.uniforms[3] = stealthFactor;
      ext.uniforms[4] = stasisFactor;
      ext.uniforms[5] = hitFlash;
      ext.uniforms[6] = flow.flowEnergy;
      ext.uniforms[7] = flow.flowSwirl;
      ext.uniforms[8] = flow.flowAdvX;
      ext.uniforms[9] = flow.flowAdvY;
      ext.uniforms[10] = inertia.turnBank;
      ext.uniforms[11] = inertia.stretchAmount;
    }
    out.push({
      mesh: slot.mesh,
      material: slot.material,
      worldMatrix: this.identity,
      castShadow: false,
      renderOrder: 6,
    });
  }
}
