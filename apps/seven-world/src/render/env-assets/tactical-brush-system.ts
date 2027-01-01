import type { QualityTier } from '@ure/core';
import { GRASS_INSTANCE_STRIDE } from '@ure/dynamics';
import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Color, SeededRandom, clamp } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type GrassBatch,
  type GrassInteractorUniform,
  type InstancedMeshBatch,
  type MeshHandle,
} from '@ure/renderer-core';
import type { BrushZoneDef } from '../../data/map-blueprint';
import type { GameplayBrushVolume } from '../../sim/gameplay-brush-volume';
import type { CompiledMap } from '../../sim/map-compiler';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';
import {
  buildBroadleafPlantMesh,
  buildBrushSkirtClumpMesh,
  buildFernGroundcoverMesh,
} from './vegetation-asset-library';

export type TacticalBrushThemeId =
  'radiant-meadow' | 'dire-bramble' | 'river-reeds' | 'snow-tundra' | 'volcanic-ash';

export type BrushVisualProfileId =
  'forest-meadow' | 'riverbank-reeds' | 'volcanic-thorns' | 'frost-tundra' | 'ash-bramble';

export interface BrushBladeLayerSpec {
  readonly baseColorHex: number;
  readonly tipColorHex: number;
  readonly sssColorHex: number;
  readonly sssStrength: number;
  readonly roughness: number;
  readonly windStrength: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly minLean: number;
  readonly maxLean: number;
}

export interface BrushPlumeLayerSpec {
  readonly enabled: boolean;
  readonly baseColorHex: number;
  readonly tipColorHex: number;
  readonly sssColorHex: number;
  readonly sssStrength: number;
  readonly roughness: number;
  readonly windStrength: number;
  readonly ratio: number;
  readonly minHeight: number;
  readonly maxHeight: number;
}

export interface BrushCompanionSpec {
  readonly broadleaf: boolean;
  readonly fern: boolean;
  readonly crimsonAccent: boolean;
  readonly wildflower: boolean;
  readonly volcanicScrub: boolean;
}

/**
 * Pure rendering profile describing how a `GameplayBrushVolume` looks.
 * Swapping profiles changes flora species, silhouette, colors, wind & companions
 * without touching MOBA gameplay concealment or vision logic.
 */
export interface BrushVisualProfile {
  readonly id: BrushVisualProfileId;
  readonly broadLayer: BrushBladeLayerSpec;
  readonly fillerLayer: BrushBladeLayerSpec;
  readonly plumeLayer: BrushPlumeLayerSpec;
  readonly understoryLayer: {
    readonly minHeight: number;
    readonly maxHeight: number;
    readonly minWidth: number;
    readonly maxWidth: number;
  };
  readonly companions: BrushCompanionSpec;
}

export interface TacticalBrushTheme {
  readonly id: TacticalBrushThemeId;
  readonly baseColorHex: number;
  readonly tipColorHex: number;
  readonly sssColorHex: number;
  readonly sssStrength: number;
  readonly roughness: number;
  readonly windStrength: number;
  readonly accentBaseHex: number;
  readonly accentTipHex: number;
  readonly accentSssHex: number;
  readonly minCoreHeight: number;
  readonly maxCoreHeight: number;
  readonly includeSkirtAccents: boolean;
}

/**
 * Calibrated deeper/cooler palettes countering `WGSL_GRASS` warm sun & yellow `colorVar` tint:
 * primary leaves read as Dota 2 Radiant deep forest / olive greens with matte-soft roughness.
 */
export const BRUSH_VISUAL_PROFILES: Readonly<Record<BrushVisualProfileId, BrushVisualProfile>> = {
  'forest-meadow': {
    id: 'forest-meadow',
    broadLayer: {
      baseColorHex: 0x224026,
      tipColorHex: 0x466d39,
      sssColorHex: 0x648846,
      sssStrength: 0.78,
      roughness: 0.64,
      windStrength: 1.05,
      minHeight: 1.18,
      maxHeight: 1.74,
      minWidth: 0.24,
      maxWidth: 0.36,
      minLean: 0.24,
      maxLean: 0.48,
    },
    fillerLayer: {
      baseColorHex: 0x1a3424,
      tipColorHex: 0x335837,
      sssColorHex: 0x4e7444,
      sssStrength: 0.62,
      roughness: 0.68,
      windStrength: 0.94,
      minHeight: 0.96,
      maxHeight: 1.46,
      minWidth: 0.16,
      maxWidth: 0.24,
      minLean: 0.2,
      maxLean: 0.42,
    },
    plumeLayer: {
      enabled: true,
      baseColorHex: 0x33522e,
      tipColorHex: 0x9aa47e,
      sssColorHex: 0xc2c8a2,
      sssStrength: 0.72,
      roughness: 0.72,
      windStrength: 1.18,
      ratio: 0.06,
      minHeight: 1.55,
      maxHeight: 2.05,
    },
    understoryLayer: { minHeight: 0.56, maxHeight: 0.94, minWidth: 0.32, maxWidth: 0.46 },
    companions: {
      broadleaf: true,
      fern: true,
      crimsonAccent: true,
      wildflower: true,
      volcanicScrub: false,
    },
  },
  'riverbank-reeds': {
    id: 'riverbank-reeds',
    broadLayer: {
      baseColorHex: 0x1f3e2b,
      tipColorHex: 0x48703c,
      sssColorHex: 0x668a48,
      sssStrength: 0.82,
      roughness: 0.62,
      windStrength: 1.18,
      minHeight: 1.48,
      maxHeight: 2.12,
      minWidth: 0.26,
      maxWidth: 0.4,
      minLean: 0.26,
      maxLean: 0.52,
    },
    fillerLayer: {
      baseColorHex: 0x183226,
      tipColorHex: 0x32583a,
      sssColorHex: 0x4c7448,
      sssStrength: 0.65,
      roughness: 0.66,
      windStrength: 1.04,
      minHeight: 1.2,
      maxHeight: 1.78,
      minWidth: 0.17,
      maxWidth: 0.26,
      minLean: 0.22,
      maxLean: 0.46,
    },
    plumeLayer: {
      enabled: true,
      baseColorHex: 0x365432,
      tipColorHex: 0xa4ae86,
      sssColorHex: 0xcad0ac,
      sssStrength: 0.74,
      roughness: 0.7,
      windStrength: 1.3,
      ratio: 0.13,
      minHeight: 1.95,
      maxHeight: 2.58,
    },
    understoryLayer: { minHeight: 0.72, maxHeight: 1.14, minWidth: 0.34, maxWidth: 0.48 },
    companions: {
      broadleaf: true,
      fern: true,
      crimsonAccent: true,
      wildflower: true,
      volcanicScrub: false,
    },
  },
  'volcanic-thorns': {
    id: 'volcanic-thorns',
    broadLayer: {
      baseColorHex: 0x2a1c1a,
      tipColorHex: 0x6e362c,
      sssColorHex: 0x9c4d3a,
      sssStrength: 0.88,
      roughness: 0.66,
      windStrength: 0.96,
      minHeight: 1.2,
      maxHeight: 1.76,
      minWidth: 0.22,
      maxWidth: 0.34,
      minLean: 0.22,
      maxLean: 0.46,
    },
    fillerLayer: {
      baseColorHex: 0x1e1618,
      tipColorHex: 0x4c2826,
      sssColorHex: 0x743a32,
      sssStrength: 0.68,
      roughness: 0.7,
      windStrength: 0.88,
      minHeight: 0.96,
      maxHeight: 1.46,
      minWidth: 0.15,
      maxWidth: 0.23,
      minLean: 0.2,
      maxLean: 0.4,
    },
    plumeLayer: {
      enabled: true,
      baseColorHex: 0x3a2420,
      tipColorHex: 0x9c563c,
      sssColorHex: 0xbe6e48,
      sssStrength: 0.82,
      roughness: 0.7,
      windStrength: 1.08,
      ratio: 0.08,
      minHeight: 1.56,
      maxHeight: 2.06,
    },
    understoryLayer: { minHeight: 0.54, maxHeight: 0.9, minWidth: 0.28, maxWidth: 0.42 },
    companions: {
      broadleaf: false,
      fern: false,
      crimsonAccent: true,
      wildflower: false,
      volcanicScrub: true,
    },
  },
  'frost-tundra': {
    id: 'frost-tundra',
    broadLayer: {
      baseColorHex: 0x263840,
      tipColorHex: 0x6f8e94,
      sssColorHex: 0x9eb8be,
      sssStrength: 0.75,
      roughness: 0.68,
      windStrength: 1.08,
      minHeight: 1.12,
      maxHeight: 1.62,
      minWidth: 0.22,
      maxWidth: 0.34,
      minLean: 0.24,
      maxLean: 0.46,
    },
    fillerLayer: {
      baseColorHex: 0x1d2b32,
      tipColorHex: 0x4c6870,
      sssColorHex: 0x76949c,
      sssStrength: 0.6,
      roughness: 0.72,
      windStrength: 0.96,
      minHeight: 0.92,
      maxHeight: 1.38,
      minWidth: 0.15,
      maxWidth: 0.22,
      minLean: 0.2,
      maxLean: 0.4,
    },
    plumeLayer: {
      enabled: true,
      baseColorHex: 0x465e66,
      tipColorHex: 0xbac8cc,
      sssColorHex: 0xd8e4e8,
      sssStrength: 0.72,
      roughness: 0.72,
      windStrength: 1.2,
      ratio: 0.1,
      minHeight: 1.48,
      maxHeight: 1.92,
    },
    understoryLayer: { minHeight: 0.48, maxHeight: 0.82, minWidth: 0.28, maxWidth: 0.4 },
    companions: {
      broadleaf: false,
      fern: false,
      crimsonAccent: false,
      wildflower: false,
      volcanicScrub: false,
    },
  },
  'ash-bramble': {
    id: 'ash-bramble',
    broadLayer: {
      baseColorHex: 0x201c1a,
      tipColorHex: 0x54443c,
      sssColorHex: 0x8a583e,
      sssStrength: 0.78,
      roughness: 0.7,
      windStrength: 0.9,
      minHeight: 1.15,
      maxHeight: 1.68,
      minWidth: 0.22,
      maxWidth: 0.34,
      minLean: 0.22,
      maxLean: 0.46,
    },
    fillerLayer: {
      baseColorHex: 0x181414,
      tipColorHex: 0x3b302b,
      sssColorHex: 0x624436,
      sssStrength: 0.62,
      roughness: 0.74,
      windStrength: 0.82,
      minHeight: 0.94,
      maxHeight: 1.42,
      minWidth: 0.15,
      maxWidth: 0.23,
      minLean: 0.18,
      maxLean: 0.38,
    },
    plumeLayer: {
      enabled: true,
      baseColorHex: 0x322824,
      tipColorHex: 0x84604a,
      sssColorHex: 0xae7652,
      sssStrength: 0.74,
      roughness: 0.74,
      windStrength: 0.98,
      ratio: 0.06,
      minHeight: 1.46,
      maxHeight: 1.94,
    },
    understoryLayer: { minHeight: 0.5, maxHeight: 0.86, minWidth: 0.28, maxWidth: 0.42 },
    companions: {
      broadleaf: false,
      fern: false,
      crimsonAccent: true,
      wildflower: false,
      volcanicScrub: true,
    },
  },
};

const THEME_TO_PROFILE: Readonly<Record<TacticalBrushThemeId, BrushVisualProfileId>> = {
  'radiant-meadow': 'forest-meadow',
  'river-reeds': 'riverbank-reeds',
  'dire-bramble': 'volcanic-thorns',
  'snow-tundra': 'frost-tundra',
  'volcanic-ash': 'ash-bramble',
};

function makeCompatTheme(id: TacticalBrushThemeId): TacticalBrushTheme {
  const p = BRUSH_VISUAL_PROFILES[THEME_TO_PROFILE[id]];
  return {
    id,
    baseColorHex: p.broadLayer.baseColorHex,
    tipColorHex: p.broadLayer.tipColorHex,
    sssColorHex: p.broadLayer.sssColorHex,
    sssStrength: p.broadLayer.sssStrength,
    roughness: p.broadLayer.roughness,
    windStrength: p.broadLayer.windStrength,
    accentBaseHex: p.plumeLayer.baseColorHex,
    accentTipHex: p.plumeLayer.tipColorHex,
    accentSssHex: p.plumeLayer.sssColorHex,
    minCoreHeight: p.broadLayer.minHeight,
    maxCoreHeight: p.broadLayer.maxHeight,
    includeSkirtAccents: p.companions.fern || p.companions.wildflower,
  };
}

export const TACTICAL_BRUSH_THEMES: Readonly<Record<TacticalBrushThemeId, TacticalBrushTheme>> = {
  'radiant-meadow': makeCompatTheme('radiant-meadow'),
  'river-reeds': makeCompatTheme('river-reeds'),
  'dire-bramble': makeCompatTheme('dire-bramble'),
  'snow-tundra': makeCompatTheme('snow-tundra'),
  'volcanic-ash': makeCompatTheme('volcanic-ash'),
};

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function getTierDensityMultiplier(tier: QualityTier): number {
  if (tier === 'performance') return 0.62;
  if (tier === 'balanced') return 1.0;
  return 1.25;
}

/**
 * Legacy double-faced 5-segment (22-vertex, 18-triangle) reed blade kept exported for contract tests.
 * Outward-CCW front and back faces keep `ny > 0` across every vertex.
 */
export function buildTacticalReedBladeMesh(id = 'sw.brush.reedBlade'): Mesh {
  const rows: readonly [number, number, number, number][] = [
    [0.0, 0.46, 0.0, 0.36],
    [0.2, 0.52, 0.03, 0.42],
    [0.42, 0.48, 0.1, 0.49],
    [0.64, 0.36, 0.22, 0.58],
    [0.82, 0.2, 0.36, 0.68],
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const halfThick = 0.007;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, ny] = r;
    pos.push(-hw, y, z + halfThick, hw, y, z + halfThick);
    norm.push(-0.32, ny, 0.88, 0.32, ny, 0.88);
    uv.push(0, y, 1, y);
  }
  pos.push(0, 1.0, 0.5 + halfThick);
  norm.push(0, 0.78, 0.62);
  uv.push(0.5, 1.0);

  for (let i = 0; i < rows.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const lastFront = (rows.length - 1) * 2;
  idx.push(lastFront, lastFront + 1, lastFront + 2);

  const backOffset = 11;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, ny] = r;
    pos.push(-hw, y, z - halfThick, hw, y, z - halfThick);
    norm.push(-0.32, ny * 0.92, -0.88, 0.32, ny * 0.92, -0.88);
    uv.push(0, y, 1, y);
  }
  pos.push(0, 1.0, 0.5 - halfThick);
  norm.push(0, 0.72, -0.69);
  uv.push(0.5, 1.0);

  for (let i = 0; i < rows.length - 1; i++) {
    const a = backOffset + i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const lastBack = backOffset + (rows.length - 1) * 2;
  idx.push(lastBack, lastBack + 2, lastBack + 1);

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, 22),
    }),
  ]);
}

/**
 * Primary sculpted double-faced broad arching botanical leaf (`38` vertices, `44` triangles):
 * 6 height levels × 3 width stations (left margin, 3D V-folded midrib spine, right margin) + tip.
 * Stays wide through ~65% height and arches gracefully outward (`maxZ = 0.74`) so blades never
 * read as stiff flat triangular plastic strips.
 */
export function buildBroadArchingLeafMesh(id = 'sw.brush.broadLeaf'): Mesh {
  const rows: readonly [number, number, number, number, number][] = [
    // [yNorm, halfWidth, zArch, midribBump, ny]
    [0.0, 0.38, 0.0, 0.04, 0.36],
    [0.18, 0.52, 0.04, 0.055, 0.42],
    [0.38, 0.55, 0.14, 0.06, 0.5],
    [0.58, 0.45, 0.3, 0.05, 0.6],
    [0.76, 0.3, 0.49, 0.036, 0.72],
    [0.9, 0.14, 0.64, 0.02, 0.82],
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const halfThick = 0.0012;

  // Front face (verts 0..18)
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, rib, ny] = r;
    const zEdge = z + halfThick;
    const zMid = z + halfThick + rib;
    pos.push(-hw, y, zEdge, 0, y, zMid, hw, y, zEdge);
    norm.push(-0.26, ny, 0.84, 0, ny * 1.05, 0.88, 0.26, ny, 0.84);
    uv.push(0, y, 0.5, y, 1, y);
  }
  const frontTip = rows.length * 3;
  pos.push(0, 1.0, 0.74 + halfThick);
  norm.push(0, 0.88, 0.47);
  uv.push(0.5, 1.0);

  for (let i = 0; i < rows.length - 1; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    idx.push(a, a + 1, b + 1, a, b + 1, b);
    idx.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
  }
  const fl = (rows.length - 1) * 3;
  idx.push(fl, fl + 1, frontTip, fl + 1, fl + 2, frontTip);

  // Back face (verts 19..37) — tightly nested parallel V-fold (zero hollow side slit), positive ny
  const backOffset = frontTip + 1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, rib, ny] = r;
    const zEdge = z - halfThick;
    const zMid = z + rib - halfThick;
    pos.push(-hw, y, zEdge, 0, y, zMid, hw, y, zEdge);
    norm.push(-0.24, ny * 0.94, -0.82, 0, ny * 0.98, -0.86, 0.24, ny * 0.94, -0.82);
    uv.push(0, y, 0.5, y, 1, y);
  }
  const backTip = backOffset + rows.length * 3;
  pos.push(0, 1.0, 0.74 - halfThick);
  norm.push(0, 0.82, -0.57);
  uv.push(0.5, 1.0);

  for (let i = 0; i < rows.length - 1; i++) {
    const a = backOffset + i * 3;
    const b = backOffset + (i + 1) * 3;
    idx.push(a, b + 1, a + 1, a, b, b + 1);
    idx.push(a + 1, b + 2, a + 2, a + 1, b + 1, b + 2);
  }
  const bl = backOffset + (rows.length - 1) * 3;
  idx.push(bl, backTip, bl + 1, bl + 1, backTip, bl + 2);

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, backTip + 1),
    }),
  ]);
}

/**
 * Supple medium curved interior filler blade (`22` vertices, `18` triangles) with gentle
 * lateral S-bend (`xCurve`) to pack brush interiors naturally without holes or symmetry.
 */
export function buildCurvedFillerBladeMesh(id = 'sw.brush.fillerBlade'): Mesh {
  const rows: readonly [number, number, number, number, number][] = [
    // [yNorm, halfWidth, zArch, xCurve, ny]
    [0.0, 0.36, 0.0, 0.0, 0.38],
    [0.22, 0.44, 0.04, 0.04, 0.46],
    [0.45, 0.39, 0.14, 0.06, 0.56],
    [0.68, 0.27, 0.3, 0.02, 0.68],
    [0.86, 0.13, 0.42, -0.04, 0.78],
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const ht = 0.0012;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, xc, ny] = r;
    pos.push(xc - hw, y, z + ht, xc + hw, y, z + ht);
    norm.push(-0.28, ny, 0.85, 0.28, ny, 0.85);
    uv.push(0, y, 1, y);
  }
  pos.push(-0.07, 1.0, 0.5 + ht);
  norm.push(0, 0.84, 0.54);
  uv.push(0.5, 1.0);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const lf = (rows.length - 1) * 2;
  idx.push(lf, lf + 1, lf + 2);

  const bo = 11;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, xc, ny] = r;
    pos.push(xc - hw, y, z - ht, xc + hw, y, z - ht);
    norm.push(-0.28, ny * 0.92, -0.85, 0.28, ny * 0.92, -0.85);
    uv.push(0, y, 1, y);
  }
  pos.push(-0.07, 1.0, 0.5 - ht);
  norm.push(0, 0.78, -0.62);
  uv.push(0.5, 1.0);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = bo + i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const lb = bo + (rows.length - 1) * 2;
  idx.push(lb, lb + 2, lb + 1);

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, 22),
    }),
  ]);
}

/**
 * Slender gracefully arching reed stalk widening cleanly into a feathery drooping seed plume
 * (`26` vertices, `22` triangles) matching the iconic soft pale-sage plumes in concept art.
 */
export function buildPlumeReedBladeMesh(id = 'sw.brush.plumeReed'): Mesh {
  const rows: readonly [number, number, number, number][] = [
    // [yNorm, halfWidth, zArch, ny] — slender stalk swelling into soft rounded feathery seed plume
    [0.0, 0.14, 0.0, 0.42],
    [0.24, 0.12, 0.04, 0.5],
    [0.48, 0.1, 0.12, 0.58],
    [0.64, 0.12, 0.22, 0.68],
    [0.74, 0.36, 0.32, 0.76],
    [0.86, 0.42, 0.44, 0.84],
    [0.95, 0.26, 0.52, 0.88],
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const ht = 0.0012;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, ny] = r;
    pos.push(-hw, y, z + ht, hw, y, z + ht);
    norm.push(-0.2, ny, 0.88, 0.2, ny, 0.88);
    uv.push(0, y, 1, y);
  }
  const frontTip = rows.length * 2;
  pos.push(0, 1.0, 0.56 + ht);
  norm.push(0, 0.88, 0.47);
  uv.push(0.5, 1.0);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const lf = (rows.length - 1) * 2;
  idx.push(lf, lf + 1, frontTip);

  const bo = frontTip + 1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, ny] = r;
    pos.push(-hw, y, z - ht, hw, y, z - ht);
    norm.push(-0.2, ny * 0.94, -0.88, 0.2, ny * 0.94, -0.88);
    uv.push(0, y, 1, y);
  }
  const backTip = bo + rows.length * 2;
  pos.push(0, 1.0, 0.56 - ht);
  norm.push(0, 0.82, -0.57);
  uv.push(0.5, 1.0);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = bo + i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const lb = bo + (rows.length - 1) * 2;
  idx.push(lb, backTip, lb + 1);

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, backTip + 1),
    }),
  ]);
}

function defaultProfileResolver(volume: GameplayBrushVolume): BrushVisualProfileId {
  switch (volume.biomeSlot) {
    case 'radiant-river':
      return 'riverbank-reeds';
    case 'dire-lane':
    case 'dire-river':
      return 'volcanic-thorns';
    case 'radiant-lane':
      return 'forest-meadow';
  }
}

interface SkirtTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tintHex: number;
}

interface CompiledBrushGroup {
  readonly id: string;
  readonly profile: BrushVisualProfile;
  readonly minX: number;
  readonly maxX: number;
  readonly broadData: Float32Array;
  readonly broadCount: number;
  readonly fillerData: Float32Array;
  readonly fillerCount: number;
  readonly plumeData: Float32Array;
  readonly plumeCount: number;
  readonly broadBase: Color;
  readonly broadTip: Color;
  readonly broadSss: Color;
  readonly fillerBase: Color;
  readonly fillerTip: Color;
  readonly fillerSss: Color;
  readonly plumeBase: Color;
  readonly plumeTip: Color;
  readonly plumeSss: Color;
}

function normalizeThemeResolver(
  resolver:
    | ((brush: BrushZoneDef) => TacticalBrushThemeId)
    | ((volume: GameplayBrushVolume) => BrushVisualProfileId)
    | undefined,
): (volume: GameplayBrushVolume) => BrushVisualProfileId {
  if (!resolver) return defaultProfileResolver;
  return (volume: GameplayBrushVolume): BrushVisualProfileId => {
    const out = resolver(volume as unknown as BrushZoneDef & GameplayBrushVolume);
    if (out in BRUSH_VISUAL_PROFILES) return out as BrushVisualProfileId;
    return THEME_TO_PROFILE[out as TacticalBrushThemeId] ?? 'forest-meadow';
  };
}

/**
 * Decoupled MOBA Tactical Brush Visual System:
 * - Consumes pure Layer-2 `GameplayBrushVolume[]` (zero coupling to hiding/vision rules)
 * - Maps each volume via swappable `BrushVisualProfile` (`forest-meadow`, `riverbank-reeds`, `volcanic-thorns`, etc.)
 * - 5-layer multi-scale botanical clusters using 3 distinct organic double-faced blade meshes
 *   (broad arching V-folded leaves, curved S-bend interior fillers, feathery seed plumes)
 *   + lush broadleaf/fern/crimson-accent/wildflower understory skirts.
 */
export class TacticalBrushVisualSystem {
  private readonly broadMesh: MeshHandle;
  private readonly fillerMesh: MeshHandle;
  private readonly plumeMesh: MeshHandle;
  private readonly groups: CompiledBrushGroup[] = [];
  private readonly skirtBatches: InstancedMeshBatch[] = [];
  private readonly densityMultiplier: number;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    qualityTier: QualityTier = 'balanced',
    fernTex?: UploadedPbrTextureSet,
    wildflowerTex?: UploadedPbrTextureSet,
    themeResolver?: (brush: BrushZoneDef) => TacticalBrushThemeId,
    broadleafTex?: UploadedPbrTextureSet,
    volcanicTex?: UploadedPbrTextureSet,
    crimsonAccentTex?: UploadedPbrTextureSet,
  ) {
    this.densityMultiplier = getTierDensityMultiplier(qualityTier);
    this.broadMesh = renderer.uploadMesh(buildBroadArchingLeafMesh('sw.brush.broadLeaf'));
    this.fillerMesh = renderer.uploadMesh(buildCurvedFillerBladeMesh('sw.brush.fillerBlade'));
    this.plumeMesh = renderer.uploadMesh(buildPlumeReedBladeMesh('sw.brush.plumeReed'));
    const resolveProfile = normalizeThemeResolver(themeResolver);
    const rng = new SeededRandom(0xb4054203);

    const byProfileZone = new Map<
      string,
      { profileId: BrushVisualProfileId; volumes: GameplayBrushVolume[] }
    >();
    for (const volume of map.brushVolumes) {
      const pid = resolveProfile(volume);
      const zone = volume.bounds.centerX < -40 ? 'w' : volume.bounds.centerX > 40 ? 'e' : 'c';
      const key = `${pid}.${zone}`;
      const bucket = byProfileZone.get(key);
      if (bucket) bucket.volumes.push(volume);
      else byProfileZone.set(key, { profileId: pid, volumes: [volume] });
    }

    const broadleafSkirts: SkirtTransform[] = [];
    const fernSkirts: SkirtTransform[] = [];
    const crimsonSkirts: SkirtTransform[] = [];
    const flowerSkirts: SkirtTransform[] = [];
    const volcanicSkirts: SkirtTransform[] = [];

    for (const [groupKey, { profileId, volumes }] of byProfileZone) {
      const profile = BRUSH_VISUAL_PROFILES[profileId];
      let minX = Infinity;
      let maxX = -Infinity;
      for (const v of volumes) {
        if (v.bounds.minX < minX) minX = v.bounds.minX;
        if (v.bounds.maxX > maxX) maxX = v.bounds.maxX;
      }
      const broadValues: number[] = [];
      const fillerValues: number[] = [];
      const plumeValues: number[] = [];
      const isDire = profileId === 'volcanic-thorns' || profileId === 'ash-bramble';

      for (const vol of volumes) {
        const b = vol.bounds;
        const targetClumps = Math.max(20, Math.round(38 * this.densityMultiplier));
        const clumps: { x: number; z: number; isEdge: boolean; tint: number; weight: number }[] =
          [];

        for (
          let attempt = 0;
          attempt < targetClumps * 5 && clumps.length < targetClumps;
          attempt++
        ) {
          const px = b.minX + (b.maxX - b.minX) * rng.nextFloat();
          const pz = b.minZ + (b.maxZ - b.minZ) * rng.nextFloat();
          if (map.getBrushVolumeAt(px, pz)?.id !== vol.id) continue;
          let tooClose = false;
          const minSep = 0.28 + rng.nextFloat() * 0.24;
          for (let ci = Math.max(0, clumps.length - 8); ci < clumps.length; ci++) {
            const prev = clumps[ci];
            if (prev && Math.hypot(px - prev.x, pz - prev.z) < minSep) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) continue;
          const edgeDist = Math.min(px - b.minX, b.maxX - px, pz - b.minZ, b.maxZ - pz);
          clumps.push({
            x: px,
            z: pz,
            isEdge: edgeDist < 0.96,
            tint: rng.nextFloat(),
            weight: 0.8 + rng.nextFloat() * 0.42,
          });
        }

        for (const clump of clumps) {
          const bSpec = profile.broadLayer;
          const fSpec = profile.fillerLayer;
          const pSpec = profile.plumeLayer;
          const uSpec = profile.understoryLayer;

          // Layer 1 — Low Dense Broadleaf Understory Cushion (hides bare ground & darkens base)
          const baseCount = clump.isEdge ? 4 : 6;
          for (let i = 0; i < baseCount; i++) {
            const a = rng.nextFloat() * Math.PI * 2;
            const r = Math.sqrt(rng.nextFloat()) * 0.65 * clump.weight;
            const bx = clump.x + Math.cos(a) * r;
            const bz = clump.z + Math.sin(a) * r;
            if (Math.abs(bx - b.centerX) > b.halfWidth + 0.16) continue;
            if (Math.abs(bz - b.centerZ) > b.halfDepth + 0.16) continue;
            const by = map.getHeightAt(bx, bz);
            const h = uSpec.minHeight + rng.nextFloat() * (uSpec.maxHeight - uSpec.minHeight);
            const w = uSpec.minWidth + rng.nextFloat() * (uSpec.maxWidth - uSpec.minWidth);
            broadValues.push(
              bx,
              by - 0.05,
              bz,
              rng.nextFloat() * Math.PI * 2,
              h,
              w,
              clamp(rng.nextFloat() * 0.16, 0, 0.18),
              0.38 + rng.nextFloat() * 0.24,
            );
          }

          if (!clump.isEdge) {
            // Layer 2 — Large Broad Arching Leaf Clusters (primary lush botanical volume)
            const broadCount = 10 + Math.floor(rng.nextFloat() * 4);
            for (let i = 0; i < broadCount; i++) {
              const a = rng.nextFloat() * Math.PI * 2;
              const r = Math.sqrt(rng.nextFloat()) * 0.68 * clump.weight;
              const bx = clump.x + Math.cos(a) * r;
              const bz = clump.z + Math.sin(a) * r;
              if (Math.abs(bx - b.centerX) > b.halfWidth + 0.18) continue;
              if (Math.abs(bz - b.centerZ) > b.halfDepth + 0.18) continue;
              const by = map.getHeightAt(bx, bz);
              const h = bSpec.minHeight + rng.nextFloat() * (bSpec.maxHeight - bSpec.minHeight);
              const w = bSpec.minWidth + rng.nextFloat() * (bSpec.maxWidth - bSpec.minWidth);
              const lean = bSpec.minLean + rng.nextFloat() * (bSpec.maxLean - bSpec.minLean);
              // Keep colorVar mostly 0.04..0.54 to prevent WGSL_GRASS yellow tip shift
              const colorVar = clamp(0.06 + clump.tint * 0.28 + rng.nextFloat() * 0.2, 0.04, 0.56);
              broadValues.push(
                bx,
                by - 0.03,
                bz,
                rng.nextFloat() * Math.PI * 2,
                h,
                w,
                colorVar,
                lean,
              );

              // Layer 4 — Feathery Seed Plume Reeds rising gracefully out of mid/interior clumps
              if (pSpec.enabled && rng.nextFloat() < pSpec.ratio) {
                const ph = pSpec.minHeight + rng.nextFloat() * (pSpec.maxHeight - pSpec.minHeight);
                plumeValues.push(
                  bx + (rng.nextFloat() - 0.5) * 0.22,
                  by - 0.02,
                  bz + (rng.nextFloat() - 0.5) * 0.22,
                  rng.nextFloat() * Math.PI * 2,
                  ph,
                  0.22 + rng.nextFloat() * 0.08,
                  clamp(0.32 + rng.nextFloat() * 0.34, 0.28, 0.68),
                  0.2 + rng.nextFloat() * 0.22,
                );
              }
            }

            // Layer 3 — Medium Curved Interior Filler Blades (closes every interior void)
            const fillerCount = 8 + Math.floor(rng.nextFloat() * 4);
            for (let i = 0; i < fillerCount; i++) {
              const a = rng.nextFloat() * Math.PI * 2;
              const r = Math.sqrt(rng.nextFloat()) * 0.64 * clump.weight;
              const bx = clump.x + Math.cos(a) * r;
              const bz = clump.z + Math.sin(a) * r;
              if (Math.abs(bx - b.centerX) > b.halfWidth + 0.14) continue;
              if (Math.abs(bz - b.centerZ) > b.halfDepth + 0.14) continue;
              const by = map.getHeightAt(bx, bz);
              const h = fSpec.minHeight + rng.nextFloat() * (fSpec.maxHeight - fSpec.minHeight);
              const w = fSpec.minWidth + rng.nextFloat() * (fSpec.maxWidth - fSpec.minWidth);
              const lean = fSpec.minLean + rng.nextFloat() * (fSpec.maxLean - fSpec.minLean);
              const colorVar = clamp(clump.tint * 0.22 + rng.nextFloat() * 0.18, 0.0, 0.4);
              fillerValues.push(
                bx,
                by - 0.03,
                bz,
                rng.nextFloat() * Math.PI * 2,
                h,
                w,
                colorVar,
                lean,
              );
            }
          } else {
            // Feathered Outer Perimeter — graceful outward-arching broad leaves & tucked fillers
            const outAng = Math.atan2(clump.z - b.centerZ, clump.x - b.centerX);
            const edgeCount = 7 + Math.floor(rng.nextFloat() * 4);
            for (let i = 0; i < edgeCount; i++) {
              const a = outAng + (rng.nextFloat() - 0.5) * 2.4;
              const r = Math.sqrt(rng.nextFloat()) * 0.72 * clump.weight;
              const bx = clump.x + Math.cos(a) * r;
              const bz = clump.z + Math.sin(a) * r;
              if (Math.abs(bx - b.centerX) > b.halfWidth + 0.34) continue;
              if (Math.abs(bz - b.centerZ) > b.halfDepth + 0.34) continue;
              const by = map.getHeightAt(bx, bz);
              const isTall = i % 3 === 0;
              const h = isTall
                ? bSpec.minHeight * (0.9 + rng.nextFloat() * 0.38)
                : uSpec.minHeight + rng.nextFloat() * (bSpec.minHeight - uSpec.minHeight);
              const w = bSpec.minWidth * (0.92 + rng.nextFloat() * 0.28);
              const lean = 0.34 + rng.nextFloat() * 0.26;
              const yaw =
                rng.nextFloat() < 0.65
                  ? Math.PI * 0.5 - a + (rng.nextFloat() - 0.5) * 1.15
                  : rng.nextFloat() * Math.PI * 2;
              const colorVar = clamp(clump.tint * 0.3 + rng.nextFloat() * 0.22, 0.02, 0.54);
              broadValues.push(bx, by - 0.04, bz, yaw, h, w, colorVar, lean);

              if (pSpec.enabled && isTall && rng.nextFloat() < pSpec.ratio * 0.9) {
                plumeValues.push(
                  bx,
                  by - 0.02,
                  bz,
                  yaw + (rng.nextFloat() - 0.5) * 0.5,
                  pSpec.minHeight * (0.92 + rng.nextFloat() * 0.24),
                  0.2 + rng.nextFloat() * 0.07,
                  clamp(0.32 + rng.nextFloat() * 0.32, 0.28, 0.66),
                  0.24 + rng.nextFloat() * 0.2,
                );
              }
            }

            const edgeFill = 5 + Math.floor(rng.nextFloat() * 3);
            for (let i = 0; i < edgeFill; i++) {
              const a = rng.nextFloat() * Math.PI * 2;
              const r = Math.sqrt(rng.nextFloat()) * 0.58 * clump.weight;
              const bx = clump.x + Math.cos(a) * r;
              const bz = clump.z + Math.sin(a) * r;
              if (Math.abs(bx - b.centerX) > b.halfWidth + 0.22) continue;
              if (Math.abs(bz - b.centerZ) > b.halfDepth + 0.22) continue;
              const by = map.getHeightAt(bx, bz);
              const h = fSpec.minHeight * (0.72 + rng.nextFloat() * 0.32);
              const w = fSpec.minWidth * (0.95 + rng.nextFloat() * 0.25);
              fillerValues.push(
                bx,
                by - 0.03,
                bz,
                rng.nextFloat() * Math.PI * 2,
                h,
                w,
                clamp(rng.nextFloat() * 0.3, 0, 0.32),
                0.28 + rng.nextFloat() * 0.2,
              );
            }
          }

          // Layer 5 — Multi-Species Companion Understory & Perimeter Skirts
          if (clump.isEdge && qualityTier !== 'performance' && rng.nextFloat() < 0.88) {
            const outAng = Math.atan2(clump.z - b.centerZ, clump.x - b.centerX);
            const pushDist = 0.24 + rng.nextFloat() * 0.38;
            const sx = clamp(
              clump.x + Math.cos(outAng) * pushDist,
              b.centerX - (b.halfWidth + 0.62),
              b.centerX + (b.halfWidth + 0.62),
            );
            const sz = clamp(
              clump.z + Math.sin(outAng) * pushDist,
              b.centerZ - (b.halfDepth + 0.62),
              b.centerZ + (b.halfDepth + 0.62),
            );
            const fy = map.getHeightAt(sx, sz);
            if (fy < map.blueprint.waterLevel - 0.08) continue;

            const roll = rng.nextFloat();
            const baseScale = 0.94 + rng.nextFloat() * 0.5;
            const st: SkirtTransform = {
              x: sx,
              y: fy - 0.03,
              z: sz,
              yaw: rng.nextFloat() * Math.PI * 2,
              sx: baseScale,
              sy: 0.84 + rng.nextFloat() * 0.42,
              sz: baseScale,
              tintHex: isDire
                ? rng.nextFloat() > 0.5
                  ? 0xe0ccc2
                  : 0xc49c92
                : rng.nextFloat() > 0.5
                  ? 0xdce6cc
                  : 0xc2d4ae,
            };

            if (isDire) {
              if (profile.companions.crimsonAccent && crimsonAccentTex && roll < 0.38) {
                crimsonSkirts.push({ ...st, tintHex: 0xdec4c2 });
              } else if (profile.companions.volcanicScrub && volcanicTex) {
                volcanicSkirts.push(st);
              }
            } else {
              if (profile.companions.crimsonAccent && crimsonAccentTex && roll < 0.2) {
                crimsonSkirts.push({
                  ...st,
                  sx: baseScale * 0.92,
                  sz: baseScale * 0.92,
                  tintHex: rng.nextFloat() > 0.5 ? 0xe8d4d2 : 0xd4b6b8,
                });
              } else if (profile.companions.wildflower && wildflowerTex && roll < 0.42) {
                flowerSkirts.push({ ...st, tintHex: 0xe6e8d2 });
              } else if (profile.companions.broadleaf && broadleafTex && roll < 0.78) {
                broadleafSkirts.push({
                  ...st,
                  sx: baseScale * 1.12,
                  sy: st.sy * 1.04,
                  sz: baseScale * 1.12,
                });
              } else if (profile.companions.fern && fernTex) {
                fernSkirts.push(st);
              }
            }
          }
        }
      }

      const broadCount = Math.floor(broadValues.length / GRASS_INSTANCE_STRIDE);
      const fillerCount = Math.floor(fillerValues.length / GRASS_INSTANCE_STRIDE);
      const plumeCount = Math.floor(plumeValues.length / GRASS_INSTANCE_STRIDE);
      if (broadCount > 0) {
        this.groups.push({
          id: groupKey,
          profile,
          minX: Number.isFinite(minX) ? minX - 1.0 : -150,
          maxX: Number.isFinite(maxX) ? maxX + 1.0 : 150,
          broadData: Float32Array.from(broadValues),
          broadCount,
          fillerData: Float32Array.from(fillerValues),
          fillerCount,
          plumeData: Float32Array.from(plumeValues),
          plumeCount,
          broadBase: colorLin(profile.broadLayer.baseColorHex),
          broadTip: colorLin(profile.broadLayer.tipColorHex),
          broadSss: colorLin(profile.broadLayer.sssColorHex),
          fillerBase: colorLin(profile.fillerLayer.baseColorHex),
          fillerTip: colorLin(profile.fillerLayer.tipColorHex),
          fillerSss: colorLin(profile.fillerLayer.sssColorHex),
          plumeBase: colorLin(profile.plumeLayer.baseColorHex),
          plumeTip: colorLin(profile.plumeLayer.tipColorHex),
          plumeSss: colorLin(profile.plumeLayer.sssColorHex),
        });
      }
    }

    const pushSkirt = (
      id: string,
      mesh: MeshHandle,
      tex: UploadedPbrTextureSet | undefined,
      list: readonly SkirtTransform[],
      roughness: number,
    ): void => {
      if (!tex || list.length === 0) return;
      const mat = new Material({
        id: `${id}.mat`,
        shadingModel: 'pbr',
        baseColor: { r: 1, g: 1, b: 1, a: 1 },
        baseColorTexture: tex.albedo,
        normalTexture: tex.normal,
        normalScale: 0.88,
        metallicRoughnessTexture: tex.mr,
        alphaMode: 'mask',
        alphaCutoff: 0.42,
        doubleSided: true,
        roughness,
        metallic: 0,
        castShadow: false,
        receiveShadow: true,
        foliageWind: {
          trunkStrength: 0.015,
          branchStrength: 0.032,
          flutterStrength: 0.042,
          treeHeight: 1.25,
          phaseOffset: 0.5,
        },
      });
      const data = new Float32Array(list.length * MESH_INSTANCE_FLOATS);
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s) continue;
        packMeshInstanceTRS(
          data,
          i,
          { x: s.x, y: s.y, z: s.z },
          s.yaw,
          s.sx,
          s.sy,
          s.sz,
          colorLin(s.tintHex),
        );
      }
      this.skirtBatches.push({
        id,
        mesh,
        material: mat,
        instanceData: data,
        instanceCount: list.length,
        castShadow: false,
        version: 1,
      });
    };

    if (broadleafSkirts.length > 0 && broadleafTex) {
      pushSkirt(
        'sw.brush.skirtBroadleaf',
        renderer.uploadMesh(buildBroadleafPlantMesh('sw.brush.skirtBroadleaf')),
        broadleafTex,
        broadleafSkirts,
        0.84,
      );
    }
    if (fernSkirts.length > 0 && fernTex) {
      pushSkirt(
        'sw.brush.skirtFerns',
        renderer.uploadMesh(buildFernGroundcoverMesh('sw.brush.skirtFerns')),
        fernTex,
        fernSkirts,
        0.86,
      );
    }
    if (crimsonSkirts.length > 0 && crimsonAccentTex) {
      pushSkirt(
        'sw.brush.skirtCrimsonAccent',
        renderer.uploadMesh(buildBroadleafPlantMesh('sw.brush.skirtCrimsonAccent')),
        crimsonAccentTex,
        crimsonSkirts,
        0.84,
      );
    }
    if (flowerSkirts.length > 0 && wildflowerTex) {
      pushSkirt(
        'sw.brush.skirtWildflowers',
        renderer.uploadMesh(buildBrushSkirtClumpMesh('sw.brush.skirtWildflowers')),
        wildflowerTex,
        flowerSkirts,
        0.82,
      );
    }
    if (volcanicSkirts.length > 0 && volcanicTex) {
      pushSkirt(
        'sw.brush.skirtVolcanic',
        renderer.uploadMesh(buildBroadleafPlantMesh('sw.brush.skirtVolcanic')),
        volcanicTex,
        volcanicSkirts,
        0.9,
      );
    }
  }

  public getDensityMultiplier(): number {
    return this.densityMultiplier;
  }

  public getTotalBladeCount(): number {
    let total = 0;
    for (const g of this.groups) total += g.broadCount + g.fillerCount + g.plumeCount;
    return total;
  }

  public getSkirtInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.skirtBatches;
  }

  public appendGrassBatches(
    out: GrassBatch[],
    interactors: readonly GrassInteractorUniform[],
    camTargetX?: number,
    includePlumes = true,
  ): void {
    for (const g of this.groups) {
      if (camTargetX !== undefined && (camTargetX + 60 < g.minX || camTargetX - 60 > g.maxX)) {
        continue;
      }
      out.push({
        id: `sw.brush.broad.${g.id}`,
        bladeMesh: this.broadMesh,
        instanceData: g.broadData,
        instanceCount: g.broadCount,
        instanceVersion: 1,
        baseColor: g.broadBase,
        tipColor: g.broadTip,
        subsurfaceColor: g.broadSss,
        subsurfaceStrength: g.profile.broadLayer.sssStrength,
        windStrength: g.profile.broadLayer.windStrength,
        roughness: g.profile.broadLayer.roughness,
        interactors,
      });
      if (g.fillerCount > 0) {
        out.push({
          id: `sw.brush.filler.${g.id}`,
          bladeMesh: this.fillerMesh,
          instanceData: g.fillerData,
          instanceCount: g.fillerCount,
          instanceVersion: 1,
          baseColor: g.fillerBase,
          tipColor: g.fillerTip,
          subsurfaceColor: g.fillerSss,
          subsurfaceStrength: g.profile.fillerLayer.sssStrength,
          windStrength: g.profile.fillerLayer.windStrength,
          roughness: g.profile.fillerLayer.roughness,
          interactors,
        });
      }
      if (includePlumes && g.plumeCount > 0) {
        out.push({
          id: `sw.brush.plume.${g.id}`,
          bladeMesh: this.plumeMesh,
          instanceData: g.plumeData,
          instanceCount: g.plumeCount,
          instanceVersion: 1,
          baseColor: g.plumeBase,
          tipColor: g.plumeTip,
          subsurfaceColor: g.plumeSss,
          subsurfaceStrength: g.profile.plumeLayer.sssStrength,
          windStrength: g.profile.plumeLayer.windStrength,
          roughness: g.profile.plumeLayer.roughness,
          interactors,
        });
      }
    }
  }
}
