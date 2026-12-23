/** Structural DOF config slice avoiding a circular import with `handles.ts`. */
export interface DofConfigLike {
  readonly dofFocusDistance?: number | undefined;
  readonly dofFocusRange?: number | undefined;
  readonly dofMaxBlur?: number | undefined;
  readonly dofAperture?: number | undefined;
  readonly dofFocalLengthMm?: number | undefined;
}

/** Output tone-mapping curve identifiers shared across CPU tests, WebGL2, and WebGPU (ADR-0122). */
export type ToneMappingMode = 'none' | 'reinhard' | 'aces' | 'agx' | 'neutral';

/** Map a `ToneMappingMode` string to the integer uniform shared by WebGL2 and WebGPU shaders. */
export function toneMappingModeToInt(mode: ToneMappingMode): number {
  switch (mode) {
    case 'none':
      return 0;
    case 'reinhard':
      return 1;
    case 'aces':
      return 2;
    case 'agx':
      return 3;
    case 'neutral':
      return 4;
    default:
      return 2;
  }
}

/** Khronos PBR Neutral tone mapper (linear HDR -> linear [0, 1]). */
export function evalToneMapNeutral(
  r: number,
  g: number,
  b: number,
): readonly [number, number, number] {
  const startCompression = 0.8 - 0.04;
  const desaturation = 0.15;

  let cr = Math.max(0, r);
  let cg = Math.max(0, g);
  let cb = Math.max(0, b);
  const x = Math.min(cr, cg, cb);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  cr -= offset;
  cg -= offset;
  cb -= offset;

  const peak = Math.max(cr, cg, cb);
  if (peak < startCompression) {
    return [cr, cg, cb];
  }

  const d = 1 - startCompression;
  const newPeak = 1 - (d * d) / (peak + d - startCompression);
  const scale = newPeak / peak;
  cr *= scale;
  cg *= scale;
  cb *= scale;

  const gDesat = 1 - 1 / (desaturation * (peak - newPeak) + 1);
  return [cr + (newPeak - cr) * gDesat, cg + (newPeak - cg) * gDesat, cb + (newPeak - cb) * gDesat];
}

function agxDefaultContrastApprox(x: number): number {
  const x2 = x * x;
  const x4 = x2 * x2;
  return (
    15.5 * x4 * x2 -
    40.14 * x4 * x +
    31.96 * x4 -
    6.868 * x2 * x +
    0.4298 * x2 +
    0.1191 * x -
    0.00232
  );
}

/**
 * AgX tone mapper (Rec.709 inset -> log2 encoding -> sigmoid polynomial -> outset -> linear [0, 1]).
 * Matches the GLSL `toneMapAgx` and WGSL `toneMapAgx` implementations bit-for-bit in structure.
 */
export function evalToneMapAgx(r: number, g: number, b: number): readonly [number, number, number] {
  const ir = Math.min(65504, Math.max(0, r));
  const ig = Math.min(65504, Math.max(0, g));
  const ib = Math.min(65504, Math.max(0, b));

  // Column-major AgX inset matrix applied to linear sRGB/Rec.709
  let xr = 0.842479062253094 * ir + 0.0784335999999992 * ig + 0.0792237451477643 * ib;
  let xg = 0.0423282422610123 * ir + 0.878468636469772 * ig + 0.0791661274605434 * ib;
  let xb = 0.0423756549057051 * ir + 0.0784336 * ig + 0.879142973793104 * ib;

  const minEv = -12.47393;
  const maxEv = 4.026069;
  const invSpan = 1 / (maxEv - minEv);

  xr = Math.min(1, Math.max(0, (Math.log2(Math.max(xr, 1e-10)) - minEv) * invSpan));
  xg = Math.min(1, Math.max(0, (Math.log2(Math.max(xg, 1e-10)) - minEv) * invSpan));
  xb = Math.min(1, Math.max(0, (Math.log2(Math.max(xb, 1e-10)) - minEv) * invSpan));

  xr = agxDefaultContrastApprox(xr);
  xg = agxDefaultContrastApprox(xg);
  xb = agxDefaultContrastApprox(xb);

  // AgX outset matrix
  const or = 1.19687900512017 * xr - 0.0980208811401368 * xg - 0.0990297440797205 * xb;
  const og = -0.0528968517574562 * xr + 1.15190312990417 * xg - 0.0989611768448433 * xb;
  const ob = -0.0529716355144438 * xr - 0.0980434501171241 * xg + 1.15107367264116 * xb;

  // Decode AgX 2.2 encoding back to linear so standard post-process gamma/sRGB applies cleanly
  return [
    Math.pow(Math.min(1, Math.max(0, or)), 2.2),
    Math.pow(Math.min(1, Math.max(0, og)), 2.2),
    Math.pow(Math.min(1, Math.max(0, ob)), 2.2),
  ];
}

export interface ResolvedDofParams {
  readonly focusDistance: number;
  readonly focusRange: number;
  readonly maxBlur: number;
}

const FULL_FRAME_COC_METERS = 0.00003; // 0.03 mm standard circle of confusion

/**
 * Resolve effective DOF parameters from either artistic (`dofFocusRange`) or physical thin-lens
 * controls (`dofAperture` f-stop & `dofFocalLengthMm`, ADR-0122).
 */
export function resolvePhysicalDofParams(config: DofConfigLike): ResolvedDofParams {
  const focusDistance = Math.max(0.05, config.dofFocusDistance ?? 10);
  const maxBlur = Math.max(0, Math.min(14, config.dofMaxBlur ?? 6));
  const hasPhysical = config.dofAperture !== undefined || config.dofFocalLengthMm !== undefined;
  if (!hasPhysical) {
    return {
      focusDistance,
      focusRange: Math.max(0.05, config.dofFocusRange ?? 4.5),
      maxBlur,
    };
  }
  const f = Math.max(0.008, Math.min(0.4, (config.dofFocalLengthMm ?? 50) * 0.001));
  const n = Math.max(0.7, Math.min(64, config.dofAperture ?? 4));
  const hyperfocal = (f * f) / (n * FULL_FRAME_COC_METERS) + f;
  const nearD = (hyperfocal * focusDistance) / (hyperfocal + Math.max(0, focusDistance - f));
  const denom = hyperfocal - (focusDistance - f);
  const farD = denom <= 1e-4 ? focusDistance * 5 : (hyperfocal * focusDistance) / denom;
  const span = Math.max(0.1, Math.min(50, farD - nearD));
  return {
    focusDistance,
    focusRange: Math.max(0.05, Math.min(focusDistance * 2.5, span * 0.5)),
    maxBlur,
  };
}
