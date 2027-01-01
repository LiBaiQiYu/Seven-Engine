export interface DrsControllerOptions {
  readonly scales?: readonly number[];
  readonly windowSize?: number;
  readonly minSamples?: number;
  readonly downscaleThresholdMs?: number;
  readonly upscaleThresholdMs?: number;
  readonly downscaleHoldSec?: number;
  readonly upscaleHoldSec?: number;
  readonly enabled?: boolean;
}

const DEFAULT_SCALES: readonly number[] = [1.0, 0.85, 0.72];

/**
 * Pure zero-GC Dynamic Resolution Scaling (DRS) controller with hysteresis.
 * Tracks a sliding ring buffer of recent frame times and steps the 3D render scale
 * cleanly without affecting DOM HUD crispness.
 */
export class DrsController {
  private readonly scales: readonly number[];
  private readonly windowSize: number;
  private readonly minSamples: number;
  private readonly downscaleThresholdMs: number;
  private readonly upscaleThresholdMs: number;
  private readonly downscaleHoldSec: number;
  private readonly upscaleHoldSec: number;
  private readonly ring: Float32Array;
  private readonly scratch: Float32Array;
  private enabled: boolean;
  private scaleIndex = 0;
  private writeIdx = 0;
  private sampleCount = 0;
  private overBudgetSec = 0;
  private underBudgetSec = 0;
  private lastP90Ms = 0;

  public constructor(options: DrsControllerOptions = {}) {
    this.scales = options.scales && options.scales.length > 0 ? options.scales : DEFAULT_SCALES;
    this.windowSize = Math.max(8, Math.floor(options.windowSize ?? 60));
    this.minSamples = Math.max(4, Math.min(this.windowSize, Math.floor(options.minSamples ?? 24)));
    this.downscaleThresholdMs = options.downscaleThresholdMs ?? 20.0;
    this.upscaleThresholdMs = options.upscaleThresholdMs ?? 13.0;
    this.downscaleHoldSec = options.downscaleHoldSec ?? 2.0;
    this.upscaleHoldSec = options.upscaleHoldSec ?? 6.0;
    this.enabled = options.enabled ?? true;
    this.ring = new Float32Array(this.windowSize);
    this.scratch = new Float32Array(this.windowSize);
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getScale(): number {
    if (!this.enabled) return 1.0;
    return this.scales[this.scaleIndex] ?? 1.0;
  }

  public getP90Ms(): number {
    return this.lastP90Ms;
  }

  /** Enable/disable DRS. Returns true when effective scale changed. */
  public setEnabled(enabled: boolean): boolean {
    if (this.enabled === enabled) return false;
    const prevScale = this.getScale();
    this.enabled = enabled;
    this.overBudgetSec = 0;
    this.underBudgetSec = 0;
    if (!enabled) {
      this.scaleIndex = 0;
    }
    return this.getScale() !== prevScale;
  }

  public reset(): void {
    this.scaleIndex = 0;
    this.writeIdx = 0;
    this.sampleCount = 0;
    this.overBudgetSec = 0;
    this.underBudgetSec = 0;
    this.lastP90Ms = 0;
    this.ring.fill(0);
  }

  /**
   * Record one rendered frame duration (ms) and elapsed step (sec).
   * Returns true only when the active scale step changes.
   */
  public recordFrame(frameMs: number, dtSec: number): boolean {
    if (!this.enabled) return false;
    // Ignore non-finite samples or tab-switch stalls (> 250ms).
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) return false;
    if (!Number.isFinite(dtSec) || dtSec <= 0) return false;

    this.ring[this.writeIdx] = frameMs;
    this.writeIdx = (this.writeIdx + 1) % this.windowSize;
    if (this.sampleCount < this.windowSize) this.sampleCount++;

    if (this.sampleCount < this.minSamples) return false;

    // Copy active window into pre-allocated scratch buffer and sort in place (zero GC).
    const count = this.sampleCount;
    for (let i = 0; i < count; i++) {
      this.scratch[i] = this.ring[i] ?? 0;
    }
    this.scratch.subarray(0, count).sort();
    const p90Idx = Math.min(count - 1, Math.floor(count * 0.9));
    const p90 = this.scratch[p90Idx] ?? 0;
    this.lastP90Ms = p90;

    if (p90 > this.downscaleThresholdMs) {
      this.overBudgetSec += dtSec;
      this.underBudgetSec = 0;
      if (this.overBudgetSec >= this.downscaleHoldSec && this.scaleIndex < this.scales.length - 1) {
        this.scaleIndex++;
        this.overBudgetSec = 0;
        this.sampleCount = 0;
        this.writeIdx = 0;
        return true;
      }
      return false;
    }

    if (p90 < this.upscaleThresholdMs) {
      this.underBudgetSec += dtSec;
      this.overBudgetSec = 0;
      if (this.underBudgetSec >= this.upscaleHoldSec && this.scaleIndex > 0) {
        this.scaleIndex--;
        this.underBudgetSec = 0;
        this.sampleCount = 0;
        this.writeIdx = 0;
        return true;
      }
      return false;
    }

    // Inside hysteresis deadband: decay counters smoothly.
    this.overBudgetSec = Math.max(0, this.overBudgetSec - dtSec * 0.5);
    this.underBudgetSec = Math.max(0, this.underBudgetSec - dtSec * 0.5);
    return false;
  }
}
