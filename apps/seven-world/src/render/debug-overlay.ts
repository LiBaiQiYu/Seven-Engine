import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';
import type { TeamId } from '../data/game-mode';
import type { CompiledMap } from '../sim/map-compiler';

export type DebugOverlayMode = 'vision' | 'elevation' | 'navgrid' | 'brush' | 'none';

/**
 * Zero-allocation RGBA8 worldOverlay texture controller with 3-state smooth Fog of War
 * adapted from `elevation-arena/src/vision-system.ts`:
 * - Live sight (`1.0`), explored memory fog (`0.46`), unexplored shroud (`0.0`)
 * - Separable 3-tap blur `[1,2,1]/4` smoothing high-ground & parapet silhouettes
 * - Exponential temporal convergence (zero GPU texture upload once static)
 * - Subtle warm ramp guidance highlight on Channel B where explored/visible
 */
export class DebugOverlayController {
  public readonly width: number;
  public readonly height: number;
  private readonly pixels: Uint8Array;
  private readonly explored: Float32Array;
  private readonly smoothedVis: Float32Array;
  private readonly targetVis: Float32Array;
  private readonly blurScratchH: Float32Array;
  private readonly rampMask: Float32Array;
  private readonly textureHandle: TextureHandle;
  private mode: DebugOverlayMode = 'vision';
  private lastVisionVersion = -1;
  private lastNavVersion = -1;
  private lastTeam: TeamId = 'blue';
  private lastTick = -1;
  private visConverged = false;
  private dirty = true;

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly map: CompiledMap,
  ) {
    this.width = map.viewshed.gridWidth;
    this.height = map.viewshed.gridHeight;
    const total = this.width * this.height;
    this.pixels = new Uint8Array(total * 4);
    this.explored = new Float32Array(total);
    this.smoothedVis = new Float32Array(total);
    this.targetVis = new Float32Array(total);
    this.blurScratchH = new Float32Array(total);
    this.rampMask = new Float32Array(total);

    const hm = map.heightmap;
    const cellX = hm.worldWidth / this.width;
    const cellZ = hm.worldDepth / this.height;
    for (let gz = 0; gz < this.height; gz++) {
      const wz = hm.originZ + (gz + 0.5) * cellZ;
      const row = gz * this.width;
      for (let gx = 0; gx < this.width; gx++) {
        const wx = hm.originX + (gx + 0.5) * cellX;
        this.rampMask[row + gx] = map.getZoneAt(wx, wz) === 'ramp' ? 0.22 : 0;
      }
    }

    this.textureHandle = renderer.uploadTexture({
      id: 'sw.debug.worldOverlay',
      width: this.width,
      height: this.height,
      format: 'rgba8',
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data: this.pixels,
    });
    this.syncWorldOverlayConfig();
  }

  public getMode(): DebugOverlayMode {
    return this.mode;
  }

  public setMode(mode: DebugOverlayMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.dirty = true;
    this.visConverged = false;
    this.syncWorldOverlayConfig();
  }

  public getExploredField(): Float32Array {
    return this.explored;
  }

  public getSmoothedVisField(): Float32Array {
    return this.smoothedVis;
  }

  public resetFogMemory(): void {
    this.explored.fill(0);
    this.smoothedVis.fill(0);
    this.targetVis.fill(0);
    this.lastVisionVersion = -1;
    this.visConverged = false;
    this.dirty = true;
  }

  public update(
    visionVersion: number,
    navVersion: number,
    dt = 0.016,
    activeTeam: TeamId = 'blue',
    tick = 0,
  ): void {
    if (activeTeam !== this.lastTeam || tick < this.lastTick) {
      this.lastTeam = activeTeam;
      this.resetFogMemory();
    }
    this.lastTick = tick;

    if (this.mode === 'none') return;

    if (this.mode === 'vision') {
      const visChanged = this.dirty || visionVersion !== this.lastVisionVersion;
      if (visChanged) {
        this.blurField3Tap(this.map.viewshed.visibility, this.targetVis);
        this.lastVisionVersion = visionVersion;
        this.visConverged = false;
      }
      if (!this.dirty && this.visConverged) return;

      this.bakeSmoothVision(Math.min(0.1, Math.max(0.001, dt)), visChanged);
      this.renderer.updateTexture(this.textureHandle.id, this.pixels);
      this.dirty = false;
      return;
    }

    if (!this.dirty && this.mode === 'navgrid' && navVersion === this.lastNavVersion) {
      return;
    }
    if (!this.dirty && (this.mode === 'elevation' || this.mode === 'brush')) {
      return;
    }

    this.bakeStaticDebugPixels();
    this.renderer.updateTexture(this.textureHandle.id, this.pixels);
    this.lastNavVersion = navVersion;
    this.dirty = false;
  }

  private blurField3Tap(src: Float32Array, dst: Float32Array): void {
    const w = this.width;
    const h = this.height;
    const tmp = this.blurScratchH;
    for (let z = 0; z < h; z++) {
      const row = z * w;
      for (let x = 0; x < w; x++) {
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < w ? x + 1 : w - 1;
        tmp[row + x] =
          ((src[row + xm1] ?? 0) + (src[row + x] ?? 0) * 2 + (src[row + xp1] ?? 0)) * 0.25;
      }
    }
    for (let z = 0; z < h; z++) {
      const zm1 = (z > 0 ? z - 1 : 0) * w;
      const z0 = z * w;
      const zp1 = (z + 1 < h ? z + 1 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        dst[z0 + x] = ((tmp[zm1 + x] ?? 0) + (tmp[z0 + x] ?? 0) * 2 + (tmp[zp1 + x] ?? 0)) * 0.25;
      }
    }
  }

  private bakeSmoothVision(dt: number, visChanged: boolean): void {
    const total = this.width * this.height;
    const alpha = 1 - Math.exp(-11.5 * dt);
    const out = this.pixels;
    let maxDelta = 0;

    for (let i = 0; i < total; i++) {
      const lv = this.targetVis[i] ?? 0;
      const prev = this.smoothedVis[i] ?? 0;
      const diff = lv - prev;
      const absDiff = diff < 0 ? -diff : diff;
      if (absDiff > maxDelta) maxDelta = absDiff;
      const cur = absDiff < 0.002 ? lv : prev + diff * alpha;
      this.smoothedVis[i] = cur;

      const prevExp = this.explored[i] ?? 0;
      if (lv > prevExp) this.explored[i] = lv;
      const expVal = this.explored[i] ?? 0;

      const rVis = Math.max(cur, expVal * 0.46);
      const bAccent = (this.rampMask[i] ?? 0) * rVis * 0.38;

      const o = i * 4;
      out[o] = Math.max(0, Math.min(255, Math.round(rVis * 255)));
      out[o + 1] = 0;
      out[o + 2] = Math.max(0, Math.min(255, Math.round(bAccent * 255)));
      out[o + 3] = 255;
    }

    if (!visChanged && maxDelta < 0.002) {
      this.visConverged = true;
    }
  }

  private syncWorldOverlayConfig(): void {
    const ov = this.renderer.environment.worldOverlay;
    const hm = this.map.heightmap;
    ov.texture = this.textureHandle;
    ov.minX = hm.originX;
    ov.minZ = hm.originZ;
    ov.sizeX = hm.worldWidth;
    ov.sizeZ = hm.worldDepth;
    ov.enabled = this.mode !== 'none';

    if (this.mode === 'vision') {
      ov.minBrightness = 0.22;
      ov.desaturation = 0.68;
      Object.assign(ov.unseenTint, { r: 0.045, g: 0.085, b: 0.175, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.18, g: 0.55, b: 0.25, a: 1 });
      Object.assign(ov.accentColor, { r: 0.96, g: 0.8, b: 0.38, a: 1 });
    } else if (this.mode === 'elevation') {
      ov.minBrightness = 0.85;
      ov.desaturation = 0.0;
      Object.assign(ov.unseenTint, { r: 0, g: 0, b: 0, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.35, g: 0.52, b: 0.85, a: 1 });
      Object.assign(ov.accentColor, { r: 0.1, g: 0.65, b: 0.88, a: 1 });
    } else if (this.mode === 'navgrid') {
      ov.minBrightness = 0.45;
      ov.desaturation = 0.4;
      Object.assign(ov.unseenTint, { r: 0.55, g: 0.08, b: 0.12, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.12, g: 0.65, b: 0.85, a: 1 });
      Object.assign(ov.accentColor, { r: 0.9, g: 0.2, b: 0.25, a: 1 });
    } else if (this.mode === 'brush') {
      ov.minBrightness = 0.7;
      ov.desaturation = 0.15;
      Object.assign(ov.unseenTint, { r: 0, g: 0, b: 0, a: 1 });
      Object.assign(ov.highlightColor, { r: 0.18, g: 0.85, b: 0.35, a: 1 });
      Object.assign(ov.accentColor, { r: 0, g: 0, b: 0, a: 1 });
    }
  }

  private bakeStaticDebugPixels(): void {
    const map = this.map;
    const hm = map.heightmap;
    const w = this.width;
    const h = this.height;
    const cellX = hm.worldWidth / w;
    const cellZ = hm.worldDepth / h;
    const out = this.pixels;

    for (let gz = 0; gz < h; gz++) {
      const wz = hm.originZ + (gz + 0.5) * cellZ;
      const row = gz * w;
      for (let gx = 0; gx < w; gx++) {
        const wx = hm.originX + (gx + 0.5) * cellX;
        const idx = row + gx;
        const o = idx * 4;

        let r = 255;
        let g = 0;
        let b = 0;

        if (this.mode === 'elevation') {
          const zone = map.getZoneAt(wx, wz);
          r = 255;
          if (zone === 'highground') g = 190;
          else if (zone === 'bridge') g = 100;
          else if (zone === 'river') b = 180;
          else if (zone === 'void') r = 135;
        } else if (this.mode === 'navgrid') {
          const walkable = map.isWalkable(wx, wz);
          const zone = map.getZoneAt(wx, wz);
          if (!walkable) {
            r = 45;
            b = 220;
          } else if (zone === 'river') {
            r = 235;
            g = 175;
          } else {
            r = 255;
          }
        } else if (this.mode === 'brush') {
          r = 240;
          if (map.getBrushAt(wx, wz)) g = 255;
        }

        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
      }
    }
  }
}
