// Semi-Lagrangian wet wash on a porous sheet, in grid cells per tick.
// Three advected channels and a stationary deposit, with sealed edges.
export class PigmentField {
  readonly rgba: Uint8Array;
  private state: Float32Array;
  private scratch: Float32Array;
  private readonly stain: Float32Array;
  private readonly paper: Float32Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 2 ||
      height < 2 ||
      width * height > 4194304
    )
      throw new RangeError('Pigment grid');
    const n = width * height;
    this.state = new Float32Array(n * 3);
    this.scratch = new Float32Array(n * 3);
    this.rgba = new Uint8Array(n * 4);
    this.stain = new Float32Array(n);
    this.paper = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const h = Math.imul(i + 137, 0x45d9f3b);
      this.paper[i] = ((h ^ (h >>> 16)) & 255) / 255;
    }
  }
  reset() {
    this.state.fill(0);
    this.stain.fill(0);
    this.rgba.fill(0);
  }
  splat(x: number, y: number, radius: number, vx: number, vy: number, amount: number) {
    if (!Number.isFinite(x + y + radius + vx + vy + amount) || radius <= 0 || amount < 0)
      throw new RangeError('Pigment drop');
    for (
      let j = Math.max(0, Math.ceil(y - radius));
      j <= Math.min(this.height - 1, y + radius);
      j++
    ) {
      for (
        let i = Math.max(0, Math.ceil(x - radius));
        i <= Math.min(this.width - 1, x + radius);
        i++
      ) {
        const k = 3 * (j * this.width + i);
        const w = Math.max(0, 1 - ((x - i) ** 2 + (y - j) ** 2) / (radius * radius));
        this.state[k] = Math.min(6, (this.state[k] ?? 0) + amount * w);
        this.state[k + 1] = Math.min(6, Math.max(-6, (this.state[k + 1] ?? 0) + vx * w));
        this.state[k + 2] = Math.min(6, Math.max(-6, (this.state[k + 2] ?? 0) + vy * w));
      }
    }
  }
  step() {
    const { width: w, height: h, state: a, scratch: b } = this;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const n = y * w + x,
          k = 3 * n;
        const left = x ? k - 3 : k,
          right = x < w - 1 ? k + 3 : k,
          up = y ? k - 3 * w : k,
          down = y < h - 1 ? k + 3 * w : k;
        const flowX = (a[k + 1] ?? 0) + 0.22 * ((a[left] ?? 0) - (a[right] ?? 0));
        const flowY = (a[k + 2] ?? 0) + 0.22 * ((a[up] ?? 0) - (a[down] ?? 0));
        const u = Math.max(0, Math.min(w - 1, x - flowX)),
          v = Math.max(0, Math.min(h - 1, y - flowY));
        const i = Math.min(w - 2, Math.floor(u)),
          j = Math.min(h - 2, Math.floor(v));
        const fx = u - i,
          fy = v - j;
        const fibre = this.paper[n] ?? 0;
        for (let c = 0; c < 3; c++) {
          const p = 3 * (i + j * w) + c,
            q = p + 3 * w;
          const sample =
            ((a[p] ?? 0) * (1 - fx) + (a[p + 3] ?? 0) * fx) * (1 - fy) +
            ((a[q] ?? 0) * (1 - fx) + (a[q + 3] ?? 0) * fx) * fy;
          const diffusion = c === 0 ? 0.035 + 0.052 * fibre : 0.042;
          const neighbors =
            (a[left + c] ?? 0) + (a[right + c] ?? 0) + (a[up + c] ?? 0) + (a[down + c] ?? 0);
          const next = sample * (1 - 4 * diffusion) + diffusion * neighbors;
          if (c === 0) {
            const absorbed = next * (0.016 + 0.052 * fibre);
            b[k] = next - absorbed;
            this.stain[n] = Math.min(5, (this.stain[n] ?? 0) + absorbed);
          } else b[k + c] = 0.945 * next + 0.18 * ((c === 1 ? flowX : flowY) - (a[k + c] ?? 0));
        }
      }
    this.state = b;
    this.scratch = a;
  }
  /** Pack a bottom-up straight-alpha texture. Grid y increases down the sheet. */
  pack() {
    for (let n = 0; n < this.stain.length; n++) {
      const i =
        4 * ((this.height - 1 - Math.floor(n / this.width)) * this.width + (n % this.width));
      const wet = this.state[3 * n] ?? 0;
      const pigment = wet + (this.stain[n] ?? 0) * 0.68;
      const opacity = 1 - Math.exp(-pigment * 2.5);
      this.rgba[i] = 14 + 26 * (1 - opacity);
      this.rgba[i + 1] = 22 + 48 * (1 - opacity);
      this.rgba[i + 2] = 24 + 45 * (1 - opacity);
      this.rgba[i + 3] = Math.round(250 * opacity);
    }
    return this.rgba;
  }
}
