import { createSphereGeometry } from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { SimWorldSnapshot } from '../../sim/sim-types';
import type { StructureCoreAnchor } from '../stage2-structures';
import { VFX_FRAME, buildBackdoorShieldMesh, buildCollapseDebrisMesh } from './vfx-atlas';
import { resolveProjectileVfxSpec } from './vfx-catalog';
import type { VfxDynamicLightPool } from './vfx-dynamic-lights';
import type { VfxParticleBank } from './vfx-particle-bank';
import type { VfxRibbonBank } from './vfx-ribbon-bank';

interface BackdoorShieldSlot {
  active: boolean;
  structureId: string;
  elapsed: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  team: 'blue' | 'red';
  readonly material: Material;
  readonly matrix: Matrix4;
}

interface ShockwaveSlot {
  active: boolean;
  elapsed: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  maxScale: number;
  readonly material: Material;
  readonly matrix: Matrix4;
}

interface DebrisChunkSlot {
  active: boolean;
  elapsed: number;
  ttl: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spinAngle: number;
  spinSpeed: number;
  scale: number;
  team: 'blue' | 'red';
  readonly spinAxis: Vector3;
  readonly matrix: Matrix4;
}

interface ProjectileTrailSlot {
  id: number;
  lastSeenSec: number;
  team: 'blue' | 'red';
  damageType: 'physical' | 'magical' | 'true';
  isAuto: boolean;
  kind: 'skillshot' | 'unit-auto' | 'tower-shot' | 'structure-bolt' | 'siege-shell';
  abilityId: string;
  sourceHeroId: string | null;
  sourceArchetypeId: string | null;
  head: number;
  count: number;
  readonly xs: Float32Array;
  readonly ys: Float32Array;
  readonly zs: Float32Array;
}

const MAX_SHIELD_SLOTS = 4;
const MAX_SHOCKWAVE_SLOTS = 2;
const MAX_DEBRIS_SLOTS = 24;
const MAX_TRAIL_SLOTS = 64;
const MAX_TRAIL_POINTS = 18;

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function createHexShieldTexture(renderer: ForwardRenderer, id: string, size = 128): TextureHandle {
  const data = new Uint8Array(size * size * 4);
  const scaleX = 6.0;
  const scaleY = 4.0;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      // Staggered honeycomb hexagonal distance to nearest cell rim.
      const sx = u * scaleX;
      const sy = v * scaleY;
      const row = Math.floor(sy);
      const lx = (sx + (row % 2) * 0.5) % 1;
      const ly = sy % 1;
      const dx = Math.abs(lx - 0.5) * 2;
      const dy = Math.abs(ly - 0.5) * 2;
      const hexDist = Math.max(dx * 0.866 + dy * 0.5, dy);
      const cellRim = Math.exp(-Math.pow((hexDist - 0.89) * 22, 2));
      const innerRim = Math.exp(-Math.pow((hexDist - 0.72) * 18, 2)) * 0.16;
      const edgeFade = Math.pow(
        Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) *
          Math.sin(Math.min(1, Math.max(0, v)) * Math.PI),
        0.65,
      );
      const fill = 0.04 * edgeFade;
      const a = Math.min(1, (cellRim * 0.95 + innerRim + fill) * edgeFade);
      const rgb = Math.round(Math.pow(a, 1 / 2.2) * 255);
      const o = (y * size + x) * 4;
      data[o] = rgb;
      data[o + 1] = rgb;
      data[o + 2] = rgb;
      data[o + 3] = Math.round(a * 255);
    }
  }
  return renderer.uploadTexture({
    id,
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear',
    magFilter: 'linear',
    generateMipmaps: false,
    data,
  });
}

/**
 * P1 Structure Combat & Destruction VFX controller:
 * - Radiant arcane helix beam + crystal pre-fire convergence vs Dire 21 Hz fractal lightning arc
 * - Tower muzzle bursts, dynamic flashes & dual-layer comet/smoke/fire projectile trails
 * - Curved hexagonal backdoor deflection shields on `backdoorActive` hits
 * - Low-HP (`< 42%`) battle-damage rising smoke & sparks
 * - Multi-stage building collapse (core flare + shockwave distortion + bouncing stone debris)
 */
export class StructureCombatVfxLayer {
  private readonly shieldMesh: MeshHandle;
  private readonly shockwaveMesh: MeshHandle;
  private readonly debrisMesh: MeshHandle;
  private readonly debrisBlueMat: Material;
  private readonly debrisRedMat: Material;

  private readonly shields: BackdoorShieldSlot[] = [];
  private readonly shockwaves: ShockwaveSlot[] = [];
  private readonly debris: DebrisChunkSlot[] = [];
  private readonly trails: ProjectileTrailSlot[] = [];
  private readonly unitPos = new Map<
    number,
    {
      x: number;
      y: number;
      z: number;
      isHero: boolean;
      isPlayer: boolean;
      heroId: string | null;
      archetypeId: string;
    }
  >();

  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly scratchAxis = new Vector3(1, 0, 0);
  private readonly identity = new Matrix4();

  private trailCap = 14;
  private distortionSlots = 1;
  private damageAccum = 0;
  private lastEventTick = -1;
  private rngState = 0x3b8f219d;

  public constructor(
    renderer: ForwardRenderer,
    private readonly map?: CompiledMap,
  ) {
    this.shieldMesh = renderer.uploadMesh(buildBackdoorShieldMesh('sw.vfx.backdoorShield'));
    this.shockwaveMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 1.0,
        widthSegments: 24,
        heightSegments: 16,
        id: 'sw.vfx.shockwaveSphere',
      }),
    );
    this.debrisMesh = renderer.uploadMesh(buildCollapseDebrisMesh('sw.vfx.collapseDebris'));

    const hexTex = createHexShieldTexture(renderer, 'sw.vfx.backdoorHexTex', 128);
    this.debrisBlueMat = new Material({
      id: 'sw.vfx.mat.debrisBlue',
      shadingModel: 'pbr',
      baseColor: colorLin(0xc8c2b4),
      roughness: 0.86,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });
    this.debrisRedMat = new Material({
      id: 'sw.vfx.mat.debrisRed',
      shadingModel: 'pbr',
      baseColor: colorLin(0x525662),
      roughness: 0.84,
      metallic: 0.1,
      castShadow: false,
      receiveShadow: true,
    });

    for (let i = 0; i < MAX_SHIELD_SLOTS; i++) {
      const material = new Material({
        id: `sw.vfx.mat.shield.${i}`,
        shadingModel: 'unlit',
        baseColor: { r: 1, g: 1, b: 1, a: 1 },
        baseColorTexture: hexTex,
        alphaMode: 'blend',
        blendMode: 'additive',
        depthWrite: false,
        doubleSided: true,
        castShadow: false,
        receiveShadow: false,
      });
      this.shields.push({
        active: false,
        structureId: '',
        elapsed: 0,
        duration: 0.38,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        team: 'blue',
        material,
        matrix: new Matrix4(),
      });
    }
    for (let i = 0; i < MAX_SHOCKWAVE_SLOTS; i++) {
      const material = new Material({
        id: `sw.vfx.mat.shockwave.${i}`,
        shadingModel: 'distortion',
        cullMode: 'back',
        distortionMode: 'shockwave',
        distortionStrength: 1.4,
        distortionSwirl: 0,
        distortionHorizonRadius: 0.02,
        distortionRingColor: { r: 1.0, g: 0.65, b: 0.28, a: 1 },
        distortionRingIntensity: 0.85,
        distortionChromatic: 0.04,
        distortionPhase: 0,
      });
      this.shockwaves.push({
        active: false,
        elapsed: 0,
        duration: 0.56,
        x: 0,
        y: 0,
        z: 0,
        maxScale: 7.5,
        material,
        matrix: new Matrix4(),
      });
    }
    for (let i = 0; i < MAX_DEBRIS_SLOTS; i++) {
      this.debris.push({
        active: false,
        elapsed: 0,
        ttl: 1.6,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        spinAngle: 0,
        spinSpeed: 4,
        scale: 1,
        team: 'blue',
        spinAxis: new Vector3(1, 0.5, 0.2).normalize(),
        matrix: new Matrix4(),
      });
    }
    for (let i = 0; i < MAX_TRAIL_SLOTS; i++) {
      this.trails.push({
        id: -1,
        lastSeenSec: -10,
        team: 'blue',
        damageType: 'physical',
        isAuto: true,
        kind: 'unit-auto',
        abilityId: '',
        sourceHeroId: null,
        sourceArchetypeId: null,
        head: 0,
        count: 0,
        xs: new Float32Array(MAX_TRAIL_POINTS),
        ys: new Float32Array(MAX_TRAIL_POINTS),
        zs: new Float32Array(MAX_TRAIL_POINTS),
      });
    }
  }

  public setQuality(trailPoints: number, distortionSlots: number): void {
    this.trailCap = Math.max(4, Math.min(MAX_TRAIL_POINTS, Math.floor(trailPoints)));
    this.distortionSlots = Math.max(0, Math.min(MAX_SHOCKWAVE_SLOTS, Math.floor(distortionSlots)));
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const firstShield = this.shields[0];
    const items: RenderSubmissionItem[] = [
      ...(firstShield
        ? [{ mesh: this.shieldMesh, material: firstShield.material, worldMatrix: this.identity }]
        : []),
      { mesh: this.debrisMesh, material: this.debrisBlueMat, worldMatrix: this.identity },
    ];
    const sw = this.shockwaves[0];
    if (sw) {
      items.push({ mesh: this.shockwaveMesh, material: sw.material, worldMatrix: this.identity });
    }
    return items;
  }

  public updateAndAppend(
    outSubmissions: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot | null,
    dt: number,
    simTimeSec: number,
    nightFactor: number,
    coreAnchors: readonly StructureCoreAnchor[],
    camTargetX: number | undefined,
    particles: VfxParticleBank,
    ribbons: VfxRibbonBank,
    lights: VfxDynamicLightPool,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const cullSpan = particles.getCullHalfSpan();
    const boost = 1 + nightFactor * 0.65;

    if (snapshot) {
      this.unitPos.clear();
      for (let i = 0; i < snapshot.units.length; i++) {
        const u = snapshot.units[i];
        if (u && u.alive && u.visibleToActiveTeam) {
          this.unitPos.set(u.id, {
            x: u.x,
            y: u.y,
            z: u.z,
            isHero: u.isHero,
            isPlayer: u.isPlayer,
            heroId: u.heroId,
            archetypeId: u.archetypeId,
          });
        }
      }

      // 1. Handle combat events once per tick (towerFire, backdoor shields, destruction)
      if (snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
        this.lastEventTick = snapshot.tick;
        for (let i = 0; i < snapshot.combatEvents.length; i++) {
          const ev = snapshot.combatEvents[i];
          if (!ev) continue;
          if (ev.kind === 'towerFire') {
            this.handleTowerFire(ev, particles, lights);
          } else if (ev.kind === 'structureHit') {
            this.handleStructureHit(ev, snapshot, particles);
          } else if (ev.kind === 'structureDestroyed') {
            this.handleStructureDestroyed(ev, particles, lights);
          }
        }
      }

      // 2. Aggro beams, pre-fire crystal convergence, and low-HP battle damage smoke/sparks
      this.damageAccum += safeDt;
      const emitDamageFx = this.damageAccum >= 0.14;
      if (emitDamageFx) this.damageAccum -= 0.14;

      for (let i = 0; i < snapshot.structures.length; i++) {
        const st = snapshot.structures[i];
        const anchor = coreAnchors[i];
        if (!st || !anchor || !st.alive) continue;
        if (camTargetX !== undefined && Math.abs(anchor.x - camTargetX) > cullSpan) continue;

        const isBlue = anchor.team === 'blue';
        const charge = st.attackChargeProgress ?? 0;

        // Low-HP battle damage plumes (< 42% HP)
        if (emitDamageFx && st.maxHp > 0 && st.hp / st.maxHp < 0.42) {
          const baseY = this.map ? this.map.getHeightAt(st.def.x, st.def.z) : anchor.y - 4.5;
          particles.spawn({
            channel: 'smoke',
            x: st.def.x + (this.rand() - 0.5) * st.def.radius * 0.9,
            y: baseY + st.def.height * (0.42 + this.rand() * 0.35),
            z: st.def.z + (this.rand() - 0.5) * st.def.radius * 0.9,
            vx: (this.rand() - 0.5) * 0.45,
            vy: 1.25 + this.rand() * 0.75,
            vz: (this.rand() - 0.5) * 0.45,
            drag: 0.3,
            gravity: -0.2,
            duration: 1.45 + this.rand() * 0.6,
            size0: 0.75,
            size1: 2.35,
            r: 0.18,
            g: 0.16,
            b: 0.17,
            a: 0.42,
            rot: this.rand() * 6.28,
            rotSpeed: (this.rand() - 0.5) * 0.8,
          });
          if (this.rand() < 0.55) {
            particles.spawn({
              channel: 'spark',
              x: anchor.x + (this.rand() - 0.5) * 1.1,
              y: anchor.y - 0.4,
              z: anchor.z + (this.rand() - 0.5) * 1.1,
              vx: (this.rand() - 0.5) * 3.8,
              vy: 1.8 + this.rand() * 2.8,
              vz: (this.rand() - 0.5) * 3.8,
              drag: 1.4,
              gravity: 9.2,
              duration: 0.32 + this.rand() * 0.2,
              size0: 0.22,
              size1: 0.04,
              r: isBlue ? 0.55 : 2.8,
              g: isBlue ? 1.95 : 1.05,
              b: isBlue ? 2.6 : 0.22,
              a: 0.95,
            });
          }
        }

        if (st.targetUnitId === null) continue;
        const tgt = this.unitPos.get(st.targetUnitId);
        if (!tgt) continue;
        const tx = tgt.x;
        const ty = tgt.y + 1.05;
        const tz = tgt.z;

        // Restrained aggro sightline: communicates lock without continuous lightning/beam clutter.
        const sightW = tgt.isPlayer ? 0.038 : tgt.isHero ? 0.032 : 0.024;
        const sightAlpha =
          (tgt.isPlayer ? 0.34 : tgt.isHero ? 0.26 : 0.16) * (0.9 + nightFactor * 0.2);
        const dashes = tgt.isHero ? 7 : 6;
        const sr = isBlue ? 0.32 * boost : 1.45 * boost;
        const sg = isBlue ? 1.05 * boost : 0.38 * boost;
        const sb = isBlue ? 1.42 * boost : 0.14 * boost;
        ribbons.emitSubtleSightline(
          anchor.x,
          anchor.y,
          anchor.z,
          tx,
          ty,
          tz,
          sightW,
          dashes,
          simTimeSec * 0.55 + i * 0.17,
          sr,
          sg,
          sb,
          sightAlpha,
        );

        // Subtle pulsing lock ring on target feet (strongest on player hero, faint on minions).
        const pulse = 1 + Math.sin(simTimeSec * 5.2 + i) * 0.04;
        particles.pushFrameGround(
          tx,
          tgt.y + 0.09,
          tz,
          (tgt.isHero ? 1.55 : 1.05) * pulse,
          sr,
          sg,
          sb,
          tgt.isPlayer ? 0.36 : tgt.isHero ? 0.24 : 0.14,
          simTimeSec * 0.8,
          VFX_FRAME.SHOCK_RING,
        );

        // Discrete pre-fire crystal convergence (~0.35s before each tower-shot launches)
        if (charge >= 0.68) {
          const ramp = (charge - 0.68) / 0.32;
          particles.pushFrameAdditive(
            anchor.x,
            anchor.y,
            anchor.z,
            0.42 + ramp * 0.56,
            isBlue ? 0.42 * boost : 1.85 * boost,
            isBlue ? 1.45 * boost : 0.54 * boost,
            isBlue ? 1.95 * boost : 0.18 * boost,
            0.45 + ramp * 0.42,
            simTimeSec * 3.0 + i,
            VFX_FRAME.STAR_FLARE,
          );
          if (this.rand() < 0.45) {
            const ang = this.rand() * Math.PI * 2;
            const r = 1.25;
            const ox = anchor.x + Math.cos(ang) * r;
            const oz = anchor.z + Math.sin(ang) * r;
            const oy = anchor.y + (this.rand() - 0.5) * 0.9;
            particles.spawn({
              channel: 'additive',
              x: ox,
              y: oy,
              z: oz,
              vx: (anchor.x - ox) * 5.4,
              vy: (anchor.y - oy) * 5.4,
              vz: (anchor.z - oz) * 5.4,
              duration: 0.18,
              size0: 0.24,
              size1: 0.06,
              r: isBlue ? 0.55 : 2.1,
              g: isBlue ? 1.75 : 0.68,
              b: isBlue ? 2.2 : 0.22,
              a: 0.82,
              frame: VFX_FRAME.CRYSTAL_SHARD,
            });
          }
        }
      }

      // 3. Active projectile coronas, comet trails & Dire fire/smoke wakes
      for (let i = 0; i < snapshot.projectiles.length; i++) {
        const pr = snapshot.projectiles[i];
        if (!pr) continue;
        if (camTargetX !== undefined && Math.abs(pr.x - camTargetX) > cullSpan) continue;
        const srcMeta = this.unitPos.get(pr.sourceId);
        const spec = resolveProjectileVfxSpec(
          pr.kind,
          pr.team,
          pr.damageType,
          pr.isAutoAttack,
          pr.abilityId,
          srcMeta?.heroId ?? null,
          srcMeta?.archetypeId ?? null,
        );

        particles.pushFrameAdditive(
          pr.x,
          pr.y,
          pr.z,
          pr.isAutoAttack && pr.kind !== 'siege-shell'
            ? spec.coronaSize
            : Math.max(spec.coronaSize, pr.radius * 2.5),
          spec.coreColor.r,
          spec.coreColor.g,
          spec.coreColor.b,
          0.9,
          simTimeSec * 4 + pr.id,
          spec.coronaFrame ??
            (pr.kind === 'tower-shot' && pr.team === 'blue'
              ? VFX_FRAME.CRYSTAL_SHARD
              : VFX_FRAME.STAR_FLARE),
        );

        if (spec.fireTrail && this.rand() < 0.72) {
          particles.spawn({
            channel: 'fire',
            x: pr.x + (this.rand() - 0.5) * 0.16,
            y: pr.y + (this.rand() - 0.5) * 0.16,
            z: pr.z + (this.rand() - 0.5) * 0.16,
            vy: 0.45 + this.rand() * 0.55,
            duration: 0.24 + this.rand() * 0.12,
            size0: pr.kind === 'siege-shell' ? 0.55 : 0.65,
            size1: 0.12,
            r: spec.coreColor.r,
            g: spec.coreColor.g,
            b: spec.coreColor.b,
            a: 0.85,
            rot: this.rand() * 6.28,
          });
        }
        if (spec.smokeTrail && this.rand() < 0.5) {
          particles.spawn({
            channel: 'smoke',
            x: pr.x + (this.rand() - 0.5) * 0.18,
            y: pr.y + (this.rand() - 0.5) * 0.12,
            z: pr.z + (this.rand() - 0.5) * 0.18,
            vy: 0.55 + this.rand() * 0.45,
            duration: 0.48 + this.rand() * 0.22,
            size0: pr.kind === 'siege-shell' ? 0.45 : 0.52,
            size1: 1.25,
            r: 0.22,
            g: 0.18,
            b: 0.18,
            a: 0.36,
            rot: this.rand() * 6.28,
            rotSpeed: (this.rand() - 0.5) * 1.4,
          });
        }
        if (pr.kind === 'tower-shot' && pr.team === 'blue' && this.rand() < 0.55) {
          particles.spawn({
            channel: 'additive',
            x: pr.x + (this.rand() - 0.5) * 0.32,
            y: pr.y + (this.rand() - 0.5) * 0.32,
            z: pr.z + (this.rand() - 0.5) * 0.32,
            vx: (this.rand() - 0.5) * 1.2,
            vy: (this.rand() - 0.5) * 1.2,
            vz: (this.rand() - 0.5) * 1.2,
            duration: 0.26,
            size0: 0.26,
            size1: 0.04,
            r: 0.72,
            g: 2.25,
            b: 2.75,
            a: 0.85,
            frame: VFX_FRAME.CRYSTAL_SHARD,
          });
        } else if (
          pr.kind !== 'tower-shot' &&
          pr.kind !== 'siege-shell' &&
          spec.trailParticleKind &&
          spec.trailParticleKind !== 'none' &&
          this.rand() < (pr.isAutoAttack ? 0.35 : 0.6)
        ) {
          const pk = spec.trailParticleKind;
          particles.spawn({
            channel: pk === 'bleed' || pk === 'ember' ? 'spark' : 'additive',
            x: pr.x + (this.rand() - 0.5) * 0.22,
            y: pr.y + (this.rand() - 0.5) * 0.18,
            z: pr.z + (this.rand() - 0.5) * 0.22,
            vx: (this.rand() - 0.5) * 0.9,
            vy: pk === 'dust' ? 0.55 : pk === 'feather' ? 0.45 : (this.rand() - 0.5) * 0.6,
            vz: (this.rand() - 0.5) * 0.9,
            duration: 0.22 + this.rand() * 0.1,
            size0: pk === 'dust' ? 0.36 : 0.24,
            size1: 0.05,
            r: pk === 'dust' ? 0.76 : spec.coreColor.r,
            g: pk === 'dust' ? 0.7 : spec.coreColor.g,
            b: pk === 'dust' ? 0.6 : spec.coreColor.b,
            a: pk === 'dust' ? 0.45 : 0.78,
            frame:
              pk === 'crystal'
                ? VFX_FRAME.CRYSTAL_SHARD
                : pk === 'void'
                  ? VFX_FRAME.VOID_WISP
                  : pk === 'feather'
                    ? VFX_FRAME.HEAL_FEATHER
                    : pk === 'dust'
                      ? VFX_FRAME.DUST_PUFF
                      : pk === 'frost'
                        ? VFX_FRAME.FROST_STAR
                        : VFX_FRAME.SPARK_DROP,
          });
        }

        const slot = this.touchTrail(
          pr.id,
          simTimeSec,
          pr.team,
          pr.damageType,
          pr.isAutoAttack,
          pr.kind,
          pr.abilityId,
          srcMeta?.heroId ?? null,
          srcMeta?.archetypeId ?? null,
        );
        if (slot) {
          const prevIdx = (slot.head - 1 + MAX_TRAIL_POINTS) % MAX_TRAIL_POINTS;
          const dist =
            slot.count === 0
              ? 1
              : Math.hypot(
                  pr.x - (slot.xs[prevIdx] ?? pr.x),
                  pr.y - (slot.ys[prevIdx] ?? pr.y),
                  pr.z - (slot.zs[prevIdx] ?? pr.z),
                );
          if (dist > 0.12) {
            slot.xs[slot.head] = pr.x;
            slot.ys[slot.head] = pr.y;
            slot.zs[slot.head] = pr.z;
            slot.head = (slot.head + 1) % MAX_TRAIL_POINTS;
            slot.count = Math.min(this.trailCap, slot.count + 1);
          }
        }
      }

      for (let i = 0; i < MAX_TRAIL_SLOTS; i++) {
        const tr = this.trails[i];
        if (!tr || tr.count < 2) continue;
        if (simTimeSec - tr.lastSeenSec > 0.18) {
          tr.id = -1;
          tr.count = 0;
          continue;
        }
        const spec = resolveProjectileVfxSpec(
          tr.kind,
          tr.team,
          tr.damageType,
          tr.isAuto,
          tr.abilityId,
          tr.sourceHeroId,
          tr.sourceArchetypeId,
        );
        ribbons.emitPolylineTrail(
          tr.xs,
          tr.ys,
          tr.zs,
          tr.head,
          tr.count,
          MAX_TRAIL_POINTS,
          spec.trailHalfWidth,
          spec.trailColor.r,
          spec.trailColor.g,
          spec.trailColor.b,
          0.86,
        );
      }
    }

    // 4. Advance pooled backdoor deflection shields
    for (let i = 0; i < this.shields.length; i++) {
      const sh = this.shields[i];
      if (!sh || !sh.active) continue;
      sh.elapsed += safeDt;
      if (sh.elapsed >= sh.duration) {
        sh.active = false;
        continue;
      }
      const t = sh.elapsed / sh.duration;
      const sc = 0.9 + t * 0.34;
      const fade = (1 - t) * (1 - t);
      if (sh.team === 'blue') {
        sh.material.baseColor.r = 0.28 * fade;
        sh.material.baseColor.g = 1.15 * fade;
        sh.material.baseColor.b = 1.85 * fade;
      } else {
        sh.material.baseColor.r = 1.85 * fade;
        sh.material.baseColor.g = 0.56 * fade;
        sh.material.baseColor.b = 0.12 * fade;
      }
      sh.material.baseColor.a = fade;
      this.scratchQuat.fromAxisAngle(Vector3.UP, sh.yaw);
      this.scratchScale.set(sc, sc * 0.96, sc);
      sh.matrix.compose({ x: sh.x, y: sh.y, z: sh.z }, this.scratchQuat, this.scratchScale);
      outSubmissions.push({
        mesh: this.shieldMesh,
        material: sh.material,
        worldMatrix: sh.matrix,
        castShadow: false,
      });
    }

    // 5. Advance pooled refractive shockwave spheres (gated by quality budget)
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw || !sw.active) continue;
      sw.elapsed += safeDt;
      if (sw.elapsed >= sw.duration || i >= this.distortionSlots) {
        sw.active = false;
        continue;
      }
      const t = sw.elapsed / sw.duration;
      const easeOut = 1 - (1 - t) * (1 - t);
      const scale = 0.8 + easeOut * sw.maxScale;
      const fade = Math.max(0, 1 - t * t);
      sw.material.distortionPhase = t;
      sw.material.distortionStrength = 0.68 * fade;
      sw.material.distortionRingIntensity = 0.72 * fade;
      this.scratchQuat.identity();
      this.scratchScale.set(scale, scale, scale);
      sw.matrix.compose({ x: sw.x, y: sw.y, z: sw.z }, this.scratchQuat, this.scratchScale);
      outSubmissions.push({
        mesh: this.shockwaveMesh,
        material: sw.material,
        worldMatrix: sw.matrix,
        castShadow: false,
      });
    }

    // 6. Advance pooled bouncing destruction stone debris
    for (let i = 0; i < this.debris.length; i++) {
      const ch = this.debris[i];
      if (!ch || !ch.active) continue;
      ch.elapsed += safeDt;
      if (ch.elapsed >= ch.ttl) {
        ch.active = false;
        continue;
      }
      ch.vy -= 18.5 * safeDt;
      ch.x += ch.vx * safeDt;
      ch.y += ch.vy * safeDt;
      ch.z += ch.vz * safeDt;
      ch.spinAngle += ch.spinSpeed * safeDt;
      const floorY = (this.map ? this.map.getHeightAt(ch.x, ch.z) : 0) + 0.16 * ch.scale;
      if (ch.y < floorY) {
        ch.y = floorY;
        ch.vy = Math.abs(ch.vy) * 0.34;
        ch.vx *= 0.62;
        ch.vz *= 0.62;
        ch.spinSpeed *= 0.65;
      }
      const shrink = ch.elapsed > ch.ttl - 0.35 ? Math.max(0.05, (ch.ttl - ch.elapsed) / 0.35) : 1;
      const s = ch.scale * shrink;
      this.scratchAxis.copy(ch.spinAxis);
      this.scratchQuat.fromAxisAngle(this.scratchAxis, ch.spinAngle);
      this.scratchScale.set(s, s, s);
      ch.matrix.compose({ x: ch.x, y: ch.y, z: ch.z }, this.scratchQuat, this.scratchScale);
      outSubmissions.push({
        mesh: this.debrisMesh,
        material: ch.team === 'blue' ? this.debrisBlueMat : this.debrisRedMat,
        worldMatrix: ch.matrix,
        castShadow: false,
      });
    }
  }

  private handleTowerFire(
    ev: {
      readonly team: 'blue' | 'red';
      readonly heatStacks: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    },
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
  ): void {
    const isBlue = ev.team === 'blue';
    const spec = resolveProjectileVfxSpec('tower-shot', ev.team, 'physical', false);
    const heatBoost = 1 + ev.heatStacks * 0.18;
    particles.spawn({
      channel: 'additive',
      x: ev.x,
      y: ev.y,
      z: ev.z,
      duration: 0.22,
      size0: 1.55 * heatBoost,
      size1: 0.3,
      r: spec.coreColor.r,
      g: spec.coreColor.g,
      b: spec.coreColor.b,
      a: 0.96,
      rot: this.rand() * 3.14,
      rotSpeed: 4,
      frame: VFX_FRAME.STAR_FLARE,
      alwaysSpawn: true,
    });
    particles.spawnBurst(
      ev.x,
      ev.y,
      ev.z,
      isBlue ? 8 : 10,
      spec.coreColor.r,
      spec.coreColor.g,
      spec.coreColor.b,
      1.15,
      isBlue ? VFX_FRAME.CRYSTAL_SHARD : VFX_FRAME.FLAME_TONGUE,
      isBlue ? 'additive' : 'spark',
    );
    lights.triggerFlash(
      ev.x,
      ev.y,
      ev.z,
      spec.coreColor.r * 0.45,
      spec.coreColor.g * 0.45,
      spec.coreColor.b * 0.45,
      spec.flashIntensity * heatBoost,
      spec.flashRange,
      0.24,
      6,
    );
  }

  private handleStructureHit(
    ev: {
      readonly structureId: string;
      readonly damage: number;
      readonly backdoorActive: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    },
    snapshot: SimWorldSnapshot,
    particles: VfxParticleBank,
  ): void {
    const st = snapshot.structures.find((s) => s.def.id === ev.structureId);
    const team = st?.def.team ?? 'red';
    const isHeavy = ev.damage >= 55;

    if (ev.backdoorActive && st) {
      const yaw = Math.atan2(ev.x - st.def.x, ev.z - st.def.z);
      this.spawnBackdoorShield(st.def.id, st.def.x, ev.y - 0.1, st.def.z, yaw, team);
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        8,
        team === 'blue' ? 0.55 : 2.65,
        team === 'blue' ? 1.85 : 1.1,
        team === 'blue' ? 2.65 : 0.35,
        1.05,
        VFX_FRAME.HEX_SHIELD,
        'spark',
      );
      const baseY = this.map ? this.map.getHeightAt(st.def.x, st.def.z) : ev.y - 1.6;
      particles.spawnGroundRing(
        st.def.x,
        baseY + 0.12,
        st.def.z,
        st.def.radius * 1.4,
        st.def.radius * 2.4,
        0.34,
        team === 'blue' ? 0.4 : 2.5,
        team === 'blue' ? 1.75 : 0.95,
        team === 'blue' ? 2.5 : 0.25,
        0.72,
        VFX_FRAME.SHOCK_RING,
      );
      return;
    }

    particles.spawnBurst(
      ev.x,
      ev.y,
      ev.z,
      isHeavy ? 11 : 6,
      2.65,
      1.45,
      0.48,
      isHeavy ? 1.25 : 0.85,
      VFX_FRAME.SPARK_DROP,
      'spark',
    );
    if (isHeavy) {
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        4,
        0.3,
        0.26,
        0.24,
        0.65,
        VFX_FRAME.SMOKE_PUFF,
        'smoke',
      );
    }
  }

  private handleStructureDestroyed(
    ev: {
      readonly structureId: string;
      readonly team: 'blue' | 'red';
      readonly isNexus: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    },
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
  ): void {
    const isBlue = ev.team === 'blue';
    const blastScale = ev.isNexus ? 1.45 : 1.0;

    // Clear any lingering deflection shields attached to the collapsed structure.
    for (let i = 0; i < this.shields.length; i++) {
      const sh = this.shields[i];
      if (sh && sh.structureId === ev.structureId) sh.active = false;
    }

    // Stage 1: Core implosion flare + bright transient point light
    particles.spawn({
      channel: 'additive',
      x: ev.x,
      y: ev.y + 2.2,
      z: ev.z,
      duration: 0.42,
      size0: 2.0 * blastScale,
      size1: 7.5 * blastScale,
      r: isBlue ? 0.75 : 3.0,
      g: isBlue ? 2.1 : 1.35,
      b: isBlue ? 2.9 : 0.42,
      a: 1.0,
      frame: VFX_FRAME.STAR_FLARE,
      alwaysSpawn: true,
    });
    if (ev.isNexus) {
      particles.spawn({
        channel: 'additive',
        x: ev.x,
        y: ev.y + 6.5,
        z: ev.z,
        duration: 1.15,
        size0: 5.5,
        size1: 12.0,
        r: isBlue ? 0.55 : 2.9,
        g: isBlue ? 1.9 : 0.95,
        b: isBlue ? 2.9 : 0.35,
        a: 0.95,
        frame: VFX_FRAME.BEAM_FLARE,
        alwaysSpawn: true,
      });
    }
    lights.triggerFlash(
      ev.x,
      ev.y + 2.6,
      ev.z,
      isBlue ? 0.42 : 1.0,
      isBlue ? 0.85 : 0.48,
      isBlue ? 1.0 : 0.16,
      ev.isNexus ? 18 : 13,
      ev.isNexus ? 28 : 20,
      ev.isNexus ? 0.9 : 0.65,
      10,
    );

    // Stage 2: Refractive shockwave sphere + terrain-aligned shock ring
    this.spawnShockwave(ev.x, ev.y + 2.0, ev.z, ev.isNexus ? 11.5 : 7.8, ev.team);
    particles.spawnGroundRing(
      ev.x,
      ev.y + 0.18,
      ev.z,
      1.6,
      ev.isNexus ? 13.5 : 9.2,
      0.62,
      isBlue ? 0.42 : 1.95,
      isBlue ? 1.55 : 0.34,
      isBlue ? 2.4 : 0.06,
      0.78,
      VFX_FRAME.SHOCK_RING,
    );

    // Stage 3: Bouncing stone debris + billowing fire & smoke plume
    particles.spawnBurst(
      ev.x,
      ev.y + 2.2,
      ev.z,
      24,
      2.75,
      0.92,
      0.18,
      1.95 * blastScale,
      0,
      'fire',
    );
    particles.spawnBurst(
      ev.x,
      ev.y + 2.5,
      ev.z,
      16,
      0.22,
      0.19,
      0.19,
      1.25 * blastScale,
      0,
      'smoke',
    );
    particles.spawnBurst(ev.x, ev.y + 2.2, ev.z, 22, 2.6, 1.15, 0.28, 2.1 * blastScale, 0, 'spark');

    let spawned = 0;
    const targetDebris = ev.isNexus ? 16 : 12;
    for (let i = 0; i < this.debris.length && spawned < targetDebris; i++) {
      const ch = this.debris[i];
      if (!ch || ch.active) continue;
      const ang = this.rand() * Math.PI * 2;
      const spd = (3.4 + this.rand() * 5.2) * blastScale;
      ch.active = true;
      ch.elapsed = 0;
      ch.ttl = 1.45 + this.rand() * 0.55;
      ch.x = ev.x + Math.cos(ang) * 0.6;
      ch.y = ev.y + 1.8 + this.rand() * 2.2;
      ch.z = ev.z + Math.sin(ang) * 0.6;
      ch.vx = Math.cos(ang) * spd;
      ch.vy = (6.5 + this.rand() * 5.5) * blastScale;
      ch.vz = Math.sin(ang) * spd;
      ch.spinAngle = this.rand() * 6.28;
      ch.spinSpeed = 3.2 + this.rand() * 4.5;
      ch.scale = 0.72 + this.rand() * 0.72;
      ch.team = ev.team;
      ch.spinAxis.set(this.rand() - 0.5, this.rand() - 0.5 + 0.5, this.rand() - 0.5).normalize();
      spawned++;
    }
  }

  private spawnBackdoorShield(
    structureId: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    team: 'blue' | 'red',
  ): void {
    const slot = this.shields.find((s) => !s.active) ?? this.shields[0];
    if (!slot) return;
    slot.active = true;
    slot.structureId = structureId;
    slot.elapsed = 0;
    slot.duration = 0.38;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.yaw = yaw;
    slot.team = team;
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    maxScale: number,
    team: 'blue' | 'red',
  ): void {
    if (this.distortionSlots <= 0) return;
    for (let i = 0; i < this.distortionSlots; i++) {
      const sw = this.shockwaves[i];
      if (!sw || sw.active) continue;
      sw.active = true;
      sw.elapsed = 0;
      sw.duration = 0.56;
      sw.x = x;
      sw.y = y;
      sw.z = z;
      sw.maxScale = maxScale;
      if (team === 'blue') {
        sw.material.distortionRingColor.r = 0.38;
        sw.material.distortionRingColor.g = 0.85;
        sw.material.distortionRingColor.b = 1.0;
        sw.material.distortionRingColor.a = 1;
      } else {
        sw.material.distortionRingColor.r = 1.0;
        sw.material.distortionRingColor.g = 0.58;
        sw.material.distortionRingColor.b = 0.2;
        sw.material.distortionRingColor.a = 1;
      }
      return;
    }
  }

  private touchTrail(
    id: number,
    nowSec: number,
    team: 'blue' | 'red',
    damageType: 'physical' | 'magical' | 'true',
    isAuto: boolean,
    kind: 'skillshot' | 'unit-auto' | 'tower-shot' | 'structure-bolt' | 'siege-shell',
    abilityId = '',
    sourceHeroId: string | null = null,
    sourceArchetypeId: string | null = null,
  ): ProjectileTrailSlot | null {
    let free: ProjectileTrailSlot | null = null;
    for (let i = 0; i < this.trails.length; i++) {
      const tr = this.trails[i];
      if (!tr) continue;
      if (tr.id === id) {
        tr.lastSeenSec = nowSec;
        return tr;
      }
      if (tr.id === -1 && !free) free = tr;
    }
    if (free) {
      free.id = id;
      free.lastSeenSec = nowSec;
      free.team = team;
      free.damageType = damageType;
      free.isAuto = isAuto;
      free.kind = kind;
      free.abilityId = abilityId;
      free.sourceHeroId = sourceHeroId;
      free.sourceArchetypeId = sourceArchetypeId;
      free.head = 0;
      free.count = 0;
      return free;
    }
    return null;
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
