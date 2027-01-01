import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';

/**
 * Semantic material swatch slots packed into a single 128×128 (4×4 grid, 32×32 texels/cell)
 * PBR palette atlas so both GPU-skinned heroes and VAT-instanced minions carry layered
 * albedo, roughness, metallic, vertical AO gradient, and emissive runes in 1 draw call.
 */
export const UNIT_SWATCH = {
  skin: 0,
  primaryArmor: 1,
  trimMetal: 2,
  darkLeather: 3,
  weaponSteel: 4,
  wood: 5,
  cloth: 6,
  emissive: 7,
  hornBone: 8,
  accent: 9,
} as const;

export type UnitSwatch = (typeof UNIT_SWATCH)[keyof typeof UNIT_SWATCH];

export interface UnitSwatchMaterial {
  readonly hex: number;
  readonly roughness: number;
  readonly metallic: number;
  readonly emissiveHex?: number | undefined;
  readonly emissiveGain?: number | undefined;
  readonly pattern?: 'plate' | 'cloth' | 'wood' | 'skin' | 'glow' | 'plain' | undefined;
}

export interface UnitPaletteSpec {
  readonly skin: UnitSwatchMaterial;
  readonly primaryArmor: UnitSwatchMaterial;
  readonly trimMetal: UnitSwatchMaterial;
  readonly darkLeather: UnitSwatchMaterial;
  readonly weaponSteel: UnitSwatchMaterial;
  readonly wood: UnitSwatchMaterial;
  readonly cloth: UnitSwatchMaterial;
  readonly emissive: UnitSwatchMaterial;
  readonly hornBone: UnitSwatchMaterial;
  readonly accent: UnitSwatchMaterial;
}

export interface UnitPaletteTextures {
  readonly albedo: TextureHandle;
  readonly mr: TextureHandle;
  readonly emissive: TextureHandle;
}

const ATLAS_SIZE = 128;
const GRID = 4;
const CELL_SIZE = ATLAS_SIZE / GRID; // 32px
const UV_PAD = 3.0 / ATLAS_SIZE;

function hexRgb(hex: number): [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function hash2i(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Map local swatch coordinates `(u, v ∈ [0, 1])` safely inside the swatch cell (zero mip bleed). */
export function swatchUv(swatch: UnitSwatch, u: number, v: number): [number, number] {
  const col = swatch % GRID;
  const row = Math.floor(swatch / GRID);
  const cu = Math.max(0, Math.min(1, u));
  const cv = Math.max(0, Math.min(1, v));
  const cellSpan = 1 / GRID;
  const minU = col * cellSpan + UV_PAD;
  const maxU = (col + 1) * cellSpan - UV_PAD;
  const minV = row * cellSpan + UV_PAD;
  const maxV = (row + 1) * cellSpan - UV_PAD;
  return [minU + (maxU - minU) * cu, minV + (maxV - minV) * cv];
}

function paintSwatchCell(
  albedo: Uint8Array,
  mr: Uint8Array,
  emissive: Uint8Array,
  swatch: UnitSwatch,
  mat: UnitSwatchMaterial,
): void {
  const col = swatch % GRID;
  const row = Math.floor(swatch / GRID);
  const ox = col * CELL_SIZE;
  const oy = row * CELL_SIZE;
  const [br, bg, bb] = hexRgb(mat.hex);
  const [er, eg, eb] = mat.emissiveHex !== undefined ? hexRgb(mat.emissiveHex) : [0, 0, 0];
  const eGain = mat.emissiveGain ?? (mat.emissiveHex !== undefined ? 1 : 0);
  const pattern = mat.pattern ?? 'plain';

  for (let ly = 0; ly < CELL_SIZE; ly++) {
    const v = ly / (CELL_SIZE - 1);
    for (let lx = 0; lx < CELL_SIZE; lx++) {
      const u = lx / (CELL_SIZE - 1);
      const n = hash2i(lx, ly, swatch * 97 + 13) - 0.5;
      // Subtle vertical gradient (richer AO at bottom, crisp top highlight)
      let shade = pattern === 'glow' ? 0.94 + v * 0.14 : 0.72 + v * 0.34;
      let roughOffset = 0;

      if (pattern === 'plate') {
        const bevel = Math.abs(u - 0.5) < 0.08 ? 0.06 : 0;
        const grain = n * 0.08;
        shade += bevel + grain;
        roughOffset = n * 0.06 - bevel * 0.5;
      } else if (pattern === 'cloth') {
        const fold = Math.sin(u * Math.PI * 4.0) * 0.09;
        shade += fold + n * 0.05;
        roughOffset = -fold * 0.15;
      } else if (pattern === 'wood') {
        const ring = Math.sin((u * 5.0 + Math.sin(v * 6.0) * 0.25) * Math.PI) * 0.08;
        shade += ring + n * 0.07;
      } else if (pattern === 'skin') {
        shade = 0.84 + v * 0.22 + n * 0.04;
      } else if (pattern === 'glow') {
        const core = 1 - Math.abs(u - 0.5) * 0.4;
        shade = (0.88 + v * 0.22) * core;
      } else {
        shade += n * 0.05;
      }

      const px = ox + lx;
      const py = oy + ly;
      const idx = (py * ATLAS_SIZE + px) * 4;
      albedo[idx] = clampByte(br * shade);
      albedo[idx + 1] = clampByte(bg * shade);
      albedo[idx + 2] = clampByte(bb * shade);
      albedo[idx + 3] = 255;

      const rough = Math.max(0.08, Math.min(0.98, mat.roughness + roughOffset));
      const metal = Math.max(0, Math.min(1, mat.metallic));
      mr[idx] = 255;
      mr[idx + 1] = clampByte(rough * 255);
      mr[idx + 2] = clampByte(metal * 255);
      mr[idx + 3] = 255;

      if (eGain > 0) {
        const glowPulse = pattern === 'glow' ? 0.85 + v * 0.28 : 1;
        emissive[idx] = clampByte(er * eGain * glowPulse);
        emissive[idx + 1] = clampByte(eg * eGain * glowPulse);
        emissive[idx + 2] = clampByte(eb * eGain * glowPulse);
        emissive[idx + 3] = 255;
      } else {
        emissive[idx] = 0;
        emissive[idx + 1] = 0;
        emissive[idx + 2] = 0;
        emissive[idx + 3] = 255;
      }
    }
  }
}

export function uploadUnitPaletteAtlas(
  renderer: ForwardRenderer,
  id: string,
  spec: UnitPaletteSpec,
): UnitPaletteTextures {
  const albedo = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);
  const mr = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);
  const emissive = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);

  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.skin, spec.skin);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.primaryArmor, spec.primaryArmor);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.trimMetal, spec.trimMetal);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.darkLeather, spec.darkLeather);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.weaponSteel, spec.weaponSteel);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.wood, spec.wood);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.cloth, spec.cloth);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.emissive, spec.emissive);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.hornBone, spec.hornBone);
  paintSwatchCell(albedo, mr, emissive, UNIT_SWATCH.accent, spec.accent);

  return {
    albedo: renderer.uploadTexture({
      id: `${id}.albedo`,
      width: ATLAS_SIZE,
      height: ATLAS_SIZE,
      format: 'rgba8',
      colorSpace: 'srgb',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: albedo,
    }),
    mr: renderer.uploadTexture({
      id: `${id}.mr`,
      width: ATLAS_SIZE,
      height: ATLAS_SIZE,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: mr,
    }),
    emissive: renderer.uploadTexture({
      id: `${id}.emissive`,
      width: ATLAS_SIZE,
      height: ATLAS_SIZE,
      format: 'rgba8',
      colorSpace: 'srgb',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear',
      magFilter: 'linear',
      generateMipmaps: false,
      data: emissive,
    }),
  };
}
