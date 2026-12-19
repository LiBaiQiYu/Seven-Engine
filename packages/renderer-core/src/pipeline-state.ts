import type { ColorLike } from '@ure/math';

/**
 * Backend-agnostic GPU pipeline state descriptors (URE-TD-001 §9.1, §9.5).
 */

export type AlphaMode = 'opaque' | 'mask' | 'blend';
export type BlendMode = 'alpha' | 'premultiplied' | 'additive';
export type CullMode = 'none' | 'back' | 'front';
export type DepthCompare = 'less' | 'lequal' | 'always' | 'never';

export interface RenderPipelineState {
  readonly depthTest: boolean;
  readonly depthWrite: boolean;
  readonly depthCompare: DepthCompare;
  readonly cullMode: CullMode;
  readonly blend: boolean;
  /** Blend equation mode when `blend` is `true` (`'alpha'` default, `'additive'` for optical fields). */
  readonly blendMode?: BlendMode | undefined;
  /** When `false`, masks RGBA color writes (used for depth pre-pass). Defaults to `true`. */
  readonly colorWrite?: boolean | undefined;
  /** Optional polygon depth bias slope factor (`gl.polygonOffset` / WebGPU `depthBiasSlopeScale`, default `0`, ADR-0098). */
  readonly polygonOffsetFactor?: number | undefined;
  /** Optional polygon depth bias constant units (`gl.polygonOffset` / WebGPU `depthBias`, default `0`, ADR-0098). */
  readonly polygonOffsetUnits?: number | undefined;
  /** Optional hardware alpha-to-coverage antialiasing for `mask` materials under MSAA (default `false`, ADR-0100). */
  readonly alphaToCoverage?: boolean | undefined;
}

export interface ClearOptions {
  readonly clearColor: boolean;
  readonly clearDepth: boolean;
  readonly color?: ColorLike | undefined;
  readonly depth?: number | undefined;
}

export const DEFAULT_CLEAR_OPTIONS: Readonly<ClearOptions> = Object.freeze({
  clearColor: true,
  clearDepth: true,
  color: Object.freeze({ r: 0.08, g: 0.1, b: 0.14, a: 1 }),
  depth: 1,
});

export function pipelineStatesEqual(a: RenderPipelineState, b: RenderPipelineState): boolean {
  return (
    a.depthTest === b.depthTest &&
    a.depthWrite === b.depthWrite &&
    a.depthCompare === b.depthCompare &&
    a.cullMode === b.cullMode &&
    a.blend === b.blend &&
    (a.blendMode ?? 'alpha') === (b.blendMode ?? 'alpha') &&
    (a.colorWrite ?? true) === (b.colorWrite ?? true) &&
    (a.polygonOffsetFactor ?? 0) === (b.polygonOffsetFactor ?? 0) &&
    (a.polygonOffsetUnits ?? 0) === (b.polygonOffsetUnits ?? 0) &&
    Boolean(a.alphaToCoverage) === Boolean(b.alphaToCoverage)
  );
}

/** Flip face culling (`back <-> front`) when a transform's upper 3x3 determinant is negative (ADR-0103). */
export function resolveTransformPipelineState(
  state: RenderPipelineState,
  modelElements: ArrayLike<number>,
): RenderPipelineState {
  if (state.cullMode === 'none') return state;
  const a00 = modelElements[0] ?? 1;
  const a10 = modelElements[1] ?? 0;
  const a20 = modelElements[2] ?? 0;
  const a01 = modelElements[4] ?? 0;
  const a11 = modelElements[5] ?? 1;
  const a21 = modelElements[6] ?? 0;
  const a02 = modelElements[8] ?? 0;
  const a12 = modelElements[9] ?? 0;
  const a22 = modelElements[10] ?? 1;
  const det =
    a00 * (a11 * a22 - a21 * a12) - a01 * (a10 * a22 - a20 * a12) + a02 * (a10 * a21 - a20 * a11);
  if (det >= 0) return state;
  return { ...state, cullMode: state.cullMode === 'back' ? 'front' : 'back' };
}
