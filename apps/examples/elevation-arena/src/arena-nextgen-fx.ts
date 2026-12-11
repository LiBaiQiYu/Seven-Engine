import { Quaternion, type Vec3Like, Vector3, clamp } from '@ure/math';
import {
  DEBUG_LINE_FLOATS,
  type DebugLinesBatch,
  type DecalDesc,
  type ForwardRenderer,
  type IrradianceVolume,
  type LocalFogVolume,
  bakeIrradianceVolume,
  createIrradianceVolume,
  createLocalFogVolume,
} from '@ure/renderer-core';
import {
  type VfxFrameOutputs,
  type VfxInstanceHandle,
  type VfxManager,
  createArcanePortalRecipe,
  createEnergyBeamRecipe,
  createGlacialIceRecipe,
  createHologramAuraRecipe,
  createInfernoFireRecipe,
  createShockwaveNovaRecipe,
  createTempestLightningRecipe,
} from '@ure/vfx';
import type { ArenaMapData } from './arena-map';

interface TimedDecal {
  readonly id: string;
  readonly position: { x: number; y: number; z: number };
  readonly size: { x: number; y: number; z: number };
  readonly pattern: DecalDesc['pattern'];
  readonly color: { r: number; g: number; b: number; a: number };
  readonly emissiveColor: { r: number; g: number; b: number; a: number };
  readonly emissiveIntensity: number;
  readonly opacity: number;
  readonly lifetime: number;
  age: number;
}

interface ActiveChainBeam {
  readonly handle: VfxInstanceHandle;
  remaining: number;
}

const MAX_MERGED_LINE_VERTS = 2560;

/**
 * Integrates Phase 1–4 engine capabilities into `apps/examples/elevation-arena` (port 4174):
 * - Phase 2: 3-cascade CSM + Contact Shadows, River Valley Local Fog Volumes, Depth-Projected Box Decals
 * - Phase 3: 72-probe 3D L2 SH Light Probe GI (with real-time sun-azimuth rebake) + 16x Halton TAA
 * - Phase 4: `@ure/vfx` Twin-Gate High-Ground Portals, Chain Lightning Beam (`V`), Arcane Nova (`N`),
 *            River Rune Hologram Aura, and Volumetric Sky Clouds + World Cloud Shadows.
 */
export class ArenaNextGenFxController {
  private readonly map: ArenaMapData;
  private readonly renderer: ForwardRenderer;
  private readonly vfx: VfxManager;
  private readonly giVolume: IrradianceVolume;

  private readonly staticDecals: DecalDesc[] = [];
  private readonly timedDecals: TimedDecal[] = [];
  private readonly combinedDecals: DecalDesc[] = [];
  private readonly staticFogVolumes: LocalFogVolume[] = [];
  private readonly mergedLinesBuf = new Float32Array(MAX_MERGED_LINE_VERTS * DEBUG_LINE_FLOATS);

  private readonly chainBeams: ActiveChainBeam[] = [];
  private readonly novaRecipe = createShockwaveNovaRecipe({
    id: 'arena.vfx.arcane-nova',
    color: { r: 0.34, g: 0.78, b: 1.0, a: 1 },
    maxRadius: 4.8,
  });
  private readonly chainBeamRecipe = createEnergyBeamRecipe({
    id: 'arena.vfx.chain-lightning',
    strands: 2,
    sparkSize: 0.34,
    loop: false,
    duration: 1.15,
    coreColor: { r: 0.94, g: 0.98, b: 1.0, a: 1 },
    glowColor: { r: 0.28, g: 0.84, b: 1.0, a: 1 },
  });
  private readonly infernoFireRecipe = createInfernoFireRecipe({
    id: 'arena.vfx.inferno-fire',
    radius: 2.1,
    duration: 4.5,
  });
  private readonly glacialIceRecipe = createGlacialIceRecipe({
    id: 'arena.vfx.glacial-ice',
    radius: 2.35,
    duration: 4.8,
  });
  private readonly tempestLightningRecipe = createTempestLightningRecipe({
    id: 'arena.vfx.tempest-lightning',
    skyStrikeHeight: 9.6,
    duration: 1.55,
  });

  private runeAuraHandle: VfxInstanceHandle | null = null;
  private decalCounter = 0;
  private elapsed = 0;
  public atmosphereEnabled = true;

  public constructor(map: ArenaMapData, renderer: ForwardRenderer, vfx: VfxManager) {
    this.map = map;
    this.renderer = renderer;
    this.vfx = vfx;

    // 1. Phase 3: 6x2x6 = 72-probe 3D L2 Spherical Harmonics GI Volume spanning the 36m arena
    this.giVolume = createIrradianceVolume({
      id: 'arena:sh-gi-volume',
      boundsMin: { x: -16, y: 0.2, z: -16 },
      boundsMax: { x: 16, y: 5.2, z: 16 },
      gridX: 6,
      gridY: 2,
      gridZ: 6,
    });
    this.renderer.environment.gi.enabled = true;
    this.renderer.environment.gi.volume = this.giVolume;
    this.renderer.environment.gi.intensity = 0.82;
    this.rebakeGiForCurrentSun();

    // 2. Phase 2: Subtle River Valley Local Fog Volumes (adds cool sunken valley depth without washing out readability)
    this.staticFogVolumes.push(
      createLocalFogVolume(
        { x: -3.2, y: 0.62, z: -3.2 },
        { x: 5.5, y: 1.15, z: 5.5 },
        {
          id: 'arena:fog-river-nw',
          shape: 'sphere',
          densityMultiplier: 2.1,
          ambientScale: 0.55,
          tint: { r: 0.52, g: 0.82, b: 0.92, a: 1 },
        },
      ),
      createLocalFogVolume(
        { x: 3.6, y: 0.62, z: 3.6 },
        { x: 5.5, y: 1.15, z: 5.5 },
        {
          id: 'arena:fog-river-se',
          shape: 'sphere',
          densityMultiplier: 2.1,
          ambientScale: 0.55,
          tint: { r: 0.52, g: 0.82, b: 0.92, a: 1 },
        },
      ),
    );

    // 3. Phase 2: Static Arena Depth-Projected Box Decals (Mid-lane rain puddles + River Rune Seal)
    const hm = map.heightmap;
    const puddleSpots: readonly [number, number, number][] = [
      [-3.4, 3.1, 3.4],
      [3.4, -3.1, 3.4],
      [-5.2, -0.6, 2.8],
      [5.2, 0.6, 2.8],
    ];
    puddleSpots.forEach(([px, pz, sz], i) => {
      const py = hm.getHeightAt(px, pz);
      this.staticDecals.push({
        id: `arena:puddle-${i}`,
        position: { x: px, y: py + 0.05, z: pz },
        size: { x: sz, y: 1.2, z: sz },
        pattern: 'puddle',
        color: { r: 0.08, g: 0.14, b: 0.18, a: 1 },
        opacity: 0.72,
        roughnessOverride: 0.055,
        wetnessBoost: 0.62,
        layerOrder: 6,
      });
    });

    // 4. Phase 4: Dota 2-inspired High-Ground Twin Gate Portals + River Power Rune Hologram Aura!
    const swGateY = hm.getHeightAt(-6.6, -2.4);
    const neGateY = hm.getHeightAt(6.6, 2.4);
    const rotSW = new Quaternion().fromAxisAngle(Vector3.UP, Math.PI * 0.16);
    const rotNE = new Quaternion().fromAxisAngle(Vector3.UP, -Math.PI * 0.16);

    this.vfx.spawn(
      createArcanePortalRecipe({
        id: 'arena.vfx.twin-gate-radiant',
        radius: 1.18,
        primaryColor: { r: 0.12, g: 0.42, b: 0.78, a: 1 },
        rimColor: { r: 0.32, g: 0.96, b: 0.86, a: 1 },
      }),
      { position: { x: -6.6, y: swGateY + 0.06, z: -2.4 }, rotation: rotSW, seed: 41741 },
    );
    this.vfx.spawn(
      createArcanePortalRecipe({
        id: 'arena.vfx.twin-gate-dire',
        radius: 1.18,
        primaryColor: { r: 0.42, g: 0.14, b: 0.76, a: 1 },
        rimColor: { r: 0.82, g: 0.44, b: 1.0, a: 1 },
      }),
      { position: { x: 6.6, y: neGateY + 0.06, z: 2.4 }, rotation: rotNE, seed: 41742 },
    );

    const runeBaseY = hm.getHeightAt(0, 0);
    this.runeAuraHandle = this.vfx.spawn(
      createHologramAuraRecipe({
        id: 'arena.vfx.river-rune-aura',
        color: { r: 0.24, g: 0.92, b: 1.0, a: 1 },
      }),
      { position: { x: 0, y: runeBaseY + 0.12, z: 0 }, scale: 0.78, seed: 41743 },
    );
  }

  /** Re-bake the 72-probe 3D L2 SH Irradiance Volume when sun azimuth changes (zero GPU alloc, `texSubImage2D`). */
  public rebakeGiForCurrentSun(): void {
    const env = this.renderer.environment;
    bakeIrradianceVolume(this.giVolume, {
      sunDirection: env.sun.direction,
      sunColor: env.sun.color,
      sunIntensity: env.sun.intensity * 0.72,
      skyColor: env.ambient.skyColor,
      groundColor: env.ambient.groundColor,
      ambientIntensity: env.ambient.intensity * 0.62,
      bounceSurfaces: [
        // Radiant SW warm sandstone terrace bounce
        {
          position: { x: -9.5, y: 2.7, z: 9.5 },
          normal: { x: 0.65, y: 0.42, z: -0.65 },
          albedo: { r: 0.88, g: 0.76, b: 0.46, a: 1 },
          radius: 13,
          strength: 1.05,
          sunCoupled: true,
        },
        // Dire NE cool arcane slate terrace bounce
        {
          position: { x: 9.5, y: 2.7, z: -9.5 },
          normal: { x: -0.65, y: 0.42, z: 0.65 },
          albedo: { r: 0.36, g: 0.46, b: 0.76, a: 1 },
          radius: 13,
          strength: 0.95,
          sunCoupled: true,
        },
        // Central jade-turquoise river upward caustic bounce
        {
          position: { x: 0, y: 0.3, z: 0 },
          normal: { x: 0, y: 1, z: 0 },
          albedo: { r: 0.16, g: 0.62, b: 0.68, a: 1 },
          radius: 11,
          strength: 0.85,
          sunCoupled: true,
        },
      ],
    });
  }

  /** Stamp a decaying tactical ground decal (used by Black Hole, Heatwave, and Shock Orbs). */
  public stampDecal(
    wx: number,
    wz: number,
    pattern: DecalDesc['pattern'],
    size: number,
    emissiveColor: { r: number; g: number; b: number; a: number },
    lifetime: number,
    emissiveIntensity = 2.1,
  ): void {
    const gy = this.map.heightmap.getHeightAt(wx, wz);
    this.timedDecals.push({
      id: `arena:dyn-decal-${++this.decalCounter}`,
      position: { x: wx, y: gy + 0.08, z: wz },
      size: { x: size, y: 1.5, z: size },
      pattern,
      color: { r: 0.06, g: 0.06, b: 0.08, a: 1 },
      emissiveColor,
      emissiveIntensity,
      opacity: 0.92,
      lifetime,
      age: 0,
    });
    if (this.timedDecals.length > 18) this.timedDecals.shift();
  }

  /** Cast `[N]` Arcane Nova using `@ure/vfx` (`ShockwaveNovaRecipe`: distortion + sparks + scorch decal + fog). */
  public castArcaneNova(wx: number, wz: number): { readonly x: number; readonly z: number } {
    const lim = this.map.worldSize * 0.5 - 2.6;
    const cx = clamp(wx, -lim, lim);
    const cz = clamp(wz, -lim, lim);
    const gy = this.map.heightmap.getHeightAt(cx, cz);
    this.vfx.spawn(this.novaRecipe, { position: { x: cx, y: gy + 0.06, z: cz } });
    return { x: cx, z: cz };
  }

  /** Cast `[H]` Elemental Inferno Fire (`Dual-Blend fire->smoke + Curl Noise embers + heatwave + scorch`). */
  public castInfernoFire(wx: number, wz: number): { readonly x: number; readonly z: number } {
    const lim = this.map.worldSize * 0.5 - 2.6;
    const cx = clamp(wx, -lim, lim);
    const cz = clamp(wz, -lim, lim);
    const gy = this.map.heightmap.getHeightAt(cx, cz);
    this.vfx.spawn(this.infernoFireRecipe, { position: { x: cx, y: gy + 0.05, z: cz } });
    return { x: cx, z: cz };
  }

  /** Cast `[C]` Elemental Glacial Ice Burst (`14x 3D ice spikes + frost decal + sinking mist + stardust`). */
  public castGlacialIce(wx: number, wz: number): { readonly x: number; readonly z: number } {
    const lim = this.map.worldSize * 0.5 - 2.6;
    const cx = clamp(wx, -lim, lim);
    const cz = clamp(wz, -lim, lim);
    const gy = this.map.heightmap.getHeightAt(cx, cz);
    this.vfx.spawn(this.glacialIceRecipe, { position: { x: cx, y: gy + 0.04, z: cz } });
    return { x: cx, z: cz };
  }

  /** Cast `[V]` Tempest Chain Lightning (thick HDR forked Lightning Ribbons + sky strike + stretched sparks). */
  public castChainLightning(
    heroPos: Vec3Like,
    heroYaw: number,
    enemyPositions: readonly Vec3Like[],
    aimTarget?: { readonly x: number; readonly z: number } | null,
  ): { readonly targetX: number; readonly targetZ: number; readonly lockedEnemy: boolean } {
    let bestTarget: Vec3Like | null = null;
    if (aimTarget) {
      // Snap to an enemy near the clicked cursor point (Dota 2 / LoL forgiving unit-lock radius)
      let bestCursorDistSq = 2.6 * 2.6;
      for (const e of enemyPositions) {
        const dx = e.x - aimTarget.x;
        const dz = e.z - aimTarget.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestCursorDistSq) {
          bestCursorDistSq = dSq;
          bestTarget = e;
        }
      }
    } else {
      let bestDistSq = 13.5 * 13.5;
      for (const e of enemyPositions) {
        const dx = e.x - heroPos.x;
        const dz = e.z - heroPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestTarget = e;
        }
      }
    }

    const lim = this.map.worldSize * 0.5 - 2.0;
    const tx = bestTarget
      ? bestTarget.x
      : aimTarget
        ? clamp(aimTarget.x, -lim, lim)
        : clamp(heroPos.x + Math.sin(heroYaw) * 5.8, -lim, lim);
    const tz = bestTarget
      ? bestTarget.z
      : aimTarget
        ? clamp(aimTarget.z, -lim, lim)
        : clamp(heroPos.z + Math.cos(heroYaw) * 5.8, -lim, lim);
    const groundY = this.map.heightmap.getHeightAt(tx, tz);
    const ty = bestTarget ? bestTarget.y + 0.95 : groundY + 0.85;

    const handle = this.vfx.spawn(this.chainBeamRecipe, {
      position: { x: heroPos.x, y: heroPos.y + 1.18, z: heroPos.z },
      targetPosition: { x: tx, y: ty, z: tz },
    });
    this.chainBeams.push({ handle, remaining: 1.25 });
    // Sky-to-ground Tempest Lightning Strike + forked ribbons + velocity-stretched electric sparks!
    this.vfx.spawn(this.tempestLightningRecipe, {
      position: { x: tx, y: groundY + 0.05, z: tz },
    });
    return { targetX: tx, targetZ: tz, lockedEnemy: bestTarget !== null };
  }

  public setRuneAuraVisible(visible: boolean): void {
    const hm = this.map.heightmap;
    if (visible && !this.runeAuraHandle) {
      this.runeAuraHandle = this.vfx.spawn(
        createHologramAuraRecipe({
          id: 'arena.vfx.river-rune-aura',
          color: { r: 0.24, g: 0.92, b: 1.0, a: 1 },
        }),
        { position: { x: 0, y: hm.getHeightAt(0, 0) + 0.12, z: 0 }, scale: 0.78 },
      );
    } else if (!visible && this.runeAuraHandle) {
      this.vfx.kill(this.runeAuraHandle);
      this.runeAuraHandle = null;
    }
  }

  public get hasActiveBeam(): boolean {
    return this.chainBeams.length > 0;
  }

  public update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.elapsed += safeDt;

    // Advance volumetric sky clouds & drifting world-space cloud shadows
    const sky = this.renderer.environment.sky;
    sky.cloudTime = (sky.cloudTime ?? 0) + safeDt;

    for (let i = this.timedDecals.length - 1; i >= 0; i--) {
      const d = this.timedDecals[i];
      if (!d) continue;
      d.age += safeDt;
      if (d.age >= d.lifetime) this.timedDecals.splice(i, 1);
    }

    for (let i = this.chainBeams.length - 1; i >= 0; i--) {
      const b = this.chainBeams[i];
      if (!b) continue;
      b.remaining -= safeDt;
      if (b.remaining <= 0) this.chainBeams.splice(i, 1);
    }
  }

  public collectRenderFrameData(debugBatch: DebugLinesBatch | null): {
    readonly vfxOut: VfxFrameOutputs;
    readonly decals: readonly DecalDesc[];
    readonly lineBatch: DebugLinesBatch | null;
  } {
    const vfxOut = this.vfx.collectOutputs();

    // Update renderer local fog volumes (static river valley mist + transient @ure/vfx shockwave haze)
    const fogVols = this.renderer.environment.volumetricFog.volumes;
    fogVols.length = 0;
    if (this.atmosphereEnabled) {
      for (const sv of this.staticFogVolumes) fogVols.push(sv);
      for (const vf of vfxOut.fogVolumes) fogVols.push(vf);
    }

    // Combine static puddles + timed ability decals + @ure/vfx recipe decals
    this.combinedDecals.length = 0;
    for (const sd of this.staticDecals) this.combinedDecals.push(sd);
    for (const td of this.timedDecals) {
      this.combinedDecals.push({
        id: td.id,
        position: td.position,
        size: td.size,
        pattern: td.pattern,
        color: td.color,
        emissiveColor: td.emissiveColor,
        emissiveIntensity: td.emissiveIntensity,
        opacity: td.opacity,
        phase: this.elapsed,
        age: td.age,
        lifetime: td.lifetime,
        layerOrder: 13,
      });
    }
    for (const vd of vfxOut.decals) this.combinedDecals.push(vd);

    // Cleanly merge LOS debug lines + @ure/vfx crackling lightning beam lines without dropping either
    const beam = vfxOut.beamLines;
    let lineBatch: DebugLinesBatch | null = null;
    if (debugBatch && beam) {
      const nA = Math.min(debugBatch.vertexCount, MAX_MERGED_LINE_VERTS);
      const nB = Math.min(beam.vertexCount, MAX_MERGED_LINE_VERTS - nA);
      this.mergedLinesBuf.set(debugBatch.vertices.subarray(0, nA * DEBUG_LINE_FLOATS), 0);
      this.mergedLinesBuf.set(
        beam.vertices.subarray(0, nB * DEBUG_LINE_FLOATS),
        nA * DEBUG_LINE_FLOATS,
      );
      lineBatch = {
        vertices: this.mergedLinesBuf,
        vertexCount: nA + nB,
        depthTest: true,
      };
    } else {
      lineBatch = beam ?? debugBatch;
    }

    return { vfxOut, decals: this.combinedDecals, lineBatch };
  }
}
