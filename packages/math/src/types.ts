/**
 * Shared structural math interfaces and spatial conventions (ADR-0001).
 *
 * Conventions:
 * - Right-handed coordinate system, +Y up, +X right, +Z toward viewer (local forward -Z).
 * - Column-major matrix layout (`Float32Array`), column vectors right-multiplied (`M * v`).
 * - Angles in radians.
 * - Unit quaternions `(x, y, z, w)`.
 */

export interface Vec2Like {
  readonly x: number;
  readonly y: number;
}

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Vec4Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface QuatLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface ColorLike {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface Mat3Like {
  readonly elements: Float32Array;
}

export interface Mat4Like {
  readonly elements: Float32Array;
}

/**
 * Normalized Device Coordinate (NDC) depth range for projection matrices.
 * - `minus-one-to-one`: WebGL2 / OpenGL clip space Z in [-1, 1] (default).
 * - `zero-to-one`: WebGPU / Vulkan clip space Z in [0, 1].
 */
export type ClipSpaceDepth = 'minus-one-to-one' | 'zero-to-one';

/** Intrinsic Euler rotation order. */
export type EulerOrder = 'XYZ' | 'YXZ' | 'ZXY' | 'ZYX' | 'YZX' | 'XZY';
