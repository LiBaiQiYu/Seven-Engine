import type { EnigmaCameraAngle } from '../arena-renderer';
import { MOTION_TEST_SCENARIOS, type MotionTestId } from './motion-test-scenarios';
import type { FluidBuildStage, SingularityMotionTelemetry } from './singularity-types';

const CAMERA_ANGLES: readonly { readonly id: EnigmaCameraAngle; readonly label: string }[] = [
  { id: 'top', label: '俯视' },
  { id: 'oblique', label: '斜上' },
  { id: 'front', label: '正面' },
  { id: 'side', label: '侧面' },
  { id: 'back', label: '背面' },
];

/**
 * Lightweight floating debug overlay shown ONLY when `?motionTest=...` or `?fluidStage=...` is active.
 * Lets engineers switch `Stage 1–5`, `Test A–F / Auto`, camera angles, and read live V6 world-space metrics.
 */
export class MotionTestHud {
  private readonly root: HTMLDivElement;
  private readonly buttons = new Map<MotionTestId, HTMLButtonElement>();
  private readonly stageButtons = new Map<FluidBuildStage, HTMLButtonElement>();
  private readonly angleButtons = new Map<EnigmaCameraAngle, HTMLButtonElement>();
  private readonly stateEl: HTMLSpanElement;
  private readonly metricsEl: HTMLDivElement;
  private activeId: MotionTestId;

  public constructor(
    parent: HTMLElement,
    initialId: MotionTestId,
    initialStage: FluidBuildStage,
    private readonly onSelect: (id: MotionTestId) => void,
    private readonly onSelectStage?: (stage: FluidBuildStage) => void,
    private readonly onSelectCameraAngle?: (angle: EnigmaCameraAngle | null) => void,
    initialAngle: EnigmaCameraAngle | null = null,
  ) {
    this.activeId = initialId;
    const root = document.createElement('div');
    root.className = 'sw-motion-test-hud';
    root.style.cssText = [
      'position:fixed',
      'left:16px',
      'top:164px',
      'z-index:1200',
      'width:296px',
      'padding:10px 12px',
      'border-radius:10px',
      'background:rgba(10,12,24,0.88)',
      'border:1px solid rgba(139,92,246,0.45)',
      'color:#e2e8f0',
      'font-family:ui-monospace,SFMono-Regular,Menlo,monospace',
      'font-size:11px',
      'line-height:1.45',
      'backdrop-filter:blur(8px)',
      'pointer-events:auto',
    ].join(';');

    const header = document.createElement('div');
    header.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-weight:700;color:#c4b5fd;';
    header.textContent = 'Living Singularity V9';
    const stateBadge = document.createElement('span');
    stateBadge.style.cssText =
      'padding:1px 6px;border-radius:4px;background:rgba(99,102,241,0.35);color:#fff;font-size:10px;';
    stateBadge.textContent = 'Idle';
    header.appendChild(stateBadge);
    root.appendChild(header);
    this.stateEl = stateBadge;

    const stageRow = document.createElement('div');
    stageRow.style.cssText = 'display:flex;gap:4px;margin-bottom:6px;';
    for (const s of [1, 2, 3, 4, 5] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = `S${s}`;
      btn.style.cssText =
        'flex:1;padding:3px 0;border-radius:4px;border:1px solid rgba(148,163,184,0.28);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:10px;font-weight:600;cursor:pointer;';
      btn.addEventListener('click', () => {
        this.setStage(s);
        this.onSelectStage?.(s);
      });
      this.stageButtons.set(s, btn);
      stageRow.appendChild(btn);
    }
    root.appendChild(stageRow);

    const btnGrid = document.createElement('div');
    btnGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:6px;';
    for (const sc of MOTION_TEST_SCENARIOS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = sc.label;
      btn.title = sc.description;
      btn.style.cssText =
        'padding:4px 6px;border-radius:5px;border:1px solid rgba(148,163,184,0.28);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:10px;cursor:pointer;text-align:left;';
      btn.addEventListener('click', () => {
        this.setSelected(sc.id);
        this.onSelect(sc.id);
      });
      this.buttons.set(sc.id, btn);
      btnGrid.appendChild(btn);
    }
    root.appendChild(btnGrid);

    const angleRow = document.createElement('div');
    angleRow.style.cssText = 'display:flex;gap:3px;margin-bottom:7px;';
    for (const ang of CAMERA_ANGLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = ang.label;
      btn.style.cssText =
        'flex:1;padding:3px 0;border-radius:4px;border:1px solid rgba(148,163,184,0.28);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:10px;cursor:pointer;';
      btn.addEventListener('click', () => {
        this.setCameraAngle(ang.id);
        this.onSelectCameraAngle?.(ang.id);
      });
      this.angleButtons.set(ang.id, btn);
      angleRow.appendChild(btn);
    }
    root.appendChild(angleRow);

    const metrics = document.createElement('div');
    metrics.style.cssText =
      'border-top:1px solid rgba(148,163,184,0.2);padding-top:6px;white-space:pre;color:#cbd5e1;';
    metrics.textContent = '等待采样...';
    root.appendChild(metrics);
    this.metricsEl = metrics;

    parent.appendChild(root);
    this.root = root;
    this.setSelected(initialId);
    this.setStage(initialStage);
    this.setCameraAngle(initialAngle);
  }

  public setSelected(id: MotionTestId): void {
    this.activeId = id;
    for (const [key, btn] of this.buttons.entries()) {
      const active = key === id;
      btn.style.background = active ? 'rgba(124,58,237,0.85)' : 'rgba(30,41,59,0.75)';
      btn.style.color = active ? '#ffffff' : '#cbd5e1';
      btn.style.borderColor = active ? '#c4b5fd' : 'rgba(148,163,184,0.28)';
    }
  }

  public setStage(stage: FluidBuildStage): void {
    for (const [key, btn] of this.stageButtons.entries()) {
      const active = key === stage;
      btn.style.background = active ? 'rgba(56,189,248,0.82)' : 'rgba(30,41,59,0.75)';
      btn.style.color = active ? '#0b1120' : '#cbd5e1';
      btn.style.borderColor = active ? '#7dd3fc' : 'rgba(148,163,184,0.28)';
    }
  }

  public setCameraAngle(angle: EnigmaCameraAngle | null): void {
    for (const [key, btn] of this.angleButtons.entries()) {
      const active = key === angle;
      btn.style.background = active ? 'rgba(244,114,182,0.8)' : 'rgba(30,41,59,0.75)';
      btn.style.color = active ? '#0b1120' : '#cbd5e1';
      btn.style.borderColor = active ? '#f9a8d4' : 'rgba(148,163,184,0.28)';
    }
  }

  public update(
    telemetry: SingularityMotionTelemetry | null,
    fps: number,
    activeTestId: Exclude<MotionTestId, 'auto'>,
    phaseTimeSec: number,
  ): void {
    if (!telemetry) return;
    this.stateEl.textContent = `${telemetry.state} · S${telemetry.fluidStage}`;
    const t = telemetry;
    this.metricsEl.textContent = [
      `Case    : ${this.activeId === 'auto' ? `auto(${activeTestId})` : activeTestId}  t=${phaseTimeSec.toFixed(2)}s`,
      `CoreV   : (${t.coreVelX.toFixed(2)}, ${t.coreVelZ.toFixed(2)}) m/s`,
      `FldV    : (${t.fluidVelX.toFixed(2)}, ${t.fluidVelZ.toFixed(2)}) m/s`,
      `Lag     : ${t.coreLagDist.toFixed(3)} m  DiskLag: ${t.outerDiskLagDist.toFixed(3)} m`,
      `Box     : ${t.boxSpanMax.toFixed(2)} m  Det: ${t.pbfDetachedCount}`,
      `Morph   : w=${t.restMorphWeight.toFixed(2)} fit=${t.morphologyFit.toFixed(2)} (${t.restStage})`,
      `Shape   : H/W=${t.heightToWidthRatio.toFixed(2)} Core=${Math.round(t.coreWidthFraction * 100)}% Waist=${t.waistPinchRatio.toFixed(2)} Ep#${t.restEpisode}`,
      `Waves   : Arm=${t.armWaveReach.toFixed(2)}m Gnd=${t.groundWaveSpread.toFixed(2)}m Gap=${t.groundContactGap.toFixed(2)}m`,
      `PBF     : N=${t.pbfParticles}  Rho=${t.pbfDensity.toFixed(2)}  Chains: ${t.activeTendrils}`,
      `CPU     : ${t.simCpuMs.toFixed(3)} ms  FPS: ${fps.toFixed(0)}`,
    ].join('\n');
  }

  public dispose(): void {
    this.root.remove();
  }
}
