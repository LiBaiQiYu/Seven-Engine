import type { AudioEventDef } from '@ure/audio';

/**
 * Complete declarative Audio Event catalog for Seven World MOBA (ADR-0139).
 * Gameplay & bridge layers trigger semantic IDs — zero direct AudioNode management.
 */
export function buildSevenWorldAudioEvents(): AudioEventDef[] {
  const events: AudioEventDef[] = [];

  // 1. Footsteps (5 surfaces × light/heavy + stop scuff)
  const surfaces = ['stone', 'dirt', 'grass', 'wood', 'water'] as const;
  for (const s of surfaces) {
    events.push({
      id: `footstep.${s}.light`,
      clips: [`sw:step.${s}.l.0`, `sw:step.${s}.l.1`, `sw:step.${s}.l.2`],
      bus: 'sfx',
      priority: 3,
      volume: s === 'water' ? 0.34 : 0.24,
      volumeJitter: 0.04,
      pitchJitter: 0.08,
      attenuation: 'footstep',
      groupId: 'footstep',
      maxInstances: 3,
      cooldownMs: 110,
      coalesceRadius: 2.5,
    });
    events.push({
      id: `footstep.${s}.heavy`,
      clips: [`sw:step.${s}.h.0`, `sw:step.${s}.h.1`, `sw:step.${s}.h.2`],
      bus: 'sfx',
      priority: 3,
      volume: s === 'water' ? 0.42 : 0.32,
      volumeJitter: 0.05,
      pitchJitter: 0.06,
      attenuation: 'footstep',
      groupId: 'footstep',
      maxInstances: 3,
      cooldownMs: 120,
      coalesceRadius: 2.5,
    });
  }
  events.push({
    id: 'footstep.stop',
    clips: ['sw:step.stop'],
    bus: 'sfx',
    priority: 4,
    volume: 0.16,
    pitchJitter: 0.1,
    attenuation: 'footstep',
    maxInstances: 1,
    cooldownMs: 260,
  });

  // 2. Normal Attacks (melee & ranged differentiated by archetype)
  for (const style of ['vanguard', 'bruiser', 'assassin', 'minion'] as const) {
    const isMinion = style === 'minion';
    events.push({
      id: `attack.melee.${style}`,
      clips: [`sw:melee.${style}.0`, `sw:melee.${style}.1`],
      bus: 'combat',
      priority: isMinion ? 2 : 1,
      volume: isMinion ? 0.18 : 0.46,
      volumeJitter: 0.04,
      pitchJitter: 0.07,
      attenuation: 'close-combat',
      groupId: isMinion ? 'minion-atk' : 'hero-atk',
      maxInstances: isMinion ? 2 : 4,
      cooldownMs: isMinion ? 130 : 50,
      coalesceRadius: isMinion ? 7 : 2,
    });
  }
  for (const style of ['bow', 'arcane', 'starlight', 'minion', 'siege'] as const) {
    const isMinion = style === 'minion';
    events.push({
      id: `attack.ranged.${style}`,
      clips: [`sw:ranged.${style}.0`, `sw:ranged.${style}.1`],
      bus: 'combat',
      priority: isMinion ? 2 : 1,
      volume: isMinion ? 0.16 : style === 'siege' ? 0.52 : 0.4,
      volumeJitter: 0.04,
      pitchJitter: 0.06,
      attenuation: 'close-combat',
      groupId: isMinion ? 'minion-atk' : 'hero-atk',
      maxInstances: isMinion ? 2 : 4,
      cooldownMs: isMinion ? 140 : 45,
      coalesceRadius: isMinion ? 8 : 2,
    });
  }

  // 3. Impacts / Hits
  for (const kind of ['physical', 'heavy', 'magic', 'true', 'shield', 'miss'] as const) {
    events.push({
      id: `attack.hit.${kind}`,
      clips: [`sw:hit.${kind}.0`, `sw:hit.${kind}.1`],
      bus: 'combat',
      priority: kind === 'heavy' ? 1 : 2,
      volume: kind === 'heavy' ? 0.58 : kind === 'miss' ? 0.28 : 0.36,
      volumeJitter: 0.05,
      pitchJitter: 0.08,
      attenuation: 'close-combat',
      groupId: kind === 'heavy' ? 'hit-heavy' : 'hit-norm',
      maxInstances: kind === 'heavy' ? 3 : 4,
      cooldownMs: kind === 'heavy' ? 70 : 65,
      coalesceRadius: 4.5,
    });
  }

  // 4. Skills (11 elemental/mechanic families, multi-stage)
  const skillSpecs: readonly [string, string, number, number, string, boolean?][] = [
    ['skill.fire.cast', 'sw:skill.fire-cast', 1, 0.62, 'ability-standard'],
    ['skill.fire.hit', 'sw:skill.fire-hit', 1, 0.58, 'ability-standard'],
    ['skill.frost.cast', 'sw:skill.frost-cast', 1, 0.54, 'ability-standard'],
    ['skill.frost.loop', 'sw:skill.frost-loop', 2, 0.28, 'ability-standard', true],
    ['skill.lightning.cast', 'sw:skill.lightning-cast', 1, 0.6, 'ability-standard'],
    ['skill.arcane.cast', 'sw:skill.arcane-cast', 1, 0.52, 'ability-standard'],
    ['skill.arcane.detonate', 'sw:skill.arcane-detonate', 1, 0.66, 'ability-standard'],
    ['skill.nature.heal', 'sw:skill.nature-heal', 1, 0.48, 'ability-standard'],
    ['skill.shadow.cast', 'sw:skill.shadow-cast', 1, 0.5, 'ability-standard'],
    ['skill.shadow.loop', 'sw:skill.shadow-loop', 2, 0.28, 'ability-standard', true],
    ['skill.shadow.execute', 'sw:skill.shadow-execute', 0, 0.72, 'ability-standard'],
    ['skill.light.cast', 'sw:skill.light-cast', 1, 0.5, 'ability-standard'],
    ['skill.light.loop', 'sw:skill.light-loop', 2, 0.26, 'ability-standard', true],
    ['skill.light.cleanse', 'sw:skill.light-cleanse', 0, 0.56, 'ability-standard'],
    ['skill.physical.shockwave', 'sw:skill.physical-shockwave', 1, 0.62, 'ability-standard'],
    ['skill.physical.hook', 'sw:skill.physical-hook', 1, 0.56, 'ability-standard'],
    ['skill.physical.cleave', 'sw:skill.physical-cleave', 1, 0.64, 'ability-standard'],
    ['skill.physical.whirlwind', 'sw:skill.physical-whirlwind', 2, 0.34, 'close-combat', true],
    ['skill.physical.wallslam', 'sw:skill.physical-wallslam', 0, 0.78, 'ability-standard'],
    ['skill.warp.blink', 'sw:skill.warp-blink', 1, 0.52, 'ability-standard'],
    ['skill.warp.hexgate.channel', 'sw:skill.hexgate-channel', 0, 0.46, 'structure'],
    ['skill.warp.hexgate.launch', 'sw:skill.hexgate-launch', 0, 0.62, 'structure'],
    ['skill.warp.hexgate.land', 'sw:skill.hexgate-land', 0, 0.58, 'structure'],
    ['skill.gravity.snare', 'sw:skill.gravity-snare', 1, 0.56, 'ability-standard'],
    ['skill.shield.apply', 'sw:skill.shield-apply', 1, 0.44, 'ability-standard'],
    ['skill.shield.break', 'sw:skill.shield-break', 0, 0.64, 'ability-standard'],
    ['skill.shield.stasis', 'sw:skill.stasis', 0, 0.62, 'ability-standard'],
  ];
  for (const [id, clip, prio, vol, atten, loop] of skillSpecs) {
    events.push({
      id,
      clips: [clip],
      bus: 'combat',
      priority: prio as 0 | 1 | 2,
      volume: vol,
      pitchJitter: loop ? 0.02 : 0.06,
      attenuation: atten,
      loop: loop ?? false,
      fadeInSec: loop ? 0.14 : 0.005,
      fadeOutSec: loop ? 0.25 : 0.08,
      maxInstances: loop ? 2 : 4,
      cooldownMs: loop ? 0 : 60,
    });
  }

  // 5. Structures & Towers
  events.push(
    {
      id: 'tower.lockon',
      clips: ['sw:tower.lockon'],
      bus: 'ui',
      priority: 0,
      volume: 0.58,
      spatial: false,
      cooldownMs: 700,
    },
    {
      id: 'tower.fire',
      clips: ['sw:tower.fire'],
      bus: 'combat',
      priority: 1,
      volume: 0.56,
      pitchJitter: 0.05,
      attenuation: 'structure',
      maxInstances: 3,
      cooldownMs: 120,
    },
    {
      id: 'tower.hit.hero',
      clips: ['sw:tower.hit-hero'],
      bus: 'combat',
      priority: 0,
      volume: 0.62,
      attenuation: 'structure',
    },
    {
      id: 'tower.hit.minion',
      clips: ['sw:tower.hit-minion'],
      bus: 'combat',
      priority: 2,
      volume: 0.28,
      attenuation: 'structure',
      cooldownMs: 110,
      maxInstances: 2,
    },
    {
      id: 'structure.hit',
      clips: ['sw:tower.struct-hit'],
      bus: 'combat',
      priority: 2,
      volume: 0.36,
      attenuation: 'structure',
      cooldownMs: 120,
      coalesceRadius: 6,
    },
    {
      id: 'structure.hit.backdoor',
      clips: ['sw:tower.struct-backdoor'],
      bus: 'combat',
      priority: 1,
      volume: 0.42,
      attenuation: 'structure',
      cooldownMs: 180,
    },
    {
      id: 'structure.destroy',
      clips: ['sw:tower.destroy'],
      bus: 'combat',
      priority: 0,
      volume: 0.85,
      attenuation: 'ability-global',
    },
    {
      id: 'nexus.destroy',
      clips: ['sw:tower.nexus-destroy'],
      bus: 'combat',
      priority: 0,
      volume: 0.95,
      spatial: false,
    },
  );

  // 6. Combat Outcomes & Objectives
  events.push(
    {
      id: 'cc.stun',
      clips: ['sw:out.cc-stun'],
      bus: 'combat',
      priority: 1,
      volume: 0.48,
      attenuation: 'close-combat',
      cooldownMs: 120,
    },
    {
      id: 'cc.root',
      clips: ['sw:out.cc-root'],
      bus: 'combat',
      priority: 1,
      volume: 0.44,
      attenuation: 'close-combat',
      cooldownMs: 120,
    },
    {
      id: 'cc.silence',
      clips: ['sw:out.cc-silence'],
      bus: 'combat',
      priority: 1,
      volume: 0.46,
      attenuation: 'close-combat',
      cooldownMs: 120,
    },
    {
      id: 'unit.death.hero',
      clips: ['sw:out.hero-death'],
      bus: 'combat',
      priority: 0,
      volume: 0.72,
      attenuation: 'ability-global',
    },
    {
      id: 'unit.death.minion',
      clips: ['sw:out.minion-death'],
      bus: 'combat',
      priority: 2,
      volume: 0.24,
      attenuation: 'close-combat',
      cooldownMs: 110,
      maxInstances: 2,
      coalesceRadius: 6,
    },
    {
      id: 'unit.respawn',
      clips: ['sw:out.respawn'],
      bus: 'voice',
      priority: 1,
      volume: 0.48,
      attenuation: 'ability-standard',
    },
    {
      id: 'unit.levelup',
      clips: ['sw:out.levelup'],
      bus: 'ui',
      priority: 0,
      volume: 0.56,
      spatial: false,
    },
    {
      id: 'rune.telegraph',
      clips: ['sw:out.rune-telegraph'],
      bus: 'ui',
      priority: 1,
      volume: 0.42,
      spatial: false,
      cooldownMs: 5000,
    },
    {
      id: 'rune.capture',
      clips: ['sw:out.rune-capture'],
      bus: 'combat',
      priority: 0,
      volume: 0.68,
      attenuation: 'ability-global',
    },
  );

  // 7. UI Feedback
  events.push(
    {
      id: 'ui.order.move',
      clips: ['sw:ui.move'],
      bus: 'ui',
      priority: 0,
      volume: 0.34,
      spatial: false,
      pitchJitter: 0.05,
      cooldownMs: 60,
    },
    {
      id: 'ui.order.attack',
      clips: ['sw:ui.attack'],
      bus: 'ui',
      priority: 0,
      volume: 0.38,
      spatial: false,
      cooldownMs: 60,
    },
    {
      id: 'ui.shop.buy',
      clips: ['sw:ui.buy'],
      bus: 'ui',
      priority: 0,
      volume: 0.48,
      spatial: false,
    },
    {
      id: 'ui.shop.sell',
      clips: ['sw:ui.sell'],
      bus: 'ui',
      priority: 0,
      volume: 0.42,
      spatial: false,
    },
    {
      id: 'ui.click',
      clips: ['sw:ui.click'],
      bus: 'ui',
      priority: 0,
      volume: 0.32,
      spatial: false,
      cooldownMs: 50,
    },
    {
      id: 'ui.ability.denied',
      clips: ['sw:ui.denied'],
      bus: 'ui',
      priority: 0,
      volume: 0.34,
      spatial: false,
      cooldownMs: 220,
    },
  );

  // 8. 4-Layer Environment
  events.push(
    {
      id: 'env.brush.rustle',
      clips: ['sw:env.brush.rustle'],
      bus: 'ambient',
      priority: 3,
      volume: 0.36,
      pitchJitter: 0.1,
      attenuation: 'footstep',
      cooldownMs: 320,
    },
    {
      id: 'env.detail.bird',
      clips: ['sw:env.detail.bird.0', 'sw:env.detail.bird.1', 'sw:env.detail.bird.2'],
      bus: 'ambient',
      priority: 4,
      volume: 0.24,
      pitchJitter: 0.08,
      attenuation: 'ambient-wide',
      maxInstances: 2,
    },
    {
      id: 'env.detail.cricket',
      clips: ['sw:env.detail.cricket'],
      bus: 'ambient',
      priority: 4,
      volume: 0.18,
      pitchJitter: 0.06,
      attenuation: 'ambient-wide',
      maxInstances: 2,
    },
    {
      id: 'env.detail.waterdrop',
      clips: ['sw:env.detail.waterdrop'],
      bus: 'ambient',
      priority: 4,
      volume: 0.2,
      pitchJitter: 0.14,
      attenuation: 'ambient-river',
      maxInstances: 2,
    },
    {
      id: 'env.detail.lava.bubble',
      clips: ['sw:env.detail.lava.bubble'],
      bus: 'ambient',
      priority: 4,
      volume: 0.26,
      pitchJitter: 0.12,
      attenuation: 'ambient-river',
      maxInstances: 2,
    },
    {
      id: 'env.detail.wind.gust',
      clips: ['sw:env.detail.wind.gust'],
      bus: 'ambient',
      priority: 4,
      volume: 0.22,
      pitchJitter: 0.08,
      attenuation: 'ambient-wide',
      maxInstances: 1,
    },
  );

  return events;
}
