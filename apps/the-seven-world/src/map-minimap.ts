import type { Vector3 } from '@ure/math';
import type { NavPoint2D } from '@ure/nav';
import type { SevenWorldSceneConfig } from './scene-schema';
import type { SevenWorldTerrainSystem } from './map-terrain';

export interface MinimapDynamicState {
  readonly heroX: number;
  readonly heroZ: number;
  readonly heroWaypoints: readonly NavPoint2D[];
  readonly unitMarkers: readonly {
    readonly x: number;
    readonly z: number;
    readonly team: 'blue' | 'red';
    readonly isSiege: boolean;
    readonly alive: boolean;
  }[];
  readonly pings: readonly {
    readonly x: number;
    readonly z: number;
    readonly kind: 'standard' | 'danger';
    readonly progress: number;
  }[];
}

export interface MinimapController {
  readonly render: (
    cameraTarget: Vector3,
    viewHalfW: number,
    viewHalfD: number,
    dynamic?: MinimapDynamicState,
  ) => void;
  readonly uvToWorld: (u: number, v: number) => readonly [number, number];
}

/**
 * Diagonal ARAM-Oriented Tactical MOBA Minimap (Blue Base bottom-left -> Red Base top-right),
 * matching the `-45 deg` rotated camera 1-to-1 with:
 * - Left Click / Drag: Camera Navigation
 * - Right Click: World Command (Move / Attack-Move)
 */
export function createSevenWorldMinimap(
  signal: AbortSignal,
  canvas: HTMLCanvasElement,
  config: SevenWorldSceneConfig,
  terrainSys: SevenWorldTerrainSystem,
  cameraYawRad: number,
  onCameraNavigate: (worldX: number, worldZ: number) => void,
  onWorldCommand?: (worldX: number, worldZ: number) => void,
): MinimapController {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const halfSpanX = 112;
  const halfSpanY = 112;
  const cosY = Math.cos(cameraYawRad);
  const sinY = Math.sin(cameraYawRad);
  const rightX = cosY;
  const rightZ = -sinY;
  const upX = -sinY;
  const upZ = -cosY;

  const worldToPx = (wx: number, wz: number): [number, number] => {
    const sx = wx * rightX + wz * rightZ;
    const sy = wx * upX + wz * upZ;
    const px = ((sx + halfSpanX) / (halfSpanX * 2)) * w;
    const py = ((halfSpanY - sy) / (halfSpanY * 2)) * h;
    return [px, py];
  };

  const pxToWorld = (px: number, py: number): [number, number] => {
    const sx = (px / w) * (halfSpanX * 2) - halfSpanX;
    const sy = halfSpanY - (py / h) * (halfSpanY * 2);
    const wx = sx * rightX + sy * upX;
    const wz = sx * rightZ + sy * upZ;
    return [wx, wz];
  };

  const uvToWorld = (u: number, v: number): readonly [number, number] => pxToWorld(u * w, v * h);

  if (!ctx) {
    return { render: () => {}, uvToWorld };
  }

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = w;
  baseCanvas.height = h;
  const bCtx = baseCanvas.getContext('2d');
  if (bCtx) {
    const img = bCtx.createImageData(w, h);
    const data = img.data;
    const riverY = terrainSys.riverWater?.y ?? -1.0;

    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const [wx, wz] = pxToWorld(px + 0.5, py + 0.5);
        const idx = (py * w + px) * 4;
        if (Math.abs(wx) > 126 || Math.abs(wz) > 126) {
          data[idx] = 10;
          data[idx + 1] = 14;
          data[idx + 2] = 22;
          data[idx + 3] = 255;
          continue;
        }
        const elev = terrainSys.heightmap.getHeightAt(wx, wz);
        const walkable = terrainSys.isWalkableAt(wx, wz);

        let r = 20;
        let g = 28;
        let b = 38;
        if (Math.abs(wx) <= 16 && wz <= 18 && elev < riverY) {
          r = 18;
          g = 114;
          b = 142;
        } else if (walkable) {
          if (elev >= 2.8) {
            r = 128;
            g = 124;
            b = 116;
          } else if (elev >= 1.2) {
            r = 106;
            g = 104;
            b = 96;
          } else {
            r = 86;
            g = 98;
            b = 72;
          }
        } else if (elev > 4.0) {
          r = 40;
          g = 52;
          b = 48;
        } else if (elev < -4.0) {
          r = 14;
          g = 20;
          b = 30;
        }
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    bCtx.putImageData(img, 0, 0);

    if (terrainSys.bridgeSurface) {
      bCtx.fillStyle = '#a4aec0';
      bCtx.beginPath();
      terrainSys.bridgeSurface.polygon.forEach((pt, idx) => {
        const [x, y] = worldToPx(pt[0], pt[1]);
        if (idx === 0) bCtx.moveTo(x, y);
        else bCtx.lineTo(x, y);
      });
      bCtx.closePath();
      bCtx.fill();
    }

    bCtx.fillStyle = 'rgba(54, 174, 74, 0.8)';
    for (const brush of config.brush) {
      bCtx.beginPath();
      brush.polygon.forEach((pt, idx) => {
        const [x, y] = worldToPx(pt[0], pt[1]);
        if (idx === 0) bCtx.moveTo(x, y);
        else bCtx.lineTo(x, y);
      });
      bCtx.closePath();
      bCtx.fill();
    }

    for (const bld of config.placements) {
      if (bld.role === 'bridge' || bld.role === 'wall') continue;
      const [bx, by] = worldToPx(bld.pos[0], bld.pos[2]);
      const rad = bld.role === 'nexus' ? 4.2 : bld.role === 'crystal' ? 3.2 : 2.5;
      bCtx.fillStyle =
        bld.team === 'blue' ? config.meta.teamColors.blue : config.meta.teamColors.red;
      bCtx.beginPath();
      bCtx.arc(bx, by, rad, 0, Math.PI * 2);
      bCtx.fill();
      bCtx.strokeStyle = '#ffffff';
      bCtx.lineWidth = 0.9;
      bCtx.stroke();
    }
  }

  let draggingLeft = false;
  const eventToWorld = (e: PointerEvent): readonly [number, number] => {
    const rect = canvas.getBoundingClientRect();
    const rx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * w;
    const ry = ((e.clientY - rect.top) / Math.max(1, rect.height)) * h;
    return pxToWorld(rx, ry);
  };

  canvas.addEventListener(
    'contextmenu',
    (e) => {
      e.preventDefault();
    },
    { signal },
  );
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      e.stopPropagation();
      const [wx, wz] = eventToWorld(e);
      if (e.button === 2) {
        e.preventDefault();
        onWorldCommand?.(wx, wz);
        return;
      }
      if (e.button === 0) {
        draggingLeft = true;
        canvas.setPointerCapture(e.pointerId);
        onCameraNavigate(wx, wz);
      }
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!draggingLeft) return;
      const [wx, wz] = eventToWorld(e);
      onCameraNavigate(wx, wz);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointerup',
    () => {
      draggingLeft = false;
    },
    { signal },
  );

  return {
    uvToWorld,
    render: (
      cameraTarget: Vector3,
      viewHalfW: number,
      viewHalfD: number,
      dynamic?: MinimapDynamicState,
    ) => {
      ctx.drawImage(baseCanvas, 0, 0);

      if (dynamic) {
        // Planned A* path preview
        if (dynamic.heroWaypoints.length > 0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(74, 222, 128, 0.85)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 2]);
          ctx.beginPath();
          const [hx, hy] = worldToPx(dynamic.heroX, dynamic.heroZ);
          ctx.moveTo(hx, hy);
          for (const wp of dynamic.heroWaypoints) {
            const [wx, wy] = worldToPx(wp.x, wp.z);
            ctx.lineTo(wx, wy);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Live Blue & Red minions + siege catapults
        for (const u of dynamic.unitMarkers) {
          if (!u.alive) continue;
          const [ux, uy] = worldToPx(u.x, u.z);
          ctx.fillStyle = u.team === 'blue' ? '#60a5fa' : '#ff4b5c';
          if (u.isSiege) {
            ctx.fillRect(ux - 2.6, uy - 2.6, 5.2, 5.2);
          } else {
            ctx.beginPath();
            ctx.arc(ux, uy, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Playable Blue Hero marker
        const [hx, hy] = worldToPx(dynamic.heroX, dynamic.heroZ);
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Active tactical pings
        for (const ping of dynamic.pings) {
          const [px, py] = worldToPx(ping.x, ping.z);
          const rad = 3 + ping.progress * 12;
          ctx.strokeStyle =
            ping.kind === 'danger'
              ? `rgba(255, 72, 92, ${1 - ping.progress})`
              : `rgba(56, 224, 255, ${1 - ping.progress})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Camera frustum rectangle
      const [cx, cy] = worldToPx(cameraTarget.x, cameraTarget.z);
      const bw = Math.max(14, (viewHalfW * 2 * w) / (halfSpanX * 2));
      const bh = Math.max(10, (viewHalfD * 2 * h) / (halfSpanY * 2));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - bw * 0.5, cy - bh * 0.5, bw, bh);
    },
  };
}
