import type { CameraViewPreset } from '../render/arena-renderer';
import type { M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap, ZoneKind } from '../sim/map-compiler';

export interface MinimapCallbacks {
  onFocus(x: number, z: number): void;
  onMove(x: number, z: number): void;
}

const ZONE_MINI_COLORS: Readonly<Record<ZoneKind, string>> = {
  highground: '#7f93aa',
  lane: '#aeb4bd',
  ramp: '#96a1b0',
  bridge: '#cfd6e0',
  river: '#3a6c8c',
  void: '#161c26',
};

const WIDTH = 208;
const HEIGHT = 148;

/**
 * Interactive LoL-style diagonal tactical minimap.
 * Rotates automatically with `CameraViewPreset` so Blue Base sits Bottom-Left and Red Base Top-Right in `lol-45`.
 */
export class ArenaMinimap {
  public readonly element: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly staticLayer: HTMLCanvasElement;
  private readonly staticCtx: CanvasRenderingContext2D;
  private preset: CameraViewPreset = 'lol-45';
  private dragging = false;
  private scale = 1;
  private cosY = Math.SQRT1_2;
  private sinY = -Math.SQRT1_2;

  public constructor(
    private readonly map: CompiledMap,
    private readonly callbacks: MinimapCallbacks,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'sw-minimap-wrap';

    const label = document.createElement('div');
    label.className = 'sw-minimap-label';
    label.textContent = '小地图 · 左键跳转 / 右键移动';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sw-minimap';
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D minimap context');
    this.ctx = ctx;

    this.staticLayer = document.createElement('canvas');
    this.staticLayer.width = WIDTH;
    this.staticLayer.height = HEIGHT;
    const sCtx = this.staticLayer.getContext('2d');
    if (!sCtx) throw new Error('Failed to create static minimap context');
    this.staticCtx = sCtx;

    this.element.append(label, this.canvas);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      const pt = this.clientToWorld(e.clientX, e.clientY);
      if (!pt) return;
      if (e.button === 2) {
        this.callbacks.onMove(pt.x, pt.z);
      } else if (e.button === 0) {
        this.dragging = true;
        this.canvas.setPointerCapture(e.pointerId);
        this.callbacks.onFocus(pt.x, pt.z);
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const pt = this.clientToWorld(e.clientX, e.clientY);
      if (pt) this.callbacks.onFocus(pt.x, pt.z);
    });
    this.canvas.addEventListener('pointerup', () => {
      this.dragging = false;
    });
    this.canvas.addEventListener('pointercancel', () => {
      this.dragging = false;
    });

    this.setPreset('lol-45');
  }

  public setPreset(preset: CameraViewPreset): void {
    this.preset = preset;
    const yaw = preset === 'lol-45' ? -Math.PI / 4 : 0;
    this.cosY = Math.cos(yaw);
    this.sinY = Math.sin(yaw);

    // Compute tight bounding box of playable arena in rotated screen XZ from blueprint.
    const bx = this.map.blueprint.baseEndX + 2;
    const bz = this.map.blueprint.riverOuterZ + 3;
    const corners: readonly [number, number][] = [
      [-bx, -bz],
      [bx, -bz],
      [bx, bz],
      [-bx, bz],
    ];
    let maxU = 1;
    let maxV = 1;
    for (const [wx, wz] of corners) {
      const u = Math.abs(wx * this.cosY - wz * this.sinY);
      const v = Math.abs(-wx * this.sinY - wz * this.cosY);
      if (u > maxU) maxU = u;
      if (v > maxV) maxV = v;
    }
    const pad = 10;
    this.scale = Math.min((WIDTH * 0.5 - pad) / maxU, (HEIGHT * 0.5 - pad) / maxV);
    this.bakeStaticLayer();
  }

  private worldToCanvas(wx: number, wz: number): [number, number] {
    const u = wx * this.cosY - wz * this.sinY;
    const vUp = -wx * this.sinY - wz * this.cosY;
    return [WIDTH * 0.5 + u * this.scale, HEIGHT * 0.5 - vUp * this.scale];
  }

  private clientToWorld(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const cx = ((clientX - rect.left) / rect.width) * WIDTH;
    const cy = ((clientY - rect.top) / rect.height) * HEIGHT;
    const u = (cx - WIDTH * 0.5) / this.scale;
    const vUp = -(cy - HEIGHT * 0.5) / this.scale;
    return {
      x: u * this.cosY - vUp * this.sinY,
      z: -u * this.sinY - vUp * this.cosY,
    };
  }

  private bakeStaticLayer(): void {
    const sCtx = this.staticCtx;
    sCtx.fillStyle = '#0f141c';
    sCtx.fillRect(0, 0, WIDTH, HEIGHT);

    const img = sCtx.createImageData(WIDTH, HEIGHT);
    const data = img.data;
    const parseHex = (hex: string): [number, number, number] => [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
    ];
    const palette: Record<ZoneKind, [number, number, number]> = {
      highground: parseHex(ZONE_MINI_COLORS.highground),
      lane: parseHex(ZONE_MINI_COLORS.lane),
      ramp: parseHex(ZONE_MINI_COLORS.ramp),
      bridge: parseHex(ZONE_MINI_COLORS.bridge),
      river: parseHex(ZONE_MINI_COLORS.river),
      void: parseHex(ZONE_MINI_COLORS.void),
    };

    for (let py = 0; py < HEIGHT; py++) {
      const vUp = -(py + 0.5 - HEIGHT * 0.5) / this.scale;
      for (let px = 0; px < WIDTH; px++) {
        const u = (px + 0.5 - WIDTH * 0.5) / this.scale;
        const wx = u * this.cosY - vUp * this.sinY;
        const wz = -u * this.sinY - vUp * this.cosY;
        const zone = this.map.getZoneAt(wx, wz);
        let rgb = palette[zone];
        if (zone !== 'void' && this.map.getBrushAt(wx, wz)) {
          rgb = [46, 158, 84];
        }
        const o = (py * WIDTH + px) * 4;
        data[o] = rgb[0];
        data[o + 1] = rgb[1];
        data[o + 2] = rgb[2];
        data[o + 3] = 255;
      }
    }
    sCtx.putImageData(img, 0, 0);

    // Subtle orientation caption
    sCtx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    sCtx.font = '10px ui-monospace, monospace';
    sCtx.fillText(this.preset === 'lol-45' ? '45°' : '0°', 6, 13);
  }

  public update(snapshot: M0WorldSnapshot, camTargetX: number, camTargetZ: number): void {
    const ctx = this.ctx;
    ctx.drawImage(this.staticLayer, 0, 0);

    // Objective tidal rune markers
    ctx.fillStyle = '#facc15';
    for (const a of this.map.blueprint.objectiveAnchors) {
      const [ax, ay] = this.worldToCanvas(a.x, a.z);
      ctx.beginPath();
      ctx.arc(ax, ay, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fast-travel Hexgates & active destination link
    for (const gs of snapshot.gates) {
      const [gx, gy] = this.worldToCanvas(gs.def.x, gs.def.z);
      if (gs.def.team === snapshot.activeTeam && gs.activeDest) {
        const [dx, dy] = this.worldToCanvas(gs.activeDest.x, gs.activeDest.z);
        ctx.save();
        ctx.strokeStyle = gs.def.team === 'blue' ? 'rgba(34, 211, 238, 0.72)' : 'rgba(251, 113, 133, 0.72)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(dx, dy);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = gs.available
        ? gs.def.team === 'blue'
          ? '#22d3ee'
          : '#fb7185'
        : '#64748b';
      ctx.beginPath();
      ctx.moveTo(gx, gy - 3.6);
      ctx.lineTo(gx + 3.6, gy);
      ctx.lineTo(gx, gy + 3.6);
      ctx.lineTo(gx - 3.6, gy);
      ctx.closePath();
      ctx.fill();
    }

    // Alive structures
    for (const s of snapshot.structures) {
      if (!s.alive) continue;
      const [sx, sy] = this.worldToCanvas(s.def.x, s.def.z);
      ctx.fillStyle = s.def.team === 'blue' ? '#3b82f6' : '#ef4444';
      ctx.strokeStyle = s.vulnerable ? '#fef08a' : '#0f172a';
      ctx.lineWidth = s.vulnerable ? 1.4 : 1.0;
      const r = s.def.kind === 'nexus' ? 4.4 : s.def.kind === 'crystal' ? 3.2 : 2.8;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Active move target ping
    const h = snapshot.hero;
    if (h.targetX !== null && h.targetZ !== null) {
      const [tx, ty] = this.worldToCanvas(h.targetX, h.targetZ);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(tx, ty, 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Hero marker
    const [hx, hy] = this.worldToCanvas(h.x, h.z);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = h.team === 'blue' ? '#2563eb' : '#dc2626';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(hx, hy, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Camera viewport box
    const [cx, cy] = this.worldToCanvas(camTargetX, camTargetZ);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx - 18, cy - 11, 36, 22);
  }
}
