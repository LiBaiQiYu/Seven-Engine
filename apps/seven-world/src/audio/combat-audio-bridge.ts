import type { AudioSystem, IAudioSource } from '@ure/audio';
import type { HeroTravelPhase } from '../sim/m0-sandbox';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimUnitSnapshot, SimWorldSnapshot } from '../sim/sim-types';
import { detectGroundSurface } from './acoustic-world';
import { resolveAbilityEvent, resolveWindupEvent } from './ability-audio-map';
import { dispatchCombatEventAudio } from './combat-event-audio';

/**
 * Pure read-only combat audio adapter consuming `SimWorldSnapshot` (ZERO changes to `SimWorld`).
 * Handles CombatEvents, Enigma vortices, vision scans, stasis transitions, cast windups,
 * looping zones (exact seamless loop mapping), tower lock-on warnings, footsteps, and Hexgates.
 */
export class CombatAudioBridge {
  private lastTick = -1;
  private readonly seenProjectiles = new Set<number>();
  private readonly seenAoes = new Set<number>();
  private readonly seenVisionZones = new Set<number>();
  private readonly activeZones = new Map<number, IAudioSource>();
  private readonly activeVortices = new Map<number, IAudioSource>();
  private readonly unitInStasis = new Map<number, boolean>();
  private readonly heroStepDist = new Map<number, number>();
  private readonly heroLastPos = new Map<
    number,
    { x: number; z: number; moving: boolean; inBrush: boolean }
  >();
  private readonly unitsById = new Map<number, SimUnitSnapshot>();
  private readonly liveProjIds = new Set<number>();
  private readonly liveAoeIds = new Set<number>();
  private readonly liveZoneIds = new Set<number>();
  private readonly liveVortexIds = new Set<number>();
  private readonly liveVisionIds = new Set<number>();
  private readonly spawnedCenters: { x: number; z: number }[] = [];
  private spawnedCenterCount = 0;
  private readonly eventScratch = {
    blinkUnitIds: new Set<number>(),
    dispelUnitIds: new Set<number>(),
  };
  private lastTowerLockOnPlayer = false;
  private lastRuneState: string = 'cooldown';
  private lastTravelPhase: HeroTravelPhase = 'none';
  private lastPlayerCastKey = '';

  public constructor(private readonly map: CompiledMap) {}

  public reset(audio: AudioSystem): void {
    this.lastTick = -1;
    this.seenProjectiles.clear();
    this.seenAoes.clear();
    this.seenVisionZones.clear();
    for (const src of this.activeZones.values()) src.fadeOutAndStop?.(0.15);
    this.activeZones.clear();
    for (const src of this.activeVortices.values()) src.fadeOutAndStop?.(0.18);
    this.activeVortices.clear();
    this.unitInStasis.clear();
    this.heroStepDist.clear();
    this.heroLastPos.clear();
    this.unitsById.clear();
    this.liveProjIds.clear();
    this.liveAoeIds.clear();
    this.liveZoneIds.clear();
    this.liveVortexIds.clear();
    this.liveVisionIds.clear();
    this.spawnedCenterCount = 0;
    this.eventScratch.blinkUnitIds.clear();
    this.eventScratch.dispelUnitIds.clear();
    this.lastTowerLockOnPlayer = false;
    this.lastRuneState = 'cooldown';
    this.lastTravelPhase = 'none';
    this.lastPlayerCastKey = '';
    void audio;
  }

  public process(audio: AudioSystem, snapshot: SimWorldSnapshot): void {
    const unitsById = this.unitsById;
    unitsById.clear();
    let player: SimUnitSnapshot | undefined;
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u) continue;
      unitsById.set(u.id, u);
      if (u.isPlayer) player = u;
      const prevStasis = this.unitInStasis.get(u.id) ?? false;
      if (u.inStasis && !prevStasis) {
        audio.triggerEvent('skill.shield.stasis', {
          position: { x: u.x, y: u.y, z: u.z },
          priority: u.isPlayer ? 0 : 1,
        });
      }
      this.unitInStasis.set(u.id, u.inStasis);
    }

    // 1. Player cast-point windup anticipation cue
    const playerCastKey =
      player && player.alive && player.castPhase === 'windup' && player.castAbilityId
        ? `${player.castAbilityId}:${Math.round(player.castDurationSec * 100)}`
        : '';
    if (playerCastKey && playerCastKey !== this.lastPlayerCastKey && player?.castAbilityId) {
      audio.triggerEvent(resolveWindupEvent(player.heroId, player.castAbilityId), {
        position: { x: player.x, y: player.y, z: player.z },
        priority: 0,
      });
    }
    this.lastPlayerCastKey = playerCastKey;

    // 2. Hexgate fast-travel phase transitions
    const travelPhase = snapshot.hero.travelPhase;
    if (travelPhase !== this.lastTravelPhase && player) {
      const pos = { x: player.x, y: player.y, z: player.z };
      if (travelPhase === 'channeling') {
        audio.triggerEvent('skill.warp.hexgate.channel', { position: pos, priority: 0 });
      } else if (travelPhase === 'flying') {
        audio.triggerEvent('skill.warp.hexgate.launch', { position: pos, priority: 0 });
      } else if (this.lastTravelPhase === 'flying' && travelPhase === 'none') {
        audio.triggerEvent('skill.warp.hexgate.land', { position: pos, priority: 0 });
      }
      this.lastTravelPhase = travelPhase;
    }

    // 3. River rune telegraph & enemy tower lock-on warning
    const anyTelegraph =
      snapshot.runes.some((r) => r.state === 'telegraph') ||
      snapshot.tidalRune.state === 'telegraph';
    if (anyTelegraph && this.lastRuneState !== 'telegraph') {
      audio.triggerEvent('rune.telegraph', { priority: 1 });
    }
    this.lastRuneState = anyTelegraph ? 'telegraph' : snapshot.tidalRune.state;

    let lockedOnPlayer = false;
    if (player && player.alive) {
      for (let i = 0; i < snapshot.structures.length; i++) {
        const st = snapshot.structures[i];
        if (st && st.alive && st.def.team !== player.team && st.targetUnitId === player.id) {
          lockedOnPlayer = true;
          break;
        }
      }
    }
    if (lockedOnPlayer && !this.lastTowerLockOnPlayer) {
      audio.triggerEvent('tower.lockon', { priority: 0 });
    }
    this.lastTowerLockOnPlayer = lockedOnPlayer;

    // 4. Projectile launches
    const liveProjIds = this.liveProjIds;
    liveProjIds.clear();
    for (let i = 0; i < snapshot.projectiles.length; i++) {
      const p = snapshot.projectiles[i];
      if (!p) continue;
      liveProjIds.add(p.id);
      if (this.seenProjectiles.has(p.id)) continue;
      this.seenProjectiles.add(p.id);
      const isPlayerSrc = player !== undefined && p.sourceId === player.id;
      const pos = { x: p.x, y: p.y, z: p.z };
      if (p.kind === 'tower-shot') {
        audio.triggerEvent('tower.fire', { position: pos, priority: isPlayerSrc ? 0 : 1 });
      } else if (p.kind === 'siege-shell') {
        audio.triggerEvent('attack.ranged.siege', { position: pos, priority: 1 });
      } else if (p.isAutoAttack) {
        const shooter = unitsById.get(p.sourceId);
        const evId =
          shooter?.heroId === 'hero_enigma' || shooter?.archetypeId === 'summon_eidolon'
            ? 'attack.ranged.void'
            : !shooter?.isHero
              ? 'attack.ranged.minion'
              : shooter.role === 'controller'
                ? 'attack.ranged.arcane'
                : shooter.role === 'enchanter'
                  ? 'attack.ranged.starlight'
                  : 'attack.ranged.bow';
        audio.triggerEvent(evId, {
          position: pos,
          priority: isPlayerSrc ? 0 : shooter?.isHero ? 1 : 2,
        });
      } else {
        audio.triggerEvent(resolveAbilityEvent(p.abilityId, 'cast'), {
          position: pos,
          priority: isPlayerSrc ? 0 : 1,
        });
      }
    }
    for (const id of this.seenProjectiles) {
      if (!liveProjIds.has(id)) this.seenProjectiles.delete(id);
    }

    // 5. Delayed AOE preparation telegraphs
    this.spawnedCenterCount = 0;
    const liveAoeIds = this.liveAoeIds;
    liveAoeIds.clear();
    for (let i = 0; i < snapshot.delayedAoes.length; i++) {
      const a = snapshot.delayedAoes[i];
      if (!a) continue;
      liveAoeIds.add(a.id);
      if (this.seenAoes.has(a.id)) continue;
      this.seenAoes.add(a.id);
      this.recordSpawnedCenter(a.x, a.z);
      audio.triggerEvent(resolveAbilityEvent(a.abilityId, 'prep'), {
        position: { x: a.x, y: a.y, z: a.z },
        priority: player && a.sourceId === player.id ? 0 : 1,
        volumeScale: 0.78,
      });
    }
    for (const id of this.seenAoes) {
      if (!liveAoeIds.has(id)) this.seenAoes.delete(id);
    }

    // 6. Persistent looping zones (cast burst + seamless loop; never loops non-loop clips!)
    const liveZoneIds = this.liveZoneIds;
    liveZoneIds.clear();
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      if (!z) continue;
      liveZoneIds.add(z.id);
      const existing = this.activeZones.get(z.id);
      if (existing) {
        existing.position.set(z.x, z.y, z.z);
        continue;
      }
      this.recordSpawnedCenter(z.x, z.z);
      const pos = { x: z.x, y: z.y, z: z.z };
      const isPlayerSrc = player !== undefined && z.sourceId === player.id;
      audio.triggerEvent(resolveAbilityEvent(z.abilityId, 'cast'), {
        position: pos,
        priority: isPlayerSrc ? 0 : 1,
        volumeScale: 0.85,
      });
      const loopEvId = z.isHealZone ? 'skill.light.loop' : resolveAbilityEvent(z.abilityId, 'loop');
      const src = audio.triggerEvent(loopEvId, {
        id: `__zone_${z.id}`,
        position: pos,
        loop: true,
        fadeInSec: 0.14,
      });
      if (src) this.activeZones.set(z.id, src);
    }
    for (const [id, src] of this.activeZones) {
      if (!liveZoneIds.has(id)) {
        src.fadeOutAndStop?.(0.25);
        this.activeZones.delete(id);
      }
    }

    // 7. Enigma Black Hole vortices (managed seamless singularity loop)
    const liveVortexIds = this.liveVortexIds;
    liveVortexIds.clear();
    for (let i = 0; i < snapshot.vortices.length; i++) {
      const v = snapshot.vortices[i];
      if (!v) continue;
      liveVortexIds.add(v.id);
      const existing = this.activeVortices.get(v.id);
      if (existing) {
        existing.position.set(v.x, v.y, v.z);
        continue;
      }
      const src = audio.triggerEvent('skill.void.blackhole.loop', {
        id: `__vortex_${v.id}`,
        position: { x: v.x, y: v.y, z: v.z },
        priority: 0,
        loop: true,
        fadeInSec: 0.12,
      });
      if (src) this.activeVortices.set(v.id, src);
    }
    for (const [id, src] of this.activeVortices) {
      if (!liveVortexIds.has(id)) {
        src.fadeOutAndStop?.(0.24);
        this.activeVortices.delete(id);
      }
    }

    // 8. Standalone vision zones (e.g. item_starlight_scanner)
    const liveVisionIds = this.liveVisionIds;
    liveVisionIds.clear();
    for (let i = 0; i < snapshot.visionZones.length; i++) {
      const vz = snapshot.visionZones[i];
      if (!vz) continue;
      liveVisionIds.add(vz.id);
      if (this.seenVisionZones.has(vz.id)) continue;
      this.seenVisionZones.add(vz.id);
      if (!this.hasNearbySpawnedCenter(vz.x, vz.z, 1.5)) {
        audio.triggerEvent('skill.radar.scan', {
          position: { x: vz.x, y: this.map.getHeightAt(vz.x, vz.z), z: vz.z },
          priority: 1,
        });
      }
    }
    for (const id of this.seenVisionZones) {
      if (!liveVisionIds.has(id)) this.seenVisionZones.delete(id);
    }

    // 9. Footsteps & brush rustles for alive heroes
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.isHero || !u.alive) continue;
      const prev = this.heroLastPos.get(u.id);
      const inBrush = this.map.getBrushAt(u.x, u.z) !== null;
      if (prev) {
        const moved = Math.hypot(u.x - prev.x, u.z - prev.z);
        const moving = moved > 0.015 && moved < 2.5;
        if (inBrush && !prev.inBrush) {
          audio.triggerEvent('env.brush.rustle', { position: { x: u.x, y: u.y, z: u.z } });
        }
        if (moving) {
          const stride = u.role === 'vanguard' || u.role === 'bruiser' ? 2.55 : 2.15;
          const acc = (this.heroStepDist.get(u.id) ?? 0) + moved;
          if (acc >= stride) {
            this.heroStepDist.set(u.id, acc % stride);
            const surface = detectGroundSurface(this.map, u.x, u.z);
            const weight = u.role === 'vanguard' || u.role === 'bruiser' ? 'heavy' : 'light';
            audio.triggerEvent(`footstep.${surface}.${weight}`, {
              position: { x: u.x, y: u.y, z: u.z },
              priority: u.isPlayer ? 2 : 3,
              pitchScale: Math.max(0.85, Math.min(1.22, u.moveSpeed / 5.8)),
            });
          } else {
            this.heroStepDist.set(u.id, acc);
          }
        } else if (prev.moving && u.isPlayer) {
          audio.triggerEvent('footstep.stop', { position: { x: u.x, y: u.y, z: u.z } });
        }
        prev.x = u.x;
        prev.z = u.z;
        prev.moving = moving;
        prev.inBrush = inBrush;
      } else {
        this.heroLastPos.set(u.id, { x: u.x, z: u.z, moving: false, inBrush });
      }
    }

    // 10. Tick-synchronized CombatEvents
    if (snapshot.tick === this.lastTick || snapshot.combatEvents.length === 0) return;
    this.lastTick = snapshot.tick;
    dispatchCombatEventAudio(
      audio,
      snapshot.combatEvents,
      unitsById,
      player?.id ?? -1,
      this.eventScratch,
    );
  }

  private recordSpawnedCenter(x: number, z: number): void {
    const slot = this.spawnedCenters[this.spawnedCenterCount];
    if (slot) {
      slot.x = x;
      slot.z = z;
    } else {
      this.spawnedCenters.push({ x, z });
    }
    this.spawnedCenterCount++;
  }

  private hasNearbySpawnedCenter(x: number, z: number, radius: number): boolean {
    const rSq = radius * radius;
    for (let i = 0; i < this.spawnedCenterCount; i++) {
      const c = this.spawnedCenters[i];
      if (!c) continue;
      const dx = c.x - x;
      const dz = c.z - z;
      if (dx * dx + dz * dz <= rSq) return true;
    }
    return false;
  }
}
