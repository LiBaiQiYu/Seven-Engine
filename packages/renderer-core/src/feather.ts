import {
  Material,
  type MaterialExtensionToken,
  type MaterialOptions,
  createMaterialExtensionToken,
} from './material';

/**
 * Quarantined experimental contract for procedural plumage (`feather-bird`, ADR-0107 / ADR-0142).
 *
 * Feather meshes are normal skinned/static meshes whose vertex layout carries the feather
 * card attributes in `CUSTOM_0..CUSTOM_7` (see ADR-0107):
 * - CUSTOM_0: `(root.x, root.y, root.z, rand)`
 * - CUSTOM_1: `(hinge.x, hinge.y, hinge.z, bodyCoordOrWingId)`
 * - CUSTOM_2: `(liftGain, channel, 0, 0)`
 * - CUSTOM_3: `(plateletNormal.x, plateletNormal.y, plateletNormal.z, 0)`
 * - CUSTOM_4: `(base.r, base.g, base.b, iriStrength / 4)`
 * - CUSTOM_5: `(tip.r, tip.g, tip.b, loose)` (or fuzz thickness for `channel == 4` shells)
 * - CUSTOM_6: `(iri.r, iri.g, iri.b, iriPower / 32)`
 * - CUSTOM_7: `(iri2.r, iri2.g, iri2.b, cover)` (or shell layer `0..1` for fuzz)
 *
 * Attachment channels stored in `CUSTOM_2.y`: `0` plain, `1` gorget, `2` crown,
 * `3` flight blade, `4` fuzz hairs; values `2`/`3` in the body coordinate slot also select
 * the resting wing / spread wing hinge branches (matching the reference rig conventions).
 */

export const FEATHER_LIFT_COUNT = 8;
export const FEATHER_PALETTE_COUNT = 4;

/** Packed per-draw uniform block size in floats (must stay 16-byte aligned in WGSL). */
export const FEATHER_UNIFORM_FLOATS = 80;
/**
 * Prefix of the packed feather block used by the shadow depth vertex shader:
 * `[fluff, gorget, crest, flash]`, `lift[0..3]`, `lift[4..7]`.
 */
export const FEATHER_SHADOW_FLOATS = 12;

export interface FeatherParams {
  /** Global resting feather lift (radians). */
  fluff: number;
  /** Lift wave profile along the body: `[0]` bill … `[7]` tail (8 values). */
  readonly lift: Float32Array;
  gorget: number;
  crest: number;
  /** Per wing `[left, right]`: `0` folded … `1` spread. */
  readonly wingSpread: [number, number];
  /** Per wing `[left, right]` resting wing lift (radians). */
  readonly wingLift: [number, number];
  /** `[left out, left twist, right out, right twist]` (radians). */
  readonly wingOut: [number, number, number, number];
  /** Resting wing pivot in object space. */
  readonly wingPivot: [number, number, number];
  readonly wingSpan: [number, number, number];
  readonly wingChord: [number, number, number];
  flash: number;
  glint: number;
  /**
   * Four 3×3 colour matrices (column-major, 9 floats each, 36 floats total):
   * gorget sheen, crown sheen, body pigment, body sheen. Identity = authored colours.
   */
  readonly palette: Float32Array;
}

export function createFeatherParams(partial: Partial<FeatherParams> = {}): FeatherParams {
  const palette = new Float32Array(FEATHER_PALETTE_COUNT * 9);
  for (let m = 0; m < FEATHER_PALETTE_COUNT; m++) {
    palette[m * 9] = 1;
    palette[m * 9 + 4] = 1;
    palette[m * 9 + 8] = 1;
  }
  const lift = new Float32Array(FEATHER_LIFT_COUNT);
  if (partial.lift) lift.set(partial.lift.subarray(0, FEATHER_LIFT_COUNT));
  if (partial.palette) palette.set(partial.palette.subarray(0, palette.length));
  return {
    fluff: partial.fluff ?? 0,
    lift,
    gorget: partial.gorget ?? 0,
    crest: partial.crest ?? 0,
    wingSpread: partial.wingSpread ? [partial.wingSpread[0], partial.wingSpread[1]] : [0, 0],
    wingLift: partial.wingLift ? [partial.wingLift[0], partial.wingLift[1]] : [0, 0],
    wingOut: partial.wingOut
      ? [partial.wingOut[0], partial.wingOut[1], partial.wingOut[2], partial.wingOut[3]]
      : [0, 0, 0, 0],
    wingPivot: partial.wingPivot
      ? [partial.wingPivot[0], partial.wingPivot[1], partial.wingPivot[2]]
      : [0, 0, 0],
    wingSpan: partial.wingSpan
      ? [partial.wingSpan[0], partial.wingSpan[1], partial.wingSpan[2]]
      : [0, 0, -1],
    wingChord: partial.wingChord
      ? [partial.wingChord[0], partial.wingChord[1], partial.wingChord[2]]
      : [0, 1, 0],
    flash: partial.flash ?? 1,
    glint: partial.glint ?? 1,
    palette,
  };
}

export function cloneFeatherParams(src: FeatherParams): FeatherParams {
  return createFeatherParams(src);
}

/** Per-instance `Material` extension token for quarantined procedural feather parameters. */
export const FEATHER_EXTENSION_TOKEN: MaterialExtensionToken<FeatherParams> =
  createMaterialExtensionToken<FeatherParams>('experimental.feather', cloneFeatherParams);

/** Options for creating a quarantined procedural feather material. */
export type FeatherMaterialOptions = Omit<MaterialOptions, 'shadingModel'> & {
  readonly feather?: Partial<FeatherParams> | undefined;
};

/** Create a `Material` configured with `FEATHER_EXTENSION_TOKEN` (defaults: opaque, A2C, double-sided, shadows). */
export function createFeatherMaterial(options: FeatherMaterialOptions): Material {
  const { feather, ...rest } = options;
  const mat = new Material({
    ...rest,
    shadingModel: 'pbr',
    alphaMode: rest.alphaMode ?? 'opaque',
    alphaToCoverage: rest.alphaToCoverage ?? true,
    cullMode:
      rest.doubleSided === true
        ? 'none'
        : (rest.cullMode ?? (rest.doubleSided !== false ? 'none' : 'back')),
    castShadow: rest.castShadow ?? true,
    receiveShadow: rest.receiveShadow ?? true,
  });
  return mat.setExtension(FEATHER_EXTENSION_TOKEN, createFeatherParams(feather));
}

/** Read procedural feather parameters attached to a `Material`, if present. */
export function getFeatherParams(material: Material): FeatherParams | null {
  return material.getExtension(FEATHER_EXTENSION_TOKEN);
}

/** Return `true` when `material` carries quarantined procedural feather parameters. */
export function isFeatherMaterial(material: Material): boolean {
  return material.hasExtension(FEATHER_EXTENSION_TOKEN);
}

/**
 * Writes the packed feather uniform block for both rendering backends.
 * Returns `false` when `feather` is null (the caller should write identity defaults).
 */
export function packFeatherUniforms(
  dst: Float32Array,
  offset: number,
  feather: FeatherParams,
): void {
  dst[offset] = feather.fluff;
  dst[offset + 1] = feather.gorget;
  dst[offset + 2] = feather.crest;
  dst[offset + 3] = feather.flash;
  const lift = feather.lift;
  for (let i = 0; i < FEATHER_LIFT_COUNT; i++) dst[offset + 4 + i] = lift[i] ?? 0;
  dst[offset + 12] = feather.wingSpread[0];
  dst[offset + 13] = feather.wingSpread[1];
  dst[offset + 14] = feather.wingLift[0];
  dst[offset + 15] = feather.wingLift[1];
  const out = feather.wingOut;
  dst[offset + 16] = out[0];
  dst[offset + 17] = out[1];
  dst[offset + 18] = out[2];
  dst[offset + 19] = out[3];
  const pivot = feather.wingPivot;
  dst[offset + 20] = pivot[0];
  dst[offset + 21] = pivot[1];
  dst[offset + 22] = pivot[2];
  dst[offset + 23] = feather.glint;
  const span = feather.wingSpan;
  dst[offset + 24] = span[0];
  dst[offset + 25] = span[1];
  dst[offset + 26] = span[2];
  dst[offset + 27] = 0;
  const chord = feather.wingChord;
  dst[offset + 28] = chord[0];
  dst[offset + 29] = chord[1];
  dst[offset + 30] = chord[2];
  dst[offset + 31] = 0;
  const pal = feather.palette;
  // WGSL mat3x3f columns occupy 16-byte slots: 12 floats per matrix (3 padding floats).
  for (let m = 0; m < FEATHER_PALETTE_COUNT; m++) {
    const src = m * 9;
    const base = offset + 32 + m * 12;
    for (let c = 0; c < 3; c++) {
      dst[base + c * 4] = pal[src + c * 3] ?? 0;
      dst[base + c * 4 + 1] = pal[src + c * 3 + 1] ?? 0;
      dst[base + c * 4 + 2] = pal[src + c * 3 + 2] ?? 0;
      dst[base + c * 4 + 3] = 0;
    }
  }
}
