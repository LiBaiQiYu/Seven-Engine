/** Per-row extrema keep peak removal local, including edits on a flat map. */
export class HeightRange {
  private readonly rows: Float32Array;
  public min = Infinity;
  public max = -Infinity;

  public constructor(
    private readonly heights: Float32Array,
    private readonly width: number,
    depth: number,
  ) {
    this.rows = new Float32Array(depth * 2);
  }

  public rebuild(): void {
    for (let row = 0; row < this.rows.length / 2; row++) this.scanRow(row);
    this.reduce();
  }

  public update(row: number, previous: number, value: number): void {
    const i = row * 2;
    const lo = this.rows[i] ?? Infinity;
    const hi = this.rows[i + 1] ?? -Infinity;
    if ((previous === lo && value > lo) || (previous === hi && value < hi)) {
      this.scanRow(row);
      if (previous === this.min || previous === this.max) {
        this.reduce();
        return;
      }
    } else {
      this.rows[i] = Math.min(lo, value);
      this.rows[i + 1] = Math.max(hi, value);
    }
    this.min = Math.min(this.min, value);
    this.max = Math.max(this.max, value);
  }

  private scanRow(row: number): void {
    let lo = Infinity;
    let hi = -Infinity;
    const end = (row + 1) * this.width;
    for (let i = row * this.width; i < end; i++) {
      const h = this.heights[i] ?? 0;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    this.rows[2 * row] = lo;
    this.rows[2 * row + 1] = hi;
  }

  private reduce(): void {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < this.rows.length; i += 2) {
      lo = Math.min(lo, this.rows[i] ?? Infinity);
      hi = Math.max(hi, this.rows[i + 1] ?? -Infinity);
    }
    this.min = Number.isFinite(lo) ? lo : 0;
    this.max = Number.isFinite(hi) ? hi : 0;
  }
}
