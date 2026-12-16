import { at, cell, nr, nt, np, dx, dy, dz } from './kerr-metric';
import type { MhdCell } from './kerr-state';

function edge(i: number, j: number, k: number) {
  return ((i * (nt + 1) + j) * np + ((k + np) % np)) * 3;
}

// Edge-centred vector potential. The oriented face fluxes are its discrete
// curl, so their signed sum vanishes even on the curved grid.
export class Induction {
  private readonly potential = new Float64Array(3 * (nr + 1) * (nt + 1) * np);
  private readonly next = new Float64Array(this.potential.length);
  private readonly field = new Float64Array(this.potential.length);
  divergence = 0;
  reset() {
    this.potential.fill(0);
    this.next.fill(0);
    this.field.fill(0);
    for (let i = 1; i < nr; i++)
      for (let j = 1; j < nt; j++)
        for (let k = 0; k < np; k++) {
          this.potential[edge(i, j, k) + 2] =
            0.68 *
            Math.sin((Math.PI * i) / nr) ** 2 *
            Math.sin((Math.PI * j) / nt) ** 2 *
            (1 + 0.08 * Math.cos(k * dz * 2));
        }
  }
  advance(cells: readonly MhdCell[], dt: number) {
    const a = this.potential;
    for (let i = 0; i <= nr; i++)
      for (let j = 0; j <= nt; j++)
        for (let k = 0; k < np; k++) {
          const n = edge(i, j, k);
          for (let d = 0; d < 3; d++) {
            if (
              (d === 0 ? i === nr : i === 0 || i === nr) ||
              (d === 1 ? j === nt : j === 0 || j === nt)
            )
              continue;
            let emf = 0;
            for (let side = 0; side < 4; side++) {
              const x = d === 0 ? i : i - (side & 1);
              const y = d === 1 ? j : j - (d === 0 ? side & 1 : side >> 1);
              const z = d === 2 ? k : k - (side >> 1);
              const c = cells[cell(x, y, z)];
              if (c) emf += at(c.electric, d);
            }
            // Lax-type numerical diffusion on the potential preserves div(curl A).
            const center = at(a, n + d);
            const radial =
              at(a, edge(Math.max(i - 1, 0), j, k) + d) +
              at(a, edge(Math.min(i + 1, nr - (d === 0 ? 1 : 0)), j, k) + d);
            const polar =
              at(a, edge(i, Math.max(0, j - 1), k) + d) +
              at(a, edge(i, Math.min(j + 1, nt - (d === 1 ? 1 : 0)), k) + d);
            const azimuth = at(a, edge(i, j, k - 1) + d) + at(a, edge(i, j, k + 1) + d);
            this.next[n + d] =
              center + dt * (0.105 * (radial + polar + azimuth - 6 * center) - 0.25 * emf);
          }
        }
    a.set(this.next);
  }
  sample(cells: readonly MhdCell[]) {
    const a = this.potential,
      f = this.field;
    for (let i = 0; i <= nr; i++)
      for (let j = 0; j <= nt; j++)
        for (let k = 0; k < np; k++) {
          const n = edge(i, j, k),
            x = edge(i + 1, j, k),
            y = edge(i, j + 1, k),
            z = edge(i, j, k + 1);
          if (j < nt)
            f[n] = (at(a, y + 2) - at(a, n + 2)) / dy - (at(a, z + 1) - at(a, n + 1)) / dz;
          if (i < nr) f[n + 1] = (at(a, z) - at(a, n)) / dz - (at(a, x + 2) - at(a, n + 2)) / dx;
          if (i < nr && j < nt)
            f[n + 2] = (at(a, x + 1) - at(a, n + 1)) / dx - (at(a, y) - at(a, n)) / dy;
        }
    this.divergence = 0;
    for (let i = 0; i < nr; i++)
      for (let j = 0; j < nt; j++)
        for (let k = 0; k < np; k++) {
          const c = cells[cell(i, j, k)];
          if (!c) continue;
          const n = edge(i, j, k),
            x = edge(i + 1, j, k),
            y = edge(i, j + 1, k),
            z = edge(i, j, k + 1);
          const div =
            ((at(f, x) - at(f, n)) / dx +
              (at(f, y + 1) - at(f, n + 1)) / dy +
              (at(f, z + 2) - at(f, n + 2)) / dz) /
            c.g.volume;
          this.divergence = Math.max(this.divergence, Math.abs(div));
          for (let d = 0; d < 3; d++)
            c.p[5 + d] =
              (0.5 *
                (at(f, n + d) + at(f, (d === 0 ? x : d === 1 ? y : z) + d)) *
                (c.g.h[d] ?? 1)) /
              c.g.volume;
        }
  }
}
