import { describe, expect, it } from 'vitest';
import {
  DOTA2_KEYBIND_PRESET,
  KEYBIND_STORAGE_KEY,
  KeybindManager,
  LOL_KEYBIND_PRESET,
  type StorageLike,
} from '../../apps/seven-world/src/app/keybindings';
import { SelectionManager } from '../../apps/seven-world/src/app/selection-manager';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import type { SimUnitSnapshot, SimWorldSnapshot } from '../../apps/seven-world/src/sim/sim-types';
import { SimWorld } from '../../apps/seven-world/src/sim/sim-world';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function makeMockUnit(overrides: Partial<SimUnitSnapshot> & { id: number }): SimUnitSnapshot {
  return {
    archetypeId: 'summon_eidolon',
    label: '虚灵',
    team: 'blue',
    isPlayer: false,
    isHero: false,
    isAi: false,
    isDummy: false,
    isSummon: true,
    ownerUnitId: 1,
    channeling: false,
    channelProgress: 0,
    castPhase: 'none',
    castAbilityId: null,
    castLabel: null,
    castSlot: null,
    castRemainingSec: 0,
    castDurationSec: 0,
    castProgress: 0,
    heroId: null,
    role: null,
    tintHex: 0x7c3aed,
    augmentIds: [],
    level: 1,
    alive: true,
    x: 0,
    y: 0,
    z: 0,
    prevX: 0,
    prevY: 0,
    prevZ: 0,
    yaw: 0,
    prevYaw: 0,
    radius: 0.45,
    hp: 200,
    maxHp: 200,
    shield: 0,
    moveSpeed: 5,
    attackPhase: 'idle',
    behaviorState: 'idle',
    attackWindupSec: 0.15,
    attackBackswingSec: 0.2,
    debuffFlags: [],
    stunned: false,
    inStasis: false,
    inBrushStealth: false,
    visibleToActiveTeam: true,
    revealedInFog: false,
    stats: {
      maxHp: 200,
      attackDamage: 24,
      abilityPower: 0,
      armor: 10,
      magicResist: 10,
      moveSpeed: 5,
      attackSpeed: 1,
      attackRange: 5,
      cooldownHaste: 0,
      tenacity: 0,
    },
    respawnRemaining: 0,
    ...overrides,
  };
}

function makeSnapWithUnits(units: SimUnitSnapshot[]): SimWorldSnapshot {
  const base = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 1234, {
    matchLoop: false,
    aiHeroes: false,
    playerHeroId: 'hero_enigma',
  }).getSnapshot();
  return { ...base, units };
}

describe('Seven World — Multi-Unit SelectionManager & Dota 2 / LoL KeybindManager', () => {
  it('supports box selection ordering, empty box preservation, Shift toggle, double-click same-kind, F1 hero, Tab cycling & dead pruning', () => {
    const hero = makeMockUnit({
      id: 1,
      archetypeId: 'hero_enigma',
      label: '谜团',
      isPlayer: true,
      isHero: true,
      isSummon: false,
      ownerUnitId: null,
    });
    const e1 = makeMockUnit({ id: 5001 });
    const e2 = makeMockUnit({ id: 5002 });
    const e3 = makeMockUnit({ id: 5003 });
    const enemy = makeMockUnit({ id: 9001, team: 'red', ownerUnitId: 2 });
    const snap = makeSnapWithUnits([hero, e1, e2, e3, enemy]);

    const sel = new SelectionManager();
    expect(sel.getSelectedIds()).toEqual([1]);
    expect(sel.isActiveUnitHero(snap)).toBe(true);

    // Box selection sorts hero first, ignores enemy units
    expect(sel.applyBoxSelection([5003, 9001, 5001, 1], snap, false)).toBe(true);
    expect(sel.getSelectedIds()).toEqual([1, 5001, 5003]);
    expect(sel.getActiveUnitId()).toBe(1);

    // Empty marquee drag preserves current selection
    expect(sel.applyBoxSelection([9001], snap, false)).toBe(false);
    expect(sel.getSelectedIds()).toEqual([1, 5001, 5003]);

    // Shift+click toggles unit in/out of selection
    sel.selectSingle(5002, snap, true);
    expect(sel.getSelectedIds()).toEqual([1, 5001, 5002, 5003]);
    sel.selectSingle(5001, snap, true);
    expect(sel.getSelectedIds()).toEqual([1, 5002, 5003]);

    // Tab cycles active focus within selection
    expect(sel.cycleActiveUnit(snap)).toBe(5002);
    expect(sel.isActiveUnitHero(snap)).toBe(false);
    expect(sel.cycleActiveUnit(snap)).toBe(5003);
    expect(sel.cycleActiveUnit(snap)).toBe(1);

    // Double-click summon selects all alive controllable summons of the same archetype
    sel.selectSameKind(5002, snap);
    expect(sel.getSelectedIds()).toEqual([5001, 5002, 5003]);
    expect(sel.getActiveUnitId()).toBe(5002);

    // Dead summon pruning falls back to hero when all selected summons expire
    const deadSnap = makeSnapWithUnits([
      hero,
      { ...e1, alive: false },
      { ...e2, alive: false },
      { ...e3, alive: false },
    ]);
    sel.syncWithSnapshot(deadSnap);
    expect(sel.getSelectedIds()).toEqual([1]);
    expect(sel.getActiveUnitId()).toBe(1);

    // F1 selects main hero and returns coordinates
    sel.selectSingle(5002, snap, false);
    const pos = sel.selectMainHero(snap);
    expect(pos).toEqual({ x: 0, y: 0, z: 0 });
    expect(sel.getSelectedIds()).toEqual([1]);
  });

  it('supports Dota 2 & LoL default presets (both F1 main hero), free rebinding, conflict resolution & persistence', () => {
    const storage = createMemoryStorage();
    const kb = new KeybindManager(storage);

    // Defaults to Dota 2 with F1 main hero
    expect(kb.getPreset()).toBe('dota2');
    expect(kb.getCode('selectHero')).toBe('F1');
    expect(kb.getCode('item1')).toBe(DOTA2_KEYBIND_PRESET.item1);
    expect(kb.getCode('shop')).toBe('KeyB');
    expect(kb.getCode('useGate')).toBe('KeyG');

    // Switch to LoL preset
    const castMode = kb.applyPreset('lol');
    expect(castMode).toBe('quick-cast-indicator');
    expect(kb.getPreset()).toBe('lol');
    expect(kb.getCode('selectHero')).toBe('F1');
    expect(kb.getCode('item1')).toBe(LOL_KEYBIND_PRESET.item1);
    expect(kb.getCode('shop')).toBe('KeyP');
    expect(kb.getCode('useGate')).toBe('KeyB');

    // Custom rebind automatically clears conflicting action
    const res = kb.setBinding('item1', 'KeyQ');
    expect(res.clearedAction).toBe('abilityQ');
    expect(kb.getCode('item1')).toBe('KeyQ');
    expect(kb.getCode('abilityQ')).toBeNull();
    expect(kb.getPreset()).toBe('custom');

    // Persistence round-trip
    expect(storage.getItem(KEYBIND_STORAGE_KEY)).not.toBeNull();
    const reloaded = new KeybindManager(storage);
    expect(reloaded.getPreset()).toBe('custom');
    expect(reloaded.getCode('item1')).toBe('KeyQ');
    expect(reloaded.getCode('abilityQ')).toBeNull();

    // Reset restores base LoL preset
    reloaded.resetCurrentPreset();
    expect(reloaded.getPreset()).toBe('lol');
    expect(reloaded.getCode('abilityQ')).toBe('KeyQ');
    expect(reloaded.getCode('item1')).toBe('Digit1');
  });
});
