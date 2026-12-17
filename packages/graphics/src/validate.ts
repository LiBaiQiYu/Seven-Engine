import type { ViewportInput } from '@ure/core';

export type Vec3Tuple = readonly [number, number, number];

export function measureCanvas(
  canvas: HTMLCanvasElement,
  width?: number,
  height?: number,
  maxDpr: number = 2,
): ViewportInput {
  const rect =
    typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
  const logicalWidth = Math.max(1, Math.round(width ?? (rect?.width || canvas.width || 640)));
  const logicalHeight = Math.max(1, Math.round(height ?? (rect?.height || canvas.height || 360)));
  const rawDpr =
    typeof globalThis.devicePixelRatio === 'number' && globalThis.devicePixelRatio > 0
      ? globalThis.devicePixelRatio
      : 1;
  return { logicalWidth, logicalHeight, devicePixelRatio: Math.min(rawDpr, maxDpr) };
}

export interface NumberRange {
  readonly min?: number;
  readonly max?: number;
  readonly gt?: number;
  readonly lt?: number;
}

export function assertPlainObject(
  value: unknown,
  label: string,
  example?: string,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    const hint = example ? ` Example: ${example}` : '';
    throw new TypeError(`${label} expects an options object.${hint}`);
  }
  return value as Record<string, unknown>;
}

export function assertFiniteNumber(value: unknown, label: string, range?: NumberRange): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number, got ${String(value)}.`);
  }
  if (range?.min !== undefined && value < range.min) {
    throw new RangeError(`${label} must be >= ${range.min}, got ${value}.`);
  }
  if (range?.max !== undefined && value > range.max) {
    throw new RangeError(`${label} must be <= ${range.max}, got ${value}.`);
  }
  if (range?.gt !== undefined && value <= range.gt) {
    throw new RangeError(`${label} must be > ${range.gt}, got ${value}.`);
  }
  if (range?.lt !== undefined && value >= range.lt) {
    throw new RangeError(`${label} must be < ${range.lt}, got ${value}.`);
  }
  return value;
}

export function assertVec3(value: unknown, label: string): Vec3Tuple {
  if (
    (!Array.isArray(value) && !ArrayBuffer.isView(value)) ||
    (value as ArrayLike<unknown>).length !== 3
  ) {
    throw new TypeError(`${label} must be a 3-number array [x, y, z].`);
  }
  const arr = value as ArrayLike<unknown>;
  const x = assertFiniteNumber(arr[0], `${label}[0]`);
  const y = assertFiniteNumber(arr[1], `${label}[1]`);
  const z = assertFiniteNumber(arr[2], `${label}[2]`);
  return [x, y, z];
}

export function assertEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new TypeError(
      `${label} must be one of ${allowed.map((v) => `'${v}'`).join(', ')}; got ${String(value)}.`,
    );
  }
  return value as T;
}

export function resolveCanvas(
  canvas: unknown,
  label = 'createGraphics({ canvas })',
): HTMLCanvasElement {
  if (typeof canvas === 'string') {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
      throw new TypeError(`${label}: CSS selector "${canvas}" requires a browser DOM environment.`);
    }
    const found = document.querySelector(canvas);
    if (!found) {
      throw new TypeError(`${label}: no element matched selector "${canvas}".`);
    }
    return resolveCanvas(found, label);
  }
  if (!canvas || typeof canvas !== 'object') {
    throw new TypeError(`${label}: requires an HTMLCanvasElement or CSS selector string.`);
  }
  const el = canvas as {
    tagName?: unknown;
    getContext?: unknown;
    width?: unknown;
    height?: unknown;
  };
  if (typeof el.tagName === 'string' && el.tagName.toUpperCase() !== 'CANVAS') {
    throw new TypeError(
      `${label}: expected a <canvas> element, got <${el.tagName.toLowerCase()}>.`,
    );
  }
  if (typeof el.getContext !== 'function' && typeof el.width !== 'number') {
    throw new TypeError(`${label}: provided object is not a valid HTMLCanvasElement.`);
  }
  return canvas as HTMLCanvasElement;
}
