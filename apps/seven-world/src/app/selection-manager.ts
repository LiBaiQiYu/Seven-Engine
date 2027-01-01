import type { SimUnitSnapshot, SimWorldSnapshot } from '../sim/sim-types';

/**
 * Pure headless multi-unit selection manager (Layer 5 / testable in Node):
 * supports box selection, Shift add/toggle, double-click same-kind summon selection,
 * F1 main hero selection, Tab active focus cycling, and automatic dead-unit pruning.
 */

export const PLAYER_UNIT_ID = 1;

export function isControllableByPlayer(u: SimUnitSnapshot): boolean {
  if (!u.alive) return false;
  return u.isPlayer || (u.isSummon && u.ownerUnitId === PLAYER_UNIT_ID);
}

function sortControllable(units: readonly SimUnitSnapshot[]): SimUnitSnapshot[] {
  return [...units].sort((a, b) => {
    if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
    if (a.archetypeId !== b.archetypeId) return a.archetypeId < b.archetypeId ? -1 : 1;
    return a.id - b.id;
  });
}

export class SelectionManager {
  private selectedIds: number[] = [PLAYER_UNIT_ID];
  private activeUnitId: number = PLAYER_UNIT_ID;
  private previewIds: number[] = [];

  public getSelectedIds(): readonly number[] {
    return this.selectedIds;
  }

  public getActiveUnitId(): number {
    return this.activeUnitId;
  }

  public getPreviewIds(): readonly number[] {
    return this.previewIds;
  }

  public getSelectedUnits(snapshot: SimWorldSnapshot): SimUnitSnapshot[] {
    const map = new Map<number, SimUnitSnapshot>();
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (u && isControllableByPlayer(u)) map.set(u.id, u);
    }
    const list: SimUnitSnapshot[] = [];
    for (let i = 0; i < this.selectedIds.length; i++) {
      const u = map.get(this.selectedIds[i] ?? -1);
      if (u) list.push(u);
    }
    return sortControllable(list);
  }

  public getActiveUnit(snapshot: SimWorldSnapshot): SimUnitSnapshot | null {
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (u && u.id === this.activeUnitId && isControllableByPlayer(u)) return u;
    }
    return snapshot.units.find((u) => u.isPlayer) ?? null;
  }

  public isActiveUnitHero(snapshot: SimWorldSnapshot): boolean {
    const u = this.getActiveUnit(snapshot);
    return u ? u.isPlayer : true;
  }

  public syncWithSnapshot(snapshot: SimWorldSnapshot): void {
    const aliveMap = new Map<number, SimUnitSnapshot>();
    let playerUnit: SimUnitSnapshot | null = null;
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u) continue;
      if (u.isPlayer) playerUnit = u;
      if (isControllableByPlayer(u)) aliveMap.set(u.id, u);
    }

    const kept: number[] = [];
    for (let i = 0; i < this.selectedIds.length; i++) {
      const id = this.selectedIds[i];
      if (id !== undefined && aliveMap.has(id)) kept.push(id);
    }
    if (kept.length === 0) {
      const fallbackId = playerUnit?.id ?? PLAYER_UNIT_ID;
      this.selectedIds = [fallbackId];
      this.activeUnitId = fallbackId;
      return;
    }

    const ordered = sortControllable(
      kept.map((id) => aliveMap.get(id)).filter((u): u is SimUnitSnapshot => u !== undefined),
    );
    this.selectedIds = ordered.map((u) => u.id);
    if (!this.selectedIds.includes(this.activeUnitId)) {
      this.activeUnitId = this.selectedIds[0] ?? PLAYER_UNIT_ID;
    }
  }

  public selectSingle(unitId: number, snapshot: SimWorldSnapshot, additive = false): boolean {
    const target = snapshot.units.find((u) => u.id === unitId && isControllableByPlayer(u));
    if (!target) return false;

    if (additive) {
      const idx = this.selectedIds.indexOf(unitId);
      if (idx >= 0) {
        if (this.selectedIds.length > 1) {
          this.selectedIds = this.selectedIds.filter((id) => id !== unitId);
          if (this.activeUnitId === unitId) {
            this.activeUnitId = this.selectedIds[0] ?? PLAYER_UNIT_ID;
          }
        }
      } else {
        const nextIds = [...this.selectedIds, unitId];
        this.selectedIds = this.sortIds(nextIds, snapshot);
      }
      return true;
    }

    this.selectedIds = [unitId];
    this.activeUnitId = unitId;
    return true;
  }

  public focusInCurrentGroup(unitId: number, snapshot: SimWorldSnapshot): boolean {
    if (!this.selectedIds.includes(unitId)) {
      return this.selectSingle(unitId, snapshot, false);
    }
    const target = snapshot.units.find((u) => u.id === unitId && isControllableByPlayer(u));
    if (!target) return false;
    this.activeUnitId = unitId;
    return true;
  }

  public selectSameKind(unitId: number, snapshot: SimWorldSnapshot): boolean {
    const target = snapshot.units.find((u) => u.id === unitId && isControllableByPlayer(u));
    if (!target) return false;
    const same = sortControllable(
      snapshot.units.filter(
        (u) => isControllableByPlayer(u) && u.archetypeId === target.archetypeId,
      ),
    );
    if (same.length === 0) return false;
    this.selectedIds = same.map((u) => u.id);
    this.activeUnitId = target.id;
    return true;
  }

  public applyBoxSelection(
    unitIds: readonly number[],
    snapshot: SimWorldSnapshot,
    additive = false,
  ): boolean {
    const valid = snapshot.units.filter((u) => isControllableByPlayer(u) && unitIds.includes(u.id));
    if (valid.length === 0) {
      // Preserve current selection on empty marquee drags so players never lose control.
      return false;
    }
    const mergedSet = new Set<number>(additive ? this.selectedIds : []);
    for (let i = 0; i < valid.length; i++) {
      const u = valid[i];
      if (u) mergedSet.add(u.id);
    }
    this.selectedIds = this.sortIds([...mergedSet], snapshot);
    if (!additive || !this.selectedIds.includes(this.activeUnitId)) {
      this.activeUnitId = this.selectedIds[0] ?? PLAYER_UNIT_ID;
    }
    return true;
  }

  public selectMainHero(
    snapshot: SimWorldSnapshot,
  ): { readonly x: number; readonly y: number; readonly z: number } | null {
    const hero = snapshot.units.find((u) => u.isPlayer);
    const id = hero?.id ?? PLAYER_UNIT_ID;
    this.selectedIds = [id];
    this.activeUnitId = id;
    return hero ? { x: hero.x, y: hero.y, z: hero.z } : null;
  }

  public cycleActiveUnit(snapshot: SimWorldSnapshot): number {
    this.syncWithSnapshot(snapshot);
    if (this.selectedIds.length > 1) {
      const idx = this.selectedIds.indexOf(this.activeUnitId);
      const next = this.selectedIds[(idx + 1) % this.selectedIds.length] ?? this.activeUnitId;
      this.activeUnitId = next;
      return next;
    }
    const allControllable = sortControllable(snapshot.units.filter(isControllableByPlayer));
    if (allControllable.length > 1) {
      const idx = allControllable.findIndex((u) => u.id === this.activeUnitId);
      const next = allControllable[(idx + 1) % allControllable.length];
      if (next) {
        this.selectedIds = [next.id];
        this.activeUnitId = next.id;
        return next.id;
      }
    }
    return this.activeUnitId;
  }

  public setPreviewIds(ids: readonly number[]): void {
    this.previewIds = [...ids];
  }

  private sortIds(ids: readonly number[], snapshot: SimWorldSnapshot): number[] {
    const map = new Map<number, SimUnitSnapshot>();
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (u && isControllableByPlayer(u)) map.set(u.id, u);
    }
    return sortControllable(
      ids.map((id) => map.get(id)).filter((u): u is SimUnitSnapshot => u !== undefined),
    ).map((u) => u.id);
  }
}
