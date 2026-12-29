import { PerspectiveCamera } from '@ure/camera';
import { DEG_TO_RAD, Matrix4, Quaternion, Vector3, type ColorLike } from '@ure/math';
import type { MeshHandle } from '@ure/renderer-core/contract';
import {
  CoreMaterial,
  type CoreMaterialOptions,
  type CoreRenderItem,
} from '@ure/renderer-core/session';

import { type Vec3Tuple, assertFiniteNumber, assertPlainObject, assertVec3 } from './validate';

export type { Vec3Tuple };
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

const CSS_NAMED_COLORS: Readonly<Record<string, number>> = {
  black: 0x000000,
  white: 0xffffff,
  red: 0xff0000,
  green: 0x008000,
  lime: 0x00ff00,
  blue: 0x0000ff,
  yellow: 0xffff00,
  cyan: 0x00ffff,
  aqua: 0x00ffff,
  magenta: 0xff00ff,
  fuchsia: 0xff00ff,
  silver: 0xc0c0c0,
  gray: 0x808080,
  grey: 0x808080,
  maroon: 0x800000,
  olive: 0x808000,
  purple: 0x800080,
  teal: 0x008080,
  navy: 0x000080,
  orange: 0xffa500,
  gold: 0xffd700,
  coral: 0xff7f50,
  crimson: 0xdc143c,
  indigo: 0x4b0082,
  pink: 0xffc0cb,
  violet: 0xee82ee,
};

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = ((hDeg % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c * 0.5;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

/**
 * Parse a color from CSS hex (`'#d49a4a'` / `'#fa0'`), CSS name (`'gold'`), `rgb()`/`rgba()`,
 * `hsl()`/`hsla()`, integer hex (`0xd49a4a`), linear RGB(A) tuple (`[r, g, b]`), or `{ r, g, b, a? }`.
 * CSS/hex inputs are automatically decoded from sRGB to linear light.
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
    const trimmed = input.trim().toLowerCase();
    const named = CSS_NAMED_COLORS[trimmed];
    if (named !== undefined) return parseColor(named);
    const rgbMatch = trimmed.match(
      /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/,
    );
    if (rgbMatch) {
      return {
        r: srgbByteToLinear(Number(rgbMatch[1])),
        g: srgbByteToLinear(Number(rgbMatch[2])),
        b: srgbByteToLinear(Number(rgbMatch[3])),
        a: rgbMatch[4] !== undefined ? Math.max(0, Math.min(1, Number(rgbMatch[4]))) : 1,
      };
    }
    const hslMatch = trimmed.match(
      /^hsla?\(\s*(-?[\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%(?:\s*,\s*([\d.]+))?\s*\)$/,
    );
    if (hslMatch) {
      const [r, g, b] = hslToRgb(
        Number(hslMatch[1]),
        Math.max(0, Math.min(1, Number(hslMatch[2]) / 100)),
        Math.max(0, Math.min(1, Number(hslMatch[3]) / 100)),
      );
      return {
        r: srgbByteToLinear(r * 255),
        g: srgbByteToLinear(g * 255),
        b: srgbByteToLinear(b * 255),
        a: hslMatch[4] !== undefined ? Math.max(0, Math.min(1, Number(hslMatch[4]))) : 1,
      };
    }
    const raw = trimmed.replace(/^#/, '');
    if (raw.length === 3 && /^[0-9a-f]{3}$/.test(raw)) {
      const c0 = raw.charAt(0);
      const c1 = raw.charAt(1);
      const c2 = raw.charAt(2);
      const r = parseInt(c0 + c0, 16);
      const g = parseInt(c1 + c1, 16);
      const b = parseInt(c2 + c2, 16);
      return { r: srgbByteToLinear(r), g: srgbByteToLinear(g), b: srgbByteToLinear(b), a: 1 };
    }
    if ((raw.length === 6 || raw.length === 8) && /^[0-9a-f]+$/.test(raw)) {
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1;
      return { r: srgbByteToLinear(r), g: srgbByteToLinear(g), b: srgbByteToLinear(b), a };
    }
    throw new TypeError(`Unsupported hex color string "${input}". Use "#rgb" or "#rrggbb".`);
  }
  if (Array.isArray(input)) {
    if (input.length !== 3 && input.length !== 4) {
      throw new TypeError(
        `Invalid array color of length ${input.length}. Pass [r, g, b] or [r, g, b, a].`,
      );
    }
    return {
      r: assertFiniteNumber(input[0], 'color[0]', { min: 0 }),
      g: assertFiniteNumber(input[1], 'color[1]', { min: 0 }),
      b: assertFiniteNumber(input[2], 'color[2]', { min: 0 }),
      a: input.length === 4 ? assertFiniteNumber(input[3], 'color[3]', { min: 0, max: 1 }) : 1,
    };
  }
  if (input && typeof input === 'object' && 'r' in input) {
    return {
      r: assertFiniteNumber(input.r, 'color.r', { min: 0 }),
      g: assertFiniteNumber(input.g, 'color.g', { min: 0 }),
      b: assertFiniteNumber(input.b, 'color.b', { min: 0 }),
      a: input.a !== undefined ? assertFiniteNumber(input.a, 'color.a', { min: 0, max: 1 }) : 1,
    };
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
  assertPlainObject(
    options,
    'createMaterial(options)',
    '{ color: "#d49a4a", metallic: 0.85, roughness: 0.22 }',
  );
  const { id, color, emissive, ...rest } = options;
  if (rest.metallic !== undefined) {
    assertFiniteNumber(rest.metallic, 'createMaterial.metallic', { min: 0, max: 1 });
  }
  if (rest.roughness !== undefined) {
    assertFiniteNumber(rest.roughness, 'createMaterial.roughness', { min: 0, max: 1 });
  }
  if (rest.alphaCutoff !== undefined) {
    assertFiniteNumber(rest.alphaCutoff, 'createMaterial.alphaCutoff', { min: 0, max: 1 });
  }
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
  assertPlainObject(options, 'createCamera(options)', '{ fov: 45, position: [0, 1.4, 3.6] }');
  const fovDeg =
    options.fov !== undefined
      ? assertFiniteNumber(options.fov, 'createCamera.fov', { gt: 0, lt: 180 })
      : 45;
  const aspect =
    options.aspect !== undefined
      ? assertFiniteNumber(options.aspect, 'createCamera.aspect', { gt: 0 })
      : 16 / 9;
  const near =
    options.near !== undefined
      ? assertFiniteNumber(options.near, 'createCamera.near', { gt: 0 })
      : 0.1;
  const far =
    options.far !== undefined
      ? assertFiniteNumber(options.far, 'createCamera.far', { gt: near })
      : Math.max(200, near + 1);
  const pos =
    options.position !== undefined
      ? assertVec3(options.position, 'createCamera.position')
      : [0, 1.4, 3.6];
  const tgt =
    options.target !== undefined ? assertVec3(options.target, 'createCamera.target') : [0, 0, 0];

  const cam = new PerspectiveCamera({
    fovY: fovDeg * DEG_TO_RAD,
    aspect,
    near,
    far,
  });
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(new Vector3(tgt[0], tgt[1], tgt[2]));
  cam.updateMatrices();
  return cam;
}

export interface NodeOptions {
  readonly position?: Vec3Tuple | undefined;
  readonly rotation?: Vec3Tuple | undefined;
  readonly scale?: number | Vec3Tuple | undefined;
  readonly visible?: boolean | undefined;
}

export type MeshObjectOptions = NodeOptions;

/**
 * Lightweight hierarchical transform group (`add`/`remove`) enabling Three.js-style
 * parent-child assemblies with zero per-frame matrix allocations (ADR-0102).
 */
export class SceneGroup {
  public position: [number, number, number] = [0, 0, 0];
  public rotation: [number, number, number] = [0, 0, 0];
  public scale: [number, number, number] = [1, 1, 1];
  public visible = true;
  public parent: SceneGroup | null = null;
  public readonly children: SceneGroup[] = [];
  public readonly localMatrix = new Matrix4();
  public readonly worldMatrix = new Matrix4();

  private readonly tmpPos = new Vector3();
  private readonly tmpScale = new Vector3(1, 1, 1);
  private readonly tmpQuat = new Quaternion();

  public constructor(options?: NodeOptions) {
    if (options !== undefined) {
      assertPlainObject(options, 'new SceneGroup(options)', '{ position: [0, 1, 0] }');
      if (options.position !== undefined) {
        const p = assertVec3(options.position, 'SceneGroup.position');
        this.position = [p[0], p[1], p[2]];
      }
      if (options.rotation !== undefined) {
        const r = assertVec3(options.rotation, 'SceneGroup.rotation');
        this.rotation = [r[0], r[1], r[2]];
      }
      if (options.scale !== undefined) {
        if (typeof options.scale === 'number') {
          const s = assertFiniteNumber(options.scale, 'SceneGroup.scale');
          this.scale = [s, s, s];
        } else {
          const s = assertVec3(options.scale, 'SceneGroup.scale');
          this.scale = [s[0], s[1], s[2]];
        }
      }
      if (options.visible !== undefined) this.visible = Boolean(options.visible);
    }
  }

  public add(...nodes: SceneGroup[]): this {
    for (const node of nodes) {
      if (node === this || node.parent === this) continue;
      node.parent?.remove(node);
      node.parent = this;
      this.children.push(node);
    }
    return this;
  }

  public remove(node: SceneGroup): this {
    const idx = this.children.indexOf(node);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      node.parent = null;
    }
    return this;
  }

  public setPosition(x: number, y: number, z: number): this {
    this.position[0] = assertFiniteNumber(x, 'setPosition.x');
    this.position[1] = assertFiniteNumber(y, 'setPosition.y');
    this.position[2] = assertFiniteNumber(z, 'setPosition.z');
    return this;
  }

  public setRotation(rx: number, ry: number, rz: number): this {
    this.rotation[0] = assertFiniteNumber(rx, 'setRotation.rx');
    this.rotation[1] = assertFiniteNumber(ry, 'setRotation.ry');
    this.rotation[2] = assertFiniteNumber(rz, 'setRotation.rz');
    return this;
  }

  public setScale(sx: number, sy: number = sx, sz: number = sx): this {
    this.scale[0] = assertFiniteNumber(sx, 'setScale.sx');
    this.scale[1] = assertFiniteNumber(sy, 'setScale.sy');
    this.scale[2] = assertFiniteNumber(sz, 'setScale.sz');
    return this;
  }

  public updateMatrix(parentWorld?: Matrix4): Matrix4 {
    this.tmpPos.set(this.position[0], this.position[1], this.position[2]);
    this.tmpScale.set(this.scale[0], this.scale[1], this.scale[2]);
    this.tmpQuat.fromEuler(this.rotation[0], this.rotation[1], this.rotation[2]);
    this.localMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    if (parentWorld) {
      this.worldMatrix.multiplyMatrices(parentWorld, this.localMatrix);
    } else if (this.parent) {
      this.worldMatrix.multiplyMatrices(this.parent.updateMatrix(), this.localMatrix);
    } else {
      this.worldMatrix.copy(this.localMatrix);
    }
    return this.worldMatrix;
  }

  public collectRenderItems(out: CoreRenderItem[], parentWorld?: Matrix4): void {
    if (!this.visible) return;
    const wm = this.updateMatrix(parentWorld);
    for (let i = 0; i < this.children.length; i++) {
      this.children[i]?.collectRenderItems(out, wm);
    }
  }
}

/**
 * Lightweight Three.js-style renderable object with optional parent-child hierarchy,
 * mutable `position`/`rotation`/`scale`, and zero per-frame matrix allocations.
 */
export class MeshObject extends SceneGroup {
  public readonly mesh: MeshHandle;
  public material: CoreMaterial;
  public castShadow = true;

  public constructor(mesh: MeshHandle, material: CoreMaterial, options?: MeshObjectOptions) {
    if (!mesh || !material) {
      throw new TypeError('MeshObject requires valid (mesh, material) arguments.');
    }
    super(options);
    this.mesh = mesh;
    this.material = material;
  }

  public override collectRenderItems(out: CoreRenderItem[], parentWorld?: Matrix4): void {
    if (!this.visible) return;
    const wm = this.updateMatrix(parentWorld);
    out.push({ mesh: this.mesh, material: this.material, worldMatrix: wm });
    for (let i = 0; i < this.children.length; i++) {
      this.children[i]?.collectRenderItems(out, wm);
    }
  }

  public toRenderItem(): CoreRenderItem {
    return {
      mesh: this.mesh,
      material: this.material,
      worldMatrix: this.updateMatrix(),
    };
  }
}
