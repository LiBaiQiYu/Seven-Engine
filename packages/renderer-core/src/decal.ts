import { type ColorLike, Matrix4, Quaternion, type Vec3Like, Vector3, clamp } from '@ure/math';
import type { TextureHandle } from './handles';

/**
 * Depth-Projected Box Decal descriptors & lifecycle helpers (ADR-0020).
 *
 * Projects albedo, HDR emissive patterns, and optional roughness/wetness overrides onto arbitrary
 * underlying terrain, stairs, and static meshes via scene-depth world reconstruction with zero Z-fighting.
 */

export type DecalPattern =
  | 'texture'
  | 'rune-circle'
  | 'scorch'
  | 'crack'
  | 'puddle'
  | 'impact-ring'
  | 'frost'
  | 'move-click'
  | 'target-ring'
  | 'skillshot-line';

export interface DecalDesc {
  readonly id: string;
  readonly position: Vec3Like;
  /** Optional world orientation (defaults to identity, projecting downward along local `-Y`). */
  readonly rotation?: Quaternion | undefined;
  /** Full projection box dimensions `(width, projectionDepth, depth)` in world meters. */
  readonly size: Vec3Like;
  readonly pattern?: DecalPattern | undefined;
  readonly albedoTexture?: TextureHandle | null | undefined;
  readonly color?: ColorLike | undefined;
  readonly emissiveColor?: ColorLike | undefined;
  readonly emissiveIntensity?: number | undefined;
  /** Master opacity `[0, 1]` (default `0.9`). */
  readonly opacity?: number | undefined;
  /** Optional PBR roughness override `[0.04, 1.0]` written to MRT (`-1` = preserve surface). */
  readonly roughnessOverride?: number | undefined;
  /** Optional SSR reflectivity boost `[0, 1]` for wet puddle / glossy rune decals (default `0`). */
  readonly wetnessBoost?: number | undefined;
  /** Normal-angle fade threshold `[0, 1]` preventing projection streaks on vertical cliffs. */
  readonly angleFade?: number | undefined;
  /** Animation phase in seconds for pulsing rune circles / glowing embers. */
  readonly phase?: number | undefined;
  /** Elapsed age in seconds (for automatic fade-in/fade-out when `lifetime > 0`). */
  readonly age?: number | undefined;
  /** Total lifetime in seconds (`0` = permanent decal). */
  readonly lifetime?: number | undefined;
  /** Deterministic draw sort priority (lower renders first). */
  readonly layerOrder?: number | undefined;
  readonly enabled?: boolean | undefined;
}

export interface PreparedDecalInstance {
  readonly id: string;
  readonly modelMatrix: Matrix4;
  readonly invModelMatrix: Matrix4;
  readonly pattern: DecalPattern;
  readonly albedoTexture: TextureHandle | null;
  readonly color: ColorLike;
  readonly emissiveColor: ColorLike;
  readonly emissiveIntensity: number;
  readonly opacity: number;
  readonly roughnessOverride: number;
  readonly wetnessBoost: number;
  readonly angleFade: number;
  readonly phase: number;
  readonly layerOrder: number;
}

const sPos = new Vector3();
const sRot = new Quaternion();
const sScale = new Vector3();

/** Compute smooth fade-in / fade-out envelope in `[0, 1]` from decal age & lifetime. */
export function evaluateDecalLifecycleAlpha(age: number, lifetime: number): number {
  if (lifetime <= 0) return 1;
  if (age < 0 || age >= lifetime) return 0;
  const fadeIn = Math.min(1, age / Math.min(0.25, lifetime * 0.15));
  const remaining = lifetime - age;
  const fadeOut = Math.min(1, remaining / Math.min(1.2, lifetime * 0.25));
  return clamp(Math.min(fadeIn, fadeOut), 0, 1);
}

/** Build sorted, lifecycle-filtered `PreparedDecalInstance` list with precomputed box matrices. */
export function prepareDecalBatch(
  decals: readonly DecalDesc[],
  out: PreparedDecalInstance[],
): PreparedDecalInstance[] {
  out.length = 0;
  for (let i = 0; i < decals.length; i++) {
    const d = decals[i];
    if (!d || d.enabled === false) continue;
    const lifeAlpha = evaluateDecalLifecycleAlpha(d.age ?? 0, d.lifetime ?? 0);
    const opacity = clamp((d.opacity ?? 0.9) * lifeAlpha, 0, 1);
    if (opacity <= 0.002) continue;

    sPos.set(d.position.x, d.position.y, d.position.z);
    if (d.rotation) {
      sRot.copy(d.rotation);
    } else {
      sRot.identity();
    }
    sScale.set(Math.max(0.05, d.size.x), Math.max(0.05, d.size.y), Math.max(0.05, d.size.z));

    const modelMatrix = new Matrix4().compose(sPos, sRot, sScale);
    const invModelMatrix = new Matrix4().copy(modelMatrix);
    if (!invModelMatrix.invert()) continue;

    out.push({
      id: d.id,
      modelMatrix,
      invModelMatrix,
      pattern: d.pattern ?? (d.albedoTexture ? 'texture' : 'scorch'),
      albedoTexture: d.albedoTexture ?? null,
      color: d.color ?? { r: 0.14, g: 0.12, b: 0.11, a: 1 },
      emissiveColor: d.emissiveColor ?? { r: 0, g: 0, b: 0, a: 1 },
      emissiveIntensity: Math.max(0, d.emissiveIntensity ?? 0),
      opacity,
      roughnessOverride: d.roughnessOverride ?? -1,
      wetnessBoost: clamp(d.wetnessBoost ?? 0, 0, 1),
      angleFade: clamp(d.angleFade ?? 0.35, 0, 0.95),
      phase: d.phase ?? 0,
      layerOrder: d.layerOrder ?? 0,
    });
  }

  out.sort((a, b) => {
    if (a.layerOrder !== b.layerOrder) return a.layerOrder - b.layerOrder;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return out;
}
