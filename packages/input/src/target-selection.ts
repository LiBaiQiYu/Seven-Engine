import type { Vec3Like } from '@ure/math';

/**
 * Engine-independent Target Selection, Right-Click Context Resolution, Attack-Move Target
 * Acquisition, and RTS/MOBA Control Group Management (ADR-0028).
 */

export type EntityTeamId = string;
export type TargetEntityKind = 'hero' | 'unit' | 'structure' | 'interactable';
export type AttackMovePriority = 'closest-to-unit' | 'closest-to-cursor' | 'lowest-hp';

export interface TargetableEntity {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly team: EntityTeamId;
  readonly kind: TargetEntityKind;
  readonly alive: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly selectable?: boolean | undefined;
  readonly targetable?: boolean | undefined;
}

export type RightClickResolutionKind = 'attack' | 'follow' | 'interact' | 'move' | 'none';

export interface RightClickResolution {
  readonly kind: RightClickResolutionKind;
  readonly targetId: string | null;
}

function isHostileTeam(
  controlledTeam: EntityTeamId,
  candidateTeam: EntityTeamId,
  neutralTeam: EntityTeamId = 'neutral',
): boolean {
  return candidateTeam !== controlledTeam && candidateTeam !== neutralTeam;
}

/**
 * Resolve MOBA right-click context behavior without coupling to any specific game or renderer:
 * 1. UI active/blocked -> `none` (preserve UI interaction, no world command)
 * 2. Enemy alive & targetable -> `attack`
 * 3. Interactable object -> `interact`
 * 4. Allied unit/hero -> `follow`
 * 5. Ground / empty space -> `move`
 */
export function resolveRightClickContext(
  hitTarget: TargetableEntity | null,
  controlledTeam: EntityTeamId,
  uiBlocked: boolean,
  neutralTeam: EntityTeamId = 'neutral',
): RightClickResolution {
  if (uiBlocked) {
    return { kind: 'none', targetId: null };
  }
  if (!hitTarget || !hitTarget.alive) {
    return { kind: 'move', targetId: null };
  }
  if (hitTarget.kind === 'interactable') {
    return { kind: 'interact', targetId: hitTarget.id };
  }
  if (
    hitTarget.targetable !== false &&
    isHostileTeam(controlledTeam, hitTarget.team, neutralTeam)
  ) {
    return { kind: 'attack', targetId: hitTarget.id };
  }
  if (hitTarget.team === controlledTeam) {
    return { kind: 'follow', targetId: hitTarget.id };
  }
  return { kind: 'move', targetId: null };
}

/**
 * Select the highest-priority valid hostile target within `acquisitionRange` according to the
 * configured targeting rule (`closest-to-unit`, `closest-to-cursor`, or `lowest-hp`).
 */
export function acquireAttackMoveTarget(
  unitPos: Vec3Like,
  cursorPos: Vec3Like | null,
  acquisitionRange: number,
  candidates: readonly TargetableEntity[],
  controlledTeam: EntityTeamId,
  priority: AttackMovePriority = 'closest-to-unit',
  neutralTeam: EntityTeamId = 'neutral',
): TargetableEntity | null {
  let best: TargetableEntity | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!c || !c.alive || c.targetable === false) continue;
    if (c.kind === 'interactable') continue;
    if (!isHostileTeam(controlledTeam, c.team, neutralTeam)) continue;

    const distToUnit = Math.hypot(c.x - unitPos.x, c.z - unitPos.z) - c.radius;
    if (distToUnit > acquisitionRange) continue;

    let score = distToUnit;
    if (priority === 'closest-to-cursor' && cursorPos) {
      score = Math.hypot(c.x - cursorPos.x, c.z - cursorPos.z) - c.radius;
    } else if (priority === 'lowest-hp') {
      score = c.hp + distToUnit * 1e-3;
    }

    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * Manages unit selection, main-hero shortcut (`F1`), sub-group cycling (`Tab`), and numbered
 * control groups (`1–9` / `Ctrl+1–9`) with zero DOM or game-engine dependencies.
 */
export class TargetSelectionSystem {
  private mainHeroId: string | null = null;
  private selectedUnitIds: string[] = [];
  private activeIndex = 0;
  private inspectedTargetId: string | null = null;
  private readonly controlGroups = new Map<number, readonly string[]>();

  public setMainHero(unitId: string | null): void {
    this.mainHeroId = unitId;
    if (unitId && this.selectedUnitIds.length === 0) {
      this.selectedUnitIds = [unitId];
      this.activeIndex = 0;
    }
  }

  public getMainHeroId(): string | null {
    return this.mainHeroId;
  }

  public selectUnits(unitIds: readonly string[]): void {
    const deduped: string[] = [];
    for (const id of unitIds) {
      if (id && !deduped.includes(id)) deduped.push(id);
    }
    this.selectedUnitIds = deduped;
    this.activeIndex = 0;
  }

  public selectMainHero(): boolean {
    if (!this.mainHeroId) return false;
    this.selectedUnitIds = [this.mainHeroId];
    this.activeIndex = 0;
    return true;
  }

  public getSelectedUnitIds(): readonly string[] {
    return this.selectedUnitIds;
  }

  public hasMultipleSelected(): boolean {
    return this.selectedUnitIds.length > 1;
  }

  public getActiveUnitId(): string | null {
    return this.selectedUnitIds[this.activeIndex] ?? this.mainHeroId;
  }

  /** Cycle active focused unit within the current multi-unit selection (`Tab`). */
  public cycleSelectedUnit(): string | null {
    if (this.selectedUnitIds.length === 0) return this.mainHeroId;
    this.activeIndex = (this.activeIndex + 1) % this.selectedUnitIds.length;
    return this.selectedUnitIds[this.activeIndex] ?? null;
  }

  public setInspectedTarget(targetId: string | null): void {
    this.inspectedTargetId = targetId;
  }

  public getInspectedTargetId(): string | null {
    return this.inspectedTargetId;
  }

  /** Assign `Ctrl + 1..9` control group snapshot (defaults to current selection). */
  public assignControlGroup(slot: number, unitIds?: readonly string[]): boolean {
    if (!Number.isInteger(slot) || slot < 1 || slot > 9) return false;
    const source = unitIds ?? this.selectedUnitIds;
    if (source.length === 0) return false;
    this.controlGroups.set(slot, [...source]);
    return true;
  }

  /** Recall control group `1..9`, optionally pruning dead/removed units via `validIds`. */
  public recallControlGroup(slot: number, validIds?: ReadonlySet<string>): readonly string[] {
    const stored = this.controlGroups.get(slot);
    if (!stored || stored.length === 0) return [];
    const alive = validIds ? stored.filter((id) => validIds.has(id)) : [...stored];
    if (alive.length === 0) return [];
    this.selectUnits(alive);
    return this.selectedUnitIds;
  }

  public getControlGroup(slot: number): readonly string[] {
    return this.controlGroups.get(slot) ?? [];
  }

  public clearControlGroup(slot: number): void {
    this.controlGroups.delete(slot);
  }
}
