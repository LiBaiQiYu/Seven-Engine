import type { SingularityMotionOverride } from './singularity-types';

export type MotionTestId =
  | 'rest_form'
  | 'rest_launch'
  | 'reverse'
  | 'orbit'
  | 'accel'
  | 'stop'
  | 'turn'
  | 'highspeed'
  | 'spininplace'
  | 'idle_recover'
  | 'auto';

export interface MotionScenarioMeta {
  readonly id: MotionTestId;
  readonly label: string;
  readonly durationSec: number;
  readonly description: string;
}

export const MOTION_TEST_SCENARIOS: readonly MotionScenarioMeta[] = [
  {
    id: 'rest_form',
    label: 'V9 水浪静止',
    durationSec: 10.0,
    description: '长期静止趋近概念图水浪手臂与接地浪涌形态',
  },
  {
    id: 'rest_launch',
    label: 'V9 静止启动',
    durationSec: 9.0,
    description: '静止成体后突然 +9.5 m/s 启动解体与重聚',
  },
  {
    id: 'reverse',
    label: 'A 直线往返',
    durationSec: 3.4,
    description: '向东 +9.5 m/s 瞬间反向向西 -9.5 m/s',
  },
  { id: 'turn', label: 'B 连续转向', durationSec: 5.5, description: 'S 形弯道连续世界空间惯性' },
  {
    id: 'spininplace',
    label: 'C 原地旋转',
    durationSec: 4.8,
    description: '零平移 ±4.8 rad/s 检验朝向解耦',
  },
  {
    id: 'stop',
    label: 'D 突然急停',
    durationSec: 4.5,
    description: '9.5 m/s 急停前向超前与静止形态重组',
  },
  { id: 'orbit', label: 'E 黑洞环绕', durationSec: 8.0, description: '悬停黑洞 360° 俯仰环绕观察' },
  { id: 'accel', label: 'F 持续加速', durationSec: 4.5, description: '0 → 10.5 m/s 后向流体拉伸' },
  {
    id: 'highspeed',
    label: '高速巡航',
    durationSec: 5.5,
    description: '13.5 m/s 椭圆巡航与动态包围盒',
  },
  {
    id: 'idle_recover',
    label: '静止恢复',
    durationSec: 4.5,
    description: '冲击后引力重新捕获与旋涡循环',
  },
  { id: 'auto', label: 'Auto 自动循环', durationSec: 4.5, description: '依次循环 V7 核心场景' },
];

export interface MotionScenarioSample {
  readonly activeId: Exclude<MotionTestId, 'auto'>;
  readonly phaseTimeSec: number;
  readonly override: SingularityMotionOverride;
}

const AUTO_SEQUENCE: readonly Exclude<MotionTestId, 'auto'>[] = [
  'rest_form',
  'rest_launch',
  'reverse',
  'turn',
  'spininplace',
  'stop',
  'orbit',
];

const CENTER_X = 0;
const CENTER_Z = 0;

export function parseMotionTestId(raw: string | null): MotionTestId | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (
    v === 'rest_form' ||
    v === 'rest_launch' ||
    v === 'reverse' ||
    v === 'orbit' ||
    v === 'accel' ||
    v === 'stop' ||
    v === 'turn' ||
    v === 'highspeed' ||
    v === 'spininplace' ||
    v === 'idle_recover' ||
    v === 'auto'
  ) {
    return v;
  }
  return null;
}

/** Deterministic kinematic trajectory evaluator for Test A–F (zero allocations when sampling into caller). */
export function evaluateMotionScenario(
  mode: MotionTestId,
  elapsedSec: number,
  sampleHeight: (x: number, z: number) => number,
): MotionScenarioSample {
  let activeId: Exclude<MotionTestId, 'auto'> = mode === 'auto' ? 'accel' : mode;
  let t = Math.max(0, elapsedSec);

  if (mode === 'auto') {
    const slotDur = 4.5;
    const idx = Math.floor(t / slotDur) % AUTO_SEQUENCE.length;
    activeId = AUTO_SEQUENCE[idx] ?? 'accel';
    t = t % slotDur;
  }

  let x = CENTER_X;
  let z = CENTER_Z;
  let vx = 0;
  let vz = 0;
  let yaw = 0;
  let yawRate = 0;
  let cameraYaw: number | undefined;
  let cameraPitchDeg: number | undefined;
  let cameraDistance: number | undefined;

  switch (activeId) {
    case 'rest_form': {
      // V7 Test A: long-duration stillness letting fluid self-organize into living concept sculpture
      x = CENTER_X;
      z = CENTER_Z;
      vx = 0;
      vz = 0;
      yaw = 0;
      yawRate = 0;
      break;
    }
    case 'rest_launch': {
      // V7 Test D: 0..4.2s living rest -> 4.2..6.2s sudden +9.5 m/s East launch -> 6.2..9.0s re-settle
      const lt = t % 9.0;
      if (lt < 4.2) {
        x = CENTER_X - 4.0;
        vx = 0;
      } else if (lt < 6.2) {
        const launchT = lt - 4.2;
        const ramp = Math.min(1, launchT / 0.16);
        vx = 9.5 * ramp;
        x =
          CENTER_X -
          4.0 +
          (launchT < 0.16 ? 0.5 * vx * launchT : 0.5 * 9.5 * 0.16 + (launchT - 0.16) * 9.5);
      } else {
        vx = 0;
        x = CENTER_X - 4.0 + 0.5 * 9.5 * 0.16 + (2.0 - 0.16) * 9.5;
      }
      z = CENTER_Z;
      vz = 0;
      yaw = Math.PI * 0.5;
      yawRate = 0;
      break;
    }
    case 'reverse': {
      // V6 Test A: East +9.5 m/s for 1.35s, then instant 180° reversal West -9.5 m/s for 1.85s
      const cycleDur = 3.2;
      const lt = t % cycleDur;
      const sprintDur = 1.35;
      const sprintV = 9.5;
      if (lt < sprintDur) {
        vx = sprintV;
        x = CENTER_X - 6.4 + sprintV * lt;
        yaw = Math.PI * 0.5;
      } else {
        const revT = lt - sprintDur;
        vx = -sprintV;
        x = CENTER_X - 6.4 + sprintV * sprintDur - sprintV * revT;
        yaw = -Math.PI * 0.5;
      }
      z = CENTER_Z;
      vz = 0;
      yawRate = 0;
      break;
    }
    case 'orbit': {
      // V6 Test E: stationary hovering singularity with smooth 360° + elevation camera orbit
      x = CENTER_X;
      z = CENTER_Z;
      vx = 0;
      vz = 0;
      yaw = 0;
      yawRate = 0;
      cameraYaw = t * 0.78;
      cameraPitchDeg = 22 + Math.sin(t * 0.52) * 16;
      cameraDistance = 5.4;
      break;
    }
    case 'accel': {
      // Smooth ramp 0 -> 10.5 m/s over 3.2s, brief hold, loop cleanly
      const lt = t % 4.5;
      const travelT = Math.min(lt, 3.2);
      const a = 3.28; // reaches ~10.5 m/s
      if (lt <= 3.2) {
        const s = 0.5 * a * travelT * travelT;
        vx = a * travelT;
        x = CENTER_X - 10 + s;
      } else {
        const holdT = lt - 3.2;
        const maxV = a * 3.2;
        vx = maxV;
        x = CENTER_X - 10 + 0.5 * a * 3.2 * 3.2 + maxV * holdT;
      }
      z = CENTER_Z;
      vz = 0;
      yaw = Math.PI * 0.5;
      yawRate = 0;
      break;
    }
    case 'stop': {
      // Sprint 9.5 m/s for 1.35s, then instant halt (0 m/s) for 3.15s overshoot/rebound window
      const lt = t % 4.5;
      const sprintDur = 1.35;
      const sprintV = 9.5;
      if (lt < sprintDur) {
        const ramp = Math.min(1, lt / 0.25);
        vx = sprintV * ramp;
        x = CENTER_X - 6.5 + Math.min(lt, 0.25) * sprintV * 0.5 + Math.max(0, lt - 0.25) * sprintV;
      } else {
        vx = 0;
        x = CENTER_X - 6.5 + 0.25 * sprintV * 0.5 + (sprintDur - 0.25) * sprintV;
      }
      z = CENTER_Z;
      vz = 0;
      yaw = Math.PI * 0.5;
      yawRate = 0;
      break;
    }
    case 'turn': {
      // Continuous left/right S-curve slalom at ~7.5 m/s with strong yaw reversals (±3.6 rad/s)
      const lt = t % 5.5;
      const baseV = 7.5;
      const w = 2.65;
      const ampZ = 2.9;
      x = CENTER_X - 12 + baseV * lt * 0.72;
      z = CENTER_Z + Math.sin(lt * w) * ampZ;
      vx = baseV * 0.72;
      vz = Math.cos(lt * w) * ampZ * w;
      yaw = Math.atan2(vx, vz);
      const ax = 0;
      const az = -Math.sin(lt * w) * ampZ * w * w;
      yawRate = (vz * ax - vx * az) / Math.max(0.25, vx * vx + vz * vz);
      break;
    }
    case 'highspeed': {
      // Sustained 13.5 m/s oval cruise testing volume preservation & continuity
      const rx = 8.2;
      const rz = 4.8;
      const omega = 1.85;
      const a = t * omega;
      x = CENTER_X + Math.cos(a) * rx;
      z = CENTER_Z + Math.sin(a) * rz;
      vx = -Math.sin(a) * rx * omega;
      vz = Math.cos(a) * rz * omega;
      const ax = -Math.cos(a) * rx * omega * omega;
      const az = -Math.sin(a) * rz * omega * omega;
      yaw = Math.atan2(vx, vz);
      yawRate = (vz * ax - vx * az) / Math.max(0.25, vx * vx + vz * vz);
      break;
    }
    case 'spininplace': {
      // Zero translation, alternating sharp in-place spin ±4.8 rad/s -> brief hold
      const lt = t % 4.8;
      x = CENTER_X;
      z = CENTER_Z;
      vx = 0;
      vz = 0;
      if (lt < 1.8) {
        yawRate = 4.8;
        yaw = lt * 4.8;
      } else if (lt < 2.4) {
        yawRate = 0;
        yaw = 1.8 * 4.8;
      } else if (lt < 4.2) {
        yawRate = -4.8;
        yaw = 1.8 * 4.8 - (lt - 2.4) * 4.8;
      } else {
        yawRate = 0;
        yaw = 0;
      }
      break;
    }
    case 'idle_recover': {
      // Short sharp impulse (0..0.65s) followed by complete stillness (0.65..4.5s) recovering to idle
      const lt = t % 4.5;
      if (lt < 0.65) {
        const s = lt / 0.65;
        vx = 9.0 * Math.sin(s * Math.PI * 0.5);
        x = CENTER_X - 2.2 + vx * lt * 0.5;
      } else {
        vx = 0;
        x = CENTER_X + 0.7;
      }
      z = CENTER_Z;
      vz = 0;
      yaw = Math.PI * 0.5;
      yawRate = 0;
      break;
    }
  }

  return {
    activeId,
    phaseTimeSec: t,
    override: {
      x,
      y: sampleHeight(x, z),
      z,
      yaw,
      vx,
      vz,
      yawRate,
      simTimeSec: elapsedSec,
      ...(cameraYaw !== undefined ? { cameraYaw } : {}),
      ...(cameraPitchDeg !== undefined ? { cameraPitchDeg } : {}),
      ...(cameraDistance !== undefined ? { cameraDistance } : {}),
    },
  };
}
