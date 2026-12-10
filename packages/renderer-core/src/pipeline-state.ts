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
    (a.colorWrite ?? true) === (b.colorWrite ?? true)
  );
}
