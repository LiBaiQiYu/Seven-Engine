import { clamp } from '@ure/math';
import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';
import { HeightmapViewshedSolver, type ViewshedObserver } from '@ure/terrain';
import type { ArenaMapData } from './arena-map';
import type { HeroMoveTarget } from './hero-controller';

export interface WardVisionEntry {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface MinimapUnitMarker {
  readonly x: number;
  readonly z: number;
  readonly visible: boolean;
}

/**
 * Application-layer High-Ground Fog-of-War & Tactical Minimap powered by
 * `@ure/terrain`'s generic `HeightmapViewshedSolver` and `@ure/renderer-core`'s
 * `WorldOverlayConfig` + zero-GC `updateTexture`.
 */
export class ArenaVisionSystem {
  public readonly solver: HeightmapViewshedSolver;
  public readonly gridSize = 128;
  public fogEnabled = true;
  public flyingVision = false;

  private readonly map: ArenaMapData;
  private readonly renderer: ForwardRenderer;
  private readonly overlayTexture: TextureHandle;

  private readonly explored: Float32Array;
  private readonly smoothedVis: Float32Array;
  private readonly targetVis: Float32Array;
  private readonly blurScratchH: Float32Array;
  private readonly rampMask: Float32Array;
  private readonly overlayRgba: Uint8Array;
  private readonly minimapBase: Uint8ClampedArray;
  private readonly observersScratch: ViewshedObserver[] = [];

  private lastHeroKeyX = Number.NaN;
  private lastHeroKeyZ = Number.NaN;
  private lastHeroKeyR = Number.NaN;
  private lastFlying = false;
  private lastFogEnabled = true;
  private lastWardHash = '';
  private visConverged = false;

  public constructor(map: ArenaMapData, renderer: ForwardRenderer) {
    this.map = map;
    this.renderer = renderer;
    const n = this.gridSize;
    const total = n * n;

    this.solver = new HeightmapViewshedSolver(map.heightmap, {
      gridWidth: n,
      gridHeight: n,
      bias: 0.08,
      polarRays: 360,
      occluders: map.obstacles,
    });

    this.explored = new Float32Array(total);
    this.smoothedVis = new Float32Array(total);
    this.targetVis = new Float32Array(total);
    this.blurScratchH = new Float32Array(total);
    this.rampMask = new Float32Array(total);
    this.overlayRgba = new Uint8Array(total * 4);
    this.minimapBase = new Uint8ClampedArray(total * 4);

    // Pre-bake ramp accent mask and minimap terrain elevation palette
    const hm = map.heightmap;
    const cellX = hm.worldWidth / n;
    const cellZ = hm.worldDepth / n;
    for (let gz = 0; gz < n; gz++) {
      const wz = hm.originZ + (gz + 0.5) * cellZ;
      for (let gx = 0; gx < n; gx++) {
        const wx = hm.originX + (gx + 0.5) * cellX;
        const idx = gz * n + gx;
        const h = hm.getHeightAt(wx, wz);
        this.rampMask[idx] = map.isRampArea(wx, wz) ? 0.22 : 0;

        // Elevation-tinted minimap base color
        let r = 34;
        let g = 86;
        let b = 112;
        if (h > 2.2) {
          r = 166;
          g = 154;
          b = 122;
        } else if (h > 0.55) {
          r = 64;
          g = 114;
          b = 76;
        }
        if ((this.rampMask[idx] ?? 0) > 0) {
          r = 198;
          g = 186;
          b = 148;
        }
        const p = idx * 4;
        this.minimapBase[p] = r;
        this.minimapBase[p + 1] = g;
        this.minimapBase[p + 2] = b;
        this.minimapBase[p + 3] = 255;
      }
    }

    // Initialize RGBA buffer to explored dim baseline
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      this.overlayRgba[p] = 255;
      this.overlayRgba[p + 1] = 0;
      this.overlayRgba[p + 2] = 0;
      this.overlayRgba[p + 3] = 255;
    }

    this.overlayTexture = renderer.uploadTexture({
      id: 'arena:world-overlay',
      width: n,
      height: n,
      format: 'rgba8',
      data: this.overlayRgba,
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
    });

    const ov = renderer.environment.worldOverlay;
    ov.enabled = true;
    ov.texture = this.overlayTexture;
    ov.minX = hm.originX;
    ov.minZ = hm.originZ;
    ov.sizeX = hm.worldWidth;
    ov.sizeZ = hm.worldDepth;
    ov.minBrightness = 0.16;
    ov.desaturation = 0.72;
    ov.unseenTint.r = 0.045;
    ov.unseenTint.g = 0.085;
    ov.unseenTint.b = 0.175;
    ov.highlightColor.r = 0.28;
    ov.highlightColor.g = 0.86;
    ov.highlightColor.b = 1.0;
    ov.accentColor.r = 1.0;
    ov.accentColor.g = 0.82;
    ov.accentColor.b = 0.36;
  }

  /** Re-bake blocker heightfield if dynamic trees/obstacles are added or destroyed at runtime. */
  public rebakeOccluders(): void {
    this.solver.rebakeHeights(undefined, this.map.obstacles);
    this.lastHeroKeyX = Number.NaN;
    this.visConverged = false;
  }

  /**
   * Zero-GC separable 3-tap blur `[1,2,1]/4` preserving crisp single-tree cone shadows
   * while smoothing grid edges (paired with Polar 3-tap angular filter & GPU C2 quintic filtering).
   */
  private blurField3Tap(src: Float32Array, dst: Float32Array): void {
    const n = this.gridSize;
    const tmp = this.blurScratchH;
    for (let z = 0; z < n; z++) {
      const row = z * n;
      for (let x = 0; x < n; x++) {
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < n ? x + 1 : n - 1;
        tmp[row + x] =
          ((src[row + xm1] ?? 0) + (src[row + x] ?? 0) * 2 + (src[row + xp1] ?? 0)) * 0.25;
      }
    }
    for (let z = 0; z < n; z++) {
      const zm1 = (z > 0 ? z - 1 : 0) * n;
      const z0 = z * n;
      const zp1 = (z + 1 < n ? z + 1 : n - 1) * n;
      for (let x = 0; x < n; x++) {
        dst[z0 + x] = ((tmp[zm1 + x] ?? 0) + (tmp[z0 + x] ?? 0) * 2 + (tmp[zp1 + x] ?? 0)) * 0.25;
      }
    }
  }

  public update(
    deltaTime: number,
    heroX: number,
    heroZ: number,
    heroRadius: number,
    wards: readonly WardVisionEntry[],
    _moveTarget?: HeroMoveTarget,
    flyingBoostActive: boolean = false,
  ): void {
    const dt = Math.min(0.1, Math.max(0.001, deltaTime));
    const flying = this.flyingVision || flyingBoostActive;
    const heroActiveRadius = flying ? heroRadius + 3.2 : heroRadius;

    // Dirty check: skip O(rays * R) polar viewshed when hero/wards/mode are unchanged
    const qx = Math.round(heroX * 40);
    const qz = Math.round(heroZ * 40);
    const qr = Math.round(heroActiveRadius * 20);
    let wardHash = `${wards.length}`;
    for (let i = 0; i < wards.length; i++) {
      const w = wards[i];
      if (w)
        wardHash += `|${Math.round(w.x * 20)},${Math.round(w.z * 20)},${Math.round(w.radius * 10)}`;
    }

    const observersDirty =
      qx !== this.lastHeroKeyX ||
      qz !== this.lastHeroKeyZ ||
      qr !== this.lastHeroKeyR ||
      flying !== this.lastFlying ||
      wardHash !== this.lastWardHash;
    const fogToggled = this.fogEnabled !== this.lastFogEnabled;

    if (observersDirty) {
      this.lastHeroKeyX = qx;
      this.lastHeroKeyZ = qz;
      this.lastHeroKeyR = qr;
      this.lastFlying = flying;
      this.lastWardHash = wardHash;
      this.visConverged = false;

      this.observersScratch.length = 0;
      this.observersScratch.push({
        x: heroX,
        z: heroZ,
        radius: heroActiveRadius,
        eyeHeight: 0.9,
        targetHeight: 0.3,
        maxElevationGain: 1.05,
        elevationBlend: 0.46,
        softEdge: 1.85,
        flying,
      });

      for (let i = 0; i < wards.length; i++) {
        const w = wards[i];
        if (!w) continue;
        this.observersScratch.push({
          x: w.x,
          z: w.z,
          radius: w.radius,
          eyeHeight: 1.15,
          targetHeight: 0.3,
          maxElevationGain: 1.15,
          elevationBlend: 0.46,
          softEdge: 1.85,
          flying,
        });
      }

      const rawLiveVis = this.solver.evaluate(this.observersScratch);
      this.blurField3Tap(rawLiveVis, this.targetVis);
      // Mirror crisp blurred visibility back to solver for consistent enemy unit culling
      rawLiveVis.set(this.targetVis);
    }

    if (fogToggled) {
      this.lastFogEnabled = this.fogEnabled;
      this.visConverged = false;
    }

    // Zero CPU / zero GPU texture upload while idle and fully temporally converged!
    if (this.visConverged) return;

    const n = this.gridSize;
    const total = n * n;
    const smoothAlpha = 1 - Math.exp(-11.5 * dt);
    let maxDelta = 0;

    for (let idx = 0; idx < total; idx++) {
      const lv = this.targetVis[idx] ?? 0;

      const prevSmoothed = this.smoothedVis[idx] ?? 0;
      const diff = lv - prevSmoothed;
      const absDiff = diff < 0 ? -diff : diff;
      if (absDiff > maxDelta) maxDelta = absDiff;
      const curSmoothed = absDiff < 0.002 ? lv : prevSmoothed + diff * smoothAlpha;
      this.smoothedVis[idx] = curSmoothed;

      const prevExp = this.explored[idx] ?? 0;
      if (lv > prevExp) this.explored[idx] = lv;

      // Channel R: live vision (1.0), explored memory fog (0.45), unexplored shroud (0.0)
      const rVis = this.fogEnabled ? Math.max(curSmoothed, (this.explored[idx] ?? 0) * 0.45) : 1.0;

      // Channel G clean (tactical click & targeting rings render at full screen resolution via SDF decals)
      // Channel B: subtle warm ramp stone guidance highlight
      const bAccent = (this.rampMask[idx] ?? 0) * rVis * 0.55;

      const p = idx * 4;
      this.overlayRgba[p] = clamp(Math.round(rVis * 255), 0, 255);
      this.overlayRgba[p + 1] = 0;
      this.overlayRgba[p + 2] = clamp(Math.round(bAccent * 255), 0, 255);
      this.overlayRgba[p + 3] = 255;
    }

    if (!observersDirty && maxDelta < 0.002) {
      this.visConverged = true;
    }

    this.renderer.environment.worldOverlay.enabled = true;
    this.renderer.updateTexture('arena:world-overlay', this.overlayRgba);
  }

  public isPointVisible(worldX: number, worldZ: number, threshold: number = 0.28): boolean {
    if (!this.fogEnabled) return true;
    return this.solver.isVisible(worldX, worldZ, threshold);
  }

  /** Render tactical 2D minimap showing elevation, explored/live fog, hero, wards, and visible enemies. */
  public renderMinimap(
    ctx: CanvasRenderingContext2D,
    heroX: number,
    heroZ: number,
    wards: readonly WardVisionEntry[],
    enemies: readonly MinimapUnitMarker[],
    cameraTargetX: number,
    cameraTargetZ: number,
  ): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const n = this.gridSize;
    const img = ctx.createImageData(n, n);
    const dst = img.data;

    for (let i = 0; i < n * n; i++) {
      const p = i * 4;
      const vis = this.fogEnabled
        ? Math.max(this.smoothedVis[i] ?? 0, (this.explored[i] ?? 0) * 0.44)
        : 1;
      const bright = 0.22 + vis * 0.78;
      dst[p] = Math.round((this.minimapBase[p] ?? 0) * bright);
      dst[p + 1] = Math.round((this.minimapBase[p + 1] ?? 0) * bright);
      dst[p + 2] = Math.round((this.minimapBase[p + 2] ?? 0) * bright + (1 - vis) * 14);
      dst[p + 3] = 255;
    }

    // Blit grid cleanly into minimap canvas
    const off = minimapScratchCanvas(n);
    const octx = off.getContext('2d');
    if (octx) {
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, w, h);
    }

    const hm = this.map.heightmap;
    const toPx = (wx: number) => ((wx - hm.originX) / hm.worldWidth) * w;
    const toPz = (wz: number) => ((wz - hm.originZ) / hm.worldDepth) * h;

    // Wards (gold dots + subtle vision ring)
    for (const ward of wards) {
      const px = toPx(ward.x);
      const pz = toPz(ward.z);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, pz, (ward.radius / hm.worldWidth) * w, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(px, pz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Visible enemy scouts (crimson dots)
    for (const e of enemies) {
      if (!e.visible) continue;
      ctx.fillStyle = '#fb7185';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(toPx(e.x), toPz(e.z), 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Hero dot (bright cyan)
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(toPx(heroX), toPz(heroZ), 4.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Camera viewport reticle
    const cx = toPx(cameraTargetX);
    const cz = toPz(cameraTargetZ);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx - 18, cz - 14, 36, 28);
  }
}

let cachedScratchCanvas: HTMLCanvasElement | null = null;
function minimapScratchCanvas(size: number): HTMLCanvasElement {
  if (!cachedScratchCanvas || cachedScratchCanvas.width !== size) {
    cachedScratchCanvas = document.createElement('canvas');
    cachedScratchCanvas.width = size;
    cachedScratchCanvas.height = size;
  }
  return cachedScratchCanvas;
}
