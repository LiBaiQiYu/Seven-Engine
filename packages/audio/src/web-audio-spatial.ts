import type { Vec3Like } from '@ure/math';
import type {
  WebAudioContextLike,
  WebAudioParamLike,
  WebAudioPannerNodeLike,
} from './web-audio-types';

export function setAudioParamSmooth(
  param: WebAudioParamLike,
  value: number,
  now: number,
  tc = 0.015,
): void {
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, now, tc);
  } else {
    param.value = value;
  }
}

function setAudioParamImmediate(param: WebAudioParamLike, value: number, now: number): void {
  if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
  if (typeof param.setValueAtTime === 'function') param.setValueAtTime(value, now);
  else param.value = value;
}

function setVec3(
  xParam: WebAudioParamLike,
  yParam: WebAudioParamLike,
  zParam: WebAudioParamLike,
  v: Vec3Like,
  now: number,
  immediate: boolean,
): void {
  const set = (p: WebAudioParamLike, val: number): void =>
    immediate ? setAudioParamImmediate(p, val, now) : setAudioParamSmooth(p, val, now, 0.02);
  set(xParam, v.x);
  set(yParam, v.y);
  set(zParam, v.z);
}

/** Syncs the native Web Audio listener position/orientation with the platform-agnostic pose. */
export function applyWebAudioListenerPose(
  ctx: WebAudioContextLike | null,
  position: Vec3Like,
  forward: Vec3Like,
  up: Vec3Like,
  immediate = false,
): void {
  const listener = ctx?.listener;
  if (!ctx || !listener) return;
  const now = ctx.currentTime;
  if (listener.positionX && listener.positionY && listener.positionZ) {
    setVec3(listener.positionX, listener.positionY, listener.positionZ, position, now, immediate);
  } else if (typeof listener.setPosition === 'function') {
    listener.setPosition(position.x, position.y, position.z);
  }
  if (
    listener.forwardX &&
    listener.forwardY &&
    listener.forwardZ &&
    listener.upX &&
    listener.upY &&
    listener.upZ
  ) {
    setVec3(listener.forwardX, listener.forwardY, listener.forwardZ, forward, now, immediate);
    setVec3(listener.upX, listener.upY, listener.upZ, up, now, immediate);
  } else if (typeof listener.setOrientation === 'function') {
    listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
  }
}

/**
 * Positions an HRTF/equalpower PannerNode one unit from the listener along the source direction.
 * Gain attenuation is handled by `computeSpatialAcoustic`; the panner only contributes direction.
 */
export function applyWebAudioPannerDirection(
  panner: WebAudioPannerNodeLike,
  ctx: WebAudioContextLike,
  pan: number,
  position: Vec3Like | undefined,
  listenerPos: Vec3Like,
  immediate = false,
): void {
  let dx = pan;
  let dy = 0;
  let dz = -Math.sqrt(Math.max(0.01, 1 - pan * pan));
  if (position) {
    const vx = position.x - listenerPos.x;
    const vy = position.y - listenerPos.y;
    const vz = position.z - listenerPos.z;
    const len = Math.hypot(vx, vy, vz);
    if (len > 1e-3) {
      dx = vx / len;
      dy = vy / len;
      dz = vz / len;
    }
  }
  const px = listenerPos.x + dx;
  const py = listenerPos.y + dy;
  const pz = listenerPos.z + dz;
  const now = ctx.currentTime;
  if (panner.positionX && panner.positionY && panner.positionZ) {
    setVec3(
      panner.positionX,
      panner.positionY,
      panner.positionZ,
      { x: px, y: py, z: pz },
      now,
      immediate,
    );
  } else if (typeof panner.setPosition === 'function') {
    panner.setPosition(px, py, pz);
  }
}
