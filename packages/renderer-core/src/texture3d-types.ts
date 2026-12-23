import type { TextureWrap } from './handles';

declare const TEXTURE3D_HANDLE_BRAND: unique symbol;

export type Texture3DFormat = 'r8' | 'rgba8';

/** Opaque handle referencing a backend-managed native 3D texture (ADR-0125). */
export interface Texture3DHandle {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly format: Texture3DFormat;
  readonly [TEXTURE3D_HANDLE_BRAND]?: true;
}

/** Upload descriptor for a tightly packed native 3D texture (`z` slowest, `x` fastest). */
export interface Texture3DDesc {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly format?: Texture3DFormat | undefined;
  readonly minFilter?: 'nearest' | 'linear' | undefined;
  readonly magFilter?: 'nearest' | 'linear' | undefined;
  readonly wrap?: TextureWrap | undefined;
  /** Tightly packed byte buffer (`w * h * d * (format === 'rgba8' ? 4 : 1)` bytes), or `null`. */
  readonly data: Uint8Array | null;
}

/** Return the expected byte length for a `Texture3DDesc` payload. */
export function texture3DByteLength(desc: Texture3DDesc): number {
  const bpp = desc.format === 'rgba8' ? 4 : 1;
  return desc.width * desc.height * desc.depth * bpp;
}

/** Clone a `Texture3DDesc` byte buffer for context-loss recovery retention. */
export function cloneTexture3DDesc(desc: Texture3DDesc): Texture3DDesc {
  return {
    ...desc,
    data: desc.data ? new Uint8Array(desc.data) : null,
  };
}
