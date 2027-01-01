import type { ProjectileVisualKind } from '../../sim/sim-types';
import { VFX_FRAME } from './vfx-atlas';

/**
 * Declarative visual spec catalog for projectiles, building attacks, hero palettes,
 * and all 35 hero ability VFX signatures (P1–P3).
 */

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type ProjectileMeshKind =
  | 'radiant-spear'
  | 'dire-meteor'
  | 'siege-shell'
  | 'arrow-bolt'
  | 'shuriken'
  | 'crystal-prism'
  | 'seismic-crest'
  | 'void-orb'
  | 'sphere';

export type TrailParticleKind =
  'none' | 'crystal' | 'ember' | 'frost' | 'void' | 'feather' | 'dust' | 'bleed' | 'wind';

export type ProjectileSpinMode = 'forward' | 'spin-y' | 'tumble' | 'roll-z';

export interface ProjectileVfxSpec {
  readonly id: string;
  readonly meshKind: ProjectileMeshKind;
  readonly coreColor: RgbColor;
  readonly trailColor: RgbColor;
  readonly trailHalfWidth: number;
  readonly coronaSize: number;
  readonly coronaFrame?: number | undefined;
  readonly trailParticleKind?: TrailParticleKind | undefined;
  readonly spinMode?: ProjectileSpinMode | undefined;
  readonly smokeTrail: boolean;
  readonly fireTrail: boolean;
  readonly flashIntensity: number;
  readonly flashRange: number;
}

export interface HeroVfxPalette {
  readonly heroId: string;
  readonly primary: RgbColor;
  readonly secondary: RgbColor;
  readonly accent: RgbColor;
  readonly dashKind: 'dust' | 'ember' | 'arcane' | 'wind' | 'shadow' | 'feather' | 'void';
}

export interface AbilityVfxStyle {
  readonly id: string;
  readonly heroId: string;
  readonly primary: RgbColor;
  readonly secondary: RgbColor;
  readonly burstFrame: number;
  readonly ringFrame: number;
  readonly flashIntensity: number;
  readonly flashRange: number;
  readonly theme:
    | 'seismic'
    | 'molten'
    | 'arcane'
    | 'frost'
    | 'silence'
    | 'wind'
    | 'flare'
    | 'shadow'
    | 'execute'
    | 'sanctuary'
    | 'void'
    | 'cleanse';
}

export const HERO_VFX_PALETTES: Readonly<Record<string, HeroVfxPalette>> = {
  hero_vanguard: {
    heroId: 'hero_vanguard',
    primary: { r: 0.42, g: 1.55, b: 2.55 },
    secondary: { r: 2.15, g: 1.65, b: 0.45 },
    accent: { r: 0.85, g: 2.15, b: 2.65 },
    dashKind: 'dust',
  },
  hero_bruiser: {
    heroId: 'hero_bruiser',
    primary: { r: 2.45, g: 0.78, b: 0.18 },
    secondary: { r: 1.95, g: 0.34, b: 0.12 },
    accent: { r: 2.65, g: 1.48, b: 0.32 },
    dashKind: 'ember',
  },
  hero_controller: {
    heroId: 'hero_controller',
    primary: { r: 1.65, g: 0.56, b: 2.65 },
    secondary: { r: 0.48, g: 1.85, b: 2.55 },
    accent: { r: 2.25, g: 1.05, b: 2.85 },
    dashKind: 'arcane',
  },
  hero_marksman: {
    heroId: 'hero_marksman',
    primary: { r: 0.42, g: 2.25, b: 1.38 },
    secondary: { r: 2.25, g: 1.95, b: 0.55 },
    accent: { r: 0.78, g: 2.45, b: 1.82 },
    dashKind: 'wind',
  },
  hero_assassin: {
    heroId: 'hero_assassin',
    primary: { r: 2.55, g: 0.32, b: 1.08 },
    secondary: { r: 0.85, g: 0.18, b: 1.42 },
    accent: { r: 2.8, g: 0.92, b: 1.45 },
    dashKind: 'shadow',
  },
  hero_enchanter: {
    heroId: 'hero_enchanter',
    primary: { r: 0.52, g: 2.1, b: 2.48 },
    secondary: { r: 2.25, g: 1.92, b: 0.72 },
    accent: { r: 0.65, g: 2.35, b: 1.82 },
    dashKind: 'feather',
  },
  hero_enigma: {
    heroId: 'hero_enigma',
    primary: { r: 1.12, g: 0.42, b: 2.65 },
    secondary: { r: 0.48, g: 0.22, b: 1.85 },
    accent: { r: 1.88, g: 0.82, b: 2.85 },
    dashKind: 'void',
  },
};

export const ABILITY_VFX_STYLES: Readonly<Record<string, AbilityVfxStyle>> = {
  // Vanguard (5)
  van_q_wave: {
    id: 'van_q_wave',
    heroId: 'hero_vanguard',
    primary: { r: 0.42, g: 1.55, b: 2.55 },
    secondary: { r: 2.05, g: 1.58, b: 0.52 },
    burstFrame: VFX_FRAME.BEAM_FLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 3.5,
    flashRange: 9,
    theme: 'seismic',
  },
  van_w_slam: {
    id: 'van_w_slam',
    heroId: 'hero_vanguard',
    primary: { r: 2.25, g: 1.45, b: 0.38 },
    secondary: { r: 0.45, g: 1.48, b: 2.35 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 5.0,
    flashRange: 11,
    theme: 'seismic',
  },
  van_e_quake: {
    id: 'van_e_quake',
    heroId: 'hero_vanguard',
    primary: { r: 2.35, g: 1.58, b: 0.36 },
    secondary: { r: 0.55, g: 1.55, b: 2.3 },
    burstFrame: VFX_FRAME.BEAM_FLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 6.2,
    flashRange: 13,
    theme: 'seismic',
  },
  van_r_leap: {
    id: 'van_r_leap',
    heroId: 'hero_vanguard',
    primary: { r: 0.55, g: 1.75, b: 2.65 },
    secondary: { r: 2.35, g: 1.82, b: 0.58 },
    burstFrame: VFX_FRAME.HEX_SHIELD,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 5.2,
    flashRange: 12,
    theme: 'seismic',
  },
  van_d_aegis: {
    id: 'van_d_aegis',
    heroId: 'hero_vanguard',
    primary: { r: 0.58, g: 2.05, b: 2.6 },
    secondary: { r: 2.3, g: 1.95, b: 0.72 },
    burstFrame: VFX_FRAME.HEX_SHIELD,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 4.0,
    flashRange: 9,
    theme: 'cleanse',
  },

  // Bruiser (5)
  bru_q_hook: {
    id: 'bru_q_hook',
    heroId: 'hero_bruiser',
    primary: { r: 2.55, g: 1.05, b: 0.24 },
    secondary: { r: 2.15, g: 0.42, b: 0.14 },
    burstFrame: VFX_FRAME.SPARK_DROP,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 4.0,
    flashRange: 9,
    theme: 'molten',
  },
  bru_w_maelstrom: {
    id: 'bru_w_maelstrom',
    heroId: 'hero_bruiser',
    primary: { r: 2.45, g: 0.72, b: 0.18 },
    secondary: { r: 2.05, g: 1.25, b: 0.28 },
    burstFrame: VFX_FRAME.FLAME_TONGUE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'molten',
  },
  bru_e_rush: {
    id: 'bru_e_rush',
    heroId: 'hero_bruiser',
    primary: { r: 2.5, g: 0.88, b: 0.2 },
    secondary: { r: 1.95, g: 0.35, b: 0.1 },
    burstFrame: VFX_FRAME.FLAME_TONGUE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 3.0,
    flashRange: 8,
    theme: 'molten',
  },
  bru_r_cleave: {
    id: 'bru_r_cleave',
    heroId: 'hero_bruiser',
    primary: { r: 2.75, g: 0.82, b: 0.16 },
    secondary: { r: 2.35, g: 0.36, b: 0.12 },
    burstFrame: VFX_FRAME.MOLTEN_SPLAT,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 7.4,
    flashRange: 15,
    theme: 'molten',
  },
  bru_d_grit: {
    id: 'bru_d_grit',
    heroId: 'hero_bruiser',
    primary: { r: 2.35, g: 1.28, b: 0.32 },
    secondary: { r: 0.55, g: 2.15, b: 1.45 },
    burstFrame: VFX_FRAME.HEAL_FEATHER,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 3.2,
    flashRange: 8,
    theme: 'cleanse',
  },

  // Controller (5)
  con_q_orb: {
    id: 'con_q_orb',
    heroId: 'hero_controller',
    primary: { r: 1.85, g: 0.55, b: 2.75 },
    secondary: { r: 0.52, g: 1.85, b: 2.55 },
    burstFrame: VFX_FRAME.CRYSTAL_SHARD,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.6,
    flashRange: 9,
    theme: 'arcane',
  },
  con_w_snare: {
    id: 'con_w_snare',
    heroId: 'hero_controller',
    primary: { r: 1.75, g: 0.52, b: 2.65 },
    secondary: { r: 2.25, g: 1.35, b: 2.85 },
    burstFrame: VFX_FRAME.CRYSTAL_SHARD,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 4.8,
    flashRange: 11,
    theme: 'arcane',
  },
  con_e_frost: {
    id: 'con_e_frost',
    heroId: 'hero_controller',
    primary: { r: 0.45, g: 1.85, b: 2.65 },
    secondary: { r: 0.85, g: 2.25, b: 2.55 },
    burstFrame: VFX_FRAME.FROST_STAR,
    ringFrame: VFX_FRAME.FROST_STAR,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'frost',
  },
  con_r_pulse: {
    id: 'con_r_pulse',
    heroId: 'hero_controller',
    primary: { r: 2.15, g: 0.62, b: 2.75 },
    secondary: { r: 1.45, g: 1.75, b: 2.65 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 6.8,
    flashRange: 15,
    theme: 'silence',
  },
  con_d_blink: {
    id: 'con_d_blink',
    heroId: 'hero_controller',
    primary: { r: 1.55, g: 0.65, b: 2.65 },
    secondary: { r: 0.55, g: 1.95, b: 2.55 },
    burstFrame: VFX_FRAME.ARCANE_RUNE,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.4,
    flashRange: 8,
    theme: 'arcane',
  },

  // Marksman (5)
  mar_q_pierce: {
    id: 'mar_q_pierce',
    heroId: 'hero_marksman',
    primary: { r: 0.42, g: 2.45, b: 1.48 },
    secondary: { r: 2.35, g: 2.05, b: 0.58 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 4.2,
    flashRange: 10,
    theme: 'wind',
  },
  mar_w_flare: {
    id: 'mar_w_flare',
    heroId: 'hero_marksman',
    primary: { r: 2.35, g: 2.15, b: 0.68 },
    secondary: { r: 0.48, g: 2.2, b: 1.55 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 5.8,
    flashRange: 14,
    theme: 'flare',
  },
  mar_e_roll: {
    id: 'mar_e_roll',
    heroId: 'hero_marksman',
    primary: { r: 0.52, g: 2.18, b: 1.45 },
    secondary: { r: 1.85, g: 2.25, b: 1.25 },
    burstFrame: VFX_FRAME.DUST_PUFF,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'wind',
  },
  mar_r_volley: {
    id: 'mar_r_volley',
    heroId: 'hero_marksman',
    primary: { r: 0.48, g: 2.35, b: 1.42 },
    secondary: { r: 2.28, g: 1.92, b: 0.55 },
    burstFrame: VFX_FRAME.SPARK_DROP,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'wind',
  },
  mar_d_stride: {
    id: 'mar_d_stride',
    heroId: 'hero_marksman',
    primary: { r: 0.65, g: 2.32, b: 1.52 },
    secondary: { r: 2.18, g: 2.02, b: 0.65 },
    burstFrame: VFX_FRAME.HEAL_FEATHER,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'wind',
  },

  // Assassin (5)
  ass_q_shuriken: {
    id: 'ass_q_shuriken',
    heroId: 'hero_assassin',
    primary: { r: 2.65, g: 0.34, b: 1.05 },
    secondary: { r: 1.65, g: 0.16, b: 0.42 },
    burstFrame: VFX_FRAME.BLADE_GLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 2.8,
    flashRange: 7,
    theme: 'shadow',
  },
  ass_w_step: {
    id: 'ass_w_step',
    heroId: 'hero_assassin',
    primary: { r: 2.35, g: 0.32, b: 1.28 },
    secondary: { r: 0.45, g: 0.16, b: 0.68 },
    burstFrame: VFX_FRAME.BLADE_GLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 4.0,
    flashRange: 9,
    theme: 'shadow',
  },
  ass_e_smoke: {
    id: 'ass_e_smoke',
    heroId: 'hero_assassin',
    primary: { r: 1.85, g: 0.28, b: 1.08 },
    secondary: { r: 0.24, g: 0.14, b: 0.32 },
    burstFrame: VFX_FRAME.SMOKE_PUFF,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'shadow',
  },
  ass_r_execute: {
    id: 'ass_r_execute',
    heroId: 'hero_assassin',
    primary: { r: 2.85, g: 0.38, b: 1.08 },
    secondary: { r: 2.65, g: 2.45, b: 2.55 },
    burstFrame: VFX_FRAME.BLADE_GLARE,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 7.5,
    flashRange: 14,
    theme: 'execute',
  },
  ass_d_veil: {
    id: 'ass_d_veil',
    heroId: 'hero_assassin',
    primary: { r: 2.15, g: 0.45, b: 1.48 },
    secondary: { r: 0.55, g: 0.2, b: 0.92 },
    burstFrame: VFX_FRAME.HEX_SHIELD,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.0,
    flashRange: 8,
    theme: 'shadow',
  },

  // Enchanter (5)
  enc_q_lumen: {
    id: 'enc_q_lumen',
    heroId: 'hero_enchanter',
    primary: { r: 0.65, g: 2.18, b: 2.58 },
    secondary: { r: 2.25, g: 1.98, b: 0.85 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.4,
    flashRange: 9,
    theme: 'sanctuary',
  },
  enc_w_ward: {
    id: 'enc_w_ward',
    heroId: 'hero_enchanter',
    primary: { r: 0.58, g: 2.12, b: 2.55 },
    secondary: { r: 2.15, g: 1.92, b: 0.72 },
    burstFrame: VFX_FRAME.HEX_SHIELD,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.0,
    flashRange: 8,
    theme: 'sanctuary',
  },
  enc_e_mend: {
    id: 'enc_e_mend',
    heroId: 'hero_enchanter',
    primary: { r: 0.48, g: 2.35, b: 1.72 },
    secondary: { r: 2.2, g: 1.95, b: 0.78 },
    burstFrame: VFX_FRAME.HEAL_FEATHER,
    ringFrame: VFX_FRAME.SHOCK_RING,
    flashIntensity: 2.8,
    flashRange: 8,
    theme: 'sanctuary',
  },
  enc_r_sanctuary: {
    id: 'enc_r_sanctuary',
    heroId: 'hero_enchanter',
    primary: { r: 0.58, g: 2.28, b: 2.05 },
    secondary: { r: 2.35, g: 1.98, b: 0.75 },
    burstFrame: VFX_FRAME.HEAL_FEATHER,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 5.0,
    flashRange: 13,
    theme: 'sanctuary',
  },
  enc_d_cleanse: {
    id: 'enc_d_cleanse',
    heroId: 'hero_enchanter',
    primary: { r: 0.72, g: 2.35, b: 2.45 },
    secondary: { r: 2.38, g: 2.05, b: 0.85 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 4.5,
    flashRange: 11,
    theme: 'cleanse',
  },

  // Enigma (5)
  eni_q_malefice: {
    id: 'eni_q_malefice',
    heroId: 'hero_enigma',
    primary: { r: 1.45, g: 0.48, b: 2.65 },
    secondary: { r: 2.15, g: 0.82, b: 2.85 },
    burstFrame: VFX_FRAME.VOID_WISP,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.6,
    flashRange: 9,
    theme: 'void',
  },
  eni_w_eidolons: {
    id: 'eni_w_eidolons',
    heroId: 'hero_enigma',
    primary: { r: 1.15, g: 0.42, b: 2.65 },
    secondary: { r: 0.58, g: 0.25, b: 1.95 },
    burstFrame: VFX_FRAME.VOID_WISP,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.0,
    flashRange: 8,
    theme: 'void',
  },
  eni_e_pulse: {
    id: 'eni_e_pulse',
    heroId: 'hero_enigma',
    primary: { r: 1.25, g: 0.36, b: 2.55 },
    secondary: { r: 0.58, g: 0.2, b: 1.82 },
    burstFrame: VFX_FRAME.VOID_WISP,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 0,
    flashRange: 0,
    theme: 'void',
  },
  eni_r_blackhole: {
    id: 'eni_r_blackhole',
    heroId: 'hero_enigma',
    primary: { r: 1.35, g: 0.52, b: 2.85 },
    secondary: { r: 2.1, g: 0.9, b: 2.95 },
    burstFrame: VFX_FRAME.STAR_FLARE,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 8.5,
    flashRange: 16,
    theme: 'void',
  },
  eni_d_void_shift: {
    id: 'eni_d_void_shift',
    heroId: 'hero_enigma',
    primary: { r: 1.18, g: 0.46, b: 2.65 },
    secondary: { r: 1.85, g: 0.78, b: 2.85 },
    burstFrame: VFX_FRAME.VOID_WISP,
    ringFrame: VFX_FRAME.ARCANE_RUNE,
    flashIntensity: 3.2,
    flashRange: 8,
    theme: 'void',
  },
};

export function resolveAbilityVfxStyle(
  abilityId: string,
  fallbackHeroId?: string | null,
): AbilityVfxStyle | null {
  const direct = ABILITY_VFX_STYLES[abilityId];
  if (direct) return direct;
  if (fallbackHeroId) {
    const pal = HERO_VFX_PALETTES[fallbackHeroId];
    if (pal) {
      return {
        id: abilityId || fallbackHeroId,
        heroId: fallbackHeroId,
        primary: pal.primary,
        secondary: pal.secondary,
        burstFrame: VFX_FRAME.STAR_FLARE,
        ringFrame: VFX_FRAME.SHOCK_RING,
        flashIntensity: 3.0,
        flashRange: 8,
        theme: 'arcane',
      };
    }
  }
  return null;
}

export const RADIANT_TOWER_SHOT_SPEC: ProjectileVfxSpec = {
  id: 'tower-shot.blue',
  meshKind: 'radiant-spear',
  coreColor: { r: 0.55, g: 2.25, b: 2.8 },
  trailColor: { r: 0.32, g: 1.65, b: 2.5 },
  trailHalfWidth: 0.28,
  coronaSize: 1.18,
  coronaFrame: VFX_FRAME.CRYSTAL_SHARD,
  trailParticleKind: 'crystal',
  spinMode: 'roll-z',
  smokeTrail: false,
  fireTrail: false,
  flashIntensity: 6.5,
  flashRange: 13.5,
};

export const DIRE_TOWER_SHOT_SPEC: ProjectileVfxSpec = {
  id: 'tower-shot.red',
  meshKind: 'dire-meteor',
  coreColor: { r: 2.75, g: 0.78, b: 0.22 },
  trailColor: { r: 2.45, g: 0.45, b: 0.14 },
  trailHalfWidth: 0.3,
  coronaSize: 1.24,
  coronaFrame: VFX_FRAME.STAR_FLARE,
  trailParticleKind: 'ember',
  spinMode: 'tumble',
  smokeTrail: true,
  fireTrail: true,
  flashIntensity: 7.2,
  flashRange: 14.0,
};

export const SIEGE_SHELL_SPEC: ProjectileVfxSpec = {
  id: 'siege-shell',
  meshKind: 'siege-shell',
  coreColor: { r: 2.55, g: 1.05, b: 0.28 },
  trailColor: { r: 2.1, g: 0.72, b: 0.2 },
  trailHalfWidth: 0.22,
  coronaSize: 0.88,
  coronaFrame: VFX_FRAME.STAR_FLARE,
  trailParticleKind: 'ember',
  spinMode: 'tumble',
  smokeTrail: true,
  fireTrail: true,
  flashIntensity: 3.4,
  flashRange: 8.5,
};

export const STRUCTURE_BOLT_BLUE_SPEC: ProjectileVfxSpec = {
  id: 'structure-bolt.blue',
  meshKind: 'sphere',
  coreColor: { r: 0.45, g: 1.85, b: 2.55 },
  trailColor: { r: 0.35, g: 1.45, b: 2.25 },
  trailHalfWidth: 0.15,
  coronaSize: 0.68,
  coronaFrame: VFX_FRAME.STAR_FLARE,
  trailParticleKind: 'crystal',
  spinMode: 'forward',
  smokeTrail: false,
  fireTrail: false,
  flashIntensity: 0,
  flashRange: 0,
};

export const STRUCTURE_BOLT_RED_SPEC: ProjectileVfxSpec = {
  id: 'structure-bolt.red',
  meshKind: 'sphere',
  coreColor: { r: 2.55, g: 0.68, b: 0.45 },
  trailColor: { r: 2.2, g: 0.48, b: 0.32 },
  trailHalfWidth: 0.15,
  coronaSize: 0.68,
  coronaFrame: VFX_FRAME.STAR_FLARE,
  trailParticleKind: 'ember',
  spinMode: 'forward',
  smokeTrail: false,
  fireTrail: false,
  flashIntensity: 0,
  flashRange: 0,
};

const SKILLSHOT_SPECS: Readonly<Record<string, ProjectileVfxSpec>> = {
  van_q_wave: {
    id: 'van_q_wave',
    meshKind: 'seismic-crest',
    coreColor: { r: 0.42, g: 1.55, b: 2.75 },
    trailColor: { r: 0.38, g: 1.42, b: 2.45 },
    trailHalfWidth: 0.4,
    coronaSize: 1.25,
    coronaFrame: VFX_FRAME.BEAM_FLARE,
    trailParticleKind: 'dust',
    spinMode: 'forward',
    smokeTrail: false,
    fireTrail: false,
    flashIntensity: 3.5,
    flashRange: 9,
  },
  con_q_orb: {
    id: 'con_q_orb',
    meshKind: 'crystal-prism',
    coreColor: { r: 1.85, g: 0.55, b: 2.95 },
    trailColor: { r: 1.52, g: 0.48, b: 2.62 },
    trailHalfWidth: 0.24,
    coronaSize: 1.1,
    coronaFrame: VFX_FRAME.ARCANE_RUNE,
    trailParticleKind: 'crystal',
    spinMode: 'roll-z',
    smokeTrail: false,
    fireTrail: false,
    flashIntensity: 3.6,
    flashRange: 9,
  },
  mar_q_pierce: {
    id: 'mar_q_pierce',
    meshKind: 'arrow-bolt',
    coreColor: { r: 0.42, g: 2.55, b: 1.55 },
    trailColor: { r: 0.4, g: 2.15, b: 1.32 },
    trailHalfWidth: 0.22,
    coronaSize: 0.95,
    coronaFrame: VFX_FRAME.STAR_FLARE,
    trailParticleKind: 'wind',
    spinMode: 'forward',
    smokeTrail: false,
    fireTrail: false,
    flashIntensity: 4.2,
    flashRange: 10,
  },
  ass_q_shuriken: {
    id: 'ass_q_shuriken',
    meshKind: 'shuriken',
    coreColor: { r: 2.85, g: 0.34, b: 1.05 },
    trailColor: { r: 2.35, g: 0.28, b: 0.88 },
    trailHalfWidth: 0.2,
    coronaSize: 0.9,
    coronaFrame: VFX_FRAME.BLADE_GLARE,
    trailParticleKind: 'bleed',
    spinMode: 'spin-y',
    smokeTrail: false,
    fireTrail: false,
    flashIntensity: 2.8,
    flashRange: 7,
  },
  enc_q_lumen: {
    id: 'enc_q_lumen',
    meshKind: 'crystal-prism',
    coreColor: { r: 0.65, g: 2.25, b: 2.75 },
    trailColor: { r: 0.58, g: 1.98, b: 2.48 },
    trailHalfWidth: 0.22,
    coronaSize: 1.05,
    coronaFrame: VFX_FRAME.STAR_FLARE,
    trailParticleKind: 'feather',
    spinMode: 'roll-z',
    smokeTrail: false,
    fireTrail: false,
    flashIntensity: 3.4,
    flashRange: 9,
  },
};

export function resolveProjectileVfxSpec(
  kind: ProjectileVisualKind,
  team: 'blue' | 'red',
  damageType: 'physical' | 'magical' | 'true',
  isAutoAttack: boolean,
  abilityId = '',
  sourceHeroId: string | null = null,
  sourceArchetypeId: string | null = null,
): ProjectileVfxSpec {
  if (kind === 'tower-shot') {
    return team === 'blue' ? RADIANT_TOWER_SHOT_SPEC : DIRE_TOWER_SHOT_SPEC;
  }
  if (kind === 'siege-shell') {
    return SIEGE_SHELL_SPEC;
  }
  if (kind === 'structure-bolt') {
    return team === 'blue' ? STRUCTURE_BOLT_BLUE_SPEC : STRUCTURE_BOLT_RED_SPEC;
  }
  if (!isAutoAttack && abilityId) {
    const skillSpec = SKILLSHOT_SPECS[abilityId];
    if (skillSpec) return skillSpec;
  }
  if (isAutoAttack) {
    if (sourceHeroId === 'hero_marksman') {
      return {
        id: 'auto.marksman',
        meshKind: 'arrow-bolt',
        coreColor: { r: 0.45, g: 2.2, b: 1.3 },
        trailColor: { r: 0.38, g: 1.85, b: 1.08 },
        trailHalfWidth: 0.12,
        coronaSize: 0.52,
        coronaFrame: VFX_FRAME.STAR_FLARE,
        trailParticleKind: 'wind',
        spinMode: 'forward',
        smokeTrail: false,
        fireTrail: false,
        flashIntensity: 0,
        flashRange: 0,
      };
    }
    if (sourceHeroId === 'hero_controller') {
      return {
        id: 'auto.controller',
        meshKind: 'crystal-prism',
        coreColor: { r: 1.75, g: 0.62, b: 2.65 },
        trailColor: { r: 1.45, g: 0.52, b: 2.25 },
        trailHalfWidth: 0.14,
        coronaSize: 0.58,
        coronaFrame: VFX_FRAME.CRYSTAL_SHARD,
        trailParticleKind: 'crystal',
        spinMode: 'roll-z',
        smokeTrail: false,
        fireTrail: false,
        flashIntensity: 0,
        flashRange: 0,
      };
    }
    if (sourceHeroId === 'hero_enchanter') {
      return {
        id: 'auto.enchanter',
        meshKind: 'crystal-prism',
        coreColor: { r: 0.72, g: 2.15, b: 2.55 },
        trailColor: { r: 0.62, g: 1.88, b: 2.25 },
        trailHalfWidth: 0.13,
        coronaSize: 0.56,
        coronaFrame: VFX_FRAME.STAR_FLARE,
        trailParticleKind: 'feather',
        spinMode: 'roll-z',
        smokeTrail: false,
        fireTrail: false,
        flashIntensity: 0,
        flashRange: 0,
      };
    }
    if (sourceHeroId === 'hero_enigma' || sourceArchetypeId === 'summon_eidolon') {
      return {
        id: 'auto.enigma',
        meshKind: 'void-orb',
        coreColor: { r: 1.15, g: 0.42, b: 2.75 },
        trailColor: { r: 0.92, g: 0.34, b: 2.25 },
        trailHalfWidth: 0.14,
        coronaSize: 0.58,
        coronaFrame: VFX_FRAME.VOID_WISP,
        trailParticleKind: 'void',
        spinMode: 'spin-y',
        smokeTrail: false,
        fireTrail: false,
        flashIntensity: 0,
        flashRange: 0,
      };
    }
    if (sourceArchetypeId === 'minion_ranged') {
      const mc = team === 'blue' ? { r: 0.45, g: 1.55, b: 2.45 } : { r: 2.35, g: 0.62, b: 0.32 };
      return {
        id: `auto.minion_ranged.${team}`,
        meshKind: 'sphere',
        coreColor: mc,
        trailColor: { r: mc.r * 0.85, g: mc.g * 0.85, b: mc.b * 0.85 },
        trailHalfWidth: 0.1,
        coronaSize: 0.48,
        coronaFrame: VFX_FRAME.GLOW,
        trailParticleKind: 'none',
        spinMode: 'forward',
        smokeTrail: false,
        fireTrail: false,
        flashIntensity: 0,
        flashRange: 0,
      };
    }
    return {
      id: 'unit-auto',
      meshKind: 'sphere',
      coreColor: { r: 2.4, g: 1.85, b: 0.48 },
      trailColor: { r: 2.1, g: 1.55, b: 0.38 },
      trailHalfWidth: 0.13,
      coronaSize: 0.6,
      coronaFrame: VFX_FRAME.GLOW,
      trailParticleKind: 'none',
      spinMode: 'forward',
      smokeTrail: false,
      fireTrail: false,
      flashIntensity: 0,
      flashRange: 0,
    };
  }
  const col =
    damageType === 'true'
      ? { r: 2.4, g: 2.5, b: 2.7 }
      : damageType === 'magical'
        ? { r: 1.95, g: 0.72, b: 2.8 }
        : team === 'blue'
          ? { r: 0.45, g: 1.85, b: 2.7 }
          : { r: 2.7, g: 0.55, b: 0.62 };
  return {
    id: `skillshot.${damageType}.${team}`,
    meshKind: 'sphere',
    coreColor: col,
    trailColor: { r: col.r * 0.88, g: col.g * 0.88, b: col.b * 0.88 },
    trailHalfWidth: 0.26,
    coronaSize: 1.05,
    coronaFrame: VFX_FRAME.STAR_FLARE,
    trailParticleKind: 'none',
    spinMode: 'forward',
    smokeTrail: false,
    fireTrail: false,
    flashIntensity: 0,
    flashRange: 0,
  };
}
