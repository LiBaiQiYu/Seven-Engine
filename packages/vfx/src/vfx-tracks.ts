import { type Mesh, createPlaneGeometry } from '@ure/geometry';
import {
  type Matrix4,
  type Quaternion,
  type SeededRandom,
  type Vec3Like,
  type Vector3,
  clamp,
} from '@ure/math';
import { BILLBOARD_INSTANCE_FLOATS, type MeshHandle } from '@ure/renderer-core/contract';
import { type DecalDesc, Material } from '@ure/renderer-core/material';
import {
  type LocalFogVolume,
  type RenderSubmissionItem,
  createLocalFogVolume,
} from '@ure/renderer-core/pipeline';
import type {
  VfxDecalTrack,
  VfxDistortionTrack,
  VfxLocalFogTrack,
  VfxParticleTrack,
  VfxPortalTrack,
} from './types';

export interface ParticleState {
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  orbitAngle: number;
  orbitRadius: number;
}

export function createVerticalPortalQuad(): Mesh {
  const quad = createPlaneGeometry({
    id: '__ure_vfx_portal_quad__',
    width: 2.0,
    depth: 2.0,
    widthSegments: 1,
    depthSegments: 1,
  });
  const pos = quad.primitives[0]?.vertices.data;
  const stride = (quad.primitives[0]?.vertices.strideBytes ?? 32) / 4;
  if (pos) {
    for (let i = 0; i < pos.length; i += stride) {
      const y = pos[i + 1] ?? 0;
      const z = pos[i + 2] ?? 0;
      pos[i + 1] = -z;
      pos[i + 2] = y;
      const ny = pos[i + 4] ?? 1;
      const nz = pos[i + 5] ?? 0;
      pos[i + 4] = -nz;
      pos[i + 5] = ny;
    }
  }
  return quad;
}

export function initVfxParticle(
  tr: VfxParticleTrack,
  rng: SeededRandom,
  loop: boolean,
): ParticleState {
  const r = (tr.spawnRadius ?? 0.35) * rng.nextFloat();
  const ang = rng.nextFloat() * Math.PI * 2;
  const spd =
    (tr.speedMin ?? 1.2) + ((tr.speedMax ?? 3.4) - (tr.speedMin ?? 1.2)) * rng.nextFloat();
  const life = (tr.duration ?? 1.6) * (0.55 + 0.45 * rng.nextFloat());
  const startAge = loop ? rng.nextFloat() * life : 0;

  if (tr.motion === 'vortex-orbit') {
    const orbitR = (tr.spawnRadius ?? 1.4) * (0.7 + 0.45 * rng.nextFloat());
    return {
      px: Math.cos(ang) * orbitR,
      py: Math.sin(ang) * orbitR,
      pz: (rng.nextFloat() - 0.5) * 0.4,
      vx: 0,
      vy: 0,
      vz: 0,
      age: startAge,
      life,
      orbitAngle: ang,
      orbitRadius: orbitR,
    };
  }

  if (tr.motion === 'sinking-mist') {
    return {
      px: Math.cos(ang) * r,
      py: 0.25 + rng.nextFloat() * 0.55,
      pz: Math.sin(ang) * r,
      vx: Math.cos(ang) * spd * 0.85,
      vy: -0.15 - rng.nextFloat() * 0.25,
      vz: Math.sin(ang) * spd * 0.85,
      age: startAge,
      life,
      orbitAngle: rng.nextFloat() * Math.PI * 2,
      orbitRadius: 0,
    };
  }

  if (tr.motion === 'rising-embers') {
    return {
      px: Math.cos(ang) * r,
      py: rng.nextFloat() * 0.45,
      pz: Math.sin(ang) * r,
      vx: (rng.nextFloat() - 0.5) * 0.65,
      vy: spd,
      vz: (rng.nextFloat() - 0.5) * 0.65,
      age: startAge,
      life,
      orbitAngle: rng.nextFloat() * Math.PI * 2,
      orbitRadius: 0,
    };
  }

  const elev = (rng.nextFloat() * 0.7 + 0.15) * Math.PI * 0.5;
  const cosE = Math.cos(elev);
  return {
    px: Math.cos(ang) * r,
    py: 0.15 + rng.nextFloat() * 0.2,
    pz: Math.sin(ang) * r,
    vx: Math.cos(ang) * cosE * spd,
    vy: Math.sin(elev) * spd,
    vz: Math.sin(ang) * cosE * spd,
    age: startAge,
    life,
    orbitAngle: rng.nextFloat() * Math.PI * 2,
    orbitRadius: 0,
  };
}

export function stepVfxParticleTrack(
  list: ParticleState[],
  tr: VfxParticleTrack,
  dt: number,
  loop: boolean,
  stopping: boolean,
  elapsed: number = 0,
): void {
  const grav = tr.gravity ?? 0;
  const curl = tr.curlNoise ?? 0;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p) continue;
    p.age += dt;
    if (p.age >= p.life && loop && !stopping) {
      p.age %= Math.max(0.05, p.life);
      if (tr.motion === 'rising-embers' || tr.motion === 'sinking-mist') {
        p.py = tr.motion === 'sinking-mist' ? 0.45 : 0;
        p.px *= 0.25;
        p.pz *= 0.25;
      }
    }
    if (tr.motion === 'vortex-orbit') {
      p.orbitAngle += dt * (tr.speedMin ?? 1.8);
      p.px = Math.cos(p.orbitAngle) * p.orbitRadius;
      p.py = Math.sin(p.orbitAngle) * p.orbitRadius;
      p.pz = Math.sin(p.orbitAngle * 2.0) * 0.28;
    } else {
      if (curl > 0.001) {
        const fx = p.px * 1.4 + elapsed * 1.3;
        const fy = p.py * 1.4 - elapsed * 1.1;
        const fz = p.pz * 1.4 + elapsed * 1.2;
        p.vx += (Math.cos(fy + fz * 0.7) - Math.sin(fz - fx * 0.6)) * curl * dt;
        p.vy += (Math.cos(fz + fx * 0.7) - Math.sin(fx + fy * 0.6)) * curl * 0.55 * dt;
        p.vz += (Math.cos(fx - fy * 0.7) - Math.sin(fy + fz * 0.6)) * curl * dt;
      }
      p.vy += grav * dt;
      p.px += p.vx * dt;
      p.py += p.vy * dt;
      p.pz += p.vz * dt;
      // Ground bounce for high-speed sparks & floor clamp for sinking cold mist
      if (p.py < 0.04) {
        p.py = 0.04;
        if (p.vy < 0) {
          p.vy = tr.motion === 'sinking-mist' ? 0 : -p.vy * 0.42;
          p.vx *= 0.78;
          p.vz *= 0.78;
        }
      }
    }
  }
}

export function emitVfxParticleTrack(
  list: ParticleState[],
  tr: VfxParticleTrack,
  instPos: Vec3Like,
  instScale: number,
  buf: Float32Array,
  startCount: number,
  maxCount: number,
  velBuf?: Float32Array | null,
): number {
  const off = tr.offset ?? { x: 0, y: 0, z: 0 };
  const endC = tr.colorEnd ?? tr.colorStart;
  const sz0 = (tr.sizeStart ?? 0.16) * instScale;
  const sz1 = (tr.sizeEnd ?? 0.04) * instScale;
  const isStylized = Boolean(tr.shadingMode && tr.shadingMode !== 'standard');
  const stretched = Boolean(tr.stretched);
  let count = startCount;

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p || p.age < 0 || p.age >= p.life) continue;
    if (count >= maxCount) break;
    const pt = clamp(p.age / Math.max(0.05, p.life), 0, 1);
    const alpha = isStylized ? Math.min(1, pt * 6.5) : Math.sin(pt * Math.PI);
    const o = count * BILLBOARD_INSTANCE_FLOATS;
    buf[o] = instPos.x + (off.x + p.px) * instScale;
    buf[o + 1] = instPos.y + (off.y + p.py) * instScale;
    buf[o + 2] = instPos.z + (off.z + p.pz) * instScale;
    buf[o + 3] = sz0 + (sz1 - sz0) * pt;
    buf[o + 4] = tr.colorStart.r + (endC.r - tr.colorStart.r) * pt;
    buf[o + 5] = tr.colorStart.g + (endC.g - tr.colorStart.g) * pt;
    buf[o + 6] = tr.colorStart.b + (endC.b - tr.colorStart.b) * pt;
    buf[o + 7] = (tr.colorStart.a + (endC.a - tr.colorStart.a) * pt) * alpha;
    buf[o + 8] = p.orbitAngle + pt * 1.4;
    buf[o + 9] = isStylized ? pt : 0;
    buf[o + 10] = stretched ? 0.34 : 1;
    buf[o + 11] = stretched ? clamp(1 + Math.hypot(p.vx, p.vy, p.vz) * 0.42, 1, 5.2) : 1;
    if (velBuf) {
      const vo = count * 3;
      velBuf[vo] = p.vx;
      velBuf[vo + 1] = p.vy;
      velBuf[vo + 2] = p.vz;
    }
    count++;
  }
  return count;
}

export function buildVfxDecalDesc(
  instId: number,
  ti: number,
  tr: VfxDecalTrack,
  instPos: Vec3Like,
  instScale: number,
  elapsed: number,
  loop: boolean,
  localAge: number,
  dur: number,
): DecalDesc {
  const off = tr.offset ?? { x: 0, y: 0, z: 0 };
  return {
    id: `vfx-${instId}-d-${ti}`,
    position: {
      x: instPos.x + off.x * instScale,
      y: instPos.y + off.y * instScale,
      z: instPos.z + off.z * instScale,
    },
    size: { x: tr.size.x * instScale, y: tr.size.y * instScale, z: tr.size.z * instScale },
    pattern: tr.pattern,
    color: tr.color,
    emissiveColor: tr.emissiveColor,
    emissiveIntensity: tr.emissiveIntensity,
    opacity: tr.opacity ?? 0.92,
    roughnessOverride: tr.roughnessOverride,
    wetnessBoost: tr.wetnessBoost,
    phase: elapsed,
    age: loop ? 0 : localAge,
    lifetime: loop ? 0 : dur,
    layerOrder: tr.layerOrder ?? 14,
  };
}

export function buildVfxLocalFog(
  instId: number,
  ti: number,
  tr: VfxLocalFogTrack,
  instPos: Vec3Like,
  instScale: number,
  normT: number,
  loop: boolean,
): LocalFogVolume {
  const off = tr.offset ?? { x: 0, y: 0, z: 0 };
  const r = (tr.startRadius + (tr.endRadius - tr.startRadius) * normT) * instScale;
  const fade = loop ? 1 : Math.sin(normT * Math.PI);
  return createLocalFogVolume(
    {
      x: instPos.x + off.x * instScale,
      y: instPos.y + off.y * instScale,
      z: instPos.z + off.z * instScale,
    },
    { x: r, y: r * 0.85, z: r },
    {
      id: `vfx-${instId}-fog-${ti}`,
      shape: 'sphere',
      densityMultiplier: tr.densityMultiplier * fade,
      ambientScale: tr.ambientScale ?? 0.45,
      tint: tr.tint,
    },
  );
}

export function createVfxDistortionMaterial(
  id: number,
  ti: number,
  tr: VfxDistortionTrack,
): Material {
  return new Material({
    id: `__vfx_dist_${id}_${ti}__`,
    shadingModel: 'distortion',
    distortionMode: tr.mode,
    distortionStrength: tr.strength,
    distortionSwirl: tr.swirl ?? 0,
    distortionHorizonRadius: tr.mode === 'vortex' ? 0.24 : 0,
    distortionRingColor: tr.ringColor ?? { r: 0.35, g: 0.85, b: 1.0, a: 1 },
    distortionRingIntensity: tr.ringIntensity ?? 2.2,
    distortionChromatic: tr.chromatic ?? 0.45,
    castShadow: false,
  });
}

export function createVfxPortalMaterial(id: number, ti: number, tr: VfxPortalTrack): Material {
  return new Material({
    id: `__vfx_portal_${id}_${ti}__`,
    shadingModel: 'pbr',
    transmission: 0.98,
    ior: 1.38,
    refractionThickness: 0.85,
    chromaticDispersion: 0.55,
    refractionStyle: 'portal',
    refractionTint: tr.primaryColor,
    fresnelRimColor: tr.rimColor,
    fresnelRimIntensity: tr.edgeIntensity ?? 2.6,
    intersectionEdgeWidth: 0.45,
    intersectionEdgeColor: tr.rimColor,
    intersectionEdgeIntensity: tr.edgeIntensity ?? 2.4,
    refractionDepthPrePass: false,
    doubleSided: true,
    castShadow: false,
  });
}

export function buildVfxDistortionSubmission(
  mesh: MeshHandle,
  mat: Material,
  worldMat: Matrix4,
  tr: VfxDistortionTrack,
  instPos: Vec3Like,
  instScale: number,
  normT: number,
  loop: boolean,
  elapsed: number,
  scratchPos: Vector3,
  scratchRot: Quaternion,
  scratchScale: Vector3,
): RenderSubmissionItem {
  const off = tr.offset ?? { x: 0, y: 0, z: 0 };
  const r = (tr.startRadius + (tr.endRadius - tr.startRadius) * normT) * instScale;
  const fade = loop ? 1 : 1 - normT;
  mat.distortionStrength = tr.strength * fade;
  mat.distortionRingIntensity = (tr.ringIntensity ?? 2.2) * fade;
  mat.distortionPhase = elapsed * 2.4;
  scratchPos.set(
    instPos.x + off.x * instScale,
    instPos.y + off.y * instScale,
    instPos.z + off.z * instScale,
  );
  scratchScale.set(r, r, r);
  scratchRot.identity();
  worldMat.compose(scratchPos, scratchRot, scratchScale);
  return { mesh, material: mat, worldMatrix: worldMat, castShadow: false };
}

export function buildVfxPortalSubmission(
  mesh: MeshHandle,
  mat: Material,
  worldMat: Matrix4,
  tr: VfxPortalTrack,
  instPos: Vec3Like,
  instRot: Quaternion,
  instScale: number,
  instAge: number,
  normT: number,
  loop: boolean,
  elapsed: number,
  scratchPos: Vector3,
  scratchScale: Vector3,
): RenderSubmissionItem {
  const off = tr.offset ?? { x: 0, y: 0, z: 0 };
  const openEnv = loop ? Math.min(1, instAge / 0.45) : Math.sin(normT * Math.PI);
  const r = tr.radius * instScale * Math.max(0.01, openEnv);
  mat.refractionPhase = elapsed * (tr.swirlSpeed ?? 1.4);
  scratchPos.set(
    instPos.x + off.x * instScale,
    instPos.y + off.y * instScale,
    instPos.z + off.z * instScale,
  );
  scratchScale.set(r, r, r);
  worldMat.compose(scratchPos, instRot, scratchScale);
  return { mesh, material: mat, worldMatrix: worldMat, castShadow: false };
}
