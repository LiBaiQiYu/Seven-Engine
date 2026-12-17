import { PerspectiveCamera } from '@ure/camera';
import { DEG_TO_RAD, Matrix4, Quaternion, Vector3, type ColorLike } from '@ure/math';
import {
  CoreMaterial,
  type CoreMaterialOptions,
  type CoreRenderItem,
  type MeshHandle,
} from '@ure/renderer-core';

export type Vec3Tuple = readonly [number, number, number];
export type ColorInput =
  | string
  | number
  | readonly [number, number, number]
  | readonly [number, number, number, number]
  | { readonly r: number; readonly g: number; readonly b: number; readonly a?: number | undefined };

function srgbByteToLinear(byte: number): number {
  const s = Math.max(0, Math.min(255, byte)) / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Parse a color from CSS hex (`'#d49a4a'` / `'#fa0'`), integer hex (`0xd49a4a`),
 * linear RGB(A) tuple (`[r, g, b]`), or `{ r, g, b, a? }` object.
 * Hex inputs are automatically decoded from sRGB to linear light.
 */
export function parseColor(input: ColorInput): ColorLike {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new TypeError(`Invalid numeric color: ${String(input)}`);
    const hex = Math.floor(input) >>> 0;
    return {
      r: srgbByteToLinear((hex >>> 16) & 0xff),
      g: srgbByteToLinear((hex >>> 8) & 0xff),
      b: srgbByteToLinear(hex & 0xff),
      a: 1,
    };
  }
  if (typeof input === 'string') {
    const raw = input.trim().replace(/^#/, '');
    if (raw.length === 3 && /^[0-9a-fA-F]{3}$/.test(raw)) {
      const c0 = raw.charAt(0);
      const c1 = raw.charAt(1);
      const c2 = raw.charAt(2);
      const r = parseInt(c0 + c0, 16);
      const g = parseInt(c1 + c1, 16);
      const b = parseInt(c2 + c2, 16);
      return { r: srgbByteToLinear(r), g: srgbByteToLinear(g), b: srgbByteToLinear(b), a: 1 };
    }
    if ((raw.length === 6 || raw.length === 8) && /^[0-9a-fA-F]+$/.test(raw)) {
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1;
      return { r: srgbByteToLinear(r), g: srgbByteToLinear(g), b: srgbByteToLinear(b), a };
    }
    throw new TypeError(`Unsupported hex color string "${input}". Use "#rgb" or "#rrggbb".`);
  }
  if (Array.isArray(input)) {
    return {
      r: Number(input[0] ?? 1),
      g: Number(input[1] ?? 1),
      b: Number(input[2] ?? 1),
      a: input.length >= 4 ? Number(input[3] ?? 1) : 1,
    };
  }
  if (input && typeof input === 'object' && 'r' in input) {
    return { r: input.r, g: input.g, b: input.b, a: input.a ?? 1 };
  }
  throw new TypeError('Invalid color input. Pass "#rrggbb", 0xrrggbb, [r,g,b], or { r, g, b }.');
}

export interface SimpleMaterialOptions extends Omit<
  CoreMaterialOptions,
  'id' | 'baseColor' | 'emissive'
> {
  readonly id?: string | undefined;
  /** Surface albedo color (hex string/number decoded from sRGB, or linear RGB). */
  readonly color?: ColorInput | undefined;
  readonly emissive?: ColorInput | undefined;
}

let nextMatId = 1;

/** Create a PBR `CoreMaterial` with JS-friendly defaults and hex color support. */
export function createMaterial(options: SimpleMaterialOptions = {}): CoreMaterial {
  const { id, color, emissive, ...rest } = options;
  const resolvedId = id ?? `mat_${nextMatId++}`;
  const baseColor = color !== undefined ? parseColor(color) : { r: 0.85, g: 0.85, b: 0.85, a: 1 };
  const em = emissive !== undefined ? parseColor(emissive) : undefined;
  return new CoreMaterial({
    id: resolvedId,
    shadingModel: rest.shadingModel ?? 'pbr',
    ...rest,
    baseColor,
    emissive: em,
  });
}

export interface SimpleCameraOptions {
  /** Vertical field of view in degrees (default `45`, Three.js convention). */
  readonly fov?: number | undefined;
  readonly aspect?: number | undefined;
  readonly near?: number | undefined;
  readonly far?: number | undefined;
  readonly position?: Vec3Tuple | undefined;
  readonly target?: Vec3Tuple | undefined;
}

/** Create a `PerspectiveCamera` with degrees FOV and `[x, y, z]` position/target tuples. */
export function createCamera(options: SimpleCameraOptions = {}): PerspectiveCamera {
  const fovRad = (options.fov ?? 45) * DEG_TO_RAD;
  const cam = new PerspectiveCamera({
    fovY: fovRad,
    aspect: options.aspect ?? 16 / 9,
    near: options.near ?? 0.1,
    far: options.far ?? 200,
  });
  const pos = options.position ?? [0, 1.4, 3.6];
  const tgt = options.target ?? [0, 0, 0];
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(new Vector3(tgt[0], tgt[1], tgt[2]));
  cam.updateMatrices();
  return cam;
}

/**
 * Lightweight Three.js-style renderable object with mutable `position`, `rotation` (Euler XYZ rad),
 * and `scale` tuples, computing its `worldMatrix` without per-frame heap allocations.
 */
export class MeshObject {
  public readonly mesh: MeshHandle;
  public material: CoreMaterial;
  public position: [number, number, number] = [0, 0, 0];
  public rotation: [number, number, number] = [0, 0, 0];
  public scale: [number, number, number] = [1, 1, 1];
  public visible = true;
  public castShadow = true;
  public readonly worldMatrix = new Matrix4();

  private readonly tmpPos = new Vector3();
  private readonly tmpScale = new Vector3(1, 1, 1);
  private readonly tmpQuat = new Quaternion();

  public constructor(mesh: MeshHandle, material: CoreMaterial) {
    if (!mesh || !material) {
      throw new TypeError('MeshObject requires valid (mesh, material) arguments.');
    }
    this.mesh = mesh;
    this.material = material;
  }

  public setPosition(x: number, y: number, z: number): this {
    this.position[0] = x;
    this.position[1] = y;
    this.position[2] = z;
    return this;
  }

  public setRotation(rx: number, ry: number, rz: number): this {
    this.rotation[0] = rx;
    this.rotation[1] = ry;
    this.rotation[2] = rz;
    return this;
  }

  public setScale(sx: number, sy: number = sx, sz: number = sx): this {
    this.scale[0] = sx;
    this.scale[1] = sy;
    this.scale[2] = sz;
    return this;
  }

  public updateMatrix(): Matrix4 {
    this.tmpPos.set(this.position[0], this.position[1], this.position[2]);
    this.tmpScale.set(this.scale[0], this.scale[1], this.scale[2]);
    this.tmpQuat.fromEuler(this.rotation[0], this.rotation[1], this.rotation[2]);
    this.worldMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    return this.worldMatrix;
  }

  public toRenderItem(): CoreRenderItem {
    return {
      mesh: this.mesh,
      material: this.material,
      worldMatrix: this.updateMatrix(),
    };
  }
}
