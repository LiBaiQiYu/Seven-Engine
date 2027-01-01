import type { AbilitySlot } from '../data/combat-defs';
import { AUGMENTS_BY_ID } from '../data/augments-defs';
import { HEROES_BY_ID } from '../data/heroes-defs';
import { RUNE_DEFS } from '../data/runes-defs';
import type { KeybindActionId, KeybindManager } from '../app/keybindings';
import type {
  AbilitySlotSnapshot,
  ManualOrderKind,
  SimUnitSnapshot,
  SimWorldSnapshot,
} from '../sim/sim-types';
import { getAbilitySvg, getItemSvg, getRoleSvg } from './hud-icons';

export interface DotaHudCallbacks {
  onCastAbility(slot: AbilitySlot): void;
  onResetDummies(): void;
  onUseActiveItem(activeIndex: number): void;
  onSellItem(slotIndex: number): void;
  onToggleShop(): void;
  onToggleMute(): boolean;
  onSetBusVolume?: (bus: 'master' | 'music' | 'combat' | 'sfx' | 'ambient', volume: number) => void;
  onSetSpatialMode?: (mode: 'stereo' | 'hrtf') => void;
  onCycleDayNight?: () => void;
  onUseGate?: () => void;
  onHoverAbility?: (ability: AbilitySlotSnapshot | null) => void;
  onCycleCastMode?: () => string;
  onOpenKeybinds?: () => void;
  onSelectUnitFromHud?: (unitId: number, additive: boolean) => void;
  onSelectSameKindFromHud?: (unitId: number) => void;
  onSelectMainHero?: () => void;
}

interface AbilitySlotEls {
  btn: HTMLButtonElement;
  iconEl: HTMLElement;
  keyEl: HTMLElement;
  nameEl: HTMLElement;
  castFill: HTMLElement;
  cdMask: HTMLElement;
  cdText: HTMLElement;
  lastIconSig: string;
}

const SLOT_ORDER: readonly AbilitySlot[] = ['q', 'w', 'e', 'r', 'd'];
const SLOT_ACTION_MAP: Readonly<Record<AbilitySlot, KeybindActionId>> = {
  q: 'abilityQ',
  w: 'abilityW',
  e: 'abilityE',
  r: 'abilityR',
  d: 'abilityD',
};
const ORDER_LABELS: Readonly<Record<ManualOrderKind, string>> = {
  none: '自动协助 / 随行',
  move: '移动中',
  'attack-unit': '集火目标',
  'attack-structure': '攻城推进',
  'attack-move': '攻击移动',
  hold: '原地待命',
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Pixel-faithful Dota 2 HUD matching the reference layout:
 * - Top-center flush scoreboard: [Radiant Chips] [BlueKills | ☀ 00:33 | RedKills] [Dire Chips]
 * - Bottom-center flush console dock:
 *   Portrait (Name above, XP Golden Level Ring bottom-left, vertical 5-stat strip right, trio dots bottom)
 *   + Bronze Talent/Augment Tree Emblem
 *   + 5x Beveled Ability Tiles (top row) over full-width Emerald HP & Sapphire MP bars (bottom row)
 *   + Always-visible 2x2 recessed slate item grid + circular Augment/Airdrop status orb
 * - Bottom-right flush Gold Quick-Shop slab (gold badge toggles right-side Shop Drawer + Hexgate G shortcut)
 */
export class DotaHud {
  private readonly topBlueEl: HTMLElement;
  private readonly topRedEl: HTMLElement;
  private readonly blueKillEl: HTMLElement;
  private readonly redKillEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly sunDotEl: HTMLButtonElement;
  private readonly subClockEl: HTMLElement;
  private readonly airdropEl: HTMLElement;

  private readonly portraitEl: HTMLElement;
  private readonly portraitIconEl: HTMLElement;
  private readonly portraitLvRingEl: HTMLElement;
  private readonly portraitLvEl: HTMLElement;
  private readonly portraitNameEl: HTMLElement;
  private readonly trioAdEl: HTMLElement;
  private readonly trioApEl: HTMLElement;
  private readonly trioHpEl: HTMLElement;
  private readonly statVals = new Map<string, HTMLElement>();

  private readonly talentBtn: HTMLButtonElement;
  private readonly talentPopEl: HTMLElement;
  private talentPopOpen = false;
  private lastAugSig = '';

  private readonly slotEls = new Map<AbilitySlot, AbilitySlotEls>();
  private readonly slotSnaps = new Map<AbilitySlot, AbilitySlotSnapshot>();
  private hoveredSlot: AbilitySlot | null = null;
  private readonly tooltipEl: HTMLElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly channelBarEl: HTMLElement;
  private readonly channelKeyEl: HTMLElement;
  private readonly channelNameEl: HTMLElement;
  private readonly channelPhaseEl: HTMLElement;
  private readonly channelTimeEl: HTMLElement;
  private readonly channelFillEl: HTMLElement;
  private readonly runeBuffStripEl: HTMLElement;
  private lastRuneBuffSig = '';
  private lastChannelSig = '';

  private readonly hpFillEl: HTMLElement;
  private readonly hpGhostEl: HTMLElement;
  private readonly shieldFillEl: HTMLElement;
  private readonly hpTicksEl: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly hpRegenEl: HTMLElement;
  private readonly mpFillEl: HTMLElement;
  private readonly mpTextEl: HTMLElement;
  private readonly mpRegenEl: HTMLElement;

  private readonly itemGridEl: HTMLElement;
  private readonly orbCountEl: HTMLElement;
  private readonly goldBtn: HTMLButtonElement;
  private readonly goldEl: HTMLElement;
  private readonly goldHintEl: HTMLElement;
  private readonly gateBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;

  private readonly inspectCard: HTMLElement;
  private readonly castModeBtn: HTMLButtonElement;
  private readonly abRowEl: HTMLElement;
  private readonly summonPanelEl: HTMLElement;
  private readonly summonMetaEl: HTMLElement;
  private readonly summonSplitBarEl: HTMLElement;
  private readonly summonLifeBarEl: HTMLElement;
  private readonly summonBackBtn: HTMLButtonElement;
  private readonly multiSelBarEl: HTMLElement;
  private readonly multiSelListEl: HTMLElement;
  private readonly multiSelHintEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private toastTimer = 0;
  private selectedUnitIds: readonly number[] = [];
  private activeUnitId: number | null = null;
  private lastMultiSelSig = '';
  private lastPortraitUnitSig = '';
  private shopKeyLabel = 'B';
  private gateKeyLabel = 'G';
  private itemKeyLabels: [string, string] = ['Z', 'X'];
  private selectHeroKeyLabel = 'F1';
  private cycleUnitKeyLabel = 'Tab';
  private inspectedUnitId: number | null = null;
  private inspectedStructureId: string | null = null;
  private lastInspectSig = '';

  private lastTopSig = '';
  private lastInvSig = '';
  private ghostHp = 0;
  private ghostHoldSec = 0;
  private lastHp = -1;
  private displayMpRatio = 1;

  public constructor(
    root: HTMLElement,
    private readonly callbacks: DotaHudCallbacks,
  ) {
    // ---- Top-center flush Dota 2 scoreboard ----
    const topWrap = document.createElement('div');
    topWrap.className = 'sw-dota-top';
    this.topBlueEl = document.createElement('div');
    this.topBlueEl.className = 'sw-dota-team sw-dota-team--blue';

    const scoreWrap = document.createElement('div');
    scoreWrap.className = 'sw-dota-score-wrap';
    this.blueKillEl = document.createElement('span');
    this.blueKillEl.className = 'sw-dota-score sw-dota-score--blue';
    this.blueKillEl.textContent = '0';

    const clockWrap = document.createElement('div');
    clockWrap.className = 'sw-dota-clock-box';
    this.sunDotEl = document.createElement('button');
    this.sunDotEl.type = 'button';
    this.sunDotEl.className = 'sw-dota-sun-dot';
    this.sunDotEl.textContent = '☀';
    this.sunDotEl.title = '点击切换昼夜氛围（自动 / 黄昏 / 月夜 / 白昼，快捷键 N）';
    this.sunDotEl.style.background = 'none';
    this.sunDotEl.style.border = 'none';
    this.sunDotEl.style.cursor = 'pointer';
    this.sunDotEl.style.pointerEvents = 'auto';
    this.sunDotEl.style.padding = '0';
    this.sunDotEl.addEventListener('click', () => this.callbacks.onCycleDayNight?.());
    this.clockEl = document.createElement('div');
    this.clockEl.className = 'sw-dota-clock';
    clockWrap.append(this.sunDotEl, this.clockEl);

    this.redKillEl = document.createElement('span');
    this.redKillEl.className = 'sw-dota-score sw-dota-score--red';
    this.redKillEl.textContent = '0';
    scoreWrap.append(this.blueKillEl, clockWrap, this.redKillEl);

    this.topRedEl = document.createElement('div');
    this.topRedEl.className = 'sw-dota-team sw-dota-team--red';

    const topMain = document.createElement('div');
    topMain.className = 'sw-dota-top-main';
    topMain.append(this.topBlueEl, scoreWrap, this.topRedEl);

    const topSub = document.createElement('div');
    topSub.className = 'sw-dota-top-sub';
    this.subClockEl = document.createElement('span');
    this.subClockEl.className = 'sw-dota-clock-sub';
    this.airdropEl = document.createElement('span');
    this.airdropEl.className = 'sw-dota-airdrop';
    this.airdropEl.style.display = 'none';
    topSub.append(this.subClockEl, this.airdropEl);
    topWrap.append(topMain, topSub);

    // ---- Bottom-center flush Dota 2 console dock ----
    const dock = document.createElement('div');
    dock.className = 'sw-dota-dock';

    // Wing 1: Portrait + hero name above + XP level ring bottom-left + vertical stats + attribute trio
    const leftWing = document.createElement('div');
    leftWing.className = 'sw-dota-left';

    const portraitCol = document.createElement('div');
    portraitCol.className = 'sw-dota-portrait-col';
    this.portraitNameEl = document.createElement('div');
    this.portraitNameEl.className = 'sw-dota-portrait-name';
    this.portraitEl = document.createElement('div');
    this.portraitEl.className = 'sw-dota-portrait';
    this.portraitIconEl = document.createElement('div');
    this.portraitIconEl.className = 'sw-dota-portrait-emblem';
    this.portraitLvRingEl = document.createElement('div');
    this.portraitLvRingEl.className = 'sw-dota-lv-ring';
    this.portraitLvEl = document.createElement('div');
    this.portraitLvEl.className = 'sw-dota-lv-inner';
    this.portraitLvRingEl.append(this.portraitLvEl);
    this.portraitEl.append(this.portraitIconEl, this.portraitLvRingEl);

    const trioRow = document.createElement('div');
    trioRow.className = 'sw-dota-trio';
    this.trioAdEl = document.createElement('span');
    this.trioAdEl.className = 'sw-trio-item sw-trio-item--str';
    this.trioApEl = document.createElement('span');
    this.trioApEl.className = 'sw-trio-item sw-trio-item--agi';
    this.trioHpEl = document.createElement('span');
    this.trioHpEl.className = 'sw-trio-item sw-trio-item--int';
    trioRow.append(this.trioAdEl, this.trioApEl, this.trioHpEl);
    portraitCol.append(this.portraitNameEl, this.portraitEl, trioRow);

    const statsCol = document.createElement('div');
    statsCol.className = 'sw-dota-stats-vert';
    const statDefs: readonly { key: string; icon: string; title: string }[] = [
      { key: 'ad', icon: '⚔', title: '攻击力' },
      { key: 'ap', icon: '✦', title: '法术强度' },
      { key: 'ar', icon: '⛨', title: '护甲' },
      { key: 'mr', icon: '❖', title: '魔抗' },
      { key: 'ms', icon: '»', title: '移速' },
    ];
    for (const sd of statDefs) {
      const cell = document.createElement('div');
      cell.className = 'sw-dota-stat-line';
      cell.title = sd.title;
      const val = document.createElement('span');
      val.className = 'sw-dota-stat-val';
      val.textContent = '0';
      const ic = document.createElement('span');
      ic.className = 'sw-dota-stat-ic';
      ic.textContent = sd.icon;
      cell.append(val, ic);
      statsCol.append(cell);
      this.statVals.set(sd.key, val);
    }
    leftWing.append(portraitCol, statsCol);

    // Talent / Augment Tree circular bronze emblem (Dota 2 iconic button)
    this.talentBtn = document.createElement('button');
    this.talentBtn.type = 'button';
    this.talentBtn.className = 'sw-dota-talent-btn';
    this.talentBtn.title = '查看已选强化 / 天赋';
    this.talentBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="sw-svg-talent" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 20V5M12 14l-5-3M12 14l5-3M12 9l-4-3M12 9l4-3"/><circle cx="7" cy="11" r="1.4" fill="currentColor"/><circle cx="17" cy="11" r="1.4" fill="currentColor"/><circle cx="8" cy="6" r="1.4" fill="currentColor"/><circle cx="16" cy="6" r="1.4" fill="currentColor"/></svg>';
    this.talentBtn.addEventListener('click', () => {
      this.talentPopOpen = !this.talentPopOpen;
      this.talentPopEl.style.display = this.talentPopOpen ? 'flex' : 'none';
    });

    // Wing 2: Active rune buff strip + Guided cast bar (top) + Abilities row + Full-width HP & MP bars (bottom)
    const center = document.createElement('div');
    center.className = 'sw-dota-center';
    this.runeBuffStripEl = document.createElement('div');
    this.runeBuffStripEl.className = 'sw-rune-buff-strip';
    center.append(this.runeBuffStripEl);
    this.channelBarEl = document.createElement('div');
    this.channelBarEl.className = 'sw-channel-bar';
    this.channelBarEl.style.display = 'none';
    const channelHead = document.createElement('div');
    channelHead.className = 'sw-channel-head';
    this.channelKeyEl = document.createElement('span');
    this.channelKeyEl.className = 'sw-channel-key';
    this.channelNameEl = document.createElement('span');
    this.channelNameEl.className = 'sw-channel-name';
    this.channelPhaseEl = document.createElement('span');
    this.channelPhaseEl.className = 'sw-channel-phase';
    this.channelTimeEl = document.createElement('span');
    this.channelTimeEl.className = 'sw-channel-time';
    channelHead.append(
      this.channelKeyEl,
      this.channelNameEl,
      this.channelPhaseEl,
      this.channelTimeEl,
    );
    const channelTrack = document.createElement('div');
    channelTrack.className = 'sw-channel-track';
    this.channelFillEl = document.createElement('div');
    this.channelFillEl.className = 'sw-channel-fill';
    channelTrack.append(this.channelFillEl);
    this.channelBarEl.append(channelHead, channelTrack);
    center.append(this.channelBarEl);

    const abRow = document.createElement('div');
    abRow.className = 'sw-dota-abilities';
    for (const slot of SLOT_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sw-ability-slot${slot === 'r' ? ' sw-ability-slot--ult' : slot === 'd' ? ' sw-ability-slot--tac' : ''}`;
      btn.addEventListener('click', () => {
        this.triggerSlotPulse(slot);
        this.callbacks.onCastAbility(slot);
      });
      btn.addEventListener('mouseenter', () => {
        this.hoveredSlot = slot;
        this.callbacks.onHoverAbility?.(this.slotSnaps.get(slot) ?? null);
        this.renderAbilityTooltip();
      });
      btn.addEventListener('mouseleave', () => {
        if (this.hoveredSlot === slot) this.hoveredSlot = null;
        this.callbacks.onHoverAbility?.(null);
        this.renderAbilityTooltip();
      });
      const iconEl = document.createElement('div');
      iconEl.className = 'sw-ability-icon';
      const keyEl = document.createElement('span');
      keyEl.className = 'sw-ability-key';
      keyEl.textContent = slot.toUpperCase();
      const nameEl = document.createElement('span');
      nameEl.className = 'sw-ability-name';
      nameEl.textContent = slot.toUpperCase();
      const castFill = document.createElement('div');
      castFill.className = 'sw-ability-cast-fill';
      castFill.style.display = 'none';
      const cdMask = document.createElement('div');
      cdMask.className = 'sw-ability-cd-mask';
      cdMask.style.display = 'none';
      const cdText = document.createElement('span');
      cdText.className = 'sw-ability-cd-text';
      cdText.style.display = 'none';
      btn.append(iconEl, keyEl, nameEl, castFill, cdMask, cdText);
      abRow.append(btn);
      this.slotEls.set(slot, {
        btn,
        iconEl,
        keyEl,
        nameEl,
        castFill,
        cdMask,
        cdText,
        lastIconSig: '',
      });
    }
    this.abRowEl = abRow;

    this.summonPanelEl = document.createElement('div');
    this.summonPanelEl.className = 'sw-dota-summon-panel';
    this.summonPanelEl.style.display = 'none';
    const sumHead = document.createElement('div');
    sumHead.className = 'sw-dota-summon-head';
    this.summonMetaEl = document.createElement('span');
    this.summonMetaEl.className = 'sw-dota-summon-meta';
    this.summonBackBtn = document.createElement('button');
    this.summonBackBtn.type = 'button';
    this.summonBackBtn.className = 'sw-btn';
    this.summonBackBtn.textContent = '切回主英雄 (F1)';
    this.summonBackBtn.addEventListener('click', () => this.callbacks.onSelectMainHero?.());
    sumHead.append(this.summonMetaEl, this.summonBackBtn);
    const sumBars = document.createElement('div');
    sumBars.className = 'sw-dota-summon-bars';
    const splitTrack = document.createElement('div');
    splitTrack.className = 'sw-dota-mini-track';
    this.summonSplitBarEl = document.createElement('div');
    this.summonSplitBarEl.className = 'sw-dota-mini-fill sw-dota-mini-fill--split';
    splitTrack.append(this.summonSplitBarEl);
    const lifeTrack = document.createElement('div');
    lifeTrack.className = 'sw-dota-mini-track';
    this.summonLifeBarEl = document.createElement('div');
    this.summonLifeBarEl.className = 'sw-dota-mini-fill sw-dota-mini-fill--life';
    lifeTrack.append(this.summonLifeBarEl);
    sumBars.append(splitTrack, lifeTrack);
    this.summonPanelEl.append(sumHead, sumBars);
    this.resetBtn = document.createElement('button');
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'sw-ability-reset';
    this.resetBtn.textContent = '重置靶桩';
    this.resetBtn.addEventListener('click', () => this.callbacks.onResetDummies());
    this.castModeBtn = document.createElement('button');
    this.castModeBtn.type = 'button';
    this.castModeBtn.className = 'sw-cast-mode-btn';
    this.castModeBtn.textContent = '指示器';
    this.castModeBtn.title = '切换施法模式：指示器(按住瞄准松开释放) / 常规(点击确认) / 快捷(瞬发)';
    this.castModeBtn.addEventListener('click', () => {
      const label = this.callbacks.onCycleCastMode?.();
      if (label) this.castModeBtn.textContent = label;
    });
    abRow.append(this.castModeBtn, this.resetBtn);

    const barsWrap = document.createElement('div');
    barsWrap.className = 'sw-dota-bars-wrap';

    const hpTrack = document.createElement('div');
    hpTrack.className = 'sw-dota-bar sw-dota-bar--hp';
    this.hpGhostEl = document.createElement('div');
    this.hpGhostEl.className = 'sw-unit-hp-ghost';
    this.hpFillEl = document.createElement('div');
    this.hpFillEl.className = 'sw-dota-hp-fill';
    this.shieldFillEl = document.createElement('div');
    this.shieldFillEl.className = 'sw-dota-shield-fill';
    this.hpTicksEl = document.createElement('div');
    this.hpTicksEl.className = 'sw-unit-ticks';
    this.hpTextEl = document.createElement('span');
    this.hpTextEl.className = 'sw-dota-bar-val';
    this.hpRegenEl = document.createElement('span');
    this.hpRegenEl.className = 'sw-dota-bar-regen sw-dota-bar-regen--hp';
    hpTrack.append(
      this.hpGhostEl,
      this.hpFillEl,
      this.shieldFillEl,
      this.hpTicksEl,
      this.hpTextEl,
      this.hpRegenEl,
    );

    const mpTrack = document.createElement('div');
    mpTrack.className = 'sw-dota-bar sw-dota-bar--mp';
    this.mpFillEl = document.createElement('div');
    this.mpFillEl.className = 'sw-dota-mp-fill';
    this.mpTextEl = document.createElement('span');
    this.mpTextEl.className = 'sw-dota-bar-val';
    this.mpRegenEl = document.createElement('span');
    this.mpRegenEl.className = 'sw-dota-bar-regen sw-dota-bar-regen--mp';
    mpTrack.append(this.mpFillEl, this.mpTextEl, this.mpRegenEl);

    barsWrap.append(hpTrack, mpTrack);
    center.append(abRow, this.summonPanelEl, barsWrap);
    this.channelBarEl.classList.add('sw-channel-bar--dock');

    // Wing 3: Always-visible recessed 2x2 item slots + circular status orb
    const rightWing = document.createElement('div');
    rightWing.className = 'sw-dota-right';
    this.itemGridEl = document.createElement('div');
    this.itemGridEl.className = 'sw-dota-items';
    const orbWrap = document.createElement('div');
    orbWrap.className = 'sw-dota-orb';
    orbWrap.title = '已激活强化数量';
    this.orbCountEl = document.createElement('span');
    this.orbCountEl.className = 'sw-dota-orb-num';
    this.orbCountEl.textContent = '0/3';
    orbWrap.append(this.orbCountEl);
    rightWing.append(this.itemGridEl, orbWrap);

    dock.append(leftWing, this.talentBtn, center, rightWing);

    // ---- Bottom-right flush Gold Quick-Shop & Hexgate slab (exact Image 1/2 corner) ----
    const cornerShop = document.createElement('div');
    cornerShop.className = 'sw-corner-shop';
    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'sw-corner-util';
    this.muteBtn.textContent = '♪';
    this.muteBtn.title = '左键静音 / 右键打开混音设置';
    const mixerPop = document.createElement('div');
    mixerPop.style.cssText =
      'position:fixed;right:12px;bottom:56px;width:210px;padding:10px 12px;z-index:880;' +
      'background:rgba(13,18,26,0.94);border:1px solid rgba(190,165,105,0.42);border-radius:6px;' +
      'color:#dce6ec;font:11px/1.4 system-ui,sans-serif;display:none;flex-direction:column;gap:7px;' +
      'box-shadow:0 8px 22px rgba(0,0,0,0.5);pointer-events:auto;';
    const busDefs: readonly {
      id: 'master' | 'music' | 'combat' | 'sfx' | 'ambient';
      label: string;
      def: number;
    }[] = [
      { id: 'master', label: '主音量', def: 0.85 },
      { id: 'music', label: '音乐', def: 0.42 },
      { id: 'combat', label: '战斗', def: 0.96 },
      { id: 'sfx', label: '音效', def: 0.82 },
      { id: 'ambient', label: '环境', def: 0.56 },
    ];
    for (const b of busDefs) {
      const row = document.createElement('label');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;justify-content:space-between;';
      const lbl = document.createElement('span');
      lbl.textContent = b.label;
      lbl.style.minWidth = '38px';
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = String(Math.round(b.def * 100));
      slider.style.cssText = 'flex:1;accent-color:#46d4b2;cursor:pointer;';
      slider.addEventListener('input', () => {
        this.callbacks.onSetBusVolume?.(b.id, Number(slider.value) / 100);
      });
      row.append(lbl, slider);
      mixerPop.append(row);
    }
    const spRow = document.createElement('div');
    spRow.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;padding-top:3px;border-top:1px solid rgba(255,255,255,0.08);';
    const spLbl = document.createElement('span');
    spLbl.textContent = '空间化';
    const spBtn = document.createElement('button');
    spBtn.type = 'button';
    spBtn.textContent = 'HRTF';
    spBtn.style.cssText =
      'background:#1e2b38;color:#72ecd0;border:1px solid rgba(114,236,208,0.4);border-radius:4px;padding:2px 8px;cursor:pointer;font-size:11px;';
    let spatialMode: 'hrtf' | 'stereo' = 'hrtf';
    spBtn.addEventListener('click', () => {
      spatialMode = spatialMode === 'hrtf' ? 'stereo' : 'hrtf';
      spBtn.textContent = spatialMode === 'hrtf' ? 'HRTF' : 'Stereo';
      this.callbacks.onSetSpatialMode?.(spatialMode);
    });
    spRow.append(spLbl, spBtn);
    mixerPop.append(spRow);
    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.classList.toggle('sw-dota-mute--off', muted);
    });
    this.muteBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      mixerPop.style.display = mixerPop.style.display === 'none' ? 'flex' : 'none';
    });
    this.gateBtn = document.createElement('button');
    this.gateBtn.type = 'button';
    this.gateBtn.className = 'sw-corner-util sw-corner-gate';
    this.gateBtn.textContent = 'G';
    this.gateBtn.title = '海克斯传送出门 (G)';
    this.gateBtn.addEventListener('click', () => this.callbacks.onUseGate?.());
    const kbBtn = document.createElement('button');
    kbBtn.type = 'button';
    kbBtn.className = 'sw-corner-util';
    kbBtn.textContent = '⌨';
    kbBtn.title = '快捷键设置（Dota 2 / LoL / 自定义）';
    kbBtn.addEventListener('click', () => this.callbacks.onOpenKeybinds?.());
    this.goldBtn = document.createElement('button');
    this.goldBtn.type = 'button';
    this.goldBtn.className = 'sw-corner-gold-btn';
    this.goldEl = document.createElement('span');
    this.goldEl.className = 'sw-corner-gold-val';
    this.goldEl.textContent = '◉ 1200';
    this.goldHintEl = document.createElement('span');
    this.goldHintEl.className = 'sw-corner-gold-hint';
    this.goldHintEl.textContent = '商店 B';
    this.goldBtn.append(this.goldEl, this.goldHintEl);
    this.goldBtn.addEventListener('click', () => this.callbacks.onToggleShop());
    cornerShop.append(this.muteBtn, kbBtn, this.gateBtn, this.goldBtn);

    this.multiSelBarEl = document.createElement('div');
    this.multiSelBarEl.className = 'sw-dota-multisel';
    this.multiSelBarEl.style.display = 'none';
    this.multiSelListEl = document.createElement('div');
    this.multiSelListEl.className = 'sw-dota-multisel-list';
    this.multiSelHintEl = document.createElement('span');
    this.multiSelHintEl.className = 'sw-dota-multisel-hint';
    this.multiSelHintEl.textContent = 'Tab 切换 · F1 主英雄';
    this.multiSelBarEl.append(this.multiSelListEl, this.multiSelHintEl);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'sw-dota-toast';
    this.toastEl.style.display = 'none';

    // Overlays
    this.talentPopEl = document.createElement('div');
    this.talentPopEl.className = 'sw-talent-popover';
    this.talentPopEl.style.display = 'none';

    this.inspectCard = document.createElement('div');
    this.inspectCard.className = 'sw-dota-inspect';
    this.inspectCard.style.display = 'none';

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'sw-dota-tooltip';
    this.tooltipEl.style.display = 'none';

    root.append(
      topWrap,
      this.multiSelBarEl,
      this.toastEl,
      dock,
      cornerShop,
      mixerPop,
      this.talentPopEl,
      this.inspectCard,
      this.tooltipEl,
    );
  }

  public triggerSlotPulse(slot: AbilitySlot): void {
    const els = this.slotEls.get(slot);
    if (!els) return;
    els.btn.classList.remove('sw-ability-slot--pulse');
    void els.btn.offsetWidth;
    els.btn.classList.add('sw-ability-slot--pulse');
  }

  public setInspectedUnit(unitId: number | null): void {
    this.inspectedUnitId = unitId;
    if (unitId !== null) this.inspectedStructureId = null;
    if (unitId === null && this.inspectedStructureId === null) {
      this.inspectCard.style.display = 'none';
      this.lastInspectSig = '';
    }
  }

  public setInspectedStructure(structureId: string | null): void {
    this.inspectedStructureId = structureId;
    if (structureId !== null) this.inspectedUnitId = null;
    if (structureId === null && this.inspectedUnitId === null) {
      this.inspectCard.style.display = 'none';
      this.lastInspectSig = '';
    }
  }

  public setArmedAbility(slot: AbilitySlot | null): void {
    for (const [k, els] of this.slotEls) {
      els.btn.classList.toggle('sw-ability-slot--armed', k === slot);
    }
  }

  public setCastModeLabel(label: string): void {
    this.castModeBtn.textContent = label;
  }

  public setSelectionState(selectedIds: readonly number[], activeUnitId: number | null): void {
    this.selectedUnitIds = selectedIds;
    this.activeUnitId = activeUnitId;
  }

  public showToast(msg: string, durationSec = 1.8): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.display = 'block';
    this.toastTimer = durationSec;
  }

  public syncKeybindLabels(keybinds: KeybindManager): void {
    for (const slot of SLOT_ORDER) {
      const els = this.slotEls.get(slot);
      if (els) els.keyEl.textContent = keybinds.getLabel(SLOT_ACTION_MAP[slot]);
    }
    this.itemKeyLabels = [keybinds.getLabel('item1'), keybinds.getLabel('item2')];
    this.shopKeyLabel = keybinds.getLabel('shop');
    this.gateKeyLabel = keybinds.getLabel('useGate');
    this.selectHeroKeyLabel = keybinds.getLabel('selectHero');
    this.cycleUnitKeyLabel = keybinds.getLabel('cycleUnit');
    this.gateBtn.textContent = this.gateKeyLabel;
    this.gateBtn.title = `海克斯传送出门 (${this.gateKeyLabel})`;
    this.summonBackBtn.textContent = `切回主英雄 (${this.selectHeroKeyLabel})`;
    this.multiSelHintEl.textContent = `${this.cycleUnitKeyLabel} 切换 · ${this.selectHeroKeyLabel} 主英雄`;
    this.lastInvSig = '';
  }

  public update(
    snapshot: SimWorldSnapshot,
    dt: number,
    dayNight?: { readonly icon: string; readonly countdownLabel: string },
  ): void {
    // 1. Top-center flush scoreboard
    const bKills = `${snapshot.blueKills}`;
    const rKills = `${snapshot.redKills}`;
    if (this.blueKillEl.textContent !== bKills) this.blueKillEl.textContent = bKills;
    if (this.redKillEl.textContent !== rKills) this.redKillEl.textContent = rKills;

    this.clockEl.textContent = formatClock(snapshot.simTimeSec);
    if (dayNight) {
      if (this.sunDotEl.textContent !== dayNight.icon) this.sunDotEl.textContent = dayNight.icon;
    }
    const activeRunes = snapshot.runes.filter((r) => r.state === 'active' && r.runeKind !== null);
    const teleRune = snapshot.runes.find((r) => r.state === 'telegraph');
    const runeTxt =
      activeRunes.length > 0
        ? activeRunes
            .map((r) => {
              const side = r.z < 0 ? '北' : '南';
              const short = r.runeKind ? RUNE_DEFS[r.runeKind].shortLabel : '神符';
              return `${side}:${short}`;
            })
            .join(' · ')
        : teleRune
          ? `神符预告 ${Math.ceil(teleRune.timerSec)}s`
          : `强化神符 ${Math.ceil(snapshot.tidalRune.timerSec)}s`;
    const phaseTxt = dayNight ? `${dayNight.countdownLabel} · ` : '';
    this.subClockEl.textContent = `${snapshot.overloadActive ? '过载阶段 · ' : ''}${phaseTxt}波${snapshot.waveCount} (${Math.ceil(snapshot.nextWaveSec)}s) · ${runeTxt}`;
    if (snapshot.airdropRemainingSec > 0.1) {
      this.airdropEl.style.display = 'inline-block';
      this.airdropEl.textContent = `空投买装 ${snapshot.airdropRemainingSec.toFixed(1)}s`;
    } else {
      this.airdropEl.style.display = 'none';
    }

    const rReady = (snapshot.abilities.find((a) => a.slot === 'r')?.cooldownRemaining ?? 1) <= 0.05;
    const heroes = snapshot.units.filter((u) => u.isHero);
    const topSig =
      heroes
        .map(
          (h) =>
            `${h.id}:${h.team}:${h.alive ? Math.round((h.hp / Math.max(1, h.maxHp)) * 20) : `d${Math.ceil(h.respawnRemaining)}`}`,
        )
        .join('|') + `|r:${rReady ? 1 : 0}`;
    if (topSig !== this.lastTopSig) {
      this.lastTopSig = topSig;
      this.renderTeamChips(
        this.topBlueEl,
        heroes.filter((h) => h.team === 'blue'),
        rReady,
      );
      this.renderTeamChips(
        this.topRedEl,
        heroes.filter((h) => h.team === 'red'),
        rReady,
      );
    }

    if (this.toastTimer > 0) {
      this.toastTimer = Math.max(0, this.toastTimer - dt);
      if (this.toastTimer <= 0) this.toastEl.style.display = 'none';
    }

    // 2. Portrait, XP gold ring & vertical stats (follows active unit: hero or selected summon)
    const player = snapshot.units.find((u) => u.isPlayer);
    const activeUnit =
      (this.activeUnitId !== null
        ? snapshot.units.find((u) => u.id === this.activeUnitId && u.alive)
        : undefined) ?? player;
    const isSummonFocus = !!activeUnit && !activeUnit.isPlayer && activeUnit.isSummon;
    const heroId = snapshot.heroDraft.selectedHeroId;
    const unitPortraitSig = isSummonFocus
      ? `sum:${activeUnit.archetypeId}:${activeUnit.id}`
      : `hero:${heroId}`;
    if (unitPortraitSig !== this.lastPortraitUnitSig) {
      this.lastPortraitUnitSig = unitPortraitSig;
      if (isSummonFocus && activeUnit) {
        this.portraitEl.style.setProperty('--hero-tint', hexToCss(activeUnit.tintHex));
        this.portraitIconEl.innerHTML = getRoleSvg('controller', 'sw-svg-portrait');
        this.portraitNameEl.textContent = activeUnit.label;
      } else {
        const hd = HEROES_BY_ID.get(heroId);
        if (hd) {
          this.portraitEl.style.setProperty('--hero-tint', hexToCss(hd.tintHex));
          this.portraitIconEl.innerHTML = getRoleSvg(hd.role, 'sw-svg-portrait');
          this.portraitNameEl.textContent = hd.label;
        } else {
          this.portraitIconEl.innerHTML = getRoleSvg('vanguard', 'sw-svg-portrait');
          this.portraitNameEl.textContent = player?.label ?? '先锋';
        }
      }
    }
    if (isSummonFocus && activeUnit) {
      const rem = Math.max(0, activeUnit.summonRemainingSec ?? 0);
      const dur = Math.max(0.1, activeUnit.summonDurationSec ?? 1);
      const lifePct = Math.round((rem / dur) * 100);
      this.portraitLvEl.textContent = `${Math.ceil(rem)}s`;
      this.portraitLvRingEl.style.background = `conic-gradient(#a855f7 0% ${lifePct}%, #272e3a ${lifePct}% 100%)`;
      this.portraitLvRingEl.title = `召唤物剩余时间 ${rem.toFixed(1)}s / ${dur.toFixed(0)}s`;
    } else {
      this.portraitLvEl.textContent = `${snapshot.level}`;
      const xpPct =
        snapshot.xpToNext > 0
          ? Math.min(100, Math.round((snapshot.xp / snapshot.xpToNext) * 100))
          : 100;
      this.portraitLvRingEl.style.background = `conic-gradient(#f5c542 0% ${xpPct}%, #272e3a ${xpPct}% 100%)`;
      this.portraitLvRingEl.title =
        snapshot.xpToNext > 0 ? `经验 ${snapshot.xp} / ${snapshot.xpToNext} (${xpPct}%)` : '满级';
    }

    const ps =
      isSummonFocus && activeUnit
        ? activeUnit.stats
        : (snapshot.playerStats as SimWorldSnapshot['playerStats'] | undefined);
    if (ps) {
      this.setStat('ad', `${Math.round(ps.attackDamage)}`);
      this.setStat('ap', `${Math.round(ps.abilityPower)}`);
      this.setStat('ar', `${Math.round(ps.armor)}`);
      this.setStat('mr', `${Math.round(ps.magicResist)}`);
      this.setStat('ms', `${Math.round(ps.moveSpeed * 50)}`);
      this.trioAdEl.textContent = `●${Math.round(ps.attackDamage)}`;
      this.trioApEl.textContent = `●${Math.round(ps.abilityPower)}`;
      this.trioHpEl.textContent = `●${Math.round(ps.cooldownHaste)}`;
    }

    // 2.5 Active Dota 2 rune buff strip above ability console
    const buffs = activeUnit?.activeRuneBuffs ?? [];
    const buffSig = buffs.map((b) => `${b.kind}:${Math.ceil(b.remainingSec)}`).join('|');
    if (buffSig !== this.lastRuneBuffSig) {
      this.lastRuneBuffSig = buffSig;
      this.runeBuffStripEl.replaceChildren();
      for (const b of buffs) {
        const chip = document.createElement('div');
        chip.className = 'sw-rune-buff-chip';
        chip.style.setProperty('--rune-col', hexToCss(b.colorHex));
        const dot = document.createElement('span');
        dot.className = 'sw-rune-buff-dot';
        const lbl = document.createElement('span');
        lbl.textContent = b.label;
        const tm = document.createElement('span');
        tm.className = 'sw-rune-buff-time';
        tm.textContent = `${Math.ceil(b.remainingSec)}s`;
        chip.append(dot, lbl, tm);
        this.runeBuffStripEl.append(chip);
      }
    }

    // 2.6 Multi-unit selection strip above the bottom dock
    this.updateMultiSelectionStrip(snapshot);

    // Toggle center panel between hero ability bar and summon status panel
    this.abRowEl.style.display = isSummonFocus ? 'none' : 'flex';
    this.summonPanelEl.style.display = isSummonFocus ? 'flex' : 'none';
    if (isSummonFocus && activeUnit) {
      const rem = Math.max(0, activeUnit.summonRemainingSec ?? 0);
      const dur = Math.max(0.1, activeUnit.summonDurationSec ?? 1);
      const atkCnt = activeUnit.summonAttackCount ?? 0;
      const splitAfter = Math.max(1, activeUnit.summonSplitAfter ?? 6);
      const orderLbl = ORDER_LABELS[activeUnit.manualOrderKind ?? 'none'];
      this.summonMetaEl.textContent = `${activeUnit.label} · 剩余 ${rem.toFixed(1)}s · 分裂 ${atkCnt}/${splitAfter} · ${orderLbl}`;
      this.summonSplitBarEl.style.width = `${Math.min(100, Math.round((atkCnt / splitAfter) * 100))}%`;
      this.summonLifeBarEl.style.width = `${Math.min(100, Math.round((rem / dur) * 100))}%`;
    }

    // 3. Talent / Augment orb state
    this.orbCountEl.textContent = `${snapshot.playerAugments.length}/3`;
    this.talentBtn.classList.toggle('sw-dota-talent-btn--pending', snapshot.augmentDraft !== null);
    const augSig = snapshot.playerAugments.join(',');
    if (augSig !== this.lastAugSig) {
      this.lastAugSig = augSig;
      this.talentPopEl.replaceChildren();
      const head = document.createElement('div');
      head.className = 'sw-title';
      head.textContent = '已激活强化 / 天赋';
      this.talentPopEl.append(head);
      if (snapshot.playerAugments.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sw-mono';
        empty.textContent = '尚未选择强化';
        this.talentPopEl.append(empty);
      } else {
        for (const id of snapshot.playerAugments) {
          const def = AUGMENTS_BY_ID.get(id);
          if (!def) continue;
          const row = document.createElement('div');
          row.className = 'sw-talent-row';
          row.textContent = `T${def.tier} ${def.label} — ${def.description}`;
          this.talentPopEl.append(row);
        }
      }
    }

    // 4. Ability tiles with SVG icons & conic cooldown sweep
    this.resetBtn.style.display = snapshot.matchLoop ? 'none' : 'inline-flex';
    let readyFracSum = 0;
    for (const ab of snapshot.abilities) {
      const els = this.slotEls.get(ab.slot);
      if (!els) continue;
      if (els.nameEl.textContent !== ab.label) els.nameEl.textContent = ab.label;
      const iconSig = `${ab.id}:${ab.mechanicTags.join(',')}`;
      if (iconSig !== els.lastIconSig) {
        els.lastIconSig = iconSig;
        els.iconEl.innerHTML = getAbilitySvg(ab.slot, ab.mechanicTags);
      }
      this.slotSnaps.set(ab.slot, ab);
      els.btn.classList.toggle('sw-ability-slot--casting', ab.casting);
      els.btn.classList.toggle('sw-ability-slot--channeling', ab.castingPhase === 'channel');
      els.btn.classList.toggle('sw-ability-slot--windup', ab.castingPhase === 'windup');
      if (ab.castingPhase !== 'none') {
        els.castFill.style.display = 'block';
        els.castFill.style.width = `${Math.max(0, Math.min(100, ab.castProgress * 100)).toFixed(1)}%`;
      } else {
        els.castFill.style.display = 'none';
      }
      if (ab.cooldownRemaining > 0.05) {
        const ratio = Math.min(1, ab.cooldownRemaining / Math.max(0.1, ab.cooldownTotal));
        readyFracSum += 1 - ratio;
        const deg = Math.round(ratio * 360);
        els.cdMask.style.display = 'block';
        els.cdMask.style.background = `conic-gradient(rgba(2, 6, 23, 0.84) 0deg ${deg}deg, rgba(2, 6, 23, 0.14) ${deg}deg 360deg)`;
        els.cdText.style.display = 'block';
        els.cdText.textContent = ab.cooldownRemaining.toFixed(1);
        els.btn.classList.add('sw-ability-slot--cd');
      } else {
        readyFracSum += 1;
        els.cdMask.style.display = 'none';
        els.cdText.style.display = 'none';
        els.btn.classList.remove('sw-ability-slot--cd');
      }
    }

    // 4.5 Guided cast bar above the player ability row (channels and long windups only).
    const showPlayerCast =
      !!player &&
      player.castRemainingSec > 0.001 &&
      (player.castPhase === 'channel' ||
        (player.castPhase === 'windup' && player.castDurationSec >= 0.45));
    if (player && showPlayerCast) {
      this.channelBarEl.style.display = 'flex';
      this.channelBarEl.classList.toggle('sw-channel-bar--channel', player.castPhase === 'channel');
      const pctHalf = Math.round(Math.max(0, Math.min(1, player.castProgress)) * 200) / 2;
      const remain = Math.max(0, player.castRemainingSec);
      const sig = `${player.castPhase}|${player.castAbilityId ?? ''}|${pctHalf}|${remain.toFixed(1)}`;
      if (sig !== this.lastChannelSig) {
        this.lastChannelSig = sig;
        this.channelKeyEl.textContent = player.castSlot?.toUpperCase() ?? '';
        this.channelNameEl.textContent = player.castLabel ?? '施法';
        this.channelPhaseEl.textContent = player.castPhase === 'channel' ? '引导中' : '施法中';
        this.channelTimeEl.textContent = `${remain.toFixed(1)}s / ${player.castDurationSec.toFixed(1)}s`;
        this.channelFillEl.style.width = `${pctHalf}%`;
        this.channelBarEl.title =
          player.castPhase === 'channel'
            ? `${player.castLabel ?? '技能'} 引导中 · 受硬控或沉默会中断`
            : `${player.castLabel ?? '技能'} 施法中`;
      }
    } else if (this.lastChannelSig !== '' || this.channelBarEl.style.display !== 'none') {
      this.channelBarEl.style.display = 'none';
      this.lastChannelSig = '';
    }

    // 5. Full-width HP & MP bars directly beneath ability row (follows focused unit)
    const barUnit = isSummonFocus && activeUnit ? activeUnit : player;
    if (barUnit) {
      const hp = barUnit.alive ? barUnit.hp : 0;
      const maxHp = Math.max(1, barUnit.maxHp);
      if (this.lastHp < 0 || hp > this.ghostHp) {
        this.ghostHp = hp;
        this.ghostHoldSec = 0;
      } else if (hp < this.lastHp) {
        this.ghostHp = Math.max(this.ghostHp, this.lastHp);
        this.ghostHoldSec = 0.24;
      } else if (this.ghostHoldSec > 0) {
        this.ghostHoldSec = Math.max(0, this.ghostHoldSec - dt);
      } else if (this.ghostHp > hp) {
        const rate = Math.max(maxHp * 0.65, (this.ghostHp - hp) * 7.5);
        this.ghostHp = Math.max(hp, this.ghostHp - rate * dt);
      }
      this.lastHp = hp;

      const denom = Math.max(maxHp, hp + barUnit.shield, this.ghostHp);
      this.hpFillEl.style.width = `${(hp / denom) * 100}%`;
      this.hpGhostEl.style.width = `${(this.ghostHp / denom) * 100}%`;
      this.shieldFillEl.style.left = `${(hp / denom) * 100}%`;
      this.shieldFillEl.style.width = `${(barUnit.shield / denom) * 100}%`;

      const seg250 = Math.max(6, (250 / denom) * 100);
      const seg1000 = Math.max(18, (1000 / denom) * 100);
      this.hpTicksEl.style.setProperty('--hp-seg-250', `${seg250.toFixed(2)}%`);
      this.hpTicksEl.style.setProperty('--hp-seg-1000', `${seg1000.toFixed(2)}%`);

      this.hpTextEl.textContent = barUnit.alive
        ? `${Math.round(hp)}${barUnit.shield > 0 ? ` (+${Math.round(barUnit.shield)})` : ''} / ${Math.round(maxHp)}`
        : `阵亡 · ${barUnit.respawnRemaining.toFixed(1)}s`;
      const inFountain =
        !isSummonFocus &&
        barUnit.alive &&
        snapshot.hero.inShopZone &&
        Math.abs(snapshot.hero.x) > 125;
      this.hpRegenEl.textContent = isSummonFocus
        ? ''
        : inFountain
          ? `+${Math.round(maxHp * 0.18)}`
          : '+4.2';
    }

    const abCount = Math.max(1, snapshot.abilities.length);
    const targetMpRatio = Math.max(0.08, Math.min(1, readyFracSum / abCount));
    const mpLerp = 1 - Math.exp(-8 * Math.max(0, dt));
    this.displayMpRatio += (targetMpRatio - this.displayMpRatio) * mpLerp;
    const maxMp = Math.round(280 + (ps ? ps.abilityPower * 2.5 + ps.cooldownHaste * 4 : 0));
    const curMp = Math.round(maxMp * this.displayMpRatio);
    this.mpFillEl.style.width = `${(this.displayMpRatio * 100).toFixed(1)}%`;
    this.mpTextEl.textContent = `${curMp} / ${maxMp}`;
    this.mpRegenEl.textContent = this.displayMpRatio < 0.99 ? '+18.5' : '+6.0';

    // 6. Always-visible recessed 2x2 item slots
    const invSig = snapshot.inventory
      .map(
        (s) =>
          `${s.slotIndex}:${s.itemId}:${s.activeKey ?? ''}:${Math.ceil(s.cooldownRemaining * 10)}`,
      )
      .join('|');
    if (invSig !== this.lastInvSig) {
      this.lastInvSig = invSig;
      this.itemGridEl.replaceChildren();
      let activeIdx = 0;
      for (let i = 0; i < 4; i++) {
        const slot = snapshot.inventory[i];
        const el = document.createElement('button');
        el.type = 'button';
        el.className = slot ? 'sw-inv-slot sw-inv-slot--filled' : 'sw-inv-slot sw-inv-slot--empty';
        if (slot) {
          const curActive = activeIdx;
          if (slot.hasActive) activeIdx++;
          const icon = document.createElement('span');
          icon.className = 'sw-inv-icon';
          icon.innerHTML = getItemSvg(slot.itemId);
          const lbl = document.createElement('span');
          lbl.className = 'sw-inv-label';
          lbl.textContent = slot.label.slice(0, 3);
          el.append(icon, lbl);
          const dynamicKey = slot.hasActive
            ? (this.itemKeyLabels[curActive] ?? slot.activeKey)
            : null;
          el.title = `${slot.label}${dynamicKey ? ` (${dynamicKey})` : ''} · 右键出售`;
          if (dynamicKey) {
            const key = document.createElement('span');
            key.className = 'sw-inv-key';
            key.textContent = dynamicKey;
            el.append(key);
          }
          if (slot.cooldownRemaining > 0.05) {
            const cd = document.createElement('span');
            cd.className = 'sw-inv-cd';
            cd.textContent = slot.cooldownRemaining.toFixed(0);
            el.append(cd);
          }
          el.addEventListener('click', () => {
            if (slot.hasActive) this.callbacks.onUseActiveItem(curActive);
          });
          el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.callbacks.onSellItem(slot.slotIndex);
          });
        } else {
          const mark = document.createElement('span');
          mark.className = 'sw-inv-placeholder';
          mark.textContent = this.itemKeyLabels[i] ?? `${i + 1}`;
          el.append(mark);
        }
        this.itemGridEl.append(el);
      }
    }

    // 7. Bottom-right flush Gold Quick-Shop slab
    this.goldEl.textContent = `◉ ${snapshot.gold}`;
    this.goldBtn.classList.toggle('sw-corner-gold-btn--open', snapshot.canShopNow);
    this.goldHintEl.textContent = snapshot.canShopNow
      ? `可购买 (${this.shopKeyLabel})`
      : `商店 (${this.shopKeyLabel})`;
    const gate = snapshot.gates.find((g) => g.def.team === snapshot.activeTeam);
    this.gateBtn.disabled = !gate?.available;

    // 8. Inspect card & ability tooltip
    this.updateInspectCard(snapshot);
    if (this.hoveredSlot !== null) {
      this.renderAbilityTooltip();
    }
  }

  private renderAbilityTooltip(): void {
    const ab = this.hoveredSlot ? this.slotSnaps.get(this.hoveredSlot) : undefined;
    if (!ab) {
      this.tooltipEl.style.display = 'none';
      return;
    }
    this.tooltipEl.style.display = 'flex';
    this.tooltipEl.replaceChildren();

    const head = document.createElement('div');
    head.className = 'sw-dota-tooltip-head';
    const title = document.createElement('span');
    title.className = 'sw-title';
    title.textContent = `${ab.label} (${ab.slot.toUpperCase()})`;
    const meta = document.createElement('span');
    meta.className = 'sw-mono';
    meta.textContent = `CD ${ab.cooldownTotal.toFixed(1)}s${ab.range > 0 ? ` · 射程 ${ab.range}m` : ''}`;
    head.append(title, meta);

    const desc = document.createElement('div');
    desc.className = 'sw-dota-tooltip-desc';
    desc.textContent = ab.summary;

    this.tooltipEl.append(head, desc);

    if (ab.mechanicTags.length > 0) {
      const tagsRow = document.createElement('div');
      tagsRow.className = 'sw-dota-inspect-augs';
      for (const tag of ab.mechanicTags) {
        const chip = document.createElement('span');
        chip.className = 'sw-badge';
        chip.textContent = tag;
        tagsRow.append(chip);
      }
      this.tooltipEl.append(tagsRow);
    }
  }

  private updateInspectCard(snapshot: SimWorldSnapshot): void {
    if (this.inspectedStructureId !== null) {
      const st = snapshot.structures.find((s) => s.def.id === this.inspectedStructureId);
      if (!st || !st.alive) {
        this.inspectCard.style.display = 'none';
        this.lastInspectSig = '';
        this.inspectedStructureId = null;
        return;
      }
      const sig = `st:${st.def.id}:${Math.round(st.hp)}:${st.vulnerable ? 1 : 0}:${st.backdoorActive ? 1 : 0}`;
      if (sig === this.lastInspectSig) return;
      this.lastInspectSig = sig;
      this.inspectCard.style.display = 'flex';
      this.inspectCard.replaceChildren();

      const head = document.createElement('div');
      head.className = 'sw-dota-inspect-head';
      const name = document.createElement('span');
      name.className = 'sw-title';
      name.textContent = st.def.label;
      const badge = document.createElement('span');
      badge.className = st.vulnerable
        ? st.def.team === 'red'
          ? 'sw-badge sw-badge--red'
          : 'sw-badge'
        : 'sw-badge sw-badge--amber';
      badge.textContent = st.vulnerable
        ? st.def.team === 'red'
          ? '可攻击'
          : '友方建筑'
        : '无敌锁';
      head.append(name, badge);

      const hpLine = document.createElement('div');
      hpLine.className = 'sw-mono';
      hpLine.textContent = `HP ${Math.round(st.hp)} / ${Math.round(st.maxHp)}`;

      const metaLine = document.createElement('div');
      metaLine.className = 'sw-mono';
      const isCrystal = st.def.kind === 'crystal' || st.def.kind === 'nexus';
      const atkText = isCrystal
        ? '水晶 · 无攻击能力'
        : st.def.attackRange > 0
          ? `射程 ${st.def.attackRange}m`
          : '无攻击';
      metaLine.textContent = `${atkText}${st.backdoorActive && st.vulnerable ? ' · 偷塔减伤65%' : ''}`;

      this.inspectCard.append(head, hpLine, metaLine);
      if (!st.vulnerable && st.def.prerequisiteIds.length > 0) {
        const alivePrereqs = snapshot.structures.filter(
          (p) => p.alive && st.def.prerequisiteIds.includes(p.def.id),
        );
        if (alivePrereqs.length > 0) {
          const reqLine = document.createElement('div');
          reqLine.className = 'sw-mono';
          reqLine.textContent = `需先摧毁：${alivePrereqs.map((p) => p.def.label).join('、')}`;
          this.inspectCard.append(reqLine);
        }
      }
      return;
    }

    if (this.inspectedUnitId === null) return;
    const u = snapshot.units.find((x) => x.id === this.inspectedUnitId);
    if (!u || !u.alive || !u.visibleToActiveTeam || u.isPlayer) {
      this.inspectCard.style.display = 'none';
      this.lastInspectSig = '';
      return;
    }
    const sig = `${u.id}:${Math.round(u.hp)}:${Math.round(u.shield)}:${u.level}:${u.augmentIds.join(',')}`;
    if (sig === this.lastInspectSig) return;
    this.lastInspectSig = sig;
    this.inspectCard.style.display = 'flex';
    this.inspectCard.replaceChildren();

    const head = document.createElement('div');
    head.className = 'sw-dota-inspect-head';
    const name = document.createElement('span');
    name.className = 'sw-title';
    name.textContent = `${u.label} (Lv.${u.level})`;
    const teamBadge = document.createElement('span');
    teamBadge.className = u.team === 'red' ? 'sw-badge sw-badge--red' : 'sw-badge';
    teamBadge.textContent = u.team === 'red' ? '敌方' : '友方';
    head.append(name, teamBadge);

    const hpLine = document.createElement('div');
    hpLine.className = 'sw-mono';
    hpLine.textContent = `HP ${Math.round(u.hp)} / ${Math.round(u.maxHp)}${u.shield > 0 ? ` (+${Math.round(u.shield)})` : ''}`;

    const statLine = document.createElement('div');
    statLine.className = 'sw-mono';
    statLine.textContent = `攻${Math.round(u.stats.attackDamage)} 法${Math.round(u.stats.abilityPower)} 甲${Math.round(u.stats.armor)} 抗${Math.round(u.stats.magicResist)} 速${u.stats.moveSpeed.toFixed(1)}`;

    this.inspectCard.append(head, hpLine, statLine);

    if (u.augmentIds.length > 0) {
      const augRow = document.createElement('div');
      augRow.className = 'sw-dota-inspect-augs';
      for (const id of u.augmentIds) {
        const def = AUGMENTS_BY_ID.get(id);
        if (!def) continue;
        const b = document.createElement('span');
        b.className = `sw-badge ${def.tier === 3 ? 'sw-badge--amber' : def.tier === 2 ? 'sw-badge--green' : ''}`;
        b.title = def.description;
        b.textContent = `T${def.tier} ${def.label}`;
        augRow.append(b);
      }
      this.inspectCard.append(augRow);
    }
  }

  private renderTeamChips(
    container: HTMLElement,
    list: SimWorldSnapshot['units'],
    playerUltReady: boolean,
  ): void {
    container.replaceChildren();
    for (const h of list) {
      const chip = document.createElement('div');
      chip.className = `sw-dota-hero-chip${h.isPlayer ? ' sw-dota-hero-chip--self' : ''}${h.alive ? '' : ' sw-dota-hero-chip--dead'}`;
      chip.style.setProperty('--hero-tint', hexToCss(h.tintHex));

      const ultDot = document.createElement('span');
      const ultOn = h.alive && (h.isPlayer ? playerUltReady : true);
      ultDot.className = `sw-dota-ult-pip${ultOn ? ' sw-dota-ult-pip--ready' : ''}`;

      const topRow = document.createElement('div');
      topRow.className = 'sw-dota-chip-top';
      const emblem = document.createElement('span');
      emblem.className = 'sw-dota-chip-emblem';
      emblem.innerHTML = getRoleSvg(h.role, 'sw-svg-chip');
      const lbl = document.createElement('span');
      lbl.className = 'sw-dota-chip-name';
      lbl.textContent = h.alive ? h.label.slice(0, 2) : `${Math.ceil(h.respawnRemaining)}s`;
      topRow.append(emblem, lbl);

      const bar = document.createElement('div');
      bar.className = 'sw-dota-chip-hp';
      const fill = document.createElement('div');
      fill.className = 'sw-dota-chip-hp-fill';
      fill.style.width = `${h.alive ? Math.round((h.hp / Math.max(1, h.maxHp)) * 100) : 0}%`;
      bar.append(fill);

      chip.append(ultDot, topRow, bar);
      container.append(chip);
    }
  }

  private updateMultiSelectionStrip(snapshot: SimWorldSnapshot): void {
    if (this.selectedUnitIds.length < 2) {
      if (this.multiSelBarEl.style.display !== 'none') {
        this.multiSelBarEl.style.display = 'none';
        this.lastMultiSelSig = '';
      }
      return;
    }
    const selUnits: SimUnitSnapshot[] = [];
    for (let i = 0; i < this.selectedUnitIds.length; i++) {
      const id = this.selectedUnitIds[i];
      const u = snapshot.units.find((x) => x.id === id && x.alive);
      if (u) selUnits.push(u);
    }
    if (selUnits.length < 2) {
      this.multiSelBarEl.style.display = 'none';
      this.lastMultiSelSig = '';
      return;
    }
    const sig =
      `${this.activeUnitId ?? -1}|` +
      selUnits
        .map(
          (u) =>
            `${u.id}:${Math.round((u.hp / Math.max(1, u.maxHp)) * 20)}:${Math.ceil(u.summonRemainingSec ?? 0)}`,
        )
        .join(',');
    if (sig === this.lastMultiSelSig) return;
    this.lastMultiSelSig = sig;
    this.multiSelBarEl.style.display = 'flex';
    this.multiSelListEl.replaceChildren();
    for (const u of selUnits) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `sw-sel-card${u.id === this.activeUnitId ? ' sw-sel-card--active' : ''}`;
      card.style.setProperty('--hero-tint', hexToCss(u.tintHex));
      const nm = document.createElement('span');
      nm.className = 'sw-sel-card-name';
      nm.textContent = u.isPlayer ? u.label : `${u.label}`;
      const hpTrack = document.createElement('div');
      hpTrack.className = 'sw-sel-card-hp';
      const hpFill = document.createElement('div');
      hpFill.className = 'sw-sel-card-hp-fill';
      hpFill.style.width = `${Math.round((u.hp / Math.max(1, u.maxHp)) * 100)}%`;
      hpTrack.append(hpFill);
      card.append(nm, hpTrack);
      if (u.isSummon && (u.summonDurationSec ?? 0) > 0) {
        const lifeTrack = document.createElement('div');
        lifeTrack.className = 'sw-sel-card-life';
        const lifeFill = document.createElement('div');
        lifeFill.className = 'sw-sel-card-life-fill';
        lifeFill.style.width = `${Math.min(100, Math.round(((u.summonRemainingSec ?? 0) / (u.summonDurationSec ?? 1)) * 100))}%`;
        lifeTrack.append(lifeFill);
        card.append(lifeTrack);
      }
      card.addEventListener('click', (e) => {
        this.callbacks.onSelectUnitFromHud?.(u.id, e.shiftKey);
      });
      card.addEventListener('dblclick', () => {
        this.callbacks.onSelectSameKindFromHud?.(u.id);
      });
      this.multiSelListEl.append(card);
    }
  }

  private setStat(key: string, value: string): void {
    const el = this.statVals.get(key);
    if (el && el.textContent !== value) el.textContent = value;
  }
}
