import {
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  type VertexBufferData,
} from '@ure/geometry';

/**
 * Procedural V2 sculpted geometry builders for Enigma: Living Singularity.
 * Replaces inflated `smin` jelly capsules with:
 * - Concave-fluted dark-matter core shell (sculpted chest gravitational funnel!)
 * - 11 overlapping helical concave wave sheets, scythe crest, pierced tail hooks,
 *   and asymmetric braided/hollowed multi-strand arms with 4 hooked claws
 * - Warped relativistic micro-accretion disk & Rayleigh-Plateau teardrop droplet.
 *
 * Every mesh packs `COLOR_0` as `[thickness, flowSpeed, morphAmp, tearMask]`.
 */

const FLOATS_PER_VERTEX = 12; // pos(3) + norm(3) + uv(2) + color(4)
const STRIDE_BYTES = FLOATS_PER_VERTEX * 4;

class FluidGeometryBuilder {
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
    thickness: number,
    flowSpeed: number,
    morphAmp: number,
    tearMask: number,
  ): number {
    const idx = this.vertexCount;
    const nl = Math.hypot(nx, ny, nz);
    const invN = nl > 1e-6 ? 1 / nl : 0;
    this.verts.push(
      px,
      py,
      pz,
      nl > 1e-6 ? nx * invN : 0,
      nl > 1e-6 ? ny * invN : 1,
      nl > 1e-6 ? nz * invN : 0,
      u,
      v,
      thickness,
      flowSpeed,
      morphAmp,
      tearMask,
    );
    return idx;
  }

  public addTri(a: number, b: number, c: number): void {
    this.idxs.push(a, b, c);
  }

  public addGrid(rows: number, cols: number, baseVertex: number, flip = false): void {
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = baseVertex + r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        if (flip) {
          this.addTri(a, d, b);
          this.addTri(b, d, e);
        } else {
          this.addTri(a, b, d);
          this.addTri(b, e, d);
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

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function evalPolyline(pts: readonly Vec3[], t: number): Vec3 {
  const n = pts.length - 1;
  const f = Math.max(0, Math.min(1, t)) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const u = f - i;
  // Catmull-Rom smooth spline interpolation with clamped endpoints
  const p0 = pts[Math.max(0, i - 1)] ?? pts[0] ?? { x: 0, y: 0, z: 0 };
  const p1 = pts[i] ?? p0;
  const p2 = pts[Math.min(n, i + 1)] ?? p1;
  const p3 = pts[Math.min(n, i + 2)] ?? p2;
  const u2 = u * u;
  const u3 = u2 * u;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * u +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * u +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * u +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * u2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * u3),
  };
}

function normalize(x: number, y: number, z: number): Vec3 {
  const len = Math.hypot(x, y, z);
  return len > 1e-6 ? { x: x / len, y: y / len, z: z / len } : { x: 0, y: 1, z: 0 };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

interface SheetSpec {
  readonly sheetId: number;
  readonly pts: readonly Vec3[];
  readonly rows: number;
  readonly cols: number;
  readonly widthFn: (v: number) => number;
  readonly dishDepthFn: (v: number) => number;
  readonly twistStart: number;
  readonly twistEnd: number;
  readonly thicknessBase: number;
  readonly flowSpeed: number;
  readonly morphAmp: number;
  readonly tearMaskFn: (u: number, v: number) => number;
  readonly flip?: boolean;
}

function addConcaveWaveSheet(b: FluidGeometryBuilder, spec: SheetSpec): void {
  const start = b.vertexCount;
  const { rows, cols } = spec;
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const p = evalPolyline(spec.pts, v);
    const pNext = evalPolyline(spec.pts, Math.min(1, v + 0.02));
    const pPrev = evalPolyline(spec.pts, Math.max(0, v - 0.02));
    const tang = normalize(pNext.x - pPrev.x, pNext.y - pPrev.y, pNext.z - pPrev.z);
    const refUp = Math.abs(tang.y) > 0.92 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const baseSide = normalize(cross(tang, refUp).x, cross(tang, refUp).y, cross(tang, refUp).z);
    const baseNorm = cross(baseSide, tang);
    const tw = spec.twistStart + (spec.twistEnd - spec.twistStart) * v;
    const ct = Math.cos(tw);
    const st = Math.sin(tw);
    const side = {
      x: baseSide.x * ct + baseNorm.x * st,
      y: baseSide.y * ct + baseNorm.y * st,
      z: baseSide.z * ct + baseNorm.z * st,
    };
    const norm = {
      x: baseNorm.x * ct - baseSide.x * st,
      y: baseNorm.y * ct - baseSide.y * st,
      z: baseNorm.z * ct - baseSide.z * st,
    };

    const halfW = spec.widthFn(v) * 0.5;
    const dish = spec.dishDepthFn(v);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const su = u * 2 - 1; // [-1, 1]
      // Scooped concave wave trough: deep inward bowl with razor-sharp curled outer lips
      const curveCup = (su * su - 0.45) * dish;
      const ridgeCrest = Math.pow(Math.abs(su), 2.5) * dish * 0.35;
      const px = p.x + side.x * su * halfW + norm.x * (curveCup + ridgeCrest);
      const py = p.y + side.y * su * halfW + norm.y * (curveCup + ridgeCrest);
      const pz = p.z + side.z * su * halfW + norm.z * (curveCup + ridgeCrest);
      const edgeThin = 1 - Math.abs(su) * 0.72;
      const thick = Math.max(0.06, spec.thicknessBase * (1 - v * 0.68) * edgeThin);
      const tear = Math.max(0, Math.min(1, spec.tearMaskFn(u, v)));
      // Encode sheetId cleanly in integer part of uv.y (0..10), flow in fract(uv.y)
      const encodedV = spec.sheetId + Math.min(0.999, v * 0.999);
      b.addVertex(
        px,
        py,
        pz,
        norm.x,
        norm.y,
        norm.z,
        u,
        encodedV,
        thick,
        spec.flowSpeed,
        spec.morphAmp,
        tear,
      );
    }
  }
  b.addGrid(rows, cols, start, spec.flip ?? false);
  b.recomputeNormals(start, b.vertexCount);
}

/** Layer 1: Fluted concave dark-matter core torso with sunken chest gravitational funnel. */
export function buildFlutedCoreMesh(id = 'sw.ls.v2.flutedCore'): Mesh {
  const b = new FluidGeometryBuilder();
  const rows = 42;
  const cols = 30;
  const chestX = 0.0;
  const chestY = 1.9;

  const spinePts: readonly Vec3[] = [
    { x: 0.02, y: 0.04, z: -0.02 },
    { x: -0.08, y: 0.54, z: -0.1 },
    { x: 0.03, y: 1.14, z: -0.06 },
    { x: 0.0, y: 1.84, z: 0.04 },
    { x: 0.03, y: 2.3, z: 0.02 },
    { x: 0.18, y: 2.74, z: -0.1 },
  ];

  // C1-continuous silhouette profile: broad vortex skirt -> pinched waist -> V-chest -> smooth sloping traps/neck/scythe tip!
  const profileKeys: readonly { y: number; rx: number; rz: number }[] = [
    { y: 0.04, rx: 0.58, rz: 0.44 },
    { y: 0.48, rx: 0.38, rz: 0.3 },
    { y: 0.92, rx: 0.22, rz: 0.17 },
    { y: 1.24, rx: 0.19, rz: 0.14 },
    { y: 1.56, rx: 0.32, rz: 0.2 },
    { y: 1.88, rx: 0.46, rz: 0.26 },
    { y: 2.1, rx: 0.38, rz: 0.22 },
    { y: 2.28, rx: 0.21, rz: 0.14 },
    { y: 2.5, rx: 0.12, rz: 0.09 },
    { y: 2.74, rx: 0.028, rz: 0.024 },
  ];
  const sampleProfile = (yv: number): { rx: number; rz: number } => {
    const first = profileKeys[0] ?? { y: 0, rx: 0.2, rz: 0.15 };
    const last = profileKeys[profileKeys.length - 1] ?? first;
    if (yv <= first.y) return { rx: first.rx, rz: first.rz };
    if (yv >= last.y) return { rx: last.rx, rz: last.rz };
    for (let i = 0; i < profileKeys.length - 1; i++) {
      const a = profileKeys[i] ?? first;
      const c = profileKeys[i + 1] ?? last;
      if (yv >= a.y && yv <= c.y) {
        const t = (yv - a.y) / Math.max(1e-4, c.y - a.y);
        const s = t * t * (3 - 2 * t);
        return { rx: a.rx + (c.rx - a.rx) * s, rz: a.rz + (c.rz - a.rz) * s };
      }
    }
    return { rx: 0.2, rz: 0.15 };
  };

  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const sp = evalPolyline(spinePts, v);
    const y = sp.y;
    const { rx, rz } = sampleProfile(y);

    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      // Offset seam by PI so the vertical UV wrap sits cleanly on the rear (-Z), leaving the chest crater seamless
      const ang = u * Math.PI * 2 + Math.PI;
      // 6 deep helical concave wave flutes (knife ridges & dark troughs!)
      const skirtW = Math.max(0, 1 - y / 1.38);
      const flutePhase = ang * 6 - y * 4.5;
      const sharpCrest = Math.pow(0.5 + 0.5 * Math.cos(flutePhase), 2.5);
      const trough = -0.17 * (1 - sharpCrest);
      const fluteMod =
        1 + skirtW * (0.3 * sharpCrest + trough) + 0.09 * Math.cos(ang * 3 + y * 2.8);
      // Asymmetric heroic left shoulder (+X) raised & broader
      const asym = Math.max(0, Math.sin(ang)) * (y > 1.5 && y < 2.24 ? 0.09 : 0);

      const px = sp.x + Math.sin(ang) * rx * fluteMod + asym;
      const py = y + Math.sin(ang) * (y > 1.65 && y < 2.22 ? 0.06 : 0);
      let pz = sp.z + Math.cos(ang) * rz * fluteMod;

      // Physically sculpt deep concave gravitational funnel crater in front chest (+Z)
      if (pz > 0.02 && y > 1.44 && y < 2.34) {
        const dChest = Math.hypot(px - chestX, py - chestY);
        const bowl = Math.exp(-Math.pow(dChest / 0.27, 2));
        const rim = Math.exp(-Math.pow((dChest - 0.34) / 0.1, 2));
        pz -= bowl * 0.24;
        pz += rim * 0.095;
        const cAng = Math.atan2(py - chestY, px - chestX);
        pz += rim * 0.028 * Math.sin(cAng * 5 + dChest * 16);
      }

      const thickness = 0.72 + (1 - skirtW) * 0.28 - sharpCrest * skirtW * 0.22;
      const flowSpeed = 0.55 + skirtW * 0.45;
      const morphAmp = 0.35 + skirtW * 0.55 + (y > 2.2 ? 0.45 : 0);
      b.addVertex(
        px,
        py,
        pz,
        Math.sin(ang),
        0,
        Math.cos(ang),
        u,
        v,
        thickness,
        flowSpeed,
        morphAmp,
        0,
      );
    }
  }
  b.addGrid(rows, cols, 0, false);
  b.recomputeNormals(0, b.vertexCount);
  return b.build(id);
}

/** Layers 2 & 3: 11 concave wave sheets, scythe crest, pierced tail hook & asymmetric braided/hollowed arms. */
export function buildWaveSheetsAndArmsMesh(id = 'sw.ls.v2.waveSheets'): Mesh {
  const b = new FluidGeometryBuilder();

  // sheetId 0: Zone A — Faceless Crashing Scythe Wave-Crest Head (sweeps viewer's left +X!)
  addConcaveWaveSheet(b, {
    sheetId: 0,
    pts: [
      { x: 0.0, y: 2.22, z: 0.08 },
      { x: -0.06, y: 2.52, z: 0.1 },
      { x: 0.06, y: 2.82, z: 0.02 },
      { x: 0.36, y: 3.06, z: -0.14 },
      { x: 0.62, y: 2.94, z: -0.26 },
    ],
    rows: 16,
    cols: 8,
    widthFn: (v) => 0.42 * (1 - v * 0.88) * (0.7 + 0.55 * Math.sin(Math.pow(v, 0.7) * Math.PI)),
    dishDepthFn: (v) => 0.14 * (1 - v * 0.55),
    twistStart: 0.1,
    twistEnd: 0.85,
    thicknessBase: 0.38,
    flowSpeed: 0.9,
    morphAmp: 0.85,
    tearMaskFn: (u, v) => Math.max(0, v - 0.38) * 0.78 + Math.abs(u * 2 - 1) * 0.25,
  });

  // sheetId 1: Left shoulder sleek asymmetric cosmic wisp (+X)
  addConcaveWaveSheet(b, {
    sheetId: 1,
    pts: [
      { x: 0.24, y: 2.08, z: -0.02 },
      { x: 0.56, y: 2.28, z: -0.1 },
      { x: 0.84, y: 2.48, z: -0.24 },
      { x: 1.04, y: 2.52, z: -0.36 },
    ],
    rows: 12,
    cols: 6,
    widthFn: (v) => 0.24 * (1 - v * 0.86),
    dishDepthFn: (v) => 0.08 * (1 - v * 0.45),
    twistStart: -0.3,
    twistEnd: 0.9,
    thicknessBase: 0.3,
    flowSpeed: 1.0,
    morphAmp: 0.9,
    tearMaskFn: (u, v) => 0.25 + v * 0.6 + Math.abs(u * 2 - 1) * 0.22,
  });

  // sheetId 2: Right shoulder tight low dorsal wisp (-X)
  addConcaveWaveSheet(b, {
    sheetId: 2,
    pts: [
      { x: -0.26, y: 2.02, z: -0.04 },
      { x: -0.52, y: 2.04, z: -0.14 },
      { x: -0.76, y: 1.98, z: -0.26 },
      { x: -0.92, y: 1.92, z: -0.36 },
    ],
    rows: 12,
    cols: 6,
    widthFn: (v) => 0.18 * (1 - v * 0.88),
    dishDepthFn: (v) => 0.065 * (1 - v * 0.5),
    twistStart: 0.25,
    twistEnd: -0.85,
    thicknessBase: 0.26,
    flowSpeed: 1.15,
    morphAmp: 0.95,
    tearMaskFn: (u, v) => 0.3 + v * 0.65 + Math.abs(u * 2 - 1) * 0.2,
  });

  // sheetId 3..6: Zone D — 4 Layered Counter-Twisting Helical Concave Vortex Skirt Sheets
  for (let s = 0; s < 4; s++) {
    const baseAng = s * (Math.PI * 0.5) + 0.3;
    const pts: Vec3[] = [];
    for (let k = 0; k < 5; k++) {
      const f = k / 4;
      const y = 1.48 - f * 1.38;
      const rad = 0.2 + Math.pow(f, 1.25) * (s % 2 === 0 ? 0.42 : 0.34);
      const a = baseAng + f * (s % 2 === 0 ? 1.85 : -1.55);
      pts.push({
        x: Math.sin(a) * rad,
        y,
        z: Math.cos(a) * rad,
      });
    }
    addConcaveWaveSheet(b, {
      sheetId: 3 + s,
      pts,
      rows: 16,
      cols: 8,
      widthFn: (v) => 0.24 + Math.sin(v * Math.PI) * 0.28 * (1 - v * 0.22),
      dishDepthFn: (v) => 0.16 + v * 0.12,
      twistStart: baseAng,
      twistEnd: baseAng + (s % 2 === 0 ? 1.5 : -1.4),
      thicknessBase: 0.44,
      flowSpeed: 0.72 + s * 0.14,
      morphAmp: 0.75 + (s % 2) * 0.2,
      tearMaskFn: (u, v) =>
        Math.max(0, v - 0.16) * 0.85 + Math.abs(u * 2 - 1) * 0.35 - (v < 0.18 ? 0.4 : 0),
    });
  }

  // sheetId 7: Zone D — Pierced Curled Tail Hook (viewer's RIGHT-FRONT, concept art bottom-right inset!)
  addConcaveWaveSheet(b, {
    sheetId: 7,
    pts: [
      { x: -0.1, y: 0.48, z: 0.18 },
      { x: -0.58, y: 0.22, z: 0.42 },
      { x: -0.96, y: 0.34, z: 0.28 },
      { x: -0.94, y: 0.62, z: 0.04 },
      { x: -0.68, y: 0.76, z: -0.12 },
    ],
    rows: 16,
    cols: 8,
    widthFn: (v) => 0.44 * (0.55 + 0.65 * Math.sin(v * Math.PI)) * (1 - v * 0.35),
    dishDepthFn: (v) => 0.14 * Math.sin(v * Math.PI + 0.2),
    twistStart: 0.2,
    twistEnd: 1.65,
    thicknessBase: 0.34,
    flowSpeed: 1.05,
    morphAmp: 0.9,
    tearMaskFn: (u, v) => {
      // Punches iconic concept-art oval fenestration hole through mid-curve of curled hook!
      const centerHole = Math.exp(-Math.pow((v - 0.56) * 4.5, 2) - Math.pow((u - 0.5) * 3.6, 2));
      return Math.min(1, centerHole * 1.15 + v * 0.55);
    },
  });

  // sheetId 8: Lower sweeping left-rear whip ribbon (+X, -Z)
  addConcaveWaveSheet(b, {
    sheetId: 8,
    pts: [
      { x: 0.18, y: 0.36, z: -0.12 },
      { x: 0.68, y: 0.18, z: -0.24 },
      { x: 1.08, y: 0.26, z: -0.16 },
      { x: 1.24, y: 0.46, z: 0.02 },
    ],
    rows: 12,
    cols: 6,
    widthFn: (v) => 0.38 * (1 - v * 0.72),
    dishDepthFn: (v) => 0.11 * (1 - v * 0.3),
    twistStart: -0.4,
    twistEnd: 1.1,
    thicknessBase: 0.28,
    flowSpeed: 0.95,
    morphAmp: 0.88,
    tearMaskFn: (u, v) => 0.35 + v * 0.6 + Math.abs(u * 2 - 1) * 0.22,
  });

  // sheetId 9: Zone C — Heavy Coiled Arm (viewer's LEFT, +X): 3 braided helical strands + 4 claws
  for (let st = 0; st < 3; st++) {
    const ph = (st * Math.PI * 2) / 3;
    const pts: Vec3[] = [];
    for (let k = 0; k < 6; k++) {
      const f = k / 5;
      const baseX = 0.32 + Math.sin(f * Math.PI * 0.85) * 0.72;
      const baseY = 1.98 - f * 0.96;
      const baseZ = -0.02 + Math.pow(f, 1.3) * 0.38;
      const br = (0.115 - f * 0.038) * (st === 0 ? 1.15 : 0.9);
      pts.push({
        x: baseX + Math.cos(ph + f * 5.2) * br,
        y: baseY + Math.sin(ph + f * 5.2) * br * 0.55,
        z: baseZ + Math.sin(ph + f * 5.2) * br,
      });
    }
    addConcaveWaveSheet(b, {
      sheetId: 9,
      pts,
      rows: 14,
      cols: 6,
      widthFn: (v) => (st === 0 ? 0.38 : 0.28) * (1 - v * 0.52),
      dishDepthFn: (v) => 0.1 * (1 - v * 0.35),
      twistStart: ph,
      twistEnd: ph + 2.1,
      thicknessBase: st === 0 ? 0.85 : 0.58,
      flowSpeed: 0.92 + st * 0.12,
      morphAmp: 0.72,
      tearMaskFn: (_u, v) => Math.max(0, v - 0.42) * 0.65,
    });
  }
  // 4 hooked claws on left hand (+X)
  const lWrist = { x: 0.88, y: 1.1, z: 0.4 };
  const lClawOffsets = [
    [0.14, -0.32, 0.14],
    [0.02, -0.38, 0.22],
    [-0.12, -0.34, 0.16],
    [0.2, -0.22, -0.04],
  ] as const;
  for (const [ox, oy, oz] of lClawOffsets) {
    addConcaveWaveSheet(b, {
      sheetId: 9,
      pts: [
        lWrist,
        { x: lWrist.x + ox * 0.65, y: lWrist.y + oy * 0.42, z: lWrist.z + oz * 0.65 },
        { x: lWrist.x + ox, y: lWrist.y + oy, z: lWrist.z + oz * 1.15 },
      ],
      rows: 6,
      cols: 4,
      widthFn: (v) => 0.095 * (1 - v * 0.88),
      dishDepthFn: (v) => 0.028 * (1 - v * 0.6),
      twistStart: 0,
      twistEnd: 0.6,
      thicknessBase: 0.28,
      flowSpeed: 1.25,
      morphAmp: 0.85,
      tearMaskFn: (_u, v) => 0.25 + v * 0.45,
    });
  }

  // sheetId 10: Zone C — Outstretched Hollowed Sinewy Arm (viewer's RIGHT, -X, concept art mid-right inset!)
  for (let st = 0; st < 3; st++) {
    const ph = (st * Math.PI * 2) / 3 + 0.5;
    // Separated strands bow wider apart in forearm to reveal dramatic open negative space!
    const spreadOut = st === 0 ? 0 : st === 1 ? 0.12 : -0.12;
    const pts: Vec3[] = [];
    for (let k = 0; k < 6; k++) {
      const f = k / 5;
      const bow = Math.sin(f * Math.PI);
      const baseX = -0.32 - f * 0.84 - bow * 0.24;
      const baseY = 1.94 - f * 0.88 + Math.sin(f * Math.PI * 1.1) * 0.06;
      const baseZ = -0.02 + Math.pow(f, 1.3) * 0.32;
      pts.push({
        x: baseX + Math.cos(ph + f * 3.8) * (0.055 + bow * 0.075) + spreadOut * bow,
        y: baseY + Math.sin(ph + f * 3.8) * (0.05 + bow * 0.08),
        z: baseZ + Math.sin(ph + f * 3.2) * (0.045 + bow * 0.07),
      });
    }
    addConcaveWaveSheet(b, {
      sheetId: 10,
      pts,
      rows: 14,
      cols: 6,
      widthFn: (v) => (st === 0 ? 0.34 : 0.24) * (1 - v * 0.55),
      dishDepthFn: (v) => 0.095 * (1 - v * 0.35),
      twistStart: ph,
      twistEnd: ph - 1.9,
      thicknessBase: st === 0 ? 0.72 : 0.45,
      flowSpeed: 1.05 + st * 0.15,
      morphAmp: 0.92,
      tearMaskFn: (_u, v) => 0.18 + v * 0.65,
    });
  }
  // 4 elongated dripping claws on right hand (-X)
  const rWrist = { x: -1.22, y: 1.12, z: 0.32 };
  const rClawOffsets = [
    [-0.18, -0.38, 0.14],
    [-0.04, -0.44, 0.24],
    [0.12, -0.36, 0.16],
    [-0.24, -0.24, -0.04],
  ] as const;
  for (const [ox, oy, oz] of rClawOffsets) {
    addConcaveWaveSheet(b, {
      sheetId: 10,
      pts: [
        rWrist,
        { x: rWrist.x + ox * 0.65, y: rWrist.y + oy * 0.44, z: rWrist.z + oz * 0.6 },
        { x: rWrist.x + ox, y: rWrist.y + oy, z: rWrist.z + oz * 1.1 },
      ],
      rows: 6,
      cols: 4,
      widthFn: (v) => 0.088 * (1 - v * 0.9),
      dishDepthFn: (v) => 0.024 * (1 - v * 0.6),
      twistStart: 0,
      twistEnd: -0.65,
      thicknessBase: 0.24,
      flowSpeed: 1.35,
      morphAmp: 0.98,
      tearMaskFn: (_u, v) => 0.3 + v * 0.5,
    });
  }

  return b.build(id);
}

/** Layer 4: Relativistically warped micro-accretion disk around chest Schwarzschild event horizon. */
export function buildAccretionDiskMesh(id = 'sw.ls.v2.accretionDisk'): Mesh {
  const b = new FluidGeometryBuilder();
  const rings = 6;
  const segs = 36;
  const rIn = 0.135;
  const rOut = 0.48;
  for (let r = 0; r < rings; r++) {
    const f = r / (rings - 1);
    const rad = rIn + (rOut - rIn) * f;
    for (let s = 0; s < segs; s++) {
      const a = (s / (segs - 1)) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      // Subtle gravitational lensing arch on the back half (z < 0) curving upward behind horizon!
      const backWarp = Math.max(0, -Math.sin(a)) * 0.12 * Math.exp(-f * 2.2);
      const y = backWarp - Math.sin(a) * rad * 0.04;
      const uvX = 0.5 + x / (rOut * 2);
      const uvY = 0.5 + z / (rOut * 2);
      b.addVertex(x, y, z, 0, 1, 0, uvX, uvY, 1 - f, 1.0, 0.5, 0);
    }
  }
  b.addGrid(rings, segs, 0, false);
  b.recomputeNormals(0, b.vertexCount);
  return b.build(id);
}

/** Layer 5: Tapered Rayleigh-Plateau teardrop fluid bead for velocity-stretched instanced droplets. */
export function buildDropletMesh(id = 'sw.ls.v2.droplet'): Mesh {
  const b = new FluidGeometryBuilder();
  const rows = 9;
  const cols = 10;
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1); // 0 = rounded bulb bottom, 1 = pinched filament tip
    const y = -0.5 + v * 1.65;
    const rad = Math.max(0.008, Math.sin(Math.pow(v, 0.62) * Math.PI) * 0.42 * (1 - v * 0.45));
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const a = u * Math.PI * 2;
      b.addVertex(
        Math.cos(a) * rad,
        y,
        Math.sin(a) * rad,
        Math.cos(a),
        0,
        Math.sin(a),
        u,
        v,
        1 - v * 0.6,
        1.0,
        0.5,
        0,
      );
    }
  }
  b.addGrid(rows, cols, 0, false);
  b.recomputeNormals(0, b.vertexCount);
  return b.build(id);
}
