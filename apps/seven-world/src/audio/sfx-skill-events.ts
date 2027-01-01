import type { AudioEventDef } from '@ure/audio';

interface SkillEventSpec {
  readonly id: string;
  readonly clips: readonly string[];
  readonly prio: 0 | 1 | 2;
  readonly vol: number;
  readonly atten: string;
  readonly loop?: boolean | undefined;
  readonly pitchJitter?: number | undefined;
  readonly cooldownMs?: number | undefined;
  readonly maxInstances?: number | undefined;
  readonly reverbSend?: number | undefined;
}

/**
 * Declarative skill & hero-signature event catalog for Seven World MOBA.
 * Every non-loop event binds 2 distinct clips; every `loop: true` event binds a seamless loop.
 */
export function buildSevenWorldSkillEvents(): AudioEventDef[] {
  const dual = (base: string): readonly string[] => [`${base}.0`, `${base}.1`];

  const specs: readonly SkillEventSpec[] = [
    // Core elemental & mechanic families (backward-compatible IDs)
    {
      id: 'skill.fire.cast',
      clips: dual('sw:skill.fire-cast'),
      prio: 1,
      vol: 0.62,
      atten: 'ability-standard',
    },
    {
      id: 'skill.fire.hit',
      clips: dual('sw:skill.fire-hit'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
    },
    {
      id: 'skill.frost.cast',
      clips: dual('sw:skill.frost-cast'),
      prio: 1,
      vol: 0.54,
      atten: 'ability-standard',
    },
    {
      id: 'skill.frost.loop',
      clips: ['sw:skill.frost-loop'],
      prio: 2,
      vol: 0.28,
      atten: 'ability-standard',
      loop: true,
    },
    {
      id: 'skill.lightning.cast',
      clips: dual('sw:skill.lightning-cast'),
      prio: 1,
      vol: 0.6,
      atten: 'ability-standard',
    },
    {
      id: 'skill.arcane.cast',
      clips: dual('sw:skill.arcane-cast'),
      prio: 1,
      vol: 0.52,
      atten: 'ability-standard',
    },
    {
      id: 'skill.arcane.detonate',
      clips: dual('sw:skill.arcane-detonate'),
      prio: 1,
      vol: 0.66,
      atten: 'ability-standard',
    },
    {
      id: 'skill.nature.heal',
      clips: dual('sw:skill.nature-heal'),
      prio: 1,
      vol: 0.48,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shadow.cast',
      clips: dual('sw:skill.shadow-cast'),
      prio: 1,
      vol: 0.5,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shadow.loop',
      clips: ['sw:skill.shadow-loop'],
      prio: 2,
      vol: 0.28,
      atten: 'ability-standard',
      loop: true,
    },
    {
      id: 'skill.shadow.execute',
      clips: dual('sw:skill.shadow-execute'),
      prio: 0,
      vol: 0.72,
      atten: 'ability-standard',
    },
    {
      id: 'skill.light.cast',
      clips: dual('sw:skill.light-cast'),
      prio: 1,
      vol: 0.5,
      atten: 'ability-standard',
    },
    {
      id: 'skill.light.loop',
      clips: ['sw:skill.light-loop'],
      prio: 2,
      vol: 0.26,
      atten: 'ability-standard',
      loop: true,
    },
    {
      id: 'skill.light.cleanse',
      clips: dual('sw:skill.light-cleanse'),
      prio: 0,
      vol: 0.56,
      atten: 'ability-standard',
    },
    {
      id: 'skill.physical.shockwave',
      clips: dual('sw:skill.physical-shockwave'),
      prio: 1,
      vol: 0.62,
      atten: 'ability-standard',
    },
    {
      id: 'skill.physical.hook',
      clips: dual('sw:skill.physical-hook'),
      prio: 1,
      vol: 0.56,
      atten: 'ability-standard',
    },
    {
      id: 'skill.physical.cleave',
      clips: dual('sw:skill.physical-cleave'),
      prio: 1,
      vol: 0.64,
      atten: 'ability-standard',
    },
    {
      id: 'skill.physical.whirlwind',
      clips: ['sw:skill.physical-whirlwind'],
      prio: 2,
      vol: 0.34,
      atten: 'close-combat',
      loop: true,
    },
    {
      id: 'skill.physical.wallslam',
      clips: dual('sw:skill.physical-wallslam'),
      prio: 0,
      vol: 0.78,
      atten: 'ability-standard',
    },
    {
      id: 'skill.warp.blink',
      clips: dual('sw:skill.warp-blink'),
      prio: 1,
      vol: 0.52,
      atten: 'ability-standard',
    },
    {
      id: 'skill.warp.hexgate.channel',
      clips: ['sw:skill.hexgate-channel'],
      prio: 0,
      vol: 0.46,
      atten: 'structure',
    },
    {
      id: 'skill.warp.hexgate.launch',
      clips: ['sw:skill.hexgate-launch'],
      prio: 0,
      vol: 0.62,
      atten: 'structure',
    },
    {
      id: 'skill.warp.hexgate.land',
      clips: ['sw:skill.hexgate-land'],
      prio: 0,
      vol: 0.58,
      atten: 'structure',
    },
    {
      id: 'skill.gravity.snare',
      clips: dual('sw:skill.gravity-snare'),
      prio: 1,
      vol: 0.56,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shield.apply',
      clips: dual('sw:skill.shield-apply'),
      prio: 1,
      vol: 0.44,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shield.break',
      clips: dual('sw:skill.shield-break'),
      prio: 0,
      vol: 0.64,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shield.stasis',
      clips: ['sw:skill.stasis'],
      prio: 0,
      vol: 0.64,
      atten: 'ability-standard',
    },

    // Vanguard signatures
    {
      id: 'skill.vanguard.shockwave',
      clips: dual('sw:sig.vanguard-shockwave'),
      prio: 1,
      vol: 0.64,
      atten: 'ability-standard',
    },
    {
      id: 'skill.vanguard.quake.prep',
      clips: dual('sw:sig.vanguard-quake-prep'),
      prio: 1,
      vol: 0.44,
      atten: 'ability-standard',
    },
    {
      id: 'skill.vanguard.quake.boom',
      clips: dual('sw:sig.vanguard-quake-boom'),
      prio: 0,
      vol: 0.72,
      atten: 'ability-standard',
    },
    {
      id: 'skill.vanguard.leap',
      clips: dual('sw:sig.vanguard-leap'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
    },

    // Bruiser signatures
    {
      id: 'skill.physical.hook.latch',
      clips: dual('sw:sig.physical-hook-latch'),
      prio: 0,
      vol: 0.62,
      atten: 'ability-standard',
    },
    {
      id: 'skill.bruiser.rush',
      clips: dual('sw:sig.bruiser-rush'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
    },
    {
      id: 'skill.bruiser.cleave.prep',
      clips: dual('sw:sig.bruiser-cleave-prep'),
      prio: 1,
      vol: 0.42,
      atten: 'ability-standard',
    },
    {
      id: 'skill.bruiser.roar',
      clips: dual('sw:sig.bruiser-roar'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
    },

    // Controller signatures
    {
      id: 'skill.arcane.silence.prep',
      clips: dual('sw:sig.arcane-silence-prep'),
      prio: 1,
      vol: 0.48,
      atten: 'ability-standard',
    },
    {
      id: 'skill.gravity.lock',
      clips: dual('sw:sig.gravity-lock'),
      prio: 1,
      vol: 0.6,
      atten: 'ability-standard',
    },

    // Marksman signatures
    {
      id: 'skill.bow.pierce',
      clips: dual('sw:sig.bow-pierce'),
      prio: 1,
      vol: 0.64,
      atten: 'ability-standard',
    },
    {
      id: 'skill.bow.flare',
      clips: dual('sw:sig.bow-flare'),
      prio: 1,
      vol: 0.52,
      atten: 'ability-standard',
    },
    {
      id: 'skill.bow.roll',
      clips: dual('sw:sig.bow-roll'),
      prio: 1,
      vol: 0.44,
      atten: 'close-combat',
    },
    {
      id: 'skill.bow.volley.cast',
      clips: dual('sw:sig.bow-volley-cast'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
    },
    {
      id: 'skill.bow.volley.loop',
      clips: ['sw:sig.bow-volley-loop'],
      prio: 2,
      vol: 0.34,
      atten: 'ability-standard',
      loop: true,
    },

    // Assassin signatures
    {
      id: 'skill.shadow.shuriken',
      clips: dual('sw:sig.shadow-shuriken'),
      prio: 1,
      vol: 0.52,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shadow.step',
      clips: dual('sw:sig.shadow-step'),
      prio: 1,
      vol: 0.56,
      atten: 'ability-standard',
    },
    {
      id: 'skill.shadow.smoke',
      clips: dual('sw:sig.shadow-smoke'),
      prio: 1,
      vol: 0.5,
      atten: 'ability-standard',
    },

    // Enchanter signatures
    {
      id: 'skill.light.sanctuary',
      clips: dual('sw:sig.light-sanctuary'),
      prio: 0,
      vol: 0.62,
      atten: 'ability-standard',
    },

    // Enigma Cosmic Void suite
    {
      id: 'skill.void.malefice',
      clips: dual('sw:sig.void-malefice'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
      pitchJitter: 0.03,
    },
    {
      id: 'skill.void.summon',
      clips: dual('sw:sig.void-summon'),
      prio: 1,
      vol: 0.5,
      atten: 'ability-standard',
      cooldownMs: 110,
    },
    {
      id: 'skill.void.pulse.cast',
      clips: dual('sw:sig.void-pulse-cast'),
      prio: 1,
      vol: 0.58,
      atten: 'ability-standard',
    },
    {
      id: 'skill.void.pulse.loop',
      clips: ['sw:sig.void-pulse-loop'],
      prio: 2,
      vol: 0.34,
      atten: 'ability-standard',
      loop: true,
    },
    {
      id: 'skill.void.blackhole.open',
      clips: ['sw:sig.void-blackhole-open'],
      prio: 0,
      vol: 0.84,
      atten: 'ability-global',
      reverbSend: 0.32,
    },
    {
      id: 'skill.void.blackhole.loop',
      clips: ['sw:sig.void-blackhole-loop'],
      prio: 0,
      vol: 0.52,
      atten: 'ability-global',
      loop: true,
      reverbSend: 0.36,
    },
    {
      id: 'skill.void.blackhole.collapse',
      clips: ['sw:sig.void-blackhole-collapse'],
      prio: 0,
      vol: 0.78,
      atten: 'ability-global',
      reverbSend: 0.28,
    },
    {
      id: 'skill.void.blink',
      clips: dual('sw:sig.void-blink'),
      prio: 1,
      vol: 0.56,
      atten: 'ability-standard',
    },

    // Tactical items, skillshot hit confirmations, wall ricochet & cast-point windups
    {
      id: 'skill.bow.pierce.hit',
      clips: dual('sw:sig.bow-pierce-hit'),
      prio: 1,
      vol: 0.62,
      atten: 'close-combat',
      cooldownMs: 55,
    },
    {
      id: 'skill.arcane.hit',
      clips: dual('sw:sig.arcane-hit'),
      prio: 1,
      vol: 0.56,
      atten: 'close-combat',
      cooldownMs: 55,
    },
    {
      id: 'skill.shadow.shuriken.hit',
      clips: dual('sw:sig.shadow-shuriken-hit'),
      prio: 1,
      vol: 0.54,
      atten: 'close-combat',
      cooldownMs: 55,
    },
    {
      id: 'skill.light.hit',
      clips: dual('sw:sig.light-hit'),
      prio: 1,
      vol: 0.52,
      atten: 'close-combat',
      cooldownMs: 55,
    },
    {
      id: 'skill.warp.force',
      clips: dual('sw:sig.warp-force'),
      prio: 1,
      vol: 0.52,
      atten: 'ability-standard',
    },
    {
      id: 'skill.radar.scan',
      clips: dual('sw:sig.radar-scan'),
      prio: 1,
      vol: 0.5,
      atten: 'ability-standard',
    },
    {
      id: 'skill.projectile.wall',
      clips: dual('sw:sig.projectile-wall'),
      prio: 2,
      vol: 0.36,
      atten: 'close-combat',
      cooldownMs: 75,
      maxInstances: 3,
    },
    {
      id: 'skill.cast.windup.physical',
      clips: ['sw:sig.windup-physical'],
      prio: 1,
      vol: 0.24,
      atten: 'close-combat',
      cooldownMs: 120,
    },
    {
      id: 'skill.cast.windup.arcane',
      clips: ['sw:sig.windup-arcane'],
      prio: 1,
      vol: 0.24,
      atten: 'close-combat',
      cooldownMs: 120,
    },
    {
      id: 'skill.cast.windup.void',
      clips: ['sw:sig.windup-void'],
      prio: 1,
      vol: 0.26,
      atten: 'close-combat',
      cooldownMs: 120,
    },
  ];

  return specs.map((s) => ({
    id: s.id,
    clips: s.clips,
    bus: 'combat',
    priority: s.prio,
    volume: s.vol,
    volumeJitter: s.loop ? 0.01 : 0.03,
    pitchJitter: s.pitchJitter ?? (s.loop ? 0.015 : 0.05),
    attenuation: s.atten,
    loop: s.loop ?? false,
    reverbSend: s.reverbSend ?? 0.2,
    fadeInSec: s.loop ? 0.14 : 0.005,
    fadeOutSec: s.loop ? 0.25 : 0.08,
    maxInstances: s.maxInstances ?? (s.loop ? 2 : 4),
    cooldownMs: s.cooldownMs ?? (s.loop ? 0 : 60),
  }));
}
