import { type ColorLike, type Vec3Like, clamp } from '@ure/math';
import {
  type IrradianceVolume,
  SH_FLOATS_PER_PROBE,
  getProbeWorldPosition,
  packIrradianceVolumeAtlas,
  shAddDirectionalSample,
  shAddHemisphere,
  shClear,
} from './light-probes';

/**
 * Deterministic CPU Analytical & Multi-Bounce Irradiance Probe Baker (ADR-0021).
 *
 * Computes spatially varying L2 Spherical Harmonics & indoor sky visibility across an
 * `IrradianceVolume` in < 1 ms on CPU — enabling dynamic sun updates, colored wall/floor
 * indirect bounce (color bleeding), local emissive/point-light GI, and indoor roof occlusion.
 */

export interface GiBounceSurface {
  /** World-space center of the diffuse bounce reflector (e.g. sunlit red wall, emerald panel, golden floor). */
  readonly position: Vec3Like;
  /** Outward surface normal (bounce emits into the hemisphere facing `normal`). */
  readonly normal: Vec3Like;
  /** Diffuse albedo color of the reflecting surface. */
  readonly albedo: ColorLike;
  /** Effective influence radius in world meters (controls inverse-square + smooth window falloff). */
  readonly radius: number;
  /** Direct bounce irradiance boost (e.g. `1.0..4.0` for sunlit walls, or emissive fill). */
  readonly strength: number;
  /** When `true`, modulates bounce brightness by `max(dot(normal, sunDir), 0)` (sun-driven bounce). */
  readonly sunCoupled?: boolean | undefined;
}

export interface GiOccluderBox {
  readonly min: Vec3Like;
  readonly max: Vec3Like;
  /** How strongly this solid box attenuates outdoor sky visibility when overhead/enclosing (`0..1`, default `0.85`). */
  readonly skyOcclusion?: number | undefined;
}

export interface GiPointEmitter {
  readonly position: Vec3Like;
  readonly color: ColorLike;
  readonly intensity: number;
  readonly range: number;
}

export interface GiBakeSceneInput {
  readonly sunDirection: Vec3Like;
  readonly sunColor: ColorLike;
  readonly sunIntensity: number;
  readonly skyColor: ColorLike;
  readonly groundColor: ColorLike;
  readonly ambientIntensity: number;
  readonly bounceSurfaces?: readonly GiBounceSurface[] | undefined;
  readonly pointEmitters?: readonly GiPointEmitter[] | undefined;
  readonly occluderBoxes?: readonly GiOccluderBox[] | undefined;
}

function rayHitsAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: GiOccluderBox,
  maxDist: number,
): boolean {
  let tmin = 0.05;
  let tmax = maxDist;

  const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
  const tx1 = (box.min.x - ox) * invX;
  const tx2 = (box.max.x - ox) * invX;
  tmin = Math.max(tmin, Math.min(tx1, tx2));
  tmax = Math.min(tmax, Math.max(tx1, tx2));

  const invY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;
  const ty1 = (box.min.y - oy) * invY;
  const ty2 = (box.max.y - oy) * invY;
  tmin = Math.max(tmin, Math.min(ty1, ty2));
  tmax = Math.min(tmax, Math.max(ty1, ty2));

  const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;
  const tz1 = (box.min.z - oz) * invZ;
  const tz2 = (box.max.z - oz) * invZ;
  tmin = Math.max(tmin, Math.min(tz1, tz2));
  tmax = Math.min(tmax, Math.max(tz1, tz2));

  return tmax >= tmin && tmax > 0.05;
}

// 9 upper-hemisphere test directions for smooth indoor roof & wall sky-visibility occlusion
const SKY_RAY_DIRS: readonly [number, number, number][] = [
  [0, 1, 0],
  [0.52, 0.85, 0],
  [-0.52, 0.85, 0],
  [0, 0.85, 0.52],
  [0, 0.85, -0.52],
  [0.5, 0.5, 0.5],
  [-0.5, 0.5, 0.5],
  [0.5, 0.5, -0.5],
  [-0.5, 0.5, -0.5],
];

/**
 * Bake all probes in `volume` from sky/ground hemisphere, sun bounce, colored bounce walls,
 * local point emitters, and roof/wall occluder AABBs, then repack `volume.atlasData`.
 */
export function bakeIrradianceVolume(volume: IrradianceVolume, scene: GiBakeSceneInput): void {
  const { gridX, gridY, gridZ, probes } = volume;
  const occluders = scene.occluderBoxes ?? [];
  const bounces = scene.bounceSurfaces ?? [];
  const points = scene.pointEmitters ?? [];

  const sLen = Math.hypot(scene.sunDirection.x, scene.sunDirection.y, scene.sunDirection.z) || 1;
  const sunDx = scene.sunDirection.x / sLen;
  const sunDy = scene.sunDirection.y / sLen;
  const sunDz = scene.sunDirection.z / sLen;

  const pos = { x: 0, y: 0, z: 0 };

  for (let iz = 0; iz < gridZ; iz++) {
    for (let iy = 0; iy < gridY; iy++) {
      for (let ix = 0; ix < gridX; ix++) {
        getProbeWorldPosition(volume, ix, iy, iz, pos);
        const off = (ix + (iy + iz * gridY) * gridX) * SH_FLOATS_PER_PROBE;
        shClear(probes, off);

        // 1. Estimate upper-hemisphere sky visibility against occluder roofs/walls
        let skyVis = 1.0;
        if (occluders.length > 0) {
          let visSum = 0;
          for (let r = 0; r < SKY_RAY_DIRS.length; r++) {
            const dir = SKY_RAY_DIRS[r];
            if (!dir) continue;
            let rayVis = 1.0;
            for (let b = 0; b < occluders.length; b++) {
              const box = occluders[b];
              if (box && rayHitsAabb(pos.x, pos.y, pos.z, dir[0], dir[1], dir[2], box, 45)) {
                rayVis = Math.min(rayVis, 1 - clamp(box.skyOcclusion ?? 0.85, 0, 1));
              }
            }
            visSum += rayVis;
          }
          skyVis = clamp(visSum / SKY_RAY_DIRS.length, 0.08, 1.0);
        }

        // 2. Sky + ground indirect hemisphere weighted by indoor sky visibility
        const skyEff = scene.ambientIntensity * (0.14 + 0.86 * skyVis);
        shAddHemisphere(probes, off, scene.skyColor, scene.groundColor, skyEff);

        // 3. Soft directional sun bounce from open sky (occluded by roofs/walls)
        let sunVis = 1.0;
        for (let b = 0; b < occluders.length; b++) {
          const box = occluders[b];
          if (box && rayHitsAabb(pos.x, pos.y, pos.z, sunDx, sunDy, sunDz, box, 60)) {
            sunVis = 0.15;
            break;
          }
        }
        if (sunVis > 0.05 && scene.sunIntensity > 0.01) {
          const bounceW = scene.sunIntensity * 0.22 * sunVis;
          shAddDirectionalSample(
            probes,
            off,
            sunDx,
            sunDy,
            sunDz,
            scene.sunColor.r * bounceW,
            scene.sunColor.g * bounceW,
            scene.sunColor.b * bounceW,
            2.2,
          );
        }

        // 4. Colored Bounce Reflector Surfaces (Cornell Box red/emerald/gold color bleeding!)
        for (let i = 0; i < bounces.length; i++) {
          const surf = bounces[i];
          if (!surf) continue;
          const vx = surf.position.x - pos.x;
          const vy = surf.position.y - pos.y;
          const vz = surf.position.z - pos.z;
          const dist = Math.hypot(vx, vy, vz);
          if (dist >= surf.radius) continue;
          const invD = dist > 1e-4 ? 1 / dist : 0;
          const toSurfX = vx * invD;
          const toSurfY = vy * invD;
          const toSurfZ = vz * invD;

          // Check that probe lies in front of the emitting reflector face
          const nLen = Math.hypot(surf.normal.x, surf.normal.y, surf.normal.z) || 1;
          const snx = surf.normal.x / nLen;
          const sny = surf.normal.y / nLen;
          const snz = surf.normal.z / nLen;
          const facing = -(toSurfX * snx + toSurfY * sny + toSurfZ * snz);
          if (facing <= 0.02) continue;

          // Check line-of-sight occlusion against solid walls between probe and reflector
          let occluded = false;
          for (let b = 0; b < occluders.length; b++) {
            const box = occluders[b];
            if (
              box &&
              rayHitsAabb(pos.x, pos.y, pos.z, toSurfX, toSurfY, toSurfZ, box, dist - 0.15)
            ) {
              occluded = true;
              break;
            }
          }
          if (occluded) continue;

          const sunDrive = surf.sunCoupled
            ? Math.max(0.08, snx * sunDx + sny * sunDy + snz * sunDz) * scene.sunIntensity
            : 1.0;
          const ratio = dist / Math.max(0.1, surf.radius);
          const win = Math.max(0, 1 - ratio * ratio);
          const atten = (win * win * Math.pow(facing, 0.65)) / (1 + dist * dist * 0.16);
          const radScale = surf.strength * sunDrive * atten * 2.4;

          shAddDirectionalSample(
            probes,
            off,
            toSurfX,
            toSurfY,
            toSurfZ,
            surf.albedo.r * (surf.sunCoupled ? scene.sunColor.r : 1) * radScale,
            surf.albedo.g * (surf.sunCoupled ? scene.sunColor.g : 1) * radScale,
            surf.albedo.b * (surf.sunCoupled ? scene.sunColor.b : 1) * radScale,
            1.6,
          );
        }

        // 5. Local Point Emitters (fire braziers, glowing arcane crystals, portals)
        for (let i = 0; i < points.length; i++) {
          const pt = points[i];
          if (!pt || pt.intensity <= 0.001) continue;
          const vx = pt.position.x - pos.x;
          const vy = pt.position.y - pos.y;
          const vz = pt.position.z - pos.z;
          const dist = Math.hypot(vx, vy, vz);
          if (dist >= pt.range) continue;
          const invD = dist > 1e-4 ? 1 / dist : 0;
          const toX = vx * invD;
          const toY = vy * invD;
          const toZ = vz * invD;
          const ratio = dist / Math.max(0.1, pt.range);
          const win = Math.max(0, 1 - ratio * ratio);
          const atten = (win * win) / (1 + dist * dist * 0.45);
          const rad = pt.intensity * atten * 0.55;
          shAddDirectionalSample(
            probes,
            off,
            toX,
            toY,
            toZ,
            pt.color.r * rad,
            pt.color.g * rad,
            pt.color.b * rad,
            1.6,
          );
        }

        probes[off + 27] = skyVis;
      }
    }
  }

  packIrradianceVolumeAtlas(volume);
}
