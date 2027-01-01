import type { CastMode } from './input-controller';

/**
 * Pure headless keybinding manager supporting Dota 2 & LoL default presets plus
 * full free rebinding with automatic conflict clearing and storage persistence.
 */

export type KeybindPresetId = 'dota2' | 'lol' | 'custom';

export type KeybindActionId =
  | 'abilityQ'
  | 'abilityW'
  | 'abilityE'
  | 'abilityR'
  | 'abilityD'
  | 'selectHero'
  | 'cycleUnit'
  | 'attackMove'
  | 'stop'
  | 'item1'
  | 'item2'
  | 'shop'
  | 'useGate'
  | 'toggleFollow'
  | 'holdTowerRange'
  | 'toggleTowerRange'
  | 'toggleCameraPreset'
  | 'cycleDayNight';

export interface KeybindActionMeta {
  readonly id: KeybindActionId;
  readonly group: 'abilities' | 'unit' | 'items' | 'camera';
  readonly label: string;
}

export const KEYBIND_GROUPS: readonly {
  readonly id: KeybindActionMeta['group'];
  readonly label: string;
}[] = [
  { id: 'abilities', label: '技能施法' },
  { id: 'unit', label: '单位与战斗' },
  { id: 'items', label: '物品与战场' },
  { id: 'camera', label: '镜头与辅助' },
];

export const KEYBIND_ACTIONS: readonly KeybindActionMeta[] = [
  { id: 'abilityQ', group: 'abilities', label: '技能 Q' },
  { id: 'abilityW', group: 'abilities', label: '技能 W' },
  { id: 'abilityE', group: 'abilities', label: '技能 E' },
  { id: 'abilityR', group: 'abilities', label: '终极技能 R' },
  { id: 'abilityD', group: 'abilities', label: '战术技能 D' },
  { id: 'selectHero', group: 'unit', label: '选中主英雄（双击居中）' },
  { id: 'cycleUnit', group: 'unit', label: '切换多选焦点单位' },
  { id: 'attackMove', group: 'unit', label: '攻击 / 攻击移动' },
  { id: 'stop', group: 'unit', label: '停止 / 原地待命' },
  { id: 'item1', group: 'items', label: '主动装备 1' },
  { id: 'item2', group: 'items', label: '主动装备 2' },
  { id: 'shop', group: 'items', label: '打开 / 关闭商店' },
  { id: 'useGate', group: 'items', label: '使用星门传送' },
  { id: 'toggleFollow', group: 'camera', label: '切换镜头锁定' },
  { id: 'holdTowerRange', group: 'camera', label: '按住显示塔射程' },
  { id: 'toggleTowerRange', group: 'camera', label: '固定切换塔射程' },
  { id: 'toggleCameraPreset', group: 'camera', label: '切换 45° / 0° 视角' },
  { id: 'cycleDayNight', group: 'camera', label: '切换昼夜氛围' },
];

export type KeybindMap = Record<KeybindActionId, string | null>;

export const DOTA2_KEYBIND_PRESET: Readonly<KeybindMap> = {
  abilityQ: 'KeyQ',
  abilityW: 'KeyW',
  abilityE: 'KeyE',
  abilityR: 'KeyR',
  abilityD: 'KeyD',
  selectHero: 'F1',
  cycleUnit: 'Tab',
  attackMove: 'KeyA',
  stop: 'KeyS',
  item1: 'KeyZ',
  item2: 'KeyX',
  shop: 'KeyB',
  useGate: 'KeyG',
  toggleFollow: 'Space',
  holdTowerRange: 'AltLeft',
  toggleTowerRange: 'KeyT',
  toggleCameraPreset: 'KeyV',
  cycleDayNight: 'KeyN',
};

export const LOL_KEYBIND_PRESET: Readonly<KeybindMap> = {
  abilityQ: 'KeyQ',
  abilityW: 'KeyW',
  abilityE: 'KeyE',
  abilityR: 'KeyR',
  abilityD: 'KeyD',
  selectHero: 'F1',
  cycleUnit: 'Tab',
  attackMove: 'KeyA',
  stop: 'KeyS',
  item1: 'Digit1',
  item2: 'Digit2',
  shop: 'KeyP',
  useGate: 'KeyB',
  toggleFollow: 'Space',
  holdTowerRange: 'AltLeft',
  toggleTowerRange: 'KeyT',
  toggleCameraPreset: 'KeyV',
  cycleDayNight: 'KeyN',
};

export const PRESET_RECOMMENDED_CAST_MODE: Readonly<Record<'dota2' | 'lol', CastMode>> = {
  dota2: 'normal-cast',
  lol: 'quick-cast-indicator',
};

export const KEYBIND_STORAGE_KEY = 'seven-world.keybinds.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface PersistedKeybinds {
  preset: KeybindPresetId;
  lastBasePreset?: 'dota2' | 'lol';
  bindings: Partial<KeybindMap>;
}

export function formatKeyCode(code: string | null): string {
  if (!code) return '未绑定';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'Space') return 'Space';
  if (code === 'Escape') return 'Esc';
  return code;
}

export function isMatchingCode(boundCode: string | null, eventCode: string): boolean {
  if (!boundCode) return false;
  if (boundCode === eventCode) return true;
  if (boundCode === 'AltLeft' && eventCode === 'AltRight') return true;
  if (boundCode === 'ShiftLeft' && eventCode === 'ShiftRight') return true;
  if (boundCode === 'ControlLeft' && eventCode === 'ControlRight') return true;
  return false;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export type KeybindListener = () => void;

export class KeybindManager {
  private preset: KeybindPresetId = 'dota2';
  private lastBasePreset: 'dota2' | 'lol' = 'dota2';
  private bindings: KeybindMap = { ...DOTA2_KEYBIND_PRESET };
  private readonly listeners = new Set<KeybindListener>();
  private readonly storage: StorageLike | null;

  public constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? getDefaultStorage() : storage;
    this.load();
  }

  public getPreset(): KeybindPresetId {
    return this.preset;
  }

  public getBasePreset(): 'dota2' | 'lol' {
    return this.lastBasePreset;
  }

  public getBindings(): Readonly<KeybindMap> {
    return this.bindings;
  }

  public getCode(action: KeybindActionId): string | null {
    return this.bindings[action];
  }

  public getLabel(action: KeybindActionId): string {
    return formatKeyCode(this.bindings[action]);
  }

  public getActionForCode(eventCode: string): KeybindActionId | null {
    for (let i = 0; i < KEYBIND_ACTIONS.length; i++) {
      const id = KEYBIND_ACTIONS[i]?.id;
      if (!id) continue;
      if (isMatchingCode(this.bindings[id], eventCode)) return id;
    }
    return null;
  }

  public isHoldCode(action: KeybindActionId, eventCode: string): boolean {
    return isMatchingCode(this.bindings[action], eventCode);
  }

  public applyPreset(preset: 'dota2' | 'lol'): CastMode {
    this.preset = preset;
    this.lastBasePreset = preset;
    this.bindings = preset === 'lol' ? { ...LOL_KEYBIND_PRESET } : { ...DOTA2_KEYBIND_PRESET };
    this.persist();
    this.emit();
    return PRESET_RECOMMENDED_CAST_MODE[preset];
  }

  public setBinding(
    action: KeybindActionId,
    code: string | null,
  ): { readonly clearedAction: KeybindActionId | null } {
    let clearedAction: KeybindActionId | null = null;
    if (code !== null) {
      for (let i = 0; i < KEYBIND_ACTIONS.length; i++) {
        const other = KEYBIND_ACTIONS[i]?.id;
        if (!other || other === action) continue;
        if (this.bindings[other] === code || isMatchingCode(this.bindings[other], code)) {
          this.bindings[other] = null;
          clearedAction = other;
        }
      }
    }
    this.bindings[action] = code;
    this.preset = this.detectPreset();
    this.persist();
    this.emit();
    return { clearedAction };
  }

  public resetCurrentPreset(): void {
    this.applyPreset(this.lastBasePreset);
  }

  public subscribe(listener: KeybindListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private detectPreset(): KeybindPresetId {
    const matches = (target: Readonly<KeybindMap>): boolean =>
      KEYBIND_ACTIONS.every((a) => this.bindings[a.id] === target[a.id]);
    if (matches(DOTA2_KEYBIND_PRESET)) return 'dota2';
    if (matches(LOL_KEYBIND_PRESET)) return 'lol';
    return 'custom';
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(KEYBIND_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedKeybinds>;
      const base = parsed.lastBasePreset === 'lol' || parsed.preset === 'lol' ? 'lol' : 'dota2';
      this.lastBasePreset = base;
      const merged: KeybindMap =
        base === 'lol' ? { ...LOL_KEYBIND_PRESET } : { ...DOTA2_KEYBIND_PRESET };
      if (parsed.bindings && typeof parsed.bindings === 'object') {
        for (const a of KEYBIND_ACTIONS) {
          const v = parsed.bindings[a.id];
          if (v === null || typeof v === 'string') {
            merged[a.id] = v;
          }
        }
      }
      this.bindings = merged;
      this.preset = this.detectPreset();
    } catch {
      // Ignore malformed storage entries and keep defaults.
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const payload: PersistedKeybinds = {
        preset: this.preset,
        lastBasePreset: this.lastBasePreset,
        bindings: this.bindings,
      };
      this.storage.setItem(KEYBIND_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota / privacy mode storage errors.
    }
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
