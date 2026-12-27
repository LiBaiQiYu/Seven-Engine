import type { SeededRandom } from '@ure/math';
import type { TeamId } from '../data/game-mode';
import type { ObjectiveAnchorDef } from '../data/map-blueprint';
import type { SimUnit } from './sim-types';

/** Shallow river Tidal Rune strategic objective system (Layer 2: headless). */

export const RUNE_FIRST_SPAWN_SEC = 45.0;
export const RUNE_TELEGRAPH_SEC = 10.0;
export const RUNE_RESPAWN_SEC = 62.0;
export const RUNE_CAPTURE_SEC = 2.5;
export const RUNE_GOLD_REWARD = 200;
export const RUNE_XP_REWARD = 120;

export type TidalRuneStateKind = 'cooldown' | 'telegraph' | 'active';

export interface TidalRuneSnapshot {
  readonly state: TidalRuneStateKind;
  readonly anchorId: string | null;
  readonly label: string | null;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly timerSec: number;
  readonly captureProgress: number;
  readonly capturingTeam: TeamId | null;
}

export interface TidalRuneCapturedResult {
  readonly team: TeamId;
  readonly anchorId: string;
  readonly x: number;
  readonly z: number;
  readonly gold: number;
  readonly xp: number;
}

export class ObjectiveSystem {
  private readonly anchors: readonly ObjectiveAnchorDef[];
  private state: TidalRuneStateKind = 'cooldown';
  private activeAnchor: ObjectiveAnchorDef | null = null;
  private timerSec = RUNE_FIRST_SPAWN_SEC - RUNE_TELEGRAPH_SEC;
  private captureElapsed = 0;
  private capturingTeam: TeamId | null = null;

  public constructor(anchors: readonly ObjectiveAnchorDef[]) {
    this.anchors = anchors;
    this.reset();
  }

  public reset(): void {
    this.state = 'cooldown';
    this.activeAnchor = null;
    this.timerSec = RUNE_FIRST_SPAWN_SEC - RUNE_TELEGRAPH_SEC;
    this.captureElapsed = 0;
    this.capturingTeam = null;
  }

  public tick(
    dt: number,
    rng: SeededRandom,
    units: readonly SimUnit[],
    overloadActive = false,
  ): TidalRuneCapturedResult | null {
    if (this.anchors.length === 0) return null;

    if (this.state === 'cooldown') {
      this.timerSec -= dt;
      if (this.timerSec <= 0) {
        const idx = rng.nextInt(0, this.anchors.length - 1);
        this.activeAnchor = this.anchors[idx] ?? this.anchors[0] ?? null;
        this.state = 'telegraph';
        this.timerSec = RUNE_TELEGRAPH_SEC;
      }
      return null;
    }

    if (this.state === 'telegraph') {
      this.timerSec -= dt;
      if (this.timerSec <= 0) {
        this.state = 'active';
        this.timerSec = 0;
        this.captureElapsed = 0;
        this.capturingTeam = null;
      }
      return null;
    }

    // Active: check uncontested hero presence inside capture radius.
    const anchor = this.activeAnchor;
    if (!anchor) return null;
    let blueHero = false;
    let redHero = false;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || !u.isHero) continue;
      if (Math.hypot(u.x - anchor.x, u.z - anchor.z) <= anchor.radius) {
        if (u.team === 'blue') blueHero = true;
        else redHero = true;
      }
    }

    if (blueHero && !redHero) {
      if (this.capturingTeam !== 'blue') {
        this.capturingTeam = 'blue';
        this.captureElapsed = 0;
      }
      this.captureElapsed += dt;
    } else if (redHero && !blueHero) {
      if (this.capturingTeam !== 'red') {
        this.capturingTeam = 'red';
        this.captureElapsed = 0;
      }
      this.captureElapsed += dt;
    } else {
      this.capturingTeam = null;
      this.captureElapsed = Math.max(0, this.captureElapsed - dt * 0.5);
    }

    if (this.capturingTeam && this.captureElapsed >= RUNE_CAPTURE_SEC) {
      const winnerTeam = this.capturingTeam;
      const result: TidalRuneCapturedResult = {
        team: winnerTeam,
        anchorId: anchor.id,
        x: anchor.x,
        z: anchor.z,
        gold: RUNE_GOLD_REWARD,
        xp: RUNE_XP_REWARD,
      };
      this.state = 'cooldown';
      this.activeAnchor = null;
      const respawnSec = overloadActive ? 46.0 : RUNE_RESPAWN_SEC;
      this.timerSec = Math.max(10, respawnSec - RUNE_TELEGRAPH_SEC);
      this.captureElapsed = 0;
      this.capturingTeam = null;
      return result;
    }
    return null;
  }

  public getSnapshot(): TidalRuneSnapshot {
    return {
      state: this.state,
      anchorId: this.activeAnchor?.id ?? null,
      label: this.activeAnchor?.label ?? null,
      x: this.activeAnchor?.x ?? 0,
      z: this.activeAnchor?.z ?? 0,
      radius: this.activeAnchor?.radius ?? 4.0,
      timerSec: Math.max(0, this.timerSec),
      captureProgress: Math.max(0, Math.min(1, this.captureElapsed / RUNE_CAPTURE_SEC)),
      capturingTeam: this.capturingTeam,
    };
  }
}
