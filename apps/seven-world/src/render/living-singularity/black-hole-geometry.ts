import {
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  type VertexBufferData,
} from '@ure/geometry';

/**
 * Procedural 3D Black Hole Geometry Builders (Living Singularity V6 Phase 4).
 * Replaces flat single-plane disk cards with closed 3D volumetric annular geometry,
 * grazing photon-sphere limb shell, and world-space ergosphere corona + polar jets.
 */

const FLOATS_PER_VERTEX = 12; // pos(3) + norm(3) + uv(2) + color(4)
const STRIDE_BYTES = FLOATS_PER_VERTEX * 4;

class BhGeoBuilder {
  private readonly verts: number[] = [];
  private readonly idxs: number[] = [];

  public get vertexCount(): number {
    return this.verts.length / FLOATS_PER_VERTEX;
  }

  public addVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    cr: number,
    cg: number,
    cb: number,
    ca: number,
  ): void {
    const len = Math.hypot(nx, ny, nz);
    const inv = len > 1e-6 ? 1 / len : 0;
    this.verts.push(
      px,
      py,
      pz,
      len > 1e-6 ? nx * inv : 0,
      len > 1e-6 ? ny * inv : 1,
      len > 1e-6 ? nz * inv : 0,
      u,
      v,
      cr,
      cg,
      cb,
      ca,
    );
  }

  public addGrid(rows: number, cols: number, baseVertex: number, flip = false): void {
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = baseVertex + r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        if (flip) {
          this.idxs.push(a, d, b, b, d, e);
        } else {
          this.idxs.push(a, b, d, b, e, d);
        }
      }
    }
  }

  public recomputeNormals(startVertex: number, endVertex: number): void {
    for (let v = startVertex; v < endVertex; v++) {
      const o = v * FLOATS_PER_VERTEX;
      this.verts[o + 3] = 0;
      this.verts[o + 4] = 0;
      this.verts[o + 5] = 0;
    }
    for (let i = 0; i < this.idxs.length; i += 3) {
      const ia = this.idxs[i] ?? 0;
      const ib = this.idxs[i + 1] ?? 0;
      const ic = this.idxs[i + 2] ?? 0;
      if (ia < startVertex || ia >= endVertex) continue;
      if (ib < startVertex || ib >= endVertex) continue;
      if (ic < startVertex || ic >= endVertex) continue;
      const a = ia * FLOATS_PER_VERTEX;
      const b = ib * FLOATS_PER_VERTEX;
      const c = ic * FLOATS_PER_VERTEX;
      const abx = (this.verts[b] ?? 0) - (this.verts[a] ?? 0);
      const aby = (this.verts[b + 1] ?? 0) - (this.verts[a + 1] ?? 0);
      const abz = (this.verts[b + 2] ?? 0) - (this.verts[a + 2] ?? 0);
      const acx = (this.verts[c] ?? 0) - (this.verts[a] ?? 0);
      const acy = (this.verts[c + 1] ?? 0) - (this.verts[a + 1] ?? 0);
      const acz = (this.verts[c + 2] ?? 0) - (this.verts[a + 2] ?? 0);
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      this.verts[a + 3] = (this.verts[a + 3] ?? 0) + nx;
      this.verts[a + 4] = (this.verts[a + 4] ?? 0) + ny;
      this.verts[a + 5] = (this.verts[a + 5] ?? 0) + nz;
      this.verts[b + 3] = (this.verts[b + 3] ?? 0) + nx;
      this.verts[b + 4] = (this.verts[b + 4] ?? 0) + ny;
      this.verts[b + 5] = (this.verts[b + 5] ?? 0) + nz;
      this.verts[c + 3] = (this.verts[c + 3] ?? 0) + nx;
      this.verts[c + 4] = (this.verts[c + 4] ?? 0) + ny;
      this.verts[c + 5] = (this.verts[c + 5] ?? 0) + nz;
    }
    for (let v = startVertex; v < endVertex; v++) {
      const o = v * FLOATS_PER_VERTEX;
      const nx = this.verts[o + 3] ?? 0;
      const ny = this.verts[o + 4] ?? 1;
      const nz = this.verts[o + 5] ?? 0;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-6) {
        this.verts[o + 3] = nx / len;
        this.verts[o + 4] = ny / len;
        this.verts[o + 5] = nz / len;
      } else {
        this.verts[o + 3] = 0;
        this.verts[o + 4] = 1;
        this.verts[o + 5] = 0;
      }
    }
  }

  public build(id: string): Mesh {
    const data = new Float32Array(this.verts);
    const vertexCount = this.vertexCount;
    const buffer: VertexBufferData = {
      data,
      vertexCount,
      strideBytes: STRIDE_BYTES,
      attributes: [
        {
          semantic: 'POSITION',
          location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
          components: 3,
          type: 'float32',
          strideBytes: STRIDE_BYTES,
          offsetBytes: 0,
        },
        {
          semantic: 'NORMAL',
          location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
          components: 3,
          type: 'float32',
          strideBytes: STRIDE_BYTES,
          offsetBytes: 12,
        },
        {
          semantic: 'TEXCOORD_0',
          location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0,
          components: 2,
          type: 'float32',
          strideBytes: STRIDE_BYTES,
          offsetBytes: 24,
        },
        {
          semantic: 'COLOR_0',
          location: VERTEX_ATTRIBUTE_LOCATIONS.COLOR_0,
          components: 4,
          type: 'float32',
          strideBytes: STRIDE_BYTES,
          offsetBytes: 32,
        },
      ],
    };
    const indices = vertexCount > 65535 ? new Uint32Array(this.idxs) : new Uint16Array(this.idxs);
    return new Mesh(id, id, [
      new MeshPrimitive({
        id: `${id}.prim`,
        vertices: buffer,
        indices,
        topology: 'triangles',
      }),
    ]);
  }
}

/**
 * Closed 3D thick flared toroidal annulus for inner/outer accretion disks.
 * Packs `TEXCOORD_0 = [u, theta/(2*pi)]`, `COLOR_0 = [u, sin(phi), |sin(phi)|, 1]`.
 */
export function buildThickAccretionDiskMesh(
  id: string,
  innerR: number,
  outerR: number,
  innerHalfH: number,
  outerHalfH: number,
  rings = 13,
  segs = 49,
): Mesh {
  const b = new BhGeoBuilder();
  for (let r = 0; r < rings; r++) {
    const phi = (r / (rings - 1)) * Math.PI * 2;
    const u = 0.5 - 0.5 * Math.cos(phi);
    const rad = innerR + (outerR - innerR) * u;
    const sinPhi = Math.sin(phi);
    const halfH =
      (innerHalfH + (outerHalfH - innerHalfH) * Math.pow(u, 0.75)) *
      Math.sin(Math.pow(u, 0.45) * Math.PI);
    const y = sinPhi * halfH;
    for (let s = 0; s < segs; s++) {
      const v = s / (segs - 1);
      const theta = v * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      b.addVertex(
        cosT * rad,
        y,
        sinT * rad,
        cosT * -Math.cos(phi),
        sinPhi,
        sinT * -Math.cos(phi),
        u,
        v,
        u,
        sinPhi,
        Math.abs(sinPhi),
        1,
      );
    }
  }
  b.addGrid(rings, segs, 0, true);
  b.recomputeNormals(0, b.vertexCount);
  return b.build(id);
}

/** Razor-thin 3D grazing photon-sphere limb shell (`radius = 1.0`). */
export function buildPhotonRingShellMesh(id = 'sw.ls.v6.photonRingShell'): Mesh {
  const b = new BhGeoBuilder();
  const rows = 20;
  const cols = 32;
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const lat = (v - 0.5) * Math.PI;
    const cosL = Math.cos(lat);
    const sinL = Math.sin(lat);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const lon = u * Math.PI * 2;
      const x = Math.cos(lon) * cosL;
      const y = sinL;
      const z = Math.sin(lon) * cosL;
      b.addVertex(x, y, z, x, y, z, u, v, 0, v, Math.abs(sinL), 1);
    }
  }
  b.addGrid(rows, cols, 0, false);
  return b.build(id);
}

/**
 * Combined 3D ergosphere shell (`COLOR_0.r = 0`) + faint tapered bipolar relativistic
 * cones along `±Y` (`COLOR_0.r = 1`, `COLOR_0.g = axialFrac [0..1]`).
 */
export function buildErgosphereCoronaAndJetMesh(id = 'sw.ls.v6.coronaAndJets'): Mesh {
  const b = new BhGeoBuilder();

  // Soft 3D ergosphere shell (radius = 1.38 relative to horizon radius)
  const sRows = 14;
  const sCols = 24;
  const shellR = 1.38;
  for (let r = 0; r < sRows; r++) {
    const v = r / (sRows - 1);
    const lat = (v - 0.5) * Math.PI;
    const cosL = Math.cos(lat);
    const sinL = Math.sin(lat);
    for (let c = 0; c < sCols; c++) {
      const u = c / (sCols - 1);
      const lon = u * Math.PI * 2;
      const nx = Math.cos(lon) * cosL;
      const ny = sinL;
      const nz = Math.sin(lon) * cosL;
      b.addVertex(nx * shellR, ny * shellR, nz * shellR, nx, ny, nz, u, v, 0, Math.abs(sinL), 0, 1);
    }
  }
  b.addGrid(sRows, sCols, 0, false);

  // Two delicate bipolar relativistic jet cones along +Y and -Y
  const jRows = 6;
  const jCols = 14;
  for (const sign of [1, -1] as const) {
    const base = b.vertexCount;
    for (let r = 0; r < jRows; r++) {
      const f = r / (jRows - 1);
      const y = sign * (1.05 + f * 3.1);
      const rad = 0.24 + f * 0.62;
      for (let c = 0; c < jCols; c++) {
        const u = c / (jCols - 1);
        const a = u * Math.PI * 2;
        const cx = Math.cos(a);
        const cz = Math.sin(a);
        b.addVertex(cx * rad, y, cz * rad, cx, sign * -0.18, cz, u, f, 1, f, 0, 1);
      }
    }
    b.addGrid(jRows, jCols, base, sign < 0);
  }
  return b.build(id);
}
