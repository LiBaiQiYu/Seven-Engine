import type { AssetManagerStats } from '@ure/assets';
import type { QualityTier, ViewportMetrics } from '@ure/core';
import type { FrameProfileSummary } from '@ure/debug';
import type { ParticleSystemStats } from '@ure/particles';
import type { PhysicsStepStats } from '@ure/physics';
import type { DebugViewMode, FrameRenderStats, PostProcessConfig } from '@ure/renderer-core';
import type { TerrainUpdateStats } from '@ure/terrain';

export type CameraMode = 'perspective' | 'orthographic';

export interface HudCallbacks {
  readonly onCameraModeChange: (mode: CameraMode) => void;
  readonly onQualityTierChange: (tier: QualityTier) => void;
  readonly onToneMappingChange: (mode: PostProcessConfig['toneMapping']) => void;
  readonly onTerrainToggle: (enabled: boolean) => void;
  readonly onSkyToggle: (enabled: boolean) => void;
  readonly onSunElevationChange: (degrees: number) => void;
  readonly onAnimationClipChange: (clipName: string) => void;
  readonly onWaveLayerToggle: (enabled: boolean) => void;
  readonly onShadowsToggle: (enabled: boolean) => void;
  readonly onPostProcessToggle: (enabled: boolean) => void;
  readonly onBloomToggle: (enabled: boolean) => void;
  readonly onFxaaToggle: (enabled: boolean) => void;
  readonly onParticlesToggle: (enabled: boolean) => void;
  readonly onBurstParticles: () => void;
  readonly onSpinToggle: (enabled: boolean) => void;
  readonly onVortexToggle: (enabled: boolean) => void;
  readonly onDynamicResolutionToggle: (enabled: boolean) => void;
  readonly onMetallicChange: (value: number) => void;
  readonly onRoughnessChange: (value: number) => void;
  readonly onSpawnBox: () => void;
  readonly onSpawnSphere: () => void;
  readonly onHillsideRoll: () => void;
  readonly onResetPhysics: () => void;
  readonly onColorChange: (hex: string) => void;
  readonly onGlbFileSelected: (file: File) => void;
  readonly onDebugViewChange: (mode: DebugViewMode) => void;
  readonly onDebugCollidersToggle: (enabled: boolean) => void;
  readonly onDebugAabbsToggle: (enabled: boolean) => void;
  readonly onDebugAxesToggle: (enabled: boolean) => void;
  readonly onAudioToggle: (enabled: boolean) => void;
  readonly onRunAudit: () => void;
  readonly onStressTest: () => void;
  readonly onTestContextLost: () => void;
  readonly onTestWorkerJob: () => void;
  readonly onResetCamera: () => void;
}

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Playground HUD element "#${id}" not found.`);
  }
  return el as T;
}

/** Lightweight vanilla-DOM HUD controller (zero React or UI framework dependency). */
export class PlaygroundHud {
  private readonly hudEl: HTMLElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly fpsEl: HTMLElement;
  private readonly drawsEl: HTMLElement;
  private readonly trisEl: HTMLElement;
  private readonly shadowEl: HTMLElement;
  private readonly bufferEl: HTMLElement;
  private readonly dprEl: HTMLElement;
  private readonly physicsEl: HTMLElement;
  private readonly terrainEl: HTMLElement;
  private readonly particlesEl: HTMLElement;
  private readonly gpuMemEl: HTMLElement;
  private readonly assetsEl: HTMLElement;
  private readonly ecsEl: HTMLElement;
  private readonly gpuPassEl: HTMLElement;
  private readonly passProfileEl: HTMLElement;
  private readonly animSelect: HTMLSelectElement;
  private readonly sparklineMetaEl: HTMLElement;
  public readonly sparklineCanvas: HTMLCanvasElement;
  private readonly pickedEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly postCheck: HTMLInputElement;
  private readonly bloomCheck: HTMLInputElement;
  private readonly fxaaCheck: HTMLInputElement;

  private smoothedFps = 60;
  private lastUiUpdateMs = 0;

  public constructor(callbacks: HudCallbacks) {
    this.hudEl = requireEl<HTMLElement>('hud');
    this.toggleBtn = requireEl<HTMLButtonElement>('btn-toggle-hud');
    this.fpsEl = requireEl<HTMLElement>('stat-fps');
    this.drawsEl = requireEl<HTMLElement>('stat-draws');
    this.trisEl = requireEl<HTMLElement>('stat-tris');
    this.shadowEl = requireEl<HTMLElement>('stat-shadow');
    this.bufferEl = requireEl<HTMLElement>('stat-buffer');
    this.dprEl = requireEl<HTMLElement>('stat-dpr');
    this.physicsEl = requireEl<HTMLElement>('stat-physics');
    this.terrainEl = requireEl<HTMLElement>('stat-terrain');
    this.particlesEl = requireEl<HTMLElement>('stat-particles');
    this.gpuMemEl = requireEl<HTMLElement>('stat-gpumem');
    this.assetsEl = requireEl<HTMLElement>('stat-assets');
    this.ecsEl = requireEl<HTMLElement>('stat-ecs');
    this.gpuPassEl = requireEl<HTMLElement>('stat-gpu-pass');
    this.passProfileEl = requireEl<HTMLElement>('pass-profile-line');
    this.sparklineMetaEl = requireEl<HTMLElement>('sparkline-meta');
    this.sparklineCanvas = requireEl<HTMLCanvasElement>('profiler-sparkline');
    this.pickedEl = requireEl<HTMLElement>('stat-picked');
    this.statusEl = requireEl<HTMLElement>('hud-status');

    const cameraSelect = requireEl<HTMLSelectElement>('select-camera');
    const qualitySelect = requireEl<HTMLSelectElement>('select-quality');
    const tonemapSelect = requireEl<HTMLSelectElement>('select-tonemap');
    this.animSelect = requireEl<HTMLSelectElement>('select-anim');
    const terrainCheck = requireEl<HTMLInputElement>('chk-terrain');
    const skyCheck = requireEl<HTMLInputElement>('chk-sky');
    const sunRange = requireEl<HTMLInputElement>('range-sun');
    const sunVal = requireEl<HTMLElement>('val-sun');
    const shadowsCheck = requireEl<HTMLInputElement>('chk-shadows');
    this.postCheck = requireEl<HTMLInputElement>('chk-post');
    this.bloomCheck = requireEl<HTMLInputElement>('chk-bloom');
    this.fxaaCheck = requireEl<HTMLInputElement>('chk-fxaa');
    const particlesCheck = requireEl<HTMLInputElement>('chk-particles');
    const burstBtn = requireEl<HTMLButtonElement>('btn-burst-particles');
    const spinCheck = requireEl<HTMLInputElement>('chk-spin');
    const vortexCheck = requireEl<HTMLInputElement>('chk-vortex');
    const waveLayerCheck = requireEl<HTMLInputElement>('chk-wave-layer');
    const dynResCheck = requireEl<HTMLInputElement>('chk-dynres');
    const metallicRange = requireEl<HTMLInputElement>('range-metallic');
    const roughnessRange = requireEl<HTMLInputElement>('range-roughness');
    const metallicVal = requireEl<HTMLElement>('val-metallic');
    const roughnessVal = requireEl<HTMLElement>('val-roughness');
    const spawnBoxBtn = requireEl<HTMLButtonElement>('btn-spawn-box');
    const spawnSphereBtn = requireEl<HTMLButtonElement>('btn-spawn-sphere');
    const hillRollBtn = requireEl<HTMLButtonElement>('btn-hill-roll');
    const resetPhysBtn = requireEl<HTMLButtonElement>('btn-reset-phys');
    const colorInput = requireEl<HTMLInputElement>('input-color');
    const glbInput = requireEl<HTMLInputElement>('input-glb');
    const debugViewSelect = requireEl<HTMLSelectElement>('select-debug-view');
    const debugCollidersCheck = requireEl<HTMLInputElement>('chk-debug-colliders');
    const debugAabbsCheck = requireEl<HTMLInputElement>('chk-debug-aabbs');
    const debugAxesCheck = requireEl<HTMLInputElement>('chk-debug-axes');
    const audioCheck = requireEl<HTMLInputElement>('chk-audio');
    const runAuditBtn = requireEl<HTMLButtonElement>('btn-run-audit');
    const stressBtn = requireEl<HTMLButtonElement>('btn-stress-test');
    const ctxLostBtn = requireEl<HTMLButtonElement>('btn-context-lost');
    const workerBtn = requireEl<HTMLButtonElement>('btn-worker-test');
    const resetBtn = requireEl<HTMLButtonElement>('btn-reset-cam');

    if (window.matchMedia('(max-width: 640px)').matches) {
      this.hudEl.classList.add('collapsed');
      this.toggleBtn.textContent = '▸';
    }

    this.toggleBtn.setAttribute(
      'aria-expanded',
      String(!this.hudEl.classList.contains('collapsed')),
    );
    this.toggleBtn.addEventListener('click', () => {
      const collapsed = this.hudEl.classList.toggle('collapsed');
      this.toggleBtn.setAttribute('aria-expanded', String(!collapsed));
      this.toggleBtn.textContent = collapsed ? '▸' : '▾';
    });

    cameraSelect.addEventListener('change', () => {
      callbacks.onCameraModeChange(cameraSelect.value as CameraMode);
    });
    qualitySelect.addEventListener('change', () => {
      callbacks.onQualityTierChange(qualitySelect.value as QualityTier);
    });
    tonemapSelect.addEventListener('change', () => {
      callbacks.onToneMappingChange(tonemapSelect.value as PostProcessConfig['toneMapping']);
    });
    this.animSelect.addEventListener('change', () => {
      callbacks.onAnimationClipChange(this.animSelect.value);
    });
    terrainCheck.addEventListener('change', () => {
      callbacks.onTerrainToggle(terrainCheck.checked);
    });
    skyCheck.addEventListener('change', () => {
      callbacks.onSkyToggle(skyCheck.checked);
    });
    sunRange.addEventListener('input', () => {
      const deg = Number.parseFloat(sunRange.value);
      sunVal.textContent = `${Math.round(deg)}°`;
      callbacks.onSunElevationChange(deg);
    });
    shadowsCheck.addEventListener('change', () => {
      callbacks.onShadowsToggle(shadowsCheck.checked);
    });
    this.postCheck.addEventListener('change', () => {
      callbacks.onPostProcessToggle(this.postCheck.checked);
    });
    this.bloomCheck.addEventListener('change', () => {
      callbacks.onBloomToggle(this.bloomCheck.checked);
    });
    this.fxaaCheck.addEventListener('change', () => {
      callbacks.onFxaaToggle(this.fxaaCheck.checked);
    });
    particlesCheck.addEventListener('change', () => {
      callbacks.onParticlesToggle(particlesCheck.checked);
    });
    burstBtn.addEventListener('click', () => callbacks.onBurstParticles());
    spinCheck.addEventListener('change', () => {
      callbacks.onSpinToggle(spinCheck.checked);
    });
    vortexCheck.addEventListener('change', () => {
      callbacks.onVortexToggle(vortexCheck.checked);
    });
    waveLayerCheck.addEventListener('change', () => {
      callbacks.onWaveLayerToggle(waveLayerCheck.checked);
    });
    dynResCheck.addEventListener('change', () => {
      callbacks.onDynamicResolutionToggle(dynResCheck.checked);
    });
    metallicRange.addEventListener('input', () => {
      const v = Number.parseFloat(metallicRange.value);
      metallicVal.textContent = v.toFixed(2);
      callbacks.onMetallicChange(v);
    });
    roughnessRange.addEventListener('input', () => {
      const v = Number.parseFloat(roughnessRange.value);
      roughnessVal.textContent = v.toFixed(2);
      callbacks.onRoughnessChange(v);
    });
    spawnBoxBtn.addEventListener('click', () => callbacks.onSpawnBox());
    spawnSphereBtn.addEventListener('click', () => callbacks.onSpawnSphere());
    hillRollBtn.addEventListener('click', () => callbacks.onHillsideRoll());
    resetPhysBtn.addEventListener('click', () => callbacks.onResetPhysics());
    colorInput.addEventListener('input', () => callbacks.onColorChange(colorInput.value));
    glbInput.addEventListener('change', () => {
      const file = glbInput.files?.[0];
      if (file) {
        callbacks.onGlbFileSelected(file);
        glbInput.value = '';
      }
    });
    debugViewSelect.addEventListener('change', () => {
      callbacks.onDebugViewChange(debugViewSelect.value as DebugViewMode);
    });
    debugCollidersCheck.addEventListener('change', () => {
      callbacks.onDebugCollidersToggle(debugCollidersCheck.checked);
    });
    debugAabbsCheck.addEventListener('change', () => {
      callbacks.onDebugAabbsToggle(debugAabbsCheck.checked);
    });
    debugAxesCheck.addEventListener('change', () => {
      callbacks.onDebugAxesToggle(debugAxesCheck.checked);
    });
    audioCheck.addEventListener('change', () => {
      callbacks.onAudioToggle(audioCheck.checked);
    });
    runAuditBtn.addEventListener('click', () => callbacks.onRunAudit());
    stressBtn.addEventListener('click', () => callbacks.onStressTest());
    ctxLostBtn.addEventListener('click', () => callbacks.onTestContextLost());
    workerBtn.addEventListener('click', () => callbacks.onTestWorkerJob());
    resetBtn.addEventListener('click', () => callbacks.onResetCamera());
  }

  public syncPostProcessCheckboxes(config: PostProcessConfig): void {
    this.postCheck.checked = config.enabled;
    this.bloomCheck.checked = config.bloomEnabled;
    this.fxaaCheck.checked = config.fxaaEnabled;
  }

  public syncAnimationClips(clips: readonly string[], activeClip?: string): void {
    if (clips.length === 0) return;
    this.animSelect.innerHTML = '';
    for (const name of clips) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      if (name === activeClip) opt.selected = true;
      this.animSelect.appendChild(opt);
    }
  }

  public setEcsLabel(label: string): void {
    this.ecsEl.textContent = label;
  }

  public setPickedName(name: string): void {
    this.pickedEl.textContent = name;
  }

  public setStatus(message: string): void {
    this.statusEl.textContent = message;
  }

  public updateTelemetry(
    nowMs: number,
    frameTimeSec: number,
    stats: Readonly<FrameRenderStats>,
    viewport: ViewportMetrics,
    physicsStats: PhysicsStepStats,
    postProcess: PostProcessConfig,
    terrainStats?: Readonly<TerrainUpdateStats> | null,
    terrainEnabled: boolean = false,
    particleStats?: Readonly<ParticleSystemStats> | null,
    profileSummary?: FrameProfileSummary | null,
    assetStats?: AssetManagerStats | null,
  ): boolean {
    if (frameTimeSec > 1e-4) {
      const instantFps = Math.min(240, 1 / frameTimeSec);
      this.smoothedFps += (instantFps - this.smoothedFps) * 0.1;
    }

    if (nowMs - this.lastUiUpdateMs < 160) return false;
    this.lastUiUpdateMs = nowMs;

    this.fpsEl.textContent = `${this.smoothedFps.toFixed(0)} (${(frameTimeSec * 1000).toFixed(1)}ms)`;
    this.drawsEl.textContent = `${stats.drawCalls} (${stats.shadowDrawCalls}S)`;
    this.trisEl.textContent = `${stats.triangles}`;
    const shLabel = stats.shadowResolution > 0 ? `${stats.shadowResolution}px` : 'Off';
    const ppFlags = stats.postProcessActive
      ? `${postProcess.toneMapping.toUpperCase()}${postProcess.bloomEnabled ? '+B' : ''}${postProcess.fxaaEnabled ? '+AA' : ''}`
      : 'Direct';
    this.shadowEl.textContent = `${shLabel} · ${ppFlags}`;
    this.bufferEl.textContent = `${viewport.physicalWidth}×${viewport.physicalHeight}`;
    this.dprEl.textContent = `${viewport.effectiveDpr.toFixed(1)}x · ${viewport.orientation}`;
    this.physicsEl.textContent = `${physicsStats.dynamicBodyCount}B · ${physicsStats.contactCount}C · ${physicsStats.totalStepTimeMs.toFixed(2)}ms`;
    if (terrainEnabled && terrainStats) {
      const d = terrainStats.lodDistribution;
      this.terrainEl.textContent = `${terrainStats.visibleChunks}/${terrainStats.totalChunks} (${d[0]}/${d[1]}/${d[2]})`;
    } else {
      this.terrainEl.textContent = 'Flat Plane';
    }
    this.particlesEl.textContent = particleStats
      ? `${particleStats.activeParticles} / ${particleStats.maxParticleBudget}`
      : '0';
    const gpuTotalMb = (
      (stats.geometryMemoryBytes + stats.textureMemoryBytes) /
      (1024 * 1024)
    ).toFixed(2);
    const geomKb = Math.round(stats.geometryMemoryBytes / 1024);
    this.gpuMemEl.textContent = `${gpuTotalMb}MB (${geomKb}KB G)`;
    if (assetStats) {
      this.assetsEl.textContent = `${assetStats.cachedCount} (${Math.round(assetStats.estimatedBytes / 1024)}KB)`;
    }
    if (profileSummary) {
      this.sparklineMetaEl.textContent = `Avg ${profileSummary.avgFrameMs.toFixed(1)} · P95 ${profileSummary.p95FrameMs.toFixed(1)}ms`;
      const gpuLabel =
        profileSummary.avgGpuFrameMs !== null
          ? `${profileSummary.avgGpuFrameMs.toFixed(2)}ms`
          : `${stats.renderSubmitTimeMs.toFixed(2)}ms CPU`;
      this.gpuPassEl.textContent = `${gpuLabel} · ${stats.renderTargetSwitches}RT/${stats.framebufferCopies}CP`;
      const activePasses = profileSummary.passSummaries
        .filter((p) => p.lastDrawCalls > 0 || p.avgCpuMs > 0.01)
        .slice(0, 5)
        .map(
          (p) =>
            `${p.name}:${p.avgGpuMs !== null ? `${p.avgGpuMs.toFixed(1)}g` : `${p.avgCpuMs.toFixed(1)}c`}(${p.lastDrawCalls})`,
        );
      this.passProfileEl.textContent =
        activePasses.length > 0 ? `Passes: ${activePasses.join(' · ')}` : 'Passes: --';
    }
    return true;
  }
}
