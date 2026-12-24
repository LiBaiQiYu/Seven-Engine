import type { TeamId } from '../data/game-mode';
import type { DebugOverlayMode } from '../render/debug-overlay';
import type { CameraViewPreset, RenderStatsSummary } from '../render/arena-renderer';
import type { M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap, ZoneKind } from '../sim/map-compiler';
import { ArenaMinimap } from './minimap';

export interface HudCallbacks {
  onOverlayMode(mode: DebugOverlayMode): void;
  onCameraPreset(preset: CameraViewPreset): void;
  onToggleTowerRanges(show: boolean): void;
  onToggleFollow(lock: boolean): void;
  onSwitchTeam(team: TeamId): void;
  onTeleport(x: number, z: number): void;
  onToggleStructure(id: string): void;
  onUseGate(): void;
  onMinimapFocus(x: number, z: number): void;
  onMinimapMove(x: number, z: number): void;
}

const ZONE_LABELS: Readonly<Record<ZoneKind, string>> = {
  highground: '基地高地 (+2.4m)',
  lane: '主路/广场 (0.0m)',
  ramp: '坡道过渡',
  bridge: '中央石桥 (0.0m)',
  river: '浅滩河床 (-1.4m)',
  void: '不可通行区',
};

const OVERLAY_OPTIONS: readonly { mode: DebugOverlayMode; label: string }[] = [
  { mode: 'vision', label: '1 视野迷雾' },
  { mode: 'elevation', label: '2 高程分层' },
  { mode: 'navgrid', label: '3 NavGrid' },
  { mode: 'brush', label: '4 草丛区' },
  { mode: 'none', label: '5 纯白模' },
];

const TELEPORT_PRESETS: readonly { label: string; x: number; z: number }[] = [
  { label: '蓝泉水/商店', x: -137, z: 0 },
  { label: '蓝二塔前', x: -75, z: 0 },
  { label: '蓝一塔前', x: -41, z: 0 },
  { label: '中央石桥', x: 0, z: 0 },
  { label: '北侧浅滩', x: 0, z: -12 },
  { label: '红一塔前', x: 41, z: 0 },
];

/** Minimal tactical HUD for Seven World M0 (read-only snapshot consumer, emits commands). */
export class M0Hud {
  private readonly backendEl: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly posEl: HTMLElement;
  private readonly zoneEl: HTMLElement;
  private readonly brushEl: HTMLElement;
  private readonly shopEl: HTMLElement;
  private readonly teamEl: HTMLElement;
  private readonly travelEl: HTMLElement;
  private readonly gateBtn: HTMLButtonElement;
  private readonly panelEl: HTMLElement;
  private readonly panelBodyEl: HTMLElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly overlayBtns = new Map<DebugOverlayMode, HTMLButtonElement>();
  private readonly presetBtns = new Map<CameraViewPreset, HTMLButtonElement>();
  private readonly rangeCheck: HTMLInputElement;
  private readonly followCheck: HTMLInputElement;
  private readonly blueDagEl: HTMLElement;
  private readonly redDagEl: HTMLElement;
  private readonly structChips = new Map<string, HTMLButtonElement>();
  private readonly minimap: ArenaMinimap;
  private collapsed = false;
  private lastDagSignature = '';

  public constructor(
    root: HTMLElement,
    backendLabel: string,
    compiledMap: CompiledMap,
    private readonly callbacks: HudCallbacks,
  ) {
    const top = document.createElement('div');
    top.className = 'sw-topbar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'sw-pill-group';
    const title = document.createElement('span');
    title.className = 'sw-title';
    title.textContent = 'Seven World · M3';
    this.backendEl = document.createElement('span');
    this.backendEl.className = 'sw-badge';
    this.backendEl.textContent = backendLabel;
    this.teamEl = document.createElement('span');
    this.teamEl.className = 'sw-badge';
    this.teamEl.textContent = '蓝方视野';
    this.statsEl = document.createElement('span');
    this.statsEl.className = 'sw-mono';
    this.statsEl.textContent = '0 fps · 0 tris · 0 draws';
    leftGroup.append(title, this.backendEl, this.teamEl, this.statsEl);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'sw-pill-group';
    this.posEl = document.createElement('span');
    this.posEl.className = 'sw-mono';
    this.zoneEl = document.createElement('span');
    this.zoneEl.className = 'sw-badge sw-badge--amber';
    this.brushEl = document.createElement('span');
    this.brushEl.className = 'sw-badge sw-badge--green';
    this.shopEl = document.createElement('span');
    this.shopEl.className = 'sw-badge sw-badge--amber';
    this.shopEl.textContent = '商店区 (可购买)';
    this.shopEl.style.display = 'none';
    this.travelEl = document.createElement('span');
    this.travelEl.className = 'sw-badge';
    this.travelEl.style.display = 'none';
    rightGroup.append(this.posEl, this.zoneEl, this.brushEl, this.shopEl, this.travelEl);
    top.append(leftGroup, rightGroup);

    this.panelEl = document.createElement('aside');
    this.panelEl.className = 'sw-panel';
    const head = document.createElement('div');
    head.className = 'sw-panel-head';
    const headTitle = document.createElement('span');
    headTitle.className = 'sw-title';
    headTitle.textContent = '调试控制台';
    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'sw-btn';
    this.toggleBtn.textContent = '收起';
    this.toggleBtn.addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      this.panelEl.classList.toggle('sw-panel--collapsed', this.collapsed);
      this.panelBodyEl.style.display = this.collapsed ? 'none' : 'flex';
      this.toggleBtn.textContent = this.collapsed ? '调试' : '收起';
    });
    head.append(headTitle, this.toggleBtn);

    this.panelBodyEl = document.createElement('div');
    this.panelBodyEl.style.display = 'flex';
    this.panelBodyEl.style.flexDirection = 'column';
    this.panelBodyEl.style.gap = '10px';

    // Overlay modes
    const ovSec = this.makeSection('视图叠加');
    const ovGrid = document.createElement('div');
    ovGrid.className = 'sw-btn-grid';
    for (const opt of OVERLAY_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sw-btn';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => this.callbacks.onOverlayMode(opt.mode));
      this.overlayBtns.set(opt.mode, btn);
      ovGrid.append(btn);
    }
    ovSec.append(ovGrid);

    // Camera presets (LoL Howling Abyss 45° diagonal vs orthogonal 0°)
    const camSec = this.makeSection('视角模式 (V)');
    const camGrid = document.createElement('div');
    camGrid.className = 'sw-btn-grid';
    const presetDefs: readonly { preset: CameraViewPreset; label: string }[] = [
      { preset: 'lol-45', label: 'LOL 45° 斜角' },
      { preset: 'flat-0', label: '水平 0° 正视' },
    ];
    for (const p of presetDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sw-btn';
      btn.textContent = p.label;
      btn.addEventListener('click', () => this.callbacks.onCameraPreset(p.preset));
      this.presetBtns.set(p.preset, btn);
      camGrid.append(btn);
    }
    camSec.append(camGrid);

    // Switches
    const swSec = this.makeSection('交互选项');
    this.rangeCheck = this.makeCheckbox('显示防御塔射程环 (T)', true, (checked) => {
      this.callbacks.onToggleTowerRanges(checked);
    });
    this.followCheck = this.makeCheckbox('镜头跟随英雄 (Space)', false, (checked) => {
      this.callbacks.onToggleFollow(checked);
    });
    const teamRow = document.createElement('div');
    teamRow.className = 'sw-btn-grid';
    const blueBtn = document.createElement('button');
    blueBtn.type = 'button';
    blueBtn.className = 'sw-btn';
    blueBtn.textContent = '切换蓝方视野';
    blueBtn.addEventListener('click', () => this.callbacks.onSwitchTeam('blue'));
    const redBtn = document.createElement('button');
    redBtn.type = 'button';
    redBtn.className = 'sw-btn';
    redBtn.textContent = '切换红方视野';
    redBtn.addEventListener('click', () => this.callbacks.onSwitchTeam('red'));
    teamRow.append(blueBtn, redBtn);
    swSec.append(
      this.rangeCheck.parentElement as HTMLElement,
      this.followCheck.parentElement as HTMLElement,
      teamRow,
    );

    const gateRow = this.makeSection('快速出门传送门 (G)');
    this.gateBtn = document.createElement('button');
    this.gateBtn.type = 'button';
    this.gateBtn.className = 'sw-btn sw-btn--active';
    this.gateBtn.style.width = '100%';
    this.gateBtn.textContent = '海克斯传送出门 (G)';
    this.gateBtn.addEventListener('click', () => this.callbacks.onUseGate());
    gateRow.append(this.gateBtn);

    // Quick teleport
    const tpSec = this.makeSection('快速传送校验点');
    const tpGrid = document.createElement('div');
    tpGrid.className = 'sw-btn-grid sw-btn-grid--3';
    for (const p of TELEPORT_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sw-btn';
      btn.textContent = p.label;
      btn.addEventListener('click', () => this.callbacks.onTeleport(p.x, p.z));
      tpGrid.append(btn);
    }
    tpSec.append(tpGrid);

    // Structure DAG live toggle
    const dagSec = this.makeSection('建筑 DAG & 动态障碍测试（点击开关）');
    const dagWrap = document.createElement('div');
    dagWrap.className = 'sw-dag-group';
    this.blueDagEl = document.createElement('div');
    this.blueDagEl.className = 'sw-dag-row';
    this.redDagEl = document.createElement('div');
    this.redDagEl.className = 'sw-dag-row';
    dagWrap.append(this.blueDagEl, this.redDagEl);
    dagSec.append(dagWrap);

    this.panelBodyEl.append(ovSec, camSec, swSec, gateRow, tpSec, dagSec);
    this.panelEl.append(head, this.panelBodyEl);

    const hint = document.createElement('div');
    hint.className = 'sw-bottom-hint';
    hint.innerHTML =
      '<kbd>B</kbd> 商店 · <kbd>C/F</kbd> 主动装 · <kbd>Q/W/E/R/D</kbd> 施法 · <kbd>右键</kbd> 移动/攻塔/走A · <kbd>A</kbd> 攻击移动 · <kbd>G</kbd> 传送 · <kbd>1-5</kbd> 视图 · <kbd>T</kbd> 塔射程';

    this.minimap = new ArenaMinimap(compiledMap, {
      onFocus: (x, z) => this.callbacks.onMinimapFocus(x, z),
      onMove: (x, z) => this.callbacks.onMinimapMove(x, z),
    });

    root.append(top, this.panelEl, this.minimap.element, hint);
  }

  public syncControls(
    overlayMode: DebugOverlayMode,
    cameraPreset: CameraViewPreset,
    showRanges: boolean,
    lockFollow: boolean,
  ): void {
    for (const [m, btn] of this.overlayBtns) {
      btn.classList.toggle('sw-btn--active', m === overlayMode);
    }
    for (const [p, btn] of this.presetBtns) {
      btn.classList.toggle('sw-btn--active', p === cameraPreset);
    }
    this.minimap.setPreset(cameraPreset);
    this.rangeCheck.checked = showRanges;
    this.followCheck.checked = lockFollow;
  }

  public update(
    snapshot: M0WorldSnapshot,
    stats: RenderStatsSummary,
    camTargetX: number,
    camTargetZ: number,
  ): void {
    this.minimap.update(snapshot, camTargetX, camTargetZ);
    const h = snapshot.hero;
    this.statsEl.textContent = `${stats.fps} fps · ${stats.triangles} tris · ${stats.drawCalls} draws`;
    this.posEl.textContent = `(${h.x.toFixed(1)}, ${h.y.toFixed(2)}, ${h.z.toFixed(1)})`;
    this.zoneEl.textContent = ZONE_LABELS[h.zone];
    this.brushEl.textContent = h.brushLabel ? `草丛: ${h.brushLabel}` : '视野开阔';
    this.brushEl.style.opacity = h.brushLabel ? '1' : '0.6';
    this.shopEl.style.display = h.inShopZone ? 'inline-flex' : 'none';
    this.teamEl.textContent = snapshot.activeTeam === 'blue' ? '蓝方视野' : '红方视野';
    this.teamEl.classList.toggle('sw-badge--red', snapshot.activeTeam === 'red');
    const activeGate = snapshot.gates.find((g) => g.def.team === snapshot.activeTeam);
    if (activeGate?.available && activeGate.activeDest) {
      this.gateBtn.disabled = false;
      this.gateBtn.textContent = `传送出门 (G) → ${activeGate.activeDest.label}`;
      this.gateBtn.classList.add('sw-btn--active');
    } else {
      this.gateBtn.disabled = true;
      this.gateBtn.textContent = '传送门已离线（无前排建筑）';
      this.gateBtn.classList.remove('sw-btn--active');
    }
    if (h.travelPhase === 'channeling') {
      this.travelEl.style.display = 'inline-flex';
      this.travelEl.textContent = `引导中 ${Math.round(h.travelProgress * 100)}% → ${h.travelDestLabel ?? ''}`;
    } else if (h.travelPhase === 'flying') {
      this.travelEl.style.display = 'inline-flex';
      this.travelEl.textContent = `飞越中 ${Math.round(h.travelProgress * 100)}% → ${h.travelDestLabel ?? ''}`;
    } else {
      this.travelEl.style.display = 'none';
    }

    const sig = snapshot.structures
      .map((s) => `${s.def.id}:${s.alive ? (s.vulnerable ? 'V' : 'L') : 'D'}`)
      .join('|');
    if (sig !== this.lastDagSignature) {
      this.lastDagSignature = sig;
      for (const s of snapshot.structures) {
        let chip = this.structChips.get(s.def.id);
        if (!chip) {
          chip = document.createElement('button');
          chip.type = 'button';
          chip.addEventListener('click', () => this.callbacks.onToggleStructure(s.def.id));
          this.structChips.set(s.def.id, chip);
          if (s.def.team === 'blue') this.blueDagEl.append(chip);
          else this.redDagEl.append(chip);
        }
        chip.textContent = s.def.label.replace(/^[蓝红]/, s.def.team === 'blue' ? '蓝·' : '红·');
        chip.className = s.alive
          ? s.vulnerable
            ? 'sw-chip sw-chip--vuln'
            : 'sw-chip sw-chip--locked'
          : 'sw-chip sw-chip--dead';
        chip.title = s.alive
          ? s.vulnerable
            ? '存活（可攻击）'
            : '存活（前置未破，无敌锁）'
          : '已摧毁（动态障碍已移除）';
      }
    }
  }

  private makeSection(label: string): HTMLElement {
    const sec = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'sw-section-title';
    title.textContent = label;
    sec.append(title);
    return sec;
  }

  private makeCheckbox(
    label: string,
    checked: boolean,
    onChange: (value: boolean) => void,
  ): HTMLInputElement {
    const wrap = document.createElement('label');
    wrap.className = 'sw-check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const span = document.createElement('span');
    span.textContent = label;
    wrap.append(input, span);
    return input;
  }
}
