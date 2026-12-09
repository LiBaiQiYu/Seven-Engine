/**
 * Platform-agnostic frame scheduling abstraction.
 * Allows headless deterministic stepping (`ManualFrameDriver`) and browser RAF integration
 * (`ScheduledFrameDriver`) without coupling `@ure/core` to `window`.
 */

export type FrameCallback = (timestampMs: number) => void;

export interface FrameDriver {
  readonly isRunning: boolean;
  start(callback: FrameCallback): void;
  stop(): void;
}

/** Deterministic frame driver for headless tests, simulations, and CLI demos. */
export class ManualFrameDriver implements FrameDriver {
  private callback: FrameCallback | null = null;
  private currentTimeMs: number;
  private running = false;

  public constructor(initialTimeMs: number = 0) {
    this.currentTimeMs = initialTimeMs;
  }

  public get isRunning(): boolean {
    return this.running;
  }

  public get nowMs(): number {
    return this.currentTimeMs;
  }

  public start(callback: FrameCallback): void {
    this.callback = callback;
    this.running = true;
  }

  public stop(): void {
    this.running = false;
    this.callback = null;
  }

  /** Advance to an explicit timestamp (ms) and invoke active frame callback. */
  public stepTo(timestampMs: number): void {
    this.currentTimeMs = timestampMs;
    if (this.running && this.callback) {
      this.callback(this.currentTimeMs);
    }
  }

  /** Advance by `deltaMs` and invoke active frame callback. */
  public stepBy(deltaMs: number): void {
    this.stepTo(this.currentTimeMs + deltaMs);
  }
}

export type FrameScheduler = (callback: (timestampMs: number) => void) => number;
export type FrameCanceller = (handle: number) => void;

/**
 * Adapter for host-provided frame loops (e.g., `requestAnimationFrame` / `cancelAnimationFrame`).
 */
export class ScheduledFrameDriver implements FrameDriver {
  private readonly schedule: FrameScheduler;
  private readonly cancel: FrameCanceller;
  private handle: number | null = null;
  private callback: FrameCallback | null = null;
  private running = false;

  public constructor(schedule: FrameScheduler, cancel: FrameCanceller) {
    this.schedule = schedule;
    this.cancel = cancel;
  }

  public get isRunning(): boolean {
    return this.running;
  }

  public start(callback: FrameCallback): void {
    if (this.running) return;
    this.running = true;
    this.callback = callback;
    const tick = (timestampMs: number): void => {
      if (!this.running || !this.callback) return;
      this.handle = this.schedule(tick);
      this.callback(timestampMs);
    };
    this.handle = this.schedule(tick);
  }

  public stop(): void {
    this.running = false;
    this.callback = null;
    if (this.handle !== null) {
      this.cancel(this.handle);
      this.handle = null;
    }
  }
}
