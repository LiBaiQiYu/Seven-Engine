import type { AudioSystem } from '@ure/audio';
import type { CombatEvent } from '../sim/combat-resolver';
import type { SimUnitSnapshot } from '../sim/sim-types';
import {
  isZoneDotAbility,
  resolveAbilityEvent,
  resolveAbilityHitEvent,
  resolveDashEvent,
} from './ability-audio-map';

export interface CombatEventAudioScratch {
  readonly blinkUnitIds: Set<number>;
  readonly dispelUnitIds: Set<number>;
}

/** Tick-synchronized `CombatEvent` -> semantic audio event dispatcher (stateless helper). */
export function dispatchCombatEventAudio(
  audio: AudioSystem,
  events: readonly CombatEvent[],
  unitsById: ReadonlyMap<number, SimUnitSnapshot>,
  playerId: number,
  scratch?: CombatEventAudioScratch,
): void {
  const blinkUnitIds = scratch ? scratch.blinkUnitIds : new Set<number>();
  const dispelUnitIds = scratch ? scratch.dispelUnitIds : new Set<number>();
  if (scratch) {
    blinkUnitIds.clear();
    dispelUnitIds.clear();
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev) continue;
    if (ev.kind === 'blink') blinkUnitIds.add(ev.unitId);
    if (ev.kind === 'dispel') dispelUnitIds.add(ev.targetId);
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev) continue;
    if (ev.kind === 'meleeSlash') {
      const evId =
        ev.style === 'ability'
          ? 'skill.physical.cleave'
          : ev.style === 'minion'
            ? 'attack.melee.minion'
            : ev.style === 'bruiser' || ev.style === 'super'
              ? 'attack.melee.bruiser'
              : ev.style === 'assassin'
                ? 'attack.melee.assassin'
                : 'attack.melee.vanguard';
      audio.triggerEvent(evId, {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.sourceId === playerId ? 0 : ev.style === 'minion' ? 2 : 1,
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
      } else if (ev.abilityId === 'eni_q_malefice') {
        // Malefice emits its own dedicated `maleficePulse` event in the same tick.
      } else if (ev.absorbed > 0 && ev.amount <= 0) {
        audio.triggerEvent('attack.hit.shield', {
          position: pos,
          priority: involvesPlayer ? 0 : 2,
        });
      } else if (ev.amount > 0) {
        const skillHit = resolveAbilityHitEvent(ev.abilityId);
        if (skillHit) {
          audio.triggerEvent(skillHit, { position: pos, priority: involvesPlayer ? 0 : 1 });
        } else if (isZoneDotAbility(ev.abilityId)) {
          if (involvesPlayer || ev.amount >= 50) {
            audio.triggerEvent(
              ev.damageType === 'true'
                ? 'attack.hit.true'
                : ev.damageType === 'magical'
                  ? 'attack.hit.magic'
                  : 'attack.hit.physical',
              { position: pos, priority: involvesPlayer ? 1 : 2, volumeScale: 0.42 },
            );
          }
        } else if (ev.amount >= 145) {
          audio.triggerEvent('attack.hit.heavy', {
            position: pos,
            priority: involvesPlayer ? 0 : 1,
          });
        } else if (ev.damageType === 'true') {
          audio.triggerEvent('attack.hit.true', {
            position: pos,
            priority: involvesPlayer ? 0 : 1,
          });
        } else if (ev.damageType === 'magical') {
          audio.triggerEvent('attack.hit.magic', {
            position: pos,
            priority: involvesPlayer ? 0 : 2,
          });
        } else {
          audio.triggerEvent('attack.hit.physical', {
            position: pos,
            priority: involvesPlayer ? 0 : 2,
          });
        }
      }
    } else if (ev.kind === 'miss') {
      audio.triggerEvent('attack.hit.miss', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.sourceId === playerId ? 0 : 2,
      });
    } else if (ev.kind === 'projectileHit') {
      if (ev.hitWall) {
        audio.triggerEvent('skill.projectile.wall', {
          position: { x: ev.x, y: ev.y, z: ev.z },
          priority: 2,
        });
      }
    } else if (ev.kind === 'wallSlam') {
      audio.triggerEvent('skill.physical.wallslam', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 0,
      });
    } else if (ev.kind === 'shield') {
      if (ev.shieldId.includes('stasis') || !dispelUnitIds.has(ev.targetId)) {
        audio.triggerEvent(
          ev.shieldId.includes('stasis') ? 'skill.shield.stasis' : 'skill.shield.apply',
          {
            position: { x: ev.x, y: ev.y, z: ev.z },
            priority: ev.targetId === playerId ? 0 : 1,
          },
        );
      }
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
      const heroId = unitsById.get(ev.targetId)?.heroId ?? null;
      const evId =
        heroId === 'hero_bruiser'
          ? 'skill.bruiser.roar'
          : heroId === 'hero_assassin'
            ? 'skill.shadow.cast'
            : 'skill.light.cleanse';
      audio.triggerEvent(evId, {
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
      audio.triggerEvent(resolveAbilityEvent(ev.abilityId, 'detonate'), {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 1,
      });
    } else if (ev.kind === 'pullTether') {
      const prio = ev.sourceId === playerId || ev.targetId === playerId ? 0 : 1;
      audio.triggerEvent('skill.physical.hook', {
        position: { x: ev.fromX, y: 1, z: ev.fromZ },
        priority: prio,
      });
      if (ev.targetId !== null) {
        audio.triggerEvent('skill.physical.hook.latch', {
          position: { x: ev.toX, y: 1, z: ev.toZ },
          priority: prio,
        });
      }
    } else if (ev.kind === 'blink') {
      audio.triggerEvent(resolveAbilityEvent(ev.abilityId, 'cast'), {
        position: { x: ev.toX, y: 1, z: ev.toZ },
        priority: ev.unitId === playerId ? 0 : 1,
      });
    } else if (ev.kind === 'dash' && !blinkUnitIds.has(ev.unitId)) {
      const heroId = unitsById.get(ev.unitId)?.heroId ?? null;
      audio.triggerEvent(
        resolveDashEvent(heroId, Math.hypot(ev.toX - ev.fromX, ev.toZ - ev.fromZ)),
        {
          position: { x: ev.toX, y: 1, z: ev.toZ },
          priority: ev.unitId === playerId ? 0 : 1,
        },
      );
    } else if (ev.kind === 'vortexOpen') {
      audio.triggerEvent('skill.void.blackhole.open', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 0,
      });
    } else if (ev.kind === 'vortexCollapse') {
      audio.triggerEvent('skill.void.blackhole.collapse', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: 0,
        pitchScale: ev.interrupted ? 1.15 : 1.0,
      });
    } else if (ev.kind === 'maleficePulse') {
      audio.triggerEvent('skill.void.malefice', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.sourceId === playerId || ev.targetId === playerId ? 0 : 1,
        pitchScale: 1 + ev.pulseIndex * 0.08,
      });
    } else if (ev.kind === 'summonSpawn') {
      audio.triggerEvent('skill.void.summon', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: ev.sourceId === playerId ? 0 : 1,
        pitchScale: ev.isSplit ? 1.16 : 1.0,
      });
    } else if (ev.kind === 'death') {
      const victim = unitsById.get(ev.victimId);
      audio.triggerEvent(victim?.isHero ? 'unit.death.hero' : 'unit.death.minion', {
        position: { x: ev.x, y: ev.y, z: ev.z },
        priority: victim?.isHero ? 0 : 2,
      });
      if (ev.killerId === playerId && playerId >= 0) {
        audio.triggerEvent(victim?.isHero ? 'combat.hero.kill' : 'ui.kill.bounty', { priority: 0 });
      }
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
