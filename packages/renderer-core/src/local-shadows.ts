import { Matrix4, Vector3 } from '@ure/math';
import type { ShadowViewportRect } from './csm';
import type { PointLightData, RenderEnvironment, SpotLightData } from './lighting';

/** Maximum square shadow tiles packed into the 4×4 local light shadow atlas (ADR-0124). */
export const MAX_LOCAL_SHADOW_TILES = 8;

/** Cube-face axes in standard `+X, -X, +Y, -Y, +Z, -Z` order (matching WebGL/WGSL selector). */
const CUBE_FACE_DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
const CUBE_FACE_UPS: readonly (readonly [number, number, number])[] = [
  [0, -1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, -1, 0],
  [0, -1, 0],
];

export interface LocalShadowTile {
  light: PointLightData | SpotLightData;
  isPoint: boolean;
  faceIndex: number;
  readonly viewProjection: Matrix4;
  bias: number;
}

export interface LocalShadowFrameData {
  tileCount: number;
  atlasResolution: number;
  pcfEnabled: boolean;
  /** Contiguous `8 * 16` column-major `lightViewProjection` matrices for active local shadow tiles. */
  readonly matrices: Float32Array;
  readonly tiles: LocalShadowTile[];
  /** Maps a shadowed `PointLightData` / `SpotLightData` object to its starting tile index (`0..7`). */
  readonly slotMap: Map<object, number>;
}

export function createLocalShadowFrameData(): LocalShadowFrameData {
  const tiles: LocalShadowTile[] = [];
  for (let i = 0; i < MAX_LOCAL_SHADOW_TILES; i++) {
    tiles.push({
      light: null as unknown as PointLightData,
      isPoint: false,
      faceIndex: 0,
      viewProjection: new Matrix4(),
      bias: 0.002,
    });
  }
  return {
    tileCount: 0,
    atlasResolution: 1024,
    pcfEnabled: true,
    matrices: new Float32Array(MAX_LOCAL_SHADOW_TILES * 16),
    tiles,
    slotMap: new Map<object, number>(),
  };
}

/**
 * Return the 1:1 square viewport inside the 4×4 local shadow atlas for tile `index` (`0..7`).
 * Using a 4×4 grid guarantees square tiles with zero aspect distortion for 90° point cube faces.
 */
export function getLocalShadowTileViewport(
  tileIndex: number,
  atlasResolution: number,
): ShadowViewportRect {
  const tileSize = Math.max(32, Math.floor(atlasResolution / 4));
  const col = tileIndex & 3;
  const row = (tileIndex >> 2) & 3;
  return {
    x: col * tileSize,
    y: row * tileSize,
    width: tileSize,
    height: tileSize,
    clear: tileIndex === 0,
  };
}

/**
 * Select the cube-face index (`0..5`) matching the GLSL/WGSL point-light shadow sampler.
 */
export function selectPointShadowCubeFace(dx: number, dy: number, dz: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const az = Math.abs(dz);
  if (ax >= ay && ax >= az) return dx >= 0 ? 0 : 1;
  if (ay >= ax && ay >= az) return dy >= 0 ? 2 : 3;
  return dz >= 0 ? 4 : 5;
}

/** Check whether an environment has at least one enabled shadow-casting spot or point light. */
export function hasShadowCastingLocalLights(env: RenderEnvironment): boolean {
  if (!env.shadows.enabled) return false;
  for (let i = 0; i < env.spotLights.length; i++) {
    const s = env.spotLights[i];
    if (s && s.enabled !== false && s.intensity > 0 && s.castShadow) return true;
  }
  for (let i = 0; i < env.pointLights.length; i++) {
    const p = env.pointLights[i];
    if (p && p.enabled !== false && p.intensity > 0 && p.castShadow) return true;
  }
  return false;
}

/**
 * Zero-GC per-frame builder packing shadowed spot lights (1 tile) and point lights (6 cube faces)
 * into a shared 4×4 square depth atlas using `'minus-one-to-one'` clip depth (matching CSM).
 */
export class LocalShadowAtlasPrep {
  public readonly data: LocalShadowFrameData = createLocalShadowFrameData();
  private readonly eye = new Vector3();
  private readonly target = new Vector3();
  private readonly up = new Vector3();
  private readonly view = new Matrix4();
  private readonly proj = new Matrix4();

  public resolve(env: RenderEnvironment, atlasResolution: number): LocalShadowFrameData | null {
    const d = this.data;
    d.tileCount = 0;
    d.atlasResolution = Math.max(128, Math.round(atlasResolution));
    d.pcfEnabled = env.shadows.pcfEnabled;
    d.slotMap.clear();
    if (!env.shadows.enabled) return null;

    // Spot lights take 1 tile each; prioritize spots first for tightest packing.
    for (let i = 0; i < env.spotLights.length && d.tileCount < MAX_LOCAL_SHADOW_TILES; i++) {
      const s = env.spotLights[i];
      if (!s || s.enabled === false || s.intensity <= 0 || !s.castShadow) continue;
      const slot = d.tileCount;
      const len = Math.hypot(s.direction.x, s.direction.y, s.direction.z);
      const inv = len > 1e-6 ? 1 / len : 0;
      const dx = inv > 0 ? s.direction.x * inv : 0;
      const dy = inv > 0 ? s.direction.y * inv : -1;
      const dz = inv > 0 ? s.direction.z * inv : 0;
      this.eye.copy(s.position);
      this.target.set(this.eye.x + dx, this.eye.y + dy, this.eye.z + dz);
      if (Math.abs(dy) > 0.98) this.up.set(0, 0, 1);
      else this.up.set(0, 1, 0);
      this.view.lookAt(this.eye, this.target, this.up);
      const fov = Math.min(Math.PI * 0.95, Math.max(0.15, s.outerConeAngle * 2.05));
      const near = Math.max(0.05, Math.min(0.25, s.range * 0.02));
      this.proj.perspective(fov, 1, near, Math.max(near + 0.25, s.range), 'minus-one-to-one');
      const tile = d.tiles[slot];
      if (!tile) continue;
      tile.light = s;
      tile.isPoint = false;
      tile.faceIndex = 0;
      tile.bias = s.shadowBias ?? 0.0025;
      tile.viewProjection.multiplyMatrices(this.proj, this.view);
      d.matrices.set(tile.viewProjection.elements, slot * 16);
      d.slotMap.set(s, slot);
      d.tileCount++;
    }

    // Point lights require 6 contiguous cube-face tiles.
    for (let i = 0; i < env.pointLights.length && d.tileCount + 6 <= MAX_LOCAL_SHADOW_TILES; i++) {
      const p = env.pointLights[i];
      if (!p || p.enabled === false || p.intensity <= 0 || !p.castShadow) continue;
      const baseSlot = d.tileCount;
      const near = Math.max(0.05, Math.min(0.25, p.range * 0.02));
      this.proj.perspective(
        Math.PI * 0.5,
        1,
        near,
        Math.max(near + 0.25, p.range),
        'minus-one-to-one',
      );
      this.eye.copy(p.position);
      for (let f = 0; f < 6; f++) {
        const dir = CUBE_FACE_DIRS[f];
        const upv = CUBE_FACE_UPS[f];
        if (!dir || !upv) continue;
        this.target.set(this.eye.x + dir[0], this.eye.y + dir[1], this.eye.z + dir[2]);
        this.up.set(upv[0], upv[1], upv[2]);
        this.view.lookAt(this.eye, this.target, this.up);
        const slot = baseSlot + f;
        const tile = d.tiles[slot];
        if (!tile) continue;
        tile.light = p;
        tile.isPoint = true;
        tile.faceIndex = f;
        tile.bias = p.shadowBias ?? 0.004;
        tile.viewProjection.multiplyMatrices(this.proj, this.view);
        d.matrices.set(tile.viewProjection.elements, slot * 16);
      }
      d.slotMap.set(p, baseSlot);
      d.tileCount += 6;
    }

    return d.tileCount > 0 ? d : null;
  }
}
