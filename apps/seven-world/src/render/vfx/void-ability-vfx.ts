import { createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3, clamp } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { CombatEvent } from '../../sim/combat-resolver';
import type { CompiledMap } from '../../sim/map-compiler';
import type { SimUnitSnapshot, SimWorldSnapshot } from '../../sim/sim-types';
import { TerrainDiscMesh, TerrainRingMesh } from '../terrain-overlay';
import { VFX_FRAME } from './vfx-atlas';
import type { VfxDynamicLightPool } from './vfx-dynamic-lights';
import type { VfxParticleBank } from './vfx-particle-bank';
import type { VfxRibbonBank } from './vfx-ribbon-bank';
import { type VoidTextureAtlas, createVoidTextureAtlas } from './void-textures';

const MAX_VOID_ZONES = 4;
const MAX_MALEFICE_SLOTS = 6;
const MAX_TETHER_SLOTS = 12;
const MAX_WARP_SLOTS = 6;
const MAX_VOID_SHIELDS = 4;
const MAX_DISTORTION_RIFTS = 2;

interface MaleficeTetherSlot {
  active: boolean;
  isSplit: boolean;
  isWarp: boolean;
  fx: number;
  fy: number;
  fz: number;
  tx: number;
  ty: number;
  tz: number;
  elapsed: number;
  duration: number;
}

interface OriginCollapseSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  elapsed: number;
  duration: number;
  readonly matrix: Matrix4;
}

interface DistortionRiftSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  elapsed: number;
  duration: number;
  readonly material: Material;
  readonly matrix: Matrix4;
}

interface VoidZonePoolSlot {
  readonly abyssDisc: TerrainDiscMesh;
  readonly nebulaDisc: TerrainDiscMesh;
  readonly outerRing: TerrainRingMesh;
  readonly pulseRing: TerrainRingMesh;
  readonly abyssMat: Material;
  readonly nebulaMat: Material;
  readonly outerRingMat: Material;
  readonly pulseRingMat: Material;
  lastPulseIndex: number;
  zoneId: number;
}

interface MaleficeRingSlot {
  readonly upperMat: Material;
  readonly lowerMat: Material;
  readonly upperMatrix: Matrix4;
  readonly lowerMatrix: Matrix4;
}

interface VoidShieldSlot {
  readonly shellMat: Material;
  readonly matrix: Matrix4;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

/**
 * Dota 2-inspired zero-GC fine VFX layer for Enigma Q / W / E / D:
 * - Q (Malefice): spiral cast tether, counter-rotating rune shackles with pre-pulse contraction
 *   telegraph, and implosion burst + shock ring on each stun pulse.
 * - W (Demonic Summoning): dark-matter rift conduits for initial spawn, twin double-helix split
 *   bridges for Eidolon division, and subtle living Eidolon void trail motes.
 * - E (Midnight Pulse): dual-layer terrain-conforming polar dark-matter nebula discs, outer rune
 *   boundary, 0.5s gravity pulse ripple synchronized to damage ticks, rising pillars & erosion.
 * - D (Void Shift): origin silhouette collapse, twin-spiral spatial warp ribbon, arrival refractive
 *   shockwave sphere, and exclusive hexagonal void barrier shell (`shield_eni_void`).
 */
export class VoidAbilityVfxLayer {
  private readonly textures: VoidTextureAtlas;
  private readonly shackleMesh: MeshHandle;
  private readonly shieldSphereMesh: MeshHandle;
  private readonly originGhostMesh: MeshHandle;
  private readonly shockwaveMesh: MeshHandle;

  private readonly originGhostMat: Material;
  private readonly zoneSlots: VoidZonePoolSlot[] = [];
  private readonly maleficeSlots: MaleficeRingSlot[] = [];
  private readonly shieldSlots: VoidShieldSlot[] = [];
  private readonly tethers: MaleficeTetherSlot[] = [];
  private readonly collapses: OriginCollapseSlot[] = [];
  private readonly rifts: DistortionRiftSlot[] = [];

  private readonly unitMap = new Map<number, SimUnitSnapshot>();
  private readonly identity = new Matrix4();
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);

  private lastEventTick = -1;
  private ambientAccum = 0;
  private distortionBudget = 1;
  private rngState = 0x6c8e9cf5;

  public constructor(
    renderer: ForwardRenderer,
    private readonly map: CompiledMap,
  ) {
    this.textures = createVoidTextureAtlas(renderer);

    this.shackleMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 1.0,
        radiusBottom: 1.0,
        height: 0.34,
        radialSegments: 28,
        openEnded: true,
        id: 'sw.vfx.void.shackle',
      }),
    );
    this.shieldSphereMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 1.08,
        widthSegments: 22,
        heightSegments: 16,
        id: 'sw.vfx.void.shieldSphere',
      }),
    );
    this.originGhostMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 0.42,
        radiusBottom: 0.24,
        height: 1.65,
        radialSegments: 14,
        id: 'sw.vfx.void.originGhost',
      }),
    );
    this.shockwaveMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 1.0,
        widthSegments: 22,
        heightSegments: 14,
        id: 'sw.vfx.void.riftShockwave',
      }),
    );
    this.originGhostMat = new Material({
      id: 'sw.vfx.void.mat.originGhost',
      shadingModel: 'unlit',
      baseColor: colorLin(0x7c3aed, 0.52),
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });

    for (let i = 0; i < MAX_VOID_ZONES; i++) {
      this.zoneSlots.push({
        abyssDisc: new TerrainDiscMesh(renderer, map, `sw.vfx.void.abyss.${i}`, 48, 8),
        nebulaDisc: new TerrainDiscMesh(renderer, map, `sw.vfx.void.nebula.${i}`, 48, 8),
        outerRing: new TerrainRingMesh(renderer, map, `sw.vfx.void.outer.${i}`, 72),
        pulseRing: new TerrainRingMesh(renderer, map, `sw.vfx.void.pulse.${i}`, 64),
        abyssMat: new Material({
          id: `sw.vfx.void.mat.abyss.${i}`,
          shadingModel: 'unlit',
          baseColor: { r: 1, g: 1, b: 1, a: 0.72 },
          baseColorTexture: this.textures.nebulaAbyss,
          alphaMode: 'blend',
          blendMode: 'alpha',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
        nebulaMat: new Material({
          id: `sw.vfx.void.mat.nebula.${i}`,
          shadingModel: 'unlit',
          baseColor: { r: 1.45, g: 0.9, b: 2.0, a: 0.72 },
          baseColorTexture: this.textures.nebulaDisc,
          alphaMode: 'blend',
          blendMode: 'additive',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
        outerRingMat: new Material({
          id: `sw.vfx.void.mat.outer.${i}`,
          shadingModel: 'unlit',
          baseColor: colorLin(0xa855f7, 0.78),
          baseColorTexture: this.textures.maleficeRuneRing,
          uvScale: [2, 1],
          alphaMode: 'blend',
          blendMode: 'additive',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
        pulseRingMat: new Material({
          id: `sw.vfx.void.mat.pulse.${i}`,
          shadingModel: 'unlit',
          baseColor: colorLin(0xd8b4fe, 0.65),
          baseColorTexture: this.textures.maleficeRuneRing,
          uvScale: [1, 1],
          alphaMode: 'blend',
          blendMode: 'additive',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
        lastPulseIndex: -1,
        zoneId: -1,
      });
    }

    for (let i = 0; i < MAX_MALEFICE_SLOTS; i++) {
      const makeMat = (suffix: string, hex: number, alpha: number) =>
        new Material({
          id: `sw.vfx.void.mat.malefice.${i}.${suffix}`,
          shadingModel: 'unlit',
          baseColor: colorLin(hex, alpha),
          baseColorTexture: this.textures.maleficeRuneRing,
          alphaMode: 'blend',
          blendMode: 'additive',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        });
      this.maleficeSlots.push({
        upperMat: makeMat('u', 0xc084fc, 0.88),
        lowerMat: makeMat('l', 0x6d28d9, 0.78),
        upperMatrix: new Matrix4(),
        lowerMatrix: new Matrix4(),
      });
    }

    for (let i = 0; i < MAX_VOID_SHIELDS; i++) {
      this.shieldSlots.push({
        shellMat: new Material({
          id: `sw.vfx.void.mat.shield.${i}`,
          shadingModel: 'unlit',
          baseColor: colorLin(0x9333ea, 0.68),
          baseColorTexture: this.textures.voidHexShield,
          alphaMode: 'blend',
          blendMode: 'additive',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
        matrix: new Matrix4(),
      });
    }

    for (let i = 0; i < MAX_TETHER_SLOTS; i++) {
      this.tethers.push({
        active: false,
        isSplit: false,
        isWarp: false,
        fx: 0,
        fy: 1,
        fz: 0,
        tx: 0,
        ty: 1,
        tz: 0,
        elapsed: 0,
        duration: 0.25,
      });
    }
    for (let i = 0; i < MAX_WARP_SLOTS; i++) {
      this.collapses.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        elapsed: 0,
        duration: 0.35,
        matrix: new Matrix4(),
      });
    }
    for (let i = 0; i < MAX_DISTORTION_RIFTS; i++) {
      this.rifts.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        elapsed: 0,
        duration: 0.28,
        material: new Material({
          id: `sw.vfx.void.mat.rift.${i}`,
          shadingModel: 'distortion',
          cullMode: 'back',
          distortionMode: 'shockwave',
          distortionStrength: 1.25,
          distortionSwirl: 1.2,
          distortionHorizonRadius: 0.04,
          distortionRingColor: { r: 0.65, g: 0.32, b: 1.0, a: 1 },
          distortionRingIntensity: 0.9,
          distortionChromatic: 0.05,
          distortionPhase: 0,
        }),
        matrix: new Matrix4(),
      });
    }
  }

  public setDistortionBudget(slots: number): void {
    this.distortionBudget = Math.max(0, Math.min(MAX_DISTORTION_RIFTS, slots));
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const out: RenderSubmissionItem[] = [];
    const z0 = this.zoneSlots[0];
    if (z0) {
      out.push(
        { mesh: z0.abyssDisc.mesh, material: z0.abyssMat, worldMatrix: this.identity },
        { mesh: z0.nebulaDisc.mesh, material: z0.nebulaMat, worldMatrix: this.identity },
        { mesh: z0.outerRing.mesh, material: z0.outerRingMat, worldMatrix: this.identity },
      );
    }
    const m0 = this.maleficeSlots[0];
    if (m0) {
      out.push({ mesh: this.shackleMesh, material: m0.upperMat, worldMatrix: this.identity });
    }
    const s0 = this.shieldSlots[0];
    if (s0) {
      out.push({ mesh: this.shieldSphereMesh, material: s0.shellMat, worldMatrix: this.identity });
    }
    out.push({
      mesh: this.originGhostMesh,
      material: this.originGhostMat,
      worldMatrix: this.identity,
    });
    const r0 = this.rifts[0];
    if (r0) {
      out.push({ mesh: this.shockwaveMesh, material: r0.material, worldMatrix: this.identity });
    }
    return out;
  }

  public updateAndAppend(
    outSubmissions: RenderSubmissionItem[] | undefined,
    snapshot: SimWorldSnapshot | null,
    dt: number,
    simTimeSec: number,
    nightFactor: number,
    camTargetX: number | undefined,
    particles: VfxParticleBank,
    ribbons: VfxRibbonBank,
    lights: VfxDynamicLightPool,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const cullSpan = particles.getCullHalfSpan();
    const boost = 1 + nightFactor * 0.45;
    this.ambientAccum += safeDt;
    const emitStep = this.ambientAccum >= 0.085;
    if (emitStep) this.ambientAccum -= 0.085;

    this.unitMap.clear();
    if (snapshot) {
      for (let i = 0; i < snapshot.units.length; i++) {
        const u = snapshot.units[i];
        if (u) this.unitMap.set(u.id, u);
      }
      if (snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
        this.lastEventTick = snapshot.tick;
        for (let i = 0; i < snapshot.combatEvents.length; i++) {
          const ev = snapshot.combatEvents[i];
          if (ev) this.handleEvent(ev, particles, lights, boost);
        }
      }

      this.updateMidnightPulseZones(
        outSubmissions,
        snapshot,
        simTimeSec,
        camTargetX,
        cullSpan,
        boost,
        emitStep,
        particles,
        lights,
      );
      this.updateMaleficeCurses(
        outSubmissions,
        snapshot,
        simTimeSec,
        camTargetX,
        cullSpan,
        boost,
        emitStep,
        particles,
      );
      this.updateVoidShieldsAndEidolons(
        outSubmissions,
        snapshot,
        simTimeSec,
        camTargetX,
        cullSpan,
        boost,
        emitStep,
        particles,
      );
    }

    this.stepTethers(safeDt, simTimeSec, ribbons);
    this.stepOriginCollapses(outSubmissions, safeDt);
    this.stepDistortionRifts(outSubmissions, safeDt);
  }

  private handleEvent(
    ev: CombatEvent,
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
    boost: number,
  ): void {
    if (ev.kind === 'maleficePulse') {
      if (ev.pulseIndex === 0) {
        const src = this.unitMap.get(ev.sourceId);
        if (src) {
          this.allocTether(src.x, src.y + 1.25, src.z, ev.x, ev.y + 1.0, ev.z, 0.24, false, false);
        }
      }
      particles.spawn({
        x: ev.x,
        y: ev.y + 1.05,
        z: ev.z,
        duration: 0.22,
        size0: 2.1,
        size1: 0.28,
        r: 2.0 * boost,
        g: 0.92 * boost,
        b: 3.0 * boost,
        a: 0.95,
        frame: VFX_FRAME.STAR_FLARE,
        alwaysSpawn: true,
      });
      particles.spawnBurst(
        ev.x,
        ev.y + 1.05,
        ev.z,
        8,
        1.85,
        0.62,
        2.95,
        1.35,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
      particles.spawnBurst(ev.x, ev.y + 0.95, ev.z, 5, 0.95, 0.3, 2.25, 0.95, VFX_FRAME.VOID_WISP);
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.17,
        ev.z,
        0.35,
        2.65,
        0.34,
        1.72,
        0.58,
        2.95,
        0.88,
        VFX_FRAME.ARCANE_RUNE,
      );
      lights.triggerFlash(ev.x, ev.y + 1.3, ev.z, 0.68, 0.28, 1.0, 5.2, 11, 0.24, 5);
      return;
    }

    if (ev.kind === 'summonSpawn') {
      const ox = ev.originX ?? ev.x;
      const oz = ev.originZ ?? ev.z;
      const oy = this.map.getHeightAt(ox, oz) + (ev.isSplit ? 0.85 : 1.2);
      if (Math.hypot(ev.x - ox, ev.z - oz) > 0.25) {
        this.allocTether(
          ox,
          oy,
          oz,
          ev.x,
          ev.y + 0.8,
          ev.z,
          ev.isSplit ? 0.38 : 0.42,
          ev.isSplit,
          false,
        );
      }
      if (ev.isSplit) {
        const mx = (ox + ev.x) * 0.5;
        const mz = (oz + ev.z) * 0.5;
        particles.spawn({
          x: mx,
          y: ev.y + 0.85,
          z: mz,
          duration: 0.26,
          size0: 1.55,
          size1: 0.25,
          r: 1.95 * boost,
          g: 0.85 * boost,
          b: 3.0 * boost,
          a: 0.95,
          frame: VFX_FRAME.STAR_FLARE,
          alwaysSpawn: true,
        });
        particles.spawnGroundRing(
          ox,
          this.map.getHeightAt(ox, oz) + 0.16,
          oz,
          0.25,
          1.55,
          0.28,
          1.55,
          0.55,
          2.9,
        );
      } else {
        particles.spawnBurst(
          ev.x,
          ev.y + 0.55,
          ev.z,
          4,
          0.2,
          0.08,
          0.32,
          0.9,
          VFX_FRAME.SMOKE_PUFF,
          'smoke',
        );
      }
      particles.spawnBurst(
        ev.x,
        ev.y + 0.65,
        ev.z,
        ev.isSplit ? 8 : 12,
        1.25,
        0.44,
        2.85,
        1.15,
        VFX_FRAME.VOID_WISP,
      );
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.16,
        ev.z,
        0.25,
        2.05,
        0.34,
        1.42,
        0.48,
        2.85,
        0.85,
        VFX_FRAME.ARCANE_RUNE,
      );
      lights.triggerFlash(
        ev.x,
        ev.y + 1.0,
        ev.z,
        0.52,
        0.22,
        1.0,
        ev.isSplit ? 3.2 : 4.2,
        8.5,
        0.26,
        4,
      );
      return;
    }

    if (ev.kind === 'blink' && ev.abilityId === 'eni_d_void_shift') {
      const fromY = this.map.getHeightAt(ev.fromX, ev.fromZ);
      const toY = this.map.getHeightAt(ev.toX, ev.toZ);
      this.allocCollapse(ev.fromX, fromY + 0.9, ev.fromZ);
      this.allocTether(
        ev.fromX,
        fromY + 1.1,
        ev.fromZ,
        ev.toX,
        toY + 1.1,
        ev.toZ,
        0.28,
        false,
        true,
      );
      if (this.distortionBudget > 0) this.allocRift(ev.toX, toY + 1.05, ev.toZ);

      particles.spawnGroundRing(
        ev.fromX,
        fromY + 0.16,
        ev.fromZ,
        1.75,
        0.25,
        0.3,
        1.35,
        0.5,
        2.9,
        0.85,
        VFX_FRAME.ARCANE_RUNE,
      );
      particles.spawnBurst(
        ev.fromX,
        fromY + 0.95,
        ev.fromZ,
        10,
        1.05,
        0.38,
        2.75,
        1.0,
        VFX_FRAME.VOID_WISP,
      );
      for (let k = 0; k < 8; k++) {
        const f = (k + 0.5) / 8;
        particles.spawn({
          x: ev.fromX + (ev.toX - ev.fromX) * f + (this.rand() - 0.5) * 0.4,
          y: fromY + (toY - fromY) * f + 1.05 + (this.rand() - 0.5) * 0.35,
          z: ev.fromZ + (ev.toZ - ev.fromZ) * f + (this.rand() - 0.5) * 0.4,
          vy: 0.4 + this.rand() * 0.4,
          duration: 0.28 + this.rand() * 0.18,
          size0: 0.32,
          size1: 0.06,
          r: 1.45 * boost,
          g: 0.72 * boost,
          b: 2.95 * boost,
          a: 0.88,
          frame: VFX_FRAME.STAR_FLARE,
        });
      }
      particles.spawnGroundRing(
        ev.toX,
        toY + 0.16,
        ev.toZ,
        0.4,
        2.75,
        0.34,
        1.75,
        0.7,
        3.0,
        0.92,
        VFX_FRAME.ARCANE_RUNE,
      );
      particles.spawnBurst(
        ev.toX,
        toY + 1.0,
        ev.toZ,
        9,
        1.65,
        0.72,
        2.95,
        1.25,
        VFX_FRAME.VOID_WISP,
      );
      lights.triggerFlash(ev.toX, toY + 1.2, ev.toZ, 0.62, 0.3, 1.0, 5.2, 10.5, 0.28, 5);
      return;
    }

    if (ev.kind === 'shieldBreak' && ev.shieldId === 'shield_eni_void') {
      particles.spawnBurst(
        ev.x,
        ev.y + 1.05,
        ev.z,
        16,
        1.55,
        0.58,
        2.95,
        1.45,
        VFX_FRAME.CRYSTAL_SHARD,
        'spark',
      );
      particles.spawnGroundRing(ev.x, ev.y + 0.18, ev.z, 0.5, 2.95, 0.32, 1.65, 0.58, 2.95);
      return;
    }

    if (ev.kind === 'damage' && ev.abilityId === 'eni_e_pulse' && ev.amount > 0) {
      particles.spawnBurst(ev.x, ev.y + 0.35, ev.z, 4, 1.45, 0.42, 2.8, 0.85, VFX_FRAME.VOID_WISP);
    }
  }

  private updateMidnightPulseZones(
    out: RenderSubmissionItem[] | undefined,
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    emitStep: boolean,
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
  ): void {
    let slotIdx = 0;
    for (let i = 0; i < snapshot.zones.length && slotIdx < MAX_VOID_ZONES; i++) {
      const z = snapshot.zones[i];
      if (!z || (z.visualStyle !== 'void' && z.abilityId !== 'eni_e_pulse')) continue;
      if (camTargetX !== undefined && Math.abs(z.x - camTargetX) > cullSpan + z.radius) continue;
      const slot = this.zoneSlots[slotIdx++];
      if (!slot) continue;
      if (slot.zoneId !== z.id) {
        slot.zoneId = z.id;
        slot.lastPulseIndex = -1;
      }

      const elapsed = Math.max(0, z.durationSec - z.remainingSec);
      const openEnv = clamp(elapsed / 0.28, 0, 1);
      const closeEnv = clamp(z.remainingSec / 0.35, 0, 1);
      const env = Math.min(openEnv, closeEnv);
      const rad = Math.max(0.2, z.radius * (0.3 + 0.7 * env));
      const pulseIdx = Math.floor(elapsed / 0.5);
      const tickPhase = (elapsed % 0.5) / 0.5;

      if (out) {
        slot.abyssDisc.update(z.x, z.z, rad, 0.09, simTimeSec * 0.22 + z.id * 0.4);
        slot.nebulaDisc.update(z.x, z.z, rad * 0.99, 0.125, -simTimeSec * 0.42 + z.id * 0.7);
        slot.outerRing.update(
          z.x,
          z.z,
          Math.max(0.08, rad - 0.24),
          rad + 0.14,
          0.155,
          -simTimeSec * 0.32,
        );
        const waveR = rad * (0.14 + 0.84 * tickPhase);
        slot.pulseRing.update(
          z.x,
          z.z,
          Math.max(0.05, waveR - 0.22),
          waveR + 0.1,
          0.145,
          simTimeSec * 0.65,
        );

        slot.abyssMat.baseColor.a = 0.76 * env;
        const nebEnv = (0.64 + (1 - tickPhase) * 0.22) * env;
        slot.nebulaMat.baseColor.set(1.45 * nebEnv, 0.9 * nebEnv, 2.0 * nebEnv, nebEnv);
        const outEnv = 0.82 * env;
        const outBase = colorLin(0xa855f7, outEnv);
        slot.outerRingMat.baseColor.set(
          outBase.r * outEnv,
          outBase.g * outEnv,
          outBase.b * outEnv,
          outEnv,
        );
        const plsEnv = (1 - tickPhase) * 0.78 * env;
        const plsBase = colorLin(0xd8b4fe, plsEnv);
        slot.pulseRingMat.baseColor.set(
          plsBase.r * plsEnv,
          plsBase.g * plsEnv,
          plsBase.b * plsEnv,
          plsEnv,
        );

        out.push(
          {
            mesh: slot.abyssDisc.mesh,
            material: slot.abyssMat,
            worldMatrix: this.identity,
            castShadow: false,
          },
          {
            mesh: slot.nebulaDisc.mesh,
            material: slot.nebulaMat,
            worldMatrix: this.identity,
            castShadow: false,
          },
          {
            mesh: slot.outerRing.mesh,
            material: slot.outerRingMat,
            worldMatrix: this.identity,
            castShadow: false,
          },
          {
            mesh: slot.pulseRing.mesh,
            material: slot.pulseRingMat,
            worldMatrix: this.identity,
            castShadow: false,
          },
        );
      }

      if (pulseIdx !== slot.lastPulseIndex) {
        slot.lastPulseIndex = pulseIdx;
        lights.triggerFlash(
          z.x,
          z.y + 1.4,
          z.z,
          0.48,
          0.18,
          0.95,
          3.0 * env,
          z.radius * 1.9,
          0.32,
          2,
        );
      }

      if (emitStep) {
        const ang = this.rand() * Math.PI * 2;
        const rr = Math.sqrt(this.rand()) * rad;
        const px = z.x + Math.cos(ang) * rr;
        const pz = z.z + Math.sin(ang) * rr;
        const py = this.map.getHeightAt(px, pz);
        particles.spawn({
          x: px,
          y: py + 0.25,
          z: pz,
          vy: 1.2 + this.rand() * 1.15,
          drag: 0.25,
          duration: 0.65 + this.rand() * 0.42,
          size0: 0.38,
          size1: 0.08,
          r: 1.15 * boost,
          g: 0.35 * boost,
          b: 2.55 * boost,
          a: 0.82 * env,
          rotSpeed: 1.9,
          frame: this.rand() > 0.3 ? VFX_FRAME.VOID_WISP : VFX_FRAME.BEAM_FLARE,
        });
        if (this.rand() < 0.45) {
          particles.spawn({
            channel: 'smoke',
            x: px,
            y: py + 0.3,
            z: pz,
            vx: (this.rand() - 0.5) * 0.45,
            vy: 0.45 + this.rand() * 0.45,
            vz: (this.rand() - 0.5) * 0.45,
            duration: 1.1,
            size0: 1.1,
            size1: 2.2,
            r: 0.14,
            g: 0.05,
            b: 0.22,
            a: 0.22 * env,
          });
        }
      }
    }
  }

  private updateMaleficeCurses(
    out: RenderSubmissionItem[] | undefined,
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    emitStep: boolean,
    particles: VfxParticleBank,
  ): void {
    const pulses = snapshot.periodicPulses;
    if (!pulses || pulses.length === 0) return;

    let slotIdx = 0;
    for (let i = 0; i < pulses.length && slotIdx < MAX_MALEFICE_SLOTS; i++) {
      const pp = pulses[i];
      if (!pp) continue;
      const u = this.unitMap.get(pp.targetId);
      if (!u || !u.alive || !u.visibleToActiveTeam) continue;
      if (camTargetX !== undefined && Math.abs(u.x - camTargetX) > cullSpan) continue;
      const slot = this.maleficeSlots[slotIdx++];
      if (!slot) continue;

      const imminent = pp.nextPulseInSec < 0.35 ? clamp(1 - pp.nextPulseInSec / 0.35, 0, 1) : 0;
      const baseR = (u.isHero ? 0.95 : 0.78) * (1 - imminent * 0.34);
      const lift = 1 + imminent * 0.85;
      const uEnv = (0.78 + imminent * 0.2) * lift;
      const lEnv = (0.68 + imminent * 0.22) * lift;

      if (out) {
        this.scratchQuat.fromAxisAngle(Vector3.UP, simTimeSec * (2.6 + imminent * 5.2));
        this.scratchScale.set(baseR, 1 + imminent * 0.4, baseR);
        slot.upperMatrix.compose(
          { x: u.x, y: u.y + (u.isHero ? 1.15 : 0.9), z: u.z },
          this.scratchQuat,
          this.scratchScale,
        );
        slot.upperMat.baseColor.set(0.75 * uEnv, 0.38 * uEnv, 1.0 * uEnv, 0.78 + imminent * 0.2);

        this.scratchQuat.fromAxisAngle(Vector3.UP, -simTimeSec * (2.0 + imminent * 4.5));
        this.scratchScale.set(baseR * 1.16, 0.85, baseR * 1.16);
        slot.lowerMatrix.compose(
          { x: u.x, y: u.y + 0.38, z: u.z },
          this.scratchQuat,
          this.scratchScale,
        );
        slot.lowerMat.baseColor.set(0.45 * lEnv, 0.16 * lEnv, 0.95 * lEnv, 0.68 + imminent * 0.22);

        out.push(
          {
            mesh: this.shackleMesh,
            material: slot.upperMat,
            worldMatrix: slot.upperMatrix,
            castShadow: false,
          },
          {
            mesh: this.shackleMesh,
            material: slot.lowerMat,
            worldMatrix: slot.lowerMatrix,
            castShadow: false,
          },
        );
      }

      if (emitStep) {
        const ang = this.rand() * Math.PI * 2;
        particles.spawn({
          x: u.x + Math.cos(ang) * baseR * 0.75,
          y: u.y + 0.4 + this.rand() * 0.6,
          z: u.z + Math.sin(ang) * baseR * 0.75,
          vy: 0.95 + imminent * 0.75,
          duration: 0.42,
          size0: 0.32 + imminent * 0.14,
          size1: 0.08,
          r: (1.4 + imminent * 0.8) * boost,
          g: (0.42 + imminent * 0.45) * boost,
          b: 2.85 * boost,
          a: 0.86,
          frame: VFX_FRAME.VOID_WISP,
        });
      }
    }
  }

  private updateVoidShieldsAndEidolons(
    out: RenderSubmissionItem[] | undefined,
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    emitStep: boolean,
    particles: VfxParticleBank,
  ): void {
    let shieldIdx = 0;
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam) continue;
      if (camTargetX !== undefined && Math.abs(u.x - camTargetX) > cullSpan) continue;

      if (u.shield > 0 && u.primaryShieldId === 'shield_eni_void' && shieldIdx < MAX_VOID_SHIELDS) {
        const slot = this.shieldSlots[shieldIdx++];
        if (slot && out) {
          const pulse = 1 + Math.sin(simTimeSec * 4.2 + u.id) * 0.04;
          const sc = (u.isHero ? 1.02 : 0.8) * pulse;
          this.scratchQuat.fromAxisAngle(Vector3.UP, simTimeSec * 0.9 + u.id);
          this.scratchScale.set(sc, sc * 1.08, sc);
          slot.matrix.compose(
            { x: u.x, y: u.y + 1.05, z: u.z },
            this.scratchQuat,
            this.scratchScale,
          );
          slot.shellMat.uvOffset[0] = (simTimeSec * 0.12) % 1;
          out.push({
            mesh: this.shieldSphereMesh,
            material: slot.shellMat,
            worldMatrix: slot.matrix,
            castShadow: false,
          });
        }
        for (let k = 0; k < 2; k++) {
          const ang = simTimeSec * 2.8 + k * Math.PI + u.id;
          particles.pushFrameAdditive(
            u.x + Math.cos(ang) * 1.08,
            u.y + 1.1 + Math.sin(simTimeSec * 3.5 + k) * 0.25,
            u.z + Math.sin(ang) * 1.08,
            0.34,
            1.75 * boost,
            0.78 * boost,
            2.95 * boost,
            0.85,
            simTimeSec * 2.0,
            VFX_FRAME.STAR_FLARE,
          );
        }
      }

      if (emitStep && u.isSummon && u.archetypeId === 'summon_eidolon' && this.rand() < 0.55) {
        particles.spawn({
          x: u.x + (this.rand() - 0.5) * 0.42,
          y: u.y + 0.45,
          z: u.z + (this.rand() - 0.5) * 0.42,
          vy: 0.35 + this.rand() * 0.35,
          duration: 0.44,
          size0: 0.24,
          size1: 0.05,
          r: 1.15 * boost,
          g: 0.42 * boost,
          b: 2.65 * boost,
          a: 0.72,
          frame: VFX_FRAME.VOID_WISP,
        });
      }
    }
  }

  private stepTethers(dt: number, simTimeSec: number, ribbons: VfxRibbonBank): void {
    for (let i = 0; i < this.tethers.length; i++) {
      const th = this.tethers[i];
      if (!th || !th.active) continue;
      th.elapsed += dt;
      if (th.elapsed >= th.duration) {
        th.active = false;
        continue;
      }
      const t = th.elapsed / th.duration;
      const fade = (1 - t) * (1 - t);
      if (th.isWarp) {
        ribbons.emitSpiralHelix(
          th.fx,
          th.fy,
          th.fz,
          th.tx,
          th.ty,
          th.tz,
          0.46,
          2.4,
          simTimeSec * 12 + i,
          0.11 * fade,
          1.45,
          0.58,
          2.95,
          fade * 0.92,
          12,
        );
        ribbons.emitSpiralHelix(
          th.fx,
          th.fy,
          th.fz,
          th.tx,
          th.ty,
          th.tz,
          0.36,
          -2.4,
          simTimeSec * 10 + i,
          0.08 * fade,
          0.85,
          1.55,
          2.95,
          fade * 0.8,
          12,
        );
      } else if (th.isSplit) {
        ribbons.emitSpiralHelix(
          th.fx,
          th.fy,
          th.fz,
          th.tx,
          th.ty,
          th.tz,
          0.34,
          2.0,
          simTimeSec * 11 + i,
          0.08 * fade,
          1.65,
          0.62,
          2.95,
          fade * 0.9,
          10,
        );
        ribbons.emitSpiralHelix(
          th.fx,
          th.fy,
          th.fz,
          th.tx,
          th.ty,
          th.tz,
          0.34,
          -2.0,
          -simTimeSec * 11 + i,
          0.08 * fade,
          0.95,
          0.32,
          2.65,
          fade * 0.82,
          10,
        );
      } else {
        ribbons.emitBeam(
          th.fx,
          th.fy,
          th.fz,
          th.tx,
          th.ty,
          th.tz,
          0.14 * fade,
          0.08 * fade,
          1.45,
          0.5,
          2.85,
          fade * 0.92,
        );
        ribbons.emitSpiralHelix(
          th.fx,
          th.fy,
          th.fz,
          th.tx,
          th.ty,
          th.tz,
          0.28,
          2.5,
          simTimeSec * 10 + i,
          0.065 * fade,
          1.95,
          0.85,
          3.0,
          fade * 0.8,
          10,
        );
      }
    }
  }

  private stepOriginCollapses(out: RenderSubmissionItem[] | undefined, dt: number): void {
    for (let i = 0; i < this.collapses.length; i++) {
      const c = this.collapses[i];
      if (!c || !c.active) continue;
      c.elapsed += dt;
      if (c.elapsed >= c.duration) {
        c.active = false;
        continue;
      }
      if (!out) continue;
      const t = c.elapsed / c.duration;
      const sXZ = Math.max(0.08, 1 - t * 0.88);
      const sY = 1 + t * 0.35;
      this.scratchQuat.fromAxisAngle(Vector3.UP, t * 5.0);
      this.scratchScale.set(sXZ, sY, sXZ);
      c.matrix.compose({ x: c.x, y: c.y, z: c.z }, this.scratchQuat, this.scratchScale);
      const gEnv = (1 - t) * 0.62;
      const gBase = colorLin(0x7c3aed, gEnv);
      this.originGhostMat.baseColor.set(gBase.r * gEnv, gBase.g * gEnv, gBase.b * gEnv, gEnv);
      out.push({
        mesh: this.originGhostMesh,
        material: this.originGhostMat,
        worldMatrix: c.matrix,
        castShadow: false,
      });
    }
  }

  private stepDistortionRifts(out: RenderSubmissionItem[] | undefined, dt: number): void {
    for (let i = 0; i < this.rifts.length; i++) {
      const r = this.rifts[i];
      if (!r || !r.active) continue;
      r.elapsed += dt;
      if (r.elapsed >= r.duration) {
        r.active = false;
        continue;
      }
      if (!out) continue;
      const t = r.elapsed / r.duration;
      const ease = 1 - (1 - t) * (1 - t);
      const sc = 0.55 + ease * 2.4;
      this.scratchQuat.identity();
      this.scratchScale.set(sc, sc, sc);
      r.matrix.compose({ x: r.x, y: r.y, z: r.z }, this.scratchQuat, this.scratchScale);
      r.material.distortionStrength = 1.25 * (1 - t);
      r.material.distortionRingIntensity = 0.9 * (1 - t);
      r.material.distortionPhase = t * 3.0;
      out.push({
        mesh: this.shockwaveMesh,
        material: r.material,
        worldMatrix: r.matrix,
        castShadow: false,
      });
    }
  }

  private allocTether(
    fx: number,
    fy: number,
    fz: number,
    tx: number,
    ty: number,
    tz: number,
    duration: number,
    isSplit: boolean,
    isWarp: boolean,
  ): void {
    for (let i = 0; i < this.tethers.length; i++) {
      const th = this.tethers[i];
      if (!th || th.active) continue;
      th.active = true;
      th.fx = fx;
      th.fy = fy;
      th.fz = fz;
      th.tx = tx;
      th.ty = ty;
      th.tz = tz;
      th.elapsed = 0;
      th.duration = duration;
      th.isSplit = isSplit;
      th.isWarp = isWarp;
      return;
    }
  }

  private allocCollapse(x: number, y: number, z: number): void {
    for (let i = 0; i < this.collapses.length; i++) {
      const c = this.collapses[i];
      if (!c || c.active) continue;
      c.active = true;
      c.x = x;
      c.y = y;
      c.z = z;
      c.elapsed = 0;
      c.duration = 0.35;
      return;
    }
  }

  private allocRift(x: number, y: number, z: number): void {
    for (let i = 0; i < this.rifts.length; i++) {
      const r = this.rifts[i];
      if (!r || r.active) continue;
      r.active = true;
      r.x = x;
      r.y = y;
      r.z = z;
      r.elapsed = 0;
      r.duration = 0.28;
      return;
    }
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0xffffffff;
  }
}
