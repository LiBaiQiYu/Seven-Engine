import { Matrix4 } from '@ure/math';
import type { HudCanvas2DContext } from './world-hud';

/**
 * Headless tactical Minimap projection, fog-of-war rasterization, camera frustum ground footprint,
 * and Canvas2D drawing helper (ADR-0132). Zero DOM globals required.
 */

export interface MinimapBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface MinimapPoint2D {
  x: number;
  y: number;
}

export interface MinimapMarker {
  readonly id?: string | undefined;
  readonly x: number;
  readonly z: number;
  readonly color: string;
  readonly radius?: number | undefined;
  readonly shape?: 'circle' | 'square' | 'diamond' | undefined;
  readonly visible?: boolean | undefined;
}

export interface MinimapFogGrid {
  readonly width: number;
  readonly height: number;
  /** Row-major visibility values: `0` = unexplored, `1` = explored/shrouded, `2` = visible. */
  readonly states: Uint8Array;
}

export interface MinimapFogPalette {
  readonly unexplored: readonly [number, number, number, number];
  readonly explored: readonly [number, number, number, number];
  readonly visible: readonly [number, number, number, number];
}

export interface MinimapDrawOptions {
  readonly bounds: MinimapBounds;
  readonly width: number;
  readonly height: number;
  readonly dpr?: number | undefined;
  readonly backgroundColor?: string | undefined;
  readonly borderColor?: string | undefined;
  readonly markers: readonly MinimapMarker[];
  readonly frustumFootprint?: readonly MinimapPoint2D[] | undefined;
  readonly frustumColor?: string | undefined;
}

export const DEFAULT_MINIMAP_FOG_PALETTE: MinimapFogPalette = {
  unexplored: [4, 7, 12, 225],
  explored: [8, 12, 20, 128],
  visible: [0, 0, 0, 0],
};

/** Map world XZ coordinates into minimap pixel coordinates `[0..width, 0..height]`. */
export function worldToMinimap(
  bounds: MinimapBounds,
  width: number,
  height: number,
  worldX: number,
  worldZ: number,
  out: MinimapPoint2D = { x: 0, y: 0 },
): MinimapPoint2D {
  const spanX = Math.max(1e-6, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1e-6, bounds.maxZ - bounds.minZ);
  out.x = ((worldX - bounds.minX) / spanX) * width;
  out.y = ((worldZ - bounds.minZ) / spanZ) * height;
  return out;
}

/** Inverse map minimap pixel coordinates back into world XZ coordinates. */
export function minimapToWorld(
  bounds: MinimapBounds,
  width: number,
  height: number,
  px: number,
  py: number,
  out: MinimapPoint2D = { x: 0, y: 0 },
): MinimapPoint2D {
  const w = Math.max(1e-6, width);
  const h = Math.max(1e-6, height);
  out.x = bounds.minX + (px / w) * (bounds.maxX - bounds.minX);
  out.y = bounds.minZ + (py / h) * (bounds.maxZ - bounds.minZ);
  return out;
}

/**
 * Intersect the 4 camera frustum corner rays with the horizontal plane `y = groundY`
 * to draw a live camera viewport trapezoid on the minimap.
 */
export function projectCameraFrustumFootprint(
  viewProjection: Matrix4,
  groundY: number = 0,
  maxDistance: number = 250,
): MinimapPoint2D[] {
  const inv = new Matrix4().copy(viewProjection);
  if (!inv.invert()) return [];
  const m = inv.elements;
  const corners: readonly [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const unproject = (nx: number, ny: number, nz: number): [number, number, number] | null => {
    const wx = (m[0] ?? 0) * nx + (m[4] ?? 0) * ny + (m[8] ?? 0) * nz + (m[12] ?? 0);
    const wy = (m[1] ?? 0) * nx + (m[5] ?? 0) * ny + (m[9] ?? 0) * nz + (m[13] ?? 0);
    const wz = (m[2] ?? 0) * nx + (m[6] ?? 0) * ny + (m[10] ?? 0) * nz + (m[14] ?? 0);
    const ww = (m[3] ?? 0) * nx + (m[7] ?? 0) * ny + (m[11] ?? 0) * nz + (m[15] ?? 0);
    if (Math.abs(ww) <= 1e-6) return null;
    return [wx / ww, wy / ww, wz / ww];
  };

  const out: MinimapPoint2D[] = [];
  for (const [nx, ny] of corners) {
    const pNear = unproject(nx, ny, -1);
    const pFar = unproject(nx, ny, 1);
    if (!pNear || !pFar) continue;
    const dx = pFar[0] - pNear[0];
    const dy = pFar[1] - pNear[1];
    const dz = pFar[2] - pNear[2];
    const dLen = Math.hypot(dx, dy, dz) || 1;
    const ux = dx / dLen;
    const uy = dy / dLen;
    const uz = dz / dLen;
    let t = Math.abs(uy) > 1e-4 ? (groundY - pNear[1]) / uy : maxDistance;
    if (!Number.isFinite(t) || t < 0 || t > maxDistance) t = maxDistance;
    out.push({ x: pNear[0] + ux * t, y: pNear[2] + uz * t });
  }
  return out;
}

/** Rasterize a 0/1/2 fog-of-war state grid into an RGBA8 pixel buffer. */
export function rasterizeMinimapFog(
  fog: MinimapFogGrid,
  outRgba: Uint8Array,
  palette: MinimapFogPalette = DEFAULT_MINIMAP_FOG_PALETTE,
): Uint8Array {
  const count = Math.min(fog.width * fog.height, fog.states.length, Math.floor(outRgba.length / 4));
  for (let i = 0; i < count; i++) {
    const state = fog.states[i] ?? 0;
    const c = state >= 2 ? palette.visible : state === 1 ? palette.explored : palette.unexplored;
    const o = i * 4;
    outRgba[o] = c[0];
    outRgba[o + 1] = c[1];
    outRgba[o + 2] = c[2];
    outRgba[o + 3] = c[3];
  }
  return outRgba;
}

/** Draw minimap background, unit markers (fog-culled), and camera frustum trapezoid. */
export function drawMinimapToCanvas2D(ctx: HudCanvas2DContext, options: MinimapDrawOptions): void {
  const dpr = Math.max(1, options.dpr ?? 1);
  const { width, height, bounds } = options;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  if (options.backgroundColor) {
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, width, height);
  }

  const pt: MinimapPoint2D = { x: 0, y: 0 };
  for (let i = 0; i < options.markers.length; i++) {
    const marker = options.markers[i];
    if (!marker || marker.visible === false) continue;
    worldToMinimap(bounds, width, height, marker.x, marker.z, pt);
    const r = marker.radius ?? 3;
    ctx.fillStyle = marker.color;
    if (marker.shape === 'square') {
      ctx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);
    } else if (marker.shape === 'diamond') {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - r);
      ctx.lineTo(pt.x + r, pt.y);
      ctx.lineTo(pt.x, pt.y + r);
      ctx.lineTo(pt.x - r, pt.y);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const foot = options.frustumFootprint;
  if (foot && foot.length >= 3) {
    ctx.beginPath();
    for (let i = 0; i < foot.length; i++) {
      const corner = foot[i];
      if (!corner) continue;
      worldToMinimap(bounds, width, height, corner.x, corner.y, pt);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = options.frustumColor ?? 'rgba(248, 250, 252, 0.85)';
    ctx.stroke();
  }

  if (options.borderColor) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = options.borderColor;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  }
}
