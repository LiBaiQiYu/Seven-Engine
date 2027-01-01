/** Declarative game mode & command contracts for Seven World (Layer 1: zero runtime deps). */

export type TeamId = 'blue' | 'red';

export interface ShopRulesConfig {
  readonly allowAtFountain: boolean;
  readonly allowWhileDead: boolean;
  readonly airdropWindowSec: number;
}

export interface GameModeConfig {
  readonly id: 'aram-3v3' | 'aram-5v5' | 'classic-3lane';
  readonly teamSize: number;
  readonly startingLevel: number;
  readonly startingGold: number;
  readonly allowRecall: boolean;
  readonly shopRules: ShopRulesConfig;
  readonly passiveGoldPerSec: number;
  readonly passiveXpPerSec: number;
  readonly xpShareRadius: number;
  readonly nonLastHitGoldRatio: number;
  readonly maxActiveItems: number;
  readonly augmentLevels: readonly number[];
  readonly overloadStartSec: number;
  readonly respawnSecFormula: 'aram-fast' | 'classic';
}

export const ARAM_3V3_MODE: GameModeConfig = {
  id: 'aram-3v3',
  teamSize: 3,
  startingLevel: 3,
  startingGold: 1200,
  allowRecall: false,
  shopRules: {
    allowAtFountain: true,
    allowWhileDead: true,
    airdropWindowSec: 10,
  },
  passiveGoldPerSec: 5,
  passiveXpPerSec: 6,
  xpShareRadius: 18,
  nonLastHitGoldRatio: 0.4,
  maxActiveItems: 2,
  augmentLevels: [0, 5, 10, 14],
  overloadStartSec: 14 * 60,
  respawnSecFormula: 'aram-fast',
};

export const ARAM_5V5_MODE: GameModeConfig = {
  ...ARAM_3V3_MODE,
  id: 'aram-5v5',
  teamSize: 5,
};

export type M0CommandKind =
  'move' | 'stop' | 'toggleStructure' | 'switchTeam' | 'teleport' | 'useGate';

export type SimCommandKind =
  | M0CommandKind
  | 'attackUnit'
  | 'attackStructure'
  | 'attackMove'
  | 'pickupRune'
  | 'castAbility'
  | 'buyItem'
  | 'sellItem'
  | 'useItem'
  | 'restartMatch'
  | 'toggleWaveMode'
  | 'resetDummies'
  | 'pickHero'
  | 'rerollHero'
  | 'pickAugment'
  | 'rerollAugment'
  | 'setTeamSize'
  | 'setDayNightMode';

export type SimCommandPayloadValue = number | string | boolean | readonly number[];

export interface SimCommand {
  readonly tick: number;
  readonly actorId: number;
  readonly kind: SimCommandKind;
  readonly payload: Readonly<Record<string, SimCommandPayloadValue>>;
}
