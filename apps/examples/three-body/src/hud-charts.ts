import { clamp } from '@ure/math';
import {
  PLANET_INDEX,
  type PlanetTelemetry,
  STAR_COUNT,
  type ThreeBodySimulation,
} from './simulation';

const HISTORY_CAPACITY = 120;

/**
 * Zero-GC live Canvas2D dynamic telemetry charts for the Neo-Chinese Surreal Trisolaris HUD:
 * 1. Dual-channel Thermodynamic & Roche Tidal Wave Oscilloscope (with 273K-373K habitable band)
 * 2. Miniature Rotating Armillary Radar (projects 3 spectral stars + Trisolaris + gravity tethers)
 */
export class TrisolarisHudCharts {
  private readonly waveCanvas: HTMLCanvasElement;
  private readonly waveCtx: CanvasRenderingContext2D | null;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D | null;

  private readonly tempHistory = new Float32Array(HISTORY_CAPACITY);
  private readonly tidalHistory = new Float32Array(HISTORY_CAPACITY);
  private head = 0;
  private count = 0;
  private waveW = 0;
  private waveH = 0;
  private radarSize = 0;

  constructor(waveCanvas: HTMLCanvasElement, radarCanvas: HTMLCanvasElement) {
    this.waveCanvas = waveCanvas;
    this.waveCtx = waveCanvas.getContext('2d');
    this.radarCanvas = radarCanvas;
    this.radarCtx = radarCanvas.getContext('2d');
    this.resize();
  }

  reset(initialTempK = 288): void {
    this.head = 0;
    this.count = 0;
    this.tempHistory.fill(initialTempK);
    this.tidalHistory.fill(0);
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const wRect = this.waveCanvas.getBoundingClientRect();
    const wCss = Math.max(180, Math.round(wRect.width || 256));
    const hCss = Math.max(44, Math.round(wRect.height || 58));
    if (this.waveW !== wCss || this.waveH !== hCss) {
      this.waveW = wCss;
      this.waveH = hCss;
      this.waveCanvas.width = Math.round(wCss * dpr);
      this.waveCanvas.height = Math.round(hCss * dpr);
      this.waveCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const rRect = this.radarCanvas.getBoundingClientRect();
    const rCss = Math.max(54, Math.round(rRect.width || 66));
    if (this.radarSize !== rCss) {
      this.radarSize = rCss;
      this.radarCanvas.width = Math.round(rCss * dpr);
      this.radarCanvas.height = Math.round(rCss * dpr);
      this.radarCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  sampleAndRender(sim: ThreeBodySimulation, tel: PlanetTelemetry, elapsed: number): void {
    this.tempHistory[this.head] = tel.temperatureK;
    this.tidalHistory[this.head] = tel.tidalStress;
    this.head = (this.head + 1) % HISTORY_CAPACITY;
    if (this.count < HISTORY_CAPACITY) this.count += 1;

    this.renderWaveChart(tel);
    this.renderArmillaryRadar(sim, elapsed);
  }

  private renderWaveChart(tel: PlanetTelemetry): void {
    const ctx = this.waveCtx;
    if (!ctx || this.waveW <= 0 || this.waveH <= 0) return;
    const w = this.waveW;
    const h = this.waveH;
    const padX = 2;
    const padY = 5;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;

    ctx.clearRect(0, 0, w, h);

    // Map temperature [120K .. 680K] -> [bottom .. top]
    const tempToY = (k: number): number => {
      const norm = clamp((k - 120) / 560, 0, 1);
      return padY + (1 - norm) * plotH;
    };

    // Habitable "恒纪元" zone band (273K .. 373K) in subtle jade tint
    const yBoil = tempToY(373);
    const yFreeze = tempToY(273);
    ctx.fillStyle = 'rgba(77, 224, 178, 0.08)';
    ctx.fillRect(padX, yBoil, plotW, Math.max(1, yFreeze - yBoil));

    ctx.strokeStyle = 'rgba(216, 180, 110, 0.22)';
    ctx.lineWidth = 0.75;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(padX, yBoil);
    ctx.lineTo(w - padX, yBoil);
    ctx.moveTo(padX, yFreeze);
    ctx.lineTo(w - padX, yFreeze);
    ctx.stroke();
    ctx.setLineDash([]);

    if (this.count < 2) return;
    const oldest = (this.head - this.count + HISTORY_CAPACITY) % HISTORY_CAPACITY;
    const stepX = plotW / (HISTORY_CAPACITY - 1);
    const xOffset = padX + (HISTORY_CAPACITY - this.count) * stepX;

    // 1) Secondary curve: Roche Tidal Stress (%) in crimson-vermilion
    ctx.beginPath();
    for (let i = 0; i < this.count; i++) {
      const slot = (oldest + i) % HISTORY_CAPACITY;
      const tidal = clamp(this.tidalHistory[slot] ?? 0, 0, 1);
      const x = xOffset + i * stepX;
      const y = padY + (1 - tidal) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle =
      tel.tidalStress > 0.45 ? 'rgba(255, 79, 100, 0.85)' : 'rgba(255, 110, 130, 0.34)';
    ctx.lineWidth = tel.tidalStress > 0.45 ? 1.35 : 0.9;
    ctx.stroke();

    // 2) Primary curve: Surface Temperature (K) with soft under-fill gradient
    const strokeCol =
      tel.era === 'tidal-danger' || tel.era === 'engulfed'
        ? '#ff5a72'
        : tel.era === 'chaotic-hot' || tel.era === 'three-suns-aloft'
          ? '#ff9d52'
          : tel.era === 'chaotic-cold' || tel.era === 'flying-stars'
            ? '#74cbff'
            : tel.era === 'stable'
              ? '#58e4b6'
              : '#e2c17b';

    ctx.beginPath();
    let lastX = xOffset;
    let lastY = tempToY(tel.temperatureK);
    for (let i = 0; i < this.count; i++) {
      const slot = (oldest + i) % HISTORY_CAPACITY;
      const k = this.tempHistory[slot] ?? 288;
      const x = xOffset + i * stepX;
      const y = tempToY(k);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      lastX = x;
      lastY = y;
    }

    // Stroke crisp floating glowing wave line BEFORE closing path for soft vertical under-fill
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    const grad = ctx.createLinearGradient(0, padY, 0, h - padY);
    grad.addColorStop(0, 'rgba(216, 180, 110, 0.24)');
    grad.addColorStop(1, 'rgba(216, 180, 110, 0.0)');
    ctx.lineTo(lastX, h - padY);
    ctx.lineTo(xOffset, h - padY);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Live glowing cursor dot at latest sample
    ctx.beginPath();
    ctx.arc(lastX, lastY, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = '#fff9eb';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lastX, lastY, 5.2, 0, Math.PI * 2);
    ctx.fillStyle =
      tel.era === 'tidal-danger' ? 'rgba(255, 79, 100, 0.35)' : 'rgba(216, 180, 110, 0.28)';
    ctx.fill();
  }

  private renderArmillaryRadar(sim: ThreeBodySimulation, elapsed: number): void {
    const ctx = this.radarCtx;
    if (!ctx || this.radarSize <= 0) return;
    const s = this.radarSize;
    const cx = s * 0.5;
    const cy = s * 0.5;
    const outerR = s * 0.44;
    const innerR = outerR * 0.56;

    ctx.clearRect(0, 0, s, s);

    // Outer brass-gold armillary ring with slowly precessing 12 celestial ticks (十二辰)
    ctx.strokeStyle = 'rgba(216, 180, 110, 0.34)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(110, 196, 255, 0.18)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.stroke();

    const rot = elapsed * 0.08;
    ctx.strokeStyle = 'rgba(216, 180, 110, 0.42)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 12; i++) {
      const a = rot + (i / 12) * Math.PI * 2;
      const tickIn = i % 3 === 0 ? outerR - 4.2 : outerR - 2.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * tickIn, cy + Math.sin(a) * tickIn);
      ctx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
      ctx.stroke();
    }

    // Subtle barycenter cross
    ctx.strokeStyle = 'rgba(216, 180, 110, 0.28)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(cx - 3.5, cy);
    ctx.lineTo(cx + 3.5, cy);
    ctx.moveTo(cx, cy - 3.5);
    ctx.lineTo(cx, cy + 3.5);
    ctx.stroke();

    // Normalize body XZ coordinates into radar disk (auto-fit dynamic radius >= 14)
    let maxExtent = 14;
    for (let b = 0; b <= PLANET_INDEX; b++) {
      const d = Math.hypot(sim.pos[b * 3] ?? 0, sim.pos[b * 3 + 2] ?? 0);
      if (d > maxExtent) maxExtent = d;
    }
    const scale = (outerR - 5) / maxExtent;

    const px = cx + (sim.pos[PLANET_INDEX * 3] ?? 0) * scale;
    const py = cy + (sim.pos[PLANET_INDEX * 3 + 2] ?? 0) * scale;

    // Gravitational tether lines from 3 stars to Trisolaris
    const starColors = ['#88d2ff', '#ffca6b', '#ff6446'];
    ctx.lineWidth = 0.7;
    for (let i = 0; i < STAR_COUNT; i++) {
      const sx = cx + (sim.pos[i * 3] ?? 0) * scale;
      const sy = cy + (sim.pos[i * 3 + 2] ?? 0) * scale;
      ctx.strokeStyle = 'rgba(216, 180, 110, 0.22)';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(sx, sy);
      ctx.stroke();

      // Star jewel dot
      ctx.beginPath();
      ctx.arc(sx, sy, 2.7, 0, Math.PI * 2);
      ctx.fillStyle = starColors[i] ?? '#ffffff';
      ctx.fill();
    }

    // Trisolaris jade-diamond marker
    ctx.beginPath();
    ctx.arc(px, py, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = '#52f2c4';
    ctx.fill();
    ctx.strokeStyle = 'rgba(82, 242, 196, 0.5)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(px, py, 4.4, 0, Math.PI * 2);
    ctx.stroke();
  }
}
