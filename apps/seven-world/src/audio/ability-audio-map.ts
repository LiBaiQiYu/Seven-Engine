/**
 * Exact ability-ID to semantic audio-event routing table covering all 35 hero abilities
 * and 6 active items. Enforces the hard invariant that `stage === 'loop'` ONLY returns
 * a true seamless loop event (`loop: true` in `sfx-skill-events.ts`).
 */

export type AbilityAudioStage = 'cast' | 'prep' | 'detonate' | 'loop';

interface AbilityAudioRoute {
  readonly cast?: string | undefined;
  readonly prep?: string | undefined;
  readonly detonate?: string | undefined;
  readonly loop?: string | undefined;
}

export const ABILITY_AUDIO_MAP: Readonly<Record<string, AbilityAudioRoute>> = {
  // Vanguard (壁垒先驱)
  van_q_wave: { cast: 'skill.vanguard.shockwave' },
  van_w_slam: { cast: 'skill.physical.cleave' },
  van_e_quake: { prep: 'skill.vanguard.quake.prep', detonate: 'skill.vanguard.quake.boom' },
  van_r_leap: { cast: 'skill.vanguard.leap' },
  van_d_aegis: { cast: 'skill.light.cleanse' },

  // Bruiser (裂潮斗士)
  bru_q_hook: { cast: 'skill.physical.hook' },
  bru_w_maelstrom: { cast: 'skill.physical.cleave', loop: 'skill.physical.whirlwind' },
  bru_e_rush: { cast: 'skill.bruiser.rush' },
  bru_r_cleave: { prep: 'skill.bruiser.cleave.prep', detonate: 'skill.physical.cleave' },
  bru_d_grit: { cast: 'skill.bruiser.roar' },

  // Controller (深渊织法者)
  con_q_orb: { cast: 'skill.arcane.cast' },
  con_w_snare: { prep: 'skill.gravity.snare', detonate: 'skill.gravity.lock' },
  con_e_frost: { cast: 'skill.frost.cast', loop: 'skill.frost.loop' },
  con_r_pulse: { prep: 'skill.arcane.silence.prep', detonate: 'skill.arcane.detonate' },
  con_d_blink: { cast: 'skill.warp.blink' },

  // Marksman (潮汐游侠)
  mar_q_pierce: { cast: 'skill.bow.pierce' },
  mar_w_flare: { prep: 'skill.bow.flare', detonate: 'skill.fire.hit' },
  mar_e_roll: { cast: 'skill.bow.roll' },
  mar_r_volley: { cast: 'skill.bow.volley.cast', loop: 'skill.bow.volley.loop' },
  mar_d_stride: { cast: 'skill.bow.roll' },

  // Assassin (暗影刃舞者)
  ass_q_shuriken: { cast: 'skill.shadow.shuriken' },
  ass_w_step: { cast: 'skill.shadow.step', detonate: 'skill.shadow.cast' },
  ass_e_smoke: { cast: 'skill.shadow.smoke', loop: 'skill.shadow.loop' },
  ass_r_execute: { cast: 'skill.shadow.step', detonate: 'skill.shadow.execute' },
  ass_d_veil: { cast: 'skill.shadow.cast' },

  // Enchanter (星穹司祭)
  enc_q_lumen: { cast: 'skill.light.cast' },
  enc_w_ward: { cast: 'skill.shield.apply' },
  enc_e_mend: { cast: 'skill.nature.heal' },
  enc_r_sanctuary: { cast: 'skill.light.sanctuary', loop: 'skill.light.loop' },
  enc_d_cleanse: { cast: 'skill.light.cleanse' },

  // Enigma (谜团 — Cosmic Void suite)
  eni_q_malefice: { cast: 'skill.void.malefice' },
  eni_w_eidolons: { cast: 'skill.void.summon' },
  eni_e_pulse: { cast: 'skill.void.pulse.cast', loop: 'skill.void.pulse.loop' },
  eni_r_blackhole: { cast: 'skill.void.blackhole.open', loop: 'skill.void.blackhole.loop' },
  eni_d_void_shift: { cast: 'skill.void.blink' },

  // Active items
  active_force_staff: { cast: 'skill.warp.force' },
  active_purifier_locket: { cast: 'skill.light.cleanse' },
  active_rift_gauntlet: { prep: 'skill.gravity.snare', detonate: 'skill.arcane.detonate' },
  active_blink_dagger: { cast: 'skill.warp.blink' },
  active_stasis_hourglass: { cast: 'skill.shield.stasis' },
  active_starlight_scanner: { cast: 'skill.radar.scan' },
};

function fallbackLoopEvent(id: string): string {
  if (id.includes('eni_') || id.includes('void') || id.includes('pulse')) {
    return 'skill.void.pulse.loop';
  }
  if (id.includes('frost') || id.includes('ice')) return 'skill.frost.loop';
  if (id.includes('volley') || id.includes('arrow')) return 'skill.bow.volley.loop';
  if (id.includes('maelstrom') || id.includes('whirlwind')) return 'skill.physical.whirlwind';
  if (id.includes('light') || id.includes('sanctuary') || id.includes('heal')) {
    return 'skill.light.loop';
  }
  return 'skill.shadow.loop';
}

export function resolveAbilityEvent(abilityId: string, stage: AbilityAudioStage): string {
  const entry = ABILITY_AUDIO_MAP[abilityId];
  if (entry) {
    if (stage === 'loop') return entry.loop ?? fallbackLoopEvent(abilityId);
    if (stage === 'detonate') return entry.detonate ?? entry.cast ?? 'skill.arcane.detonate';
    if (stage === 'prep') return entry.prep ?? entry.cast ?? 'skill.arcane.cast';
    return entry.cast ?? entry.prep ?? 'skill.arcane.cast';
  }
  const id = abilityId.toLowerCase();
  if (stage === 'loop') return fallbackLoopEvent(id);
  if (stage === 'detonate') {
    if (id.includes('fire') || id.includes('ember')) return 'skill.fire.hit';
    if (id.includes('execute')) return 'skill.shadow.execute';
    return 'skill.arcane.detonate';
  }
  if (id.includes('fire') || id.includes('ember')) return 'skill.fire.cast';
  if (id.includes('frost') || id.includes('ice')) return 'skill.frost.cast';
  if (id.includes('light') || id.includes('lumen')) return 'skill.light.cast';
  if (id.includes('shadow') || id.includes('smoke')) return 'skill.shadow.cast';
  if (id.includes('heal') || id.includes('mend')) return 'skill.nature.heal';
  if (id.includes('hook') || id.includes('pull')) return 'skill.physical.hook';
  if (id.includes('wave') || id.includes('quake')) return 'skill.physical.shockwave';
  if (id.includes('snare') || id.includes('root')) return 'skill.gravity.snare';
  if (id.includes('blink') || id.includes('dash')) return 'skill.warp.blink';
  if (id.includes('void') || id.includes('blackhole')) return 'skill.void.pulse.cast';
  return 'skill.arcane.cast';
}

export function resolveDashEvent(heroId: string | null, dist: number): string {
  if (heroId === 'hero_vanguard') return 'skill.vanguard.leap';
  if (heroId === 'hero_bruiser') return dist < 7.2 ? 'skill.warp.force' : 'skill.bruiser.rush';
  if (heroId === 'hero_marksman') return dist < 7.0 ? 'skill.warp.force' : 'skill.bow.roll';
  if (heroId === 'hero_assassin') return 'skill.shadow.step';
  if (heroId === 'hero_enigma') return 'skill.void.blink';
  return dist < 7.2 ? 'skill.warp.force' : 'skill.warp.blink';
}

export function resolveWindupEvent(heroId: string | null, abilityId: string): string {
  if (heroId === 'hero_enigma' || abilityId.startsWith('eni_')) return 'skill.cast.windup.void';
  if (
    heroId === 'hero_vanguard' ||
    heroId === 'hero_bruiser' ||
    heroId === 'hero_marksman' ||
    heroId === 'hero_assassin'
  ) {
    return 'skill.cast.windup.physical';
  }
  return 'skill.cast.windup.arcane';
}

const ABILITY_HIT_EVENTS: Readonly<Record<string, string>> = {
  mar_q_pierce: 'skill.bow.pierce.hit',
  con_q_orb: 'skill.arcane.hit',
  ass_q_shuriken: 'skill.shadow.shuriken.hit',
  enc_q_lumen: 'skill.light.hit',
  van_q_wave: 'attack.hit.heavy',
};

const ZONE_DOT_ABILITIES: ReadonlySet<string> = new Set([
  'bru_w_maelstrom',
  'con_e_frost',
  'mar_r_volley',
  'ass_e_smoke',
  'enc_r_sanctuary',
  'eni_e_pulse',
  'eni_r_blackhole',
]);

export function resolveAbilityHitEvent(abilityId: string): string | null {
  return ABILITY_HIT_EVENTS[abilityId] ?? null;
}

export function isZoneDotAbility(abilityId: string): boolean {
  return ZONE_DOT_ABILITIES.has(abilityId);
}
