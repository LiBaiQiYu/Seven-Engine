import type { CameraViewPreset } from '../render/arena-renderer';
import type { M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';

export interface MinimapCallbacks {
  onFocus(x: number, z: number): void;
  onMove(x: number, z: number): void;
}

// Dual-biome colors baked directly inside bakeStaticLayer (Radiant green stone vs Dire basalt).

const WIDTH = 216;
const HEIGHT = 182;

/**
 * Interactive Dota 2-style bottom-left tactical minimap.
 * Rotates automatically with `CameraViewPreset` and reflects Radiant vs Dire river biomes.
 */
export class ArenaMinimap {
  public readonly element: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly staticLayer: HTMLCanvasElement;
  private readonly staticCtx: CanvasRenderingContext2D;
  private readonly fogLayer: HTMLCanvasElement;
  private readonly fogCtx: CanvasRenderingContext2D;
  private lastVisionVersion = -1;
  private lastTeam: 'blue' | 'red' = 'blue';
  private lastTick = -1;
  private readonly fogCols = Math.ceil(WIDTH / 4);
  private readonly fogRows = Math.ceil(HEIGHT / 4);
  private readonly exploredGrid: Uint8Array;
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
    label.textContent = '左键跳转 · 右键移动';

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

    this.fogLayer = document.createElement('canvas');
    this.fogLayer.width = WIDTH;
    this.fogLayer.height = HEIGHT;
    const fCtx = this.fogLayer.getContext('2d');
    if (!fCtx) throw new Error('Failed to create fog minimap context');
    this.fogCtx = fCtx;
    this.exploredGrid = new Uint8Array(this.fogCols * this.fogRows);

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
    this.lastVisionVersion = -1;
    this.exploredGrid.fill(0);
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
    sCtx.fillStyle = '#0c1118';
    sCtx.fillRect(0, 0, WIDTH, HEIGHT);

    const img = sCtx.createImageData(WIDTH, HEIGHT);
    const data = img.data;
    for (let py = 0; py < HEIGHT; py++) {
      const vUp = -(py + 0.5 - HEIGHT * 0.5) / this.scale;
      for (let px = 0; px < WIDTH; px++) {
        const u = (px + 0.5 - WIDTH * 0.5) / this.scale;
        const wx = u * this.cosY - vUp * this.sinY;
        const wz = -u * this.sinY - vUp * this.cosY;
        const zone = this.map.getZoneAt(wx, wz);
        let rgb: [number, number, number];
        if (zone === 'void') {
          rgb = wx < 0 ? [24, 34, 28] : [20, 22, 27];
        } else if (zone === 'river') {
          rgb = [40, 82, 74];
        } else if (zone === 'bridge') {
          rgb = [138, 146, 128];
        } else if (wx < 0) {
          rgb = zone === 'highground' ? [142, 160, 122] : [98, 134, 72];
        } else {
          rgb = zone === 'highground' ? [92, 86, 88] : [78, 66, 60];
        }
        if (zone !== 'void' && this.map.getBrushAt(wx, wz)) {
          rgb = wx < 0 ? [52, 126, 60] : [138, 52, 34];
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

  public update(
    snapshot: M0WorldSnapshot | SimWorldSnapshot,
    camTargetX: number,
    camTargetZ: number,
  ): void {
    const ctx = this.ctx;
    ctx.drawImage(this.staticLayer, 0, 0);

    if (snapshot.activeTeam !== this.lastTeam || snapshot.tick < this.lastTick) {
      this.lastTeam = snapshot.activeTeam;
      this.exploredGrid.fill(0);
      this.lastVisionVersion = -1;
    }
    this.lastTick = snapshot.tick;

    // 3-state Fog of War overlay: clear = live, medium = explored memory, dark = unexplored shroud.
    if (snapshot.visionVersion !== this.lastVisionVersion) {
      this.lastVisionVersion = snapshot.visionVersion;
      const fCtx = this.fogCtx;
      fCtx.clearRect(0, 0, WIDTH, HEIGHT);
      const step = 4;
      for (let row = 0; row < this.fogRows; row++) {
        const py = row * step;
        const vUp = -(py + step * 0.5 - HEIGHT * 0.5) / this.scale;
        for (let col = 0; col < this.fogCols; col++) {
          const px = col * step;
          const u = (px + step * 0.5 - WIDTH * 0.5) / this.scale;
          const wx = u * this.cosY - vUp * this.sinY;
          const wz = -u * this.sinY - vUp * this.cosY;
          const idx = row * this.fogCols + col;
          if (this.map.viewshed.isVisible(wx, wz, 0.25)) {
            this.exploredGrid[idx] = 1;
          } else if (this.exploredGrid[idx] === 1) {
            fCtx.fillStyle = 'rgba(7, 11, 18, 0.54)';
            fCtx.fillRect(px, py, step, step);
          } else {
            fCtx.fillStyle = 'rgba(4, 7, 14, 0.82)';
            fCtx.fillRect(px, py, step, step);
          }
        }
      }
    }
    ctx.drawImage(this.fogLayer, 0, 0);

    // Active temporary flying vision zones (e.g. Starlight Scanner / Marksman Flare)
    if ('visionZones' in snapshot) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1.0;
      for (const vz of snapshot.visionZones) {
        if (vz.team !== snapshot.activeTeam) continue;
        const [vx, vy] = this.worldToCanvas(vz.x, vz.z);
        ctx.beginPath();
        ctx.arc(vx, vy, vz.radius * this.scale, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Dota 2 river rune slot markers (colored diamond when active, pulsing ring on telegraph)
    if ('runes' in snapshot) {
      for (const rs of snapshot.runes) {
        const [ax, ay] = this.worldToCanvas(rs.x, rs.z);
        if (rs.state === 'active') {
          const col = `#${rs.colorHex.toString(16).padStart(6, '0')}`;
          ctx.save();
          ctx.fillStyle = col;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(ax, ay - 3.6);
          ctx.lineTo(ax + 3.6, ay);
          ctx.lineTo(ax, ay + 3.6);
          ctx.lineTo(ax - 3.6, ay);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else if (rs.state === 'telegraph') {
          const pulse = 0.5 + 0.5 * Math.sin(snapshot.simTimeSec * 8.0);
          ctx.save();
          ctx.strokeStyle = `#${rs.colorHex.toString(16).padStart(6, '0')}`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(ax, ay, 2.4 + pulse * 1.4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
          ctx.beginPath();
          ctx.arc(ax, ay, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Fast-travel Hexgates & active destination link
    for (const gs of snapshot.gates) {
      const [gx, gy] = this.worldToCanvas(gs.def.x, gs.def.z);
      if (gs.def.team === snapshot.activeTeam && gs.activeDest) {
        const [dx, dy] = this.worldToCanvas(gs.activeDest.x, gs.activeDest.z);
        ctx.save();
        ctx.strokeStyle =
          gs.def.team === 'blue' ? 'rgba(34, 211, 238, 0.72)' : 'rgba(251, 113, 133, 0.72)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(dx, dy);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = gs.available ? (gs.def.team === 'blue' ? '#22d3ee' : '#fb7185') : '#64748b';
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

    // Visible minions & AI heroes (strictly hides fogged / brush-stealthed enemies)
    if ('units' in snapshot) {
      for (const u of snapshot.units) {
        if (!u.alive || u.isPlayer || !u.visibleToActiveTeam) continue;
        const [ux, uy] = this.worldToCanvas(u.x, u.z);
        if (u.isHero) {
          ctx.fillStyle = `#${u.tintHex.toString(16).padStart(6, '0')}`;
          ctx.strokeStyle = u.team === 'blue' ? '#2563eb' : '#dc2626';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(ux, uy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (u.isSummon) {
          ctx.fillStyle = '#a855f7';
          ctx.beginPath();
          ctx.arc(ux, uy, 1.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = u.team === 'blue' ? '#60a5fa' : '#f87171';
          ctx.beginPath();
          ctx.arc(ux, uy, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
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
