import type { AudioSystem, IAudioSource } from '@ure/audio';
import type { CombatEvent } from '../sim/combat-resolver';
import type { HeroTravelPhase } from '../sim/m0-sandbox';
import type { SimUnitSnapshot, SimWorldSnapshot } from '../sim/sim-types';
import { detectGroundSurface } from './acoustic-world';
import type { CompiledMap } from '../sim/map-compiler';

function mapAbilityToEvent(abilityId: string, stage: 'cast' | 'hit' | 'loop' | 'detonate'): string {
  const id = abilityId.toLowerCase();
  if (id.includes('fire') || id.includes('heat') || id.includes('ember')) {
    return stage === 'hit' ? 'skill.fire.hit' : 'skill.fire.cast';
  }
  if (id.includes('frost') || id.includes('ice')) {
    return stage === 'loop' ? 'skill.frost.loop' : 'skill.frost.cast';
  }
  if (
    id.includes('light') ||
    id.includes('lumen') ||
    id.includes('ward') ||
    id.includes('sanctuary')
  ) {
    if (stage === 'loop') return 'skill.light.loop';
    return id.includes('cleanse') || id.includes('aegis')
      ? 'skill.light.cleanse'
      : 'skill.light.cast';
  }
  if (
    id.includes('smoke') ||
    id.includes('shadow') ||
    id.includes('shuriken') ||
    id.includes('veil')
  ) {
    if (stage === 'loop') return 'skill.shadow.loop';
    return id.includes('execute') ? 'skill.shadow.execute' : 'skill.shadow.cast';
  }
  if (
    id.includes('mend') ||
    id.includes('heal') ||
    id.includes('nature') ||
    id.includes('volley')
  ) {
    return 'skill.nature.heal';
  }
  if (id.includes('hook') || id.includes('pull')) return 'skill.physical.hook';
  if (id.includes('maelstrom'))
    return stage === 'loop' ? 'skill.physical.whirlwind' : 'skill.physical.cleave';
  if (id.includes('cleave') || id.includes('quake') || id.includes('slam'))
    return 'skill.physical.cleave';
  if (id.includes('wave') || id.includes('pierce') || id.includes('bolt'))
    return 'skill.physical.shockwave';
  if (id.includes('snare') || id.includes('root')) return 'skill.gravity.snare';
  if (id.includes('blink') || id.includes('step') || id.includes('dash') || id.includes('leap'))
    return 'skill.warp.blink';
  if (id.includes('pulse') || id.includes('flare')) return 'skill.lightning.cast';
  if (id.includes('cleanse') || id.includes('grit')) return 'skill.light.cleanse';
  if (stage === 'detonate') return 'skill.arcane.detonate';
  return 'skill.arcane.cast';
}

/**
 * Pure read-only combat audio adapter consuming `SimWorldSnapshot` (ZERO changes to `SimWorld`).
 * Handles:
 * - Every `CombatEvent` with player-priority boosting (Priority 0)
 * - Projectile launches (diffing snapshot.projectiles)
 * - Delayed AOE telegraphs & persistent looping zones (no start-sound re-trigger!)
 * - Tower lock-on warnings targeting the player
 * - Cadence-matched footsteps across 5 terrain surfaces & hero weight classes
 * - Hexgate travel phases & brush entry rustles
 */
export class CombatAudioBridge {
  private lastTick = -1;
  private readonly seenProjectiles = new Set<number>();
  private readonly seenAoes = new Set<number>();
  private readonly activeZones = new Map<number, IAudioSource>();
  private readonly heroStepDist = new Map<number, number>();
  private readonly heroLastPos = new Map<
    number,
    { x: number; z: number; moving: boolean; inBrush: boolean }
  >();
  private lastTowerLockOnPlayer = false;
  private lastRuneState: string = 'cooldown';
  private lastTravelPhase: HeroTravelPhase = 'none';

  public constructor(private readonly map: CompiledMap) {}

  public reset(audio: AudioSystem): void {
    this.lastTick = -1;
    this.seenProjectiles.clear();
    this.seenAoes.clear();
    for (const src of this.activeZones.values()) {
      src.fadeOutAndStop?.(0.15);
    }
    this.activeZones.clear();
    this.heroStepDist.clear();
    this.heroLastPos.clear();
    this.lastTowerLockOnPlayer = false;
    this.lastRuneState = 'cooldown';
    this.lastTravelPhase = 'none';
    void audio;
  }

  public process(audio: AudioSystem, snapshot: SimWorldSnapshot): void {
    const unitsById = new Map<number, SimUnitSnapshot>();
    let player: SimUnitSnapshot | undefined;
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u) continue;
      unitsById.set(u.id, u);
      if (u.isPlayer) player = u;
    }

    // 1. Hexgate fast-travel phase transitions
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

    // 2. Tidal rune telegraph warning
    if (snapshot.tidalRune.state === 'telegraph' && this.lastRuneState !== 'telegraph') {
      audio.triggerEvent('rune.telegraph', { priority: 1 });
    }
    this.lastRuneState = snapshot.tidalRune.state;

    // 3. Tower lock-on alert when an enemy tower acquires the player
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

    // 4. Projectile spawn cues (tower shots, ranged autos, skillshots)
    const liveProjIds = new Set<number>();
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
        const evId = !shooter?.isHero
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
        audio.triggerEvent(mapAbilityToEvent(p.abilityId, 'cast'), {
          position: pos,
          priority: isPlayerSrc ? 0 : 1,
        });
      }
    }
    for (const id of this.seenProjectiles) {
      if (!liveProjIds.has(id)) this.seenProjectiles.delete(id);
    }

    // 5. Delayed AOE preparation telegraphs
    const liveAoeIds = new Set<number>();
    for (let i = 0; i < snapshot.delayedAoes.length; i++) {
      const a = snapshot.delayedAoes[i];
      if (!a) continue;
      liveAoeIds.add(a.id);
      if (this.seenAoes.has(a.id)) continue;
      this.seenAoes.add(a.id);
      const isPlayerSrc = player !== undefined && a.sourceId === player.id;
      audio.triggerEvent(mapAbilityToEvent(a.abilityId, 'cast'), {
        position: { x: a.x, y: a.y, z: a.z },
        priority: isPlayerSrc ? 0 : 1,
        volumeScale: 0.72,
      });
    }
    for (const id of this.seenAoes) {
      if (!liveAoeIds.has(id)) this.seenAoes.delete(id);
    }

    // 6. Persistent looping zones (start once, smoothly fade out on end)
    const liveZoneIds = new Set<number>();
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      if (!z) continue;
      liveZoneIds.add(z.id);
      const existing = this.activeZones.get(z.id);
      if (existing) {
        existing.position.set(z.x, z.y, z.z);
        continue;
      }
      const evId = z.isHealZone ? 'skill.light.loop' : mapAbilityToEvent(z.abilityId, 'loop');
      const src = audio.triggerEvent(evId, {
        id: `__zone_${z.id}`,
        position: { x: z.x, y: z.y, z: z.z },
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

    // 7. Footsteps & brush rustles for alive heroes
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

    // 8. Tick-synchronized CombatEvents (player events boosted to Priority 0!)
    if (snapshot.tick === this.lastTick || snapshot.combatEvents.length === 0) return;
    this.lastTick = snapshot.tick;

    for (let i = 0; i < snapshot.combatEvents.length; i++) {
      const ev = snapshot.combatEvents[i];
      if (!ev) continue;
      this.handleCombatEvent(audio, ev, unitsById, player?.id ?? -1);
    }
  }

  private handleCombatEvent(
    audio: AudioSystem,
    ev: CombatEvent,
    unitsById: ReadonlyMap<number, SimUnitSnapshot>,
    playerId: number,
  ): void {
    if (ev.kind === 'meleeSlash') {
      const isPlayer = ev.sourceId === playerId;
      const evId =
        ev.style === 'minion'
          ? 'attack.melee.minion'
          : ev.style === 'bruiser' || ev.style === 'super'
            ? 'attack.melee.bruiser'
            : ev.style === 'assassin'
              ? 'attack.melee.assassin'
              : 'attack.melee.vanguard';
      audio.triggerEvent(evId, {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: isPlayer ? 0 : ev.style === 'minion' ? 2 : 1,
      });
    } else if (ev.kind === 'damage') {
      const involvesPlayer = ev.sourceId === playerId || ev.targetId === playerId;
      const target = unitsById.get(ev.targetId);
      const pos = { x: ev.x, y: ev.y, z: ev.z };
      if (ev.sourceId === 0) {
        audio.triggerEvent(target?.isHero ? 'tower.hit.hero' : 'tower.hit.minion', {
          position: pos,
          priority: ev.targetId === playerId ? 0 : target?.isHero ? 1 : 2,
        });
      } else if (ev.absorbed > 0 && ev.amount <= 0) {
        audio.triggerEvent('attack.hit.shield', {
          position: pos,
          priority: involvesPlayer ? 0 : 2,
        });
      } else if (ev.amount >= 145) {
        audio.triggerEvent('attack.hit.heavy', { position: pos, priority: involvesPlayer ? 0 : 1 });
      } else if (ev.damageType === 'true') {
        audio.triggerEvent('attack.hit.true', { position: pos, priority: involvesPlayer ? 0 : 1 });
      } else if (ev.damageType === 'magical') {
        audio.triggerEvent('attack.hit.magic', { position: pos, priority: involvesPlayer ? 0 : 2 });
      } else if (ev.amount > 0) {
        audio.triggerEvent('attack.hit.physical', {
          position: pos,
          priority: involvesPlayer ? 0 : 2,
        });
      }
    } else if (ev.kind === 'miss') {
      audio.triggerEvent('attack.hit.miss', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.sourceId === playerId ? 0 : 2,
      });
    } else if (ev.kind === 'wallSlam') {
      audio.triggerEvent('skill.physical.wallslam', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 0,
      });
    } else if (ev.kind === 'shield') {
      audio.triggerEvent(
        ev.shieldId.includes('stasis') ? 'skill.shield.stasis' : 'skill.shield.apply',
        {
          position: { x: ev.x, y: ev.y, z: ev.z },
          priority: ev.targetId === playerId ? 0 : 1,
        },
      );
    } else if (ev.kind === 'shieldBreak') {
      audio.triggerEvent('skill.shield.break', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 0,
      });
    } else if (ev.kind === 'heal') {
      if (ev.amount >= 45 || ev.targetId === playerId) {
        audio.triggerEvent('skill.nature.heal', {
          position: { x: ev.x, y: ev.y, z: ev.z },
          priority: ev.targetId === playerId ? 0 : 2,
        });
      }
    } else if (ev.kind === 'dispel') {
      audio.triggerEvent('skill.light.cleanse', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.targetId === playerId ? 0 : 1,
      });
    } else if (ev.kind === 'ccApplied') {
      const evId = ev.modifierId.includes('root')
        ? 'cc.root'
        : ev.modifierId.includes('silence')
          ? 'cc.silence'
          : 'cc.stun';
      audio.triggerEvent(evId, {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.targetId === playerId || ev.sourceId === playerId ? 0 : 1,
      });
    } else if (ev.kind === 'aoeDetonate') {
      audio.triggerEvent(mapAbilityToEvent(ev.abilityId, 'detonate'), {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 1,
      });
    } else if (ev.kind === 'pullTether') {
      audio.triggerEvent('skill.physical.hook', {
        position: { x: ev.fromX, y: 1, z: ev.fromZ },
        priority: ev.sourceId === playerId || ev.targetId === playerId ? 0 : 1,
      });
    } else if (ev.kind === 'dash') {
      audio.triggerEvent('skill.warp.blink', {
        position: { x: ev.toX, y: 1, z: ev.toZ },
        priority: ev.unitId === playerId ? 0 : 1,
      });
    } else if (ev.kind === 'death') {
      const victim = unitsById.get(ev.victimId);
      audio.triggerEvent(victim?.isHero ? 'unit.death.hero' : 'unit.death.minion', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: victim?.isHero ? 0 : 2,
      });
    } else if (ev.kind === 'respawn') {
      const u = unitsById.get(ev.unitId);
      if (u?.isHero) {
        audio.triggerEvent('unit.respawn', {
          position: { x: ev.x, y: ev.y, z: ev.z },
          priority: u.isPlayer ? 0 : 2,
        });
      }
    } else if (ev.kind === 'levelUp') {
      if (ev.unitId === playerId) audio.triggerEvent('unit.levelup', { priority: 0 });
    } else if (ev.kind === 'runeCaptured') {
      audio.triggerEvent('rune.capture', { position: { x: ev.x, y: ev.y, z: ev.z }, priority: 0 });
    } else if (ev.kind === 'structureHit') {
      audio.triggerEvent(ev.backdoorActive ? 'structure.hit.backdoor' : 'structure.hit', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.sourceId === playerId ? 0 : 2,
      });
    } else if (ev.kind === 'structureDestroyed') {
      audio.triggerEvent(ev.isNexus ? 'nexus.destroy' : 'structure.destroy', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 0,
      });
    }
  }
}
