import type { TeamId } from '../data/game-mode';
import type { DebugOverlayMode } from '../render/debug-overlay';
import type { CameraViewPreset, RenderStatsSummary } from '../render/arena-renderer';
import { SEVEN_WORLD_QUALITY_CONFIGS, type SevenWorldQualityTier } from '../render/quality-config';
import type { M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap, ZoneKind } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { ArenaMinimap } from './minimap';

export interface HudCallbacks {
  onOverlayMode(mode: DebugOverlayMode): void;
  onCameraPreset(preset: CameraViewPreset): void;
  onToggleTowerRanges(show: boolean): void;
  onToggleFollow(lock: boolean): void;
  onCycleQuality?(): void;
  onOpenKeybinds?(): void;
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
  private collapsed = true;
  private lastDagSignature = '';
  private currentOverlay: DebugOverlayMode = 'vision';
  private currentPreset: CameraViewPreset = 'lol-45';
  private currentShowRanges = false;
  private currentFollow = false;
  private readonly handleBtn: HTMLButtonElement;
  private readonly scoreLineEl: HTMLElement;
  private readonly versionEl: HTMLElement;
  private readonly toolRangeBtn: HTMLButtonElement;
  private readonly toolCamBtn: HTMLButtonElement;
  private readonly toolFollowBtn: HTMLButtonElement;
  private readonly toolQualityBtn: HTMLButtonElement;
  private readonly miniOverlayBtn: HTMLButtonElement;
  private readonly miniFollowBtn: HTMLButtonElement;

  public constructor(
    root: HTMLElement,
    backendLabel: string,
    compiledMap: CompiledMap,
    private readonly callbacks: HudCallbacks,
  ) {
    const top = document.createElement('div');
    top.className = 'sw-topbar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'sw-hud-corner-left';
    const tools = document.createElement('div');
    tools.className = 'sw-corner-tools';
    const makeTool = (glyph: string, titleTxt: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sw-corner-tool';
      b.textContent = glyph;
      b.title = titleTxt;
      b.addEventListener('click', onClick);
      return b;
    };
    const toolDrawerBtn = makeTool('⚙', '展开/收起试玩控制台', () => setDrawer(!this.collapsed));
    this.toolRangeBtn = makeTool('◎', '按住 Alt 显示防御塔射程环（T 固定开关）', () => {
      this.callbacks.onToggleTowerRanges(!this.currentShowRanges);
    });
    this.toolCamBtn = makeTool('◫', '切换 45° / 0° 视角 (V)', () => {
      this.callbacks.onCameraPreset(this.currentPreset === 'lol-45' ? 'flat-0' : 'lol-45');
    });
    this.toolFollowBtn = makeTool('⌖', '切换镜头跟随 (Space)', () => {
      this.callbacks.onToggleFollow(!this.currentFollow);
    });
    this.toolQualityBtn = makeTool('中', '切换画质档位 (极低 / 低 / 中 / 高)', () => {
      this.callbacks.onCycleQuality?.();
    });
    const toolKeybindBtn = makeTool('⌨', '快捷键设置（Dota 2 / LoL / 自定义）', () => {
      this.callbacks.onOpenKeybinds?.();
    });
    tools.append(
      toolDrawerBtn,
      this.toolRangeBtn,
      this.toolCamBtn,
      this.toolFollowBtn,
      this.toolQualityBtn,
      toolKeybindBtn,
    );

    this.scoreLineEl = document.createElement('div');
    this.scoreLineEl.className = 'sw-corner-meta';
    this.scoreLineEl.textContent = `Seven World · ${backendLabel}`;
    this.teamEl = document.createElement('div');
    this.teamEl.className = 'sw-corner-meta';
    this.teamEl.textContent = '天辉视野';
    this.posEl = document.createElement('div');
    this.posEl.className = 'sw-corner-meta sw-mono';
    leftGroup.append(tools, this.scoreLineEl, this.teamEl, this.posEl);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'sw-hud-corner-right';
    this.statsEl = document.createElement('div');
    this.statsEl.className = 'sw-corner-stats';
    this.statsEl.textContent = 'FPS 0 · TRIS 0';
    this.zoneEl = document.createElement('div');
    this.zoneEl.className = 'sw-corner-meta';
    this.brushEl = document.createElement('div');
    this.brushEl.className = 'sw-corner-meta';
    this.shopEl = document.createElement('span');
    this.shopEl.className = 'sw-badge sw-badge--amber';
    this.shopEl.textContent = '泉水商店区';
    this.shopEl.style.display = 'none';
    this.travelEl = document.createElement('span');
    this.travelEl.className = 'sw-badge';
    this.travelEl.style.display = 'none';
    this.backendEl = document.createElement('span');
    this.backendEl.style.display = 'none';
    this.versionEl = document.createElement('div');
    this.versionEl.className = 'sw-corner-meta sw-version-tag';
    this.versionEl.textContent = 'Seven World v0.1.0 Alpha';
    rightGroup.append(
      this.statsEl,
      this.zoneEl,
      this.brushEl,
      this.shopEl,
      this.travelEl,
      this.versionEl,
    );
    top.append(leftGroup, rightGroup);

    // Left-edge Dota 2 demo drawer (collapsed to slim '>' tab by default)
    this.panelEl = document.createElement('aside');
    this.panelEl.className = 'sw-panel sw-panel--left sw-panel--collapsed';
    const head = document.createElement('div');
    head.className = 'sw-panel-head';
    const headTitle = document.createElement('span');
    headTitle.className = 'sw-title';
    headTitle.textContent = '试玩控制台';
    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'sw-btn';
    this.toggleBtn.textContent = '收起';
    this.handleBtn = document.createElement('button');
    this.handleBtn.type = 'button';
    this.handleBtn.className = 'sw-drawer-handle';
    this.handleBtn.textContent = '›';
    this.handleBtn.title = '展开试玩控制台';
    const setDrawer = (collapsed: boolean): void => {
      this.collapsed = collapsed;
      this.panelEl.classList.toggle('sw-panel--collapsed', collapsed);
      this.panelBodyEl.style.display = collapsed ? 'none' : 'flex';
      head.style.display = collapsed ? 'none' : 'flex';
      this.handleBtn.textContent = collapsed ? '›' : '‹';
    };
    this.toggleBtn.addEventListener('click', () => setDrawer(true));
    this.handleBtn.addEventListener('click', () => setDrawer(!this.collapsed));
    head.style.display = 'none';
    head.append(headTitle, this.toggleBtn);

    this.panelBodyEl = document.createElement('div');
    this.panelBodyEl.style.display = 'none';
    this.panelBodyEl.style.flexDirection = 'column';
    this.panelBodyEl.style.gap = '9px';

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
    this.rangeCheck = this.makeCheckbox(
      '固定显示防御塔射程环（按住 Alt 临时查看）',
      false,
      (checked) => {
        this.callbacks.onToggleTowerRanges(checked);
      },
    );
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
    this.panelEl.append(head, this.panelBodyEl, this.handleBtn);

    const hint = document.createElement('div');
    hint.className = 'sw-bottom-hint';

    this.minimap = new ArenaMinimap(compiledMap, {
      onFocus: (x, z) => this.callbacks.onMinimapFocus(x, z),
      onMove: (x, z) => this.callbacks.onMinimapMove(x, z),
    });
    const miniTabs = document.createElement('div');
    miniTabs.className = 'sw-mini-side-tabs';
    this.miniOverlayBtn = document.createElement('button');
    this.miniOverlayBtn.type = 'button';
    this.miniOverlayBtn.className = 'sw-mini-side-btn';
    this.miniOverlayBtn.textContent = '雾';
    this.miniOverlayBtn.title = '开关战争迷雾 (1 / 5)';
    this.miniOverlayBtn.addEventListener('click', () => {
      const next: DebugOverlayMode = this.currentOverlay === 'vision' ? 'none' : 'vision';
      this.callbacks.onOverlayMode(next);
    });
    this.miniFollowBtn = document.createElement('button');
    this.miniFollowBtn.type = 'button';
    this.miniFollowBtn.className = 'sw-mini-side-btn';
    this.miniFollowBtn.textContent = '锁';
    this.miniFollowBtn.title = '镜头跟随英雄 (Space)';
    this.miniFollowBtn.addEventListener('click', () => {
      this.callbacks.onToggleFollow(!this.currentFollow);
    });
    miniTabs.append(this.miniOverlayBtn, this.miniFollowBtn);
    this.minimap.element.append(miniTabs);

    root.append(top, this.panelEl, this.minimap.element, hint);
  }

  public syncControls(
    overlayMode: DebugOverlayMode,
    cameraPreset: CameraViewPreset,
    showRanges: boolean,
    lockFollow: boolean,
  ): void {
    this.currentOverlay = overlayMode;
    this.currentPreset = cameraPreset;
    this.currentShowRanges = showRanges;
    this.currentFollow = lockFollow;
    for (const [m, btn] of this.overlayBtns) {
      btn.classList.toggle('sw-btn--active', m === overlayMode);
    }
    for (const [p, btn] of this.presetBtns) {
      btn.classList.toggle('sw-btn--active', p === cameraPreset);
    }
    this.toolRangeBtn.classList.toggle('sw-corner-tool--active', showRanges);
    this.toolCamBtn.classList.toggle('sw-corner-tool--active', cameraPreset === 'flat-0');
    this.toolFollowBtn.classList.toggle('sw-corner-tool--active', lockFollow);
    this.miniOverlayBtn.classList.toggle('sw-mini-side-btn--active', overlayMode === 'vision');
    this.miniFollowBtn.classList.toggle('sw-mini-side-btn--active', lockFollow);
    this.minimap.setPreset(cameraPreset);
    this.rangeCheck.checked = showRanges;
    this.followCheck.checked = lockFollow;
  }

  public setQualityTier(tier: SevenWorldQualityTier, isAuto = false): void {
    const cfg = SEVEN_WORLD_QUALITY_CONFIGS[tier];
    this.toolQualityBtn.textContent = cfg.label;
    this.toolQualityBtn.title = `当前画质：${cfg.label}${isAuto ? '（自动）' : ''}（点击切换 极低 / 低 / 中 / 高）`;
    this.toolQualityBtn.classList.toggle('sw-corner-tool--active', tier === 'high');
  }

  public update(
    snapshot: M0WorldSnapshot | SimWorldSnapshot,
    stats: RenderStatsSummary,
    camTargetX: number,
    camTargetZ: number,
  ): void {
    this.minimap.update(snapshot, camTargetX, camTargetZ);
    const h = snapshot.hero;
    const drsLabel = stats.drsScale < 0.99 ? ` · DRS ${Math.round(stats.drsScale * 100)}%` : '';
    this.statsEl.textContent = `FPS ${stats.fps} · DRAW ${stats.drawCalls}${drsLabel}`;
    if ('blueKills' in snapshot) {
      this.scoreLineEl.textContent = `击杀 蓝 ${snapshot.blueKills} : 红 ${snapshot.redKills}`;
      this.posEl.textContent = `波${snapshot.waveCount} · Lv.${snapshot.level} · (${h.x.toFixed(0)}, ${h.z.toFixed(0)})`;
    } else {
      this.posEl.textContent = `(${h.x.toFixed(0)}, ${h.z.toFixed(0)})`;
    }
    this.zoneEl.textContent = ZONE_LABELS[h.zone];
    this.brushEl.textContent = h.brushLabel ? `隐匿: ${h.brushLabel}` : '';
    this.shopEl.style.display = h.inShopZone ? 'inline-flex' : 'none';
    if ('heroVisionRadius' in snapshot) {
      const side = snapshot.activeTeam === 'blue' ? '天辉视野' : '夜魇视野';
      const phase = snapshot.isNightVision ? '夜' : '昼';
      this.teamEl.textContent = `${side} · ${phase} ${snapshot.heroVisionRadius.toFixed(1)}m`;
      this.teamEl.title = '多数英雄夜间视野显著缩减（按 N 切换昼夜）';
    } else {
      this.teamEl.textContent = snapshot.activeTeam === 'blue' ? '天辉视野' : '夜魇视野';
    }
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
