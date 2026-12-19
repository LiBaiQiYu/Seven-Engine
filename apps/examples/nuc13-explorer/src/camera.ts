import type { PerspectiveCamera } from '@ure/camera';
import { Vector3 } from '@ure/math';

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

export interface ViewSpec {
  readonly az: number;
  readonly el: number;
  readonly dist: number;
  readonly target?: readonly [number, number, number] | Vector3 | undefined;
  readonly dur?: number | undefined;
}

export class OrbitRig {
  public readonly camera: PerspectiveCamera;
  public readonly dom: HTMLElement;
  public readonly target = new Vector3(0, 0, 0);
  public readonly gTarget = new Vector3(0, 0, 0);
  public az = 0.6;
  public el = 0.28;
  public dist = 780;
  public gAz = 0.6;
  public gEl = 0.28;
  public gDist = 780;
  public minDist = 55;
  public maxDist = 2800;
  public enabled = true;
  public onUserInput: (() => void) | null = null;

  private tween: {
    t: number;
    dur: number;
    fromAz: number;
    fromEl: number;
    fromDist: number;
    fromTarget: Vector3;
    toAz: number;
    toEl: number;
    toDist: number;
    toTarget: Vector3;
  } | null = null;
  private drag: { x: number; y: number; pan: boolean; moved: number; id: number } | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;

  public constructor(camera: PerspectiveCamera, dom: HTMLElement) {
    this.camera = camera;
    this.dom = dom;
    this.bind();
    this.apply();
  }

  private bind(): void {
    const d = this.dom;
    d.style.touchAction = 'none';
    d.addEventListener('contextmenu', (e) => e.preventDefault());
    d.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      try {
        d.setPointerCapture(e.pointerId);
      } catch {
        /* pointer capture optional under headless synthetic events */
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pan = e.button === 2 || e.button === 1 || e.shiftKey;
      this.drag = { x: e.clientX, y: e.clientY, pan, moved: 0, id: e.pointerId };
      if (this.pointers.size === 2) {
        const p = [...this.pointers.values()];
        if (p[0] && p[1]) this.pinch = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      }
      this.tween = null;
      this.onUserInput?.();
    });
    d.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const p = [...this.pointers.values()];
        const dist = p[0] && p[1] ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
        if (this.pinch > 0 && dist > 1) {
          this.gDist = clamp((this.gDist * this.pinch) / dist, this.minDist, this.maxDist);
        }
        this.pinch = dist;
        return;
      }
      const dr = this.drag;
      if (!dr || dr.id !== e.pointerId) return;
      const dx = e.clientX - dr.x;
      const dy = e.clientY - dr.y;
      dr.x = e.clientX;
      dr.y = e.clientY;
      dr.moved += Math.abs(dx) + Math.abs(dy);
      if (dr.pan) {
        this.pan(dx, dy);
      } else {
        this.gAz -= dx * 0.0062;
        this.gEl = clamp(this.gEl + dy * 0.0062, -1.5, 1.5);
      }
      this.onUserInput?.();
    });
    const up = (e: PointerEvent): void => {
      this.pointers.delete(e.pointerId);
      if (this.drag && this.drag.id === e.pointerId) this.drag = null;
      this.pinch = 0;
    };
    d.addEventListener('pointerup', up);
    d.addEventListener('pointercancel', up);
    d.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.tween = null;
        const k = Math.exp(clamp(e.deltaY, -240, 240) * 0.0012);
        this.gDist = clamp(this.gDist * k, this.minDist, this.maxDist);
        this.onUserInput?.();
      },
      { passive: false },
    );
  }

  public pan(dx: number, dy: number): void {
    const h = Math.max(1, this.dom.clientHeight);
    const s = (this.dist * Math.tan(this.camera.fovY * 0.5) * 2) / h;
    // Rows 0 and 1 of column-major viewMatrix are world-space camera right and up axes
    const e = this.camera.viewMatrix.elements;
    const rx = e[0] ?? 1;
    const ry = e[4] ?? 0;
    const rz = e[8] ?? 0;
    const ux = e[1] ?? 0;
    const uy = e[5] ?? 1;
    const uz = e[9] ?? 0;
    this.gTarget.x += -dx * s * rx + dy * s * ux;
    this.gTarget.y += -dx * s * ry + dy * s * uy;
    this.gTarget.z += -dx * s * rz + dy * s * uz;
  }

  public setView(v: ViewSpec, animate: boolean = true): void {
    const tgt = v.target
      ? v.target instanceof Vector3
        ? v.target.clone()
        : new Vector3(v.target[0], v.target[1], v.target[2])
      : new Vector3(0, 0, 0);
    let toAz = (v.az * Math.PI) / 180;
    let diff = toAz - this.az;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    toAz = this.az + diff;
    const toEl = clamp((v.el * Math.PI) / 180, -1.5, 1.5);
    const toDist = v.dist;

    if (!animate) {
      this.az = this.gAz = toAz;
      this.el = this.gEl = toEl;
      this.dist = this.gDist = toDist;
      this.target.copy(tgt);
      this.gTarget.copy(tgt);
      this.tween = null;
      this.apply();
      return;
    }
    this.tween = {
      t: 0,
      dur: v.dur ?? 0.95,
      fromAz: this.az,
      fromEl: this.el,
      fromDist: this.dist,
      fromTarget: this.target.clone(),
      toAz,
      toEl,
      toDist,
      toTarget: tgt,
    };
    this.gAz = toAz;
    this.gEl = toEl;
    this.gDist = toDist;
    this.gTarget.copy(tgt);
  }

  public get moving(): boolean {
    if (this.tween) return true;
    return (
      Math.abs(this.gAz - this.az) > 1e-4 ||
      Math.abs(this.gEl - this.el) > 1e-4 ||
      Math.abs(this.gDist - this.dist) > 0.05 ||
      this.gTarget.distanceToSq(this.target) > 1e-4
    );
  }

  public update(dt: number): void {
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const k = tw.t < 0.5 ? 4 * tw.t * tw.t * tw.t : 1 - Math.pow(-2 * tw.t + 2, 3) / 2;
      this.az = tw.fromAz + (tw.toAz - tw.fromAz) * k;
      this.el = tw.fromEl + (tw.toEl - tw.fromEl) * k;
      this.dist = tw.fromDist + (tw.toDist - tw.fromDist) * k;
      this.target.set(
        tw.fromTarget.x + (tw.toTarget.x - tw.fromTarget.x) * k,
        tw.fromTarget.y + (tw.toTarget.y - tw.fromTarget.y) * k,
        tw.fromTarget.z + (tw.toTarget.z - tw.fromTarget.z) * k,
      );
      if (tw.t >= 1) this.tween = null;
    } else {
      const k = 1 - Math.exp(-dt * 14);
      this.az += (this.gAz - this.az) * k;
      this.el += (this.gEl - this.el) * k;
      this.dist += (this.gDist - this.dist) * k;
      this.target.set(
        this.target.x + (this.gTarget.x - this.target.x) * k,
        this.target.y + (this.gTarget.y - this.target.y) * k,
        this.target.z + (this.gTarget.z - this.target.z) * k,
      );
    }
    this.apply();
  }

  public apply(): void {
    const ce = Math.cos(this.el);
    this.camera.position.set(
      this.target.x + this.dist * Math.sin(this.az) * ce,
      this.target.y + this.dist * Math.sin(this.el),
      this.target.z + this.dist * Math.cos(this.az) * ce,
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrices();
  }

  public serialize(): { az: number; el: number; dist: number; target: [number, number, number] } {
    return {
      az: this.az,
      el: this.el,
      dist: this.dist,
      target: [this.target.x, this.target.y, this.target.z],
    };
  }

  public restore(s: {
    az: number;
    el: number;
    dist: number;
    target: readonly [number, number, number];
  }): void {
    this.setView(
      {
        az: (s.az * 180) / Math.PI,
        el: (s.el * 180) / Math.PI,
        dist: s.dist,
        target: s.target,
      },
      false,
    );
  }
}
