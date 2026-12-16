import {
  type SkinningVertexData,
  Mesh,
  MeshPrimitive,
  createInterleavedVertexBuffer,
  createIndexArray,
} from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import { Material, type ForwardRenderer } from '@ure/renderer-core';

const tau = Math.PI * 2;

class Joint {
  readonly worldMatrix = new Matrix4();
  pose(x: number, y: number, z: number, angle = 0, sx = 1, sy = 1, sz = 1) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    this.worldMatrix.set(c * sx, s * sy, 0, x, -s * sx, c * sy, 0, -y, 0, 0, sz, z, 0, 0, 0, 1);
  }
}

// Bake each rigid group once, using a single palette lookup per surface.
class Part extends Joint {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly uv: number[] = [];
  private readonly indices: number[] = [];
  constructor(
    private readonly colors: Map<string, number>,
    private readonly detail: number,
  ) {
    super();
  }
  vertex(color: string, x: number, y: number, z: number, a: number, b: number, c: number) {
    let u = this.colors.get(color);
    if (u === undefined) {
      if (this.colors.size >= 256) throw Error('Brass palette full');
      u = (this.colors.size + 0.5) / 256;
      this.colors.set(color, u);
    }
    const length = Math.hypot(a, b, c);
    this.p.push(x, -y, z);
    this.n.push(a / length, -b / length, c / length);
    this.uv.push(u, 0.5);
  }
  // Grid derivatives in drawing coordinates are right handed. Reverse winding when reflecting Y.
  grid(cols: number, rows: number, emit: (u: number, v: number) => void) {
    const first = this.p.length / 3;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        emit(i / cols, j / rows);
        if (i < cols && j < rows) {
          const a = first + j * (cols + 1) + i,
            b = a + cols + 1;
          this.indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
  }
  ball(color: string, x: number, y: number, z: number, rx: number, ry: number, rz: number) {
    const steps = Math.max(rx, ry, rz) > 18 ? this.detail * 2 : this.detail;
    this.grid(steps, steps / 2, (u, v) => {
      const t = (v - 0.5) * Math.PI;
      const a = Math.cos(t) * Math.cos(tau * u),
        b = Math.cos(t) * Math.sin(tau * u),
        c = Math.sin(t);
      this.vertex(color, x + rx * a, y + ry * b, z + rz * c, a / rx, b / ry, c / rz);
    });
  }
  // Continuous sections along X with normals derived from the profile slopes.
  loft(color: string, length: number, axis: (u: number) => number, radius: (u: number) => number) {
    this.grid(this.detail * 2, 48, (v, u) => {
      const a = Math.cos(v * tau),
        b = Math.sin(v * tau),
        r = radius(u);
      const step = 0.0001;
      const derivative =
        (radius(u + step) - radius(u - step) + a * (axis(u + step) - axis(u - step))) /
        (2 * step * length);
      this.vertex(color, length * u, axis(u) + r * a, r * b, -derivative, a, b);
    });
  }
  ring(color: string, x: number, y: number, z: number, r: number, tube: number) {
    this.grid(r > 35 ? this.detail * 5 : this.detail * 2, 10, (u, v) => {
      const a = Math.cos(tau * u),
        b = Math.sin(tau * u),
        c = Math.cos(tau * v),
        s = Math.sin(tau * v);
      this.vertex(
        color,
        x + a * (r + tube * c),
        y + b * (r + tube * c),
        z + tube * s,
        a * c,
        b * c,
        s,
      );
    });
  }
  rod(
    color: string,
    x: number,
    y: number,
    z: number,
    ex: number,
    ey: number,
    ez: number,
    r: number,
    end = r,
  ) {
    const length = Math.hypot(ex - x, ey - y, ez - z);
    if (length < 1e-7) return;
    const a = (ex - x) / length,
      b = (ey - y) / length,
      c = (ez - z) / length;
    const d = Math.hypot(a, b);
    const ux = d ? -b / d : 1,
      uy = d ? a / d : 0;
    const vx = -c * uy,
      vy = c * ux,
      vz = a * uy - b * ux;
    const steps = Math.max(r, end) < 3 ? 8 : this.detail;
    for (let face = 0; face < 3; face++) {
      this.grid(steps, 1, (u, v) => {
        const co = Math.cos(tau * u),
          si = Math.sin(tau * u);
        const i = ux * co + vx * si,
          j = uy * co + vy * si,
          k = vz * si;
        const f = face === 0 ? v : face - 1;
        const radius = face === 0 ? r + (end - r) * v : face === 1 ? r * v : end * (1 - v);
        const l = face === 0 ? (r - end) / length : face === 1 ? -1 : 1;
        const m = face === 0 ? 1 : 0;
        this.vertex(
          color,
          x + (ex - x) * f + radius * i,
          y + (ey - y) * f + radius * j,
          z + (ez - z) * f + radius * k,
          m * i + a * l,
          m * j + b * l,
          m * k + c * l,
        );
      });
    }
  }
  box(color: string, x: number, y: number, z: number, w: number, h: number, d: number) {
    for (const side of [-1, 1]) {
      this.grid(1, 1, (u, v) =>
        this.vertex(
          color,
          x + (side * w) / 2,
          y + side * h * (u - 0.5),
          z + d * (v - 0.5),
          side,
          0,
          0,
        ),
      );
      this.grid(1, 1, (u, v) =>
        this.vertex(
          color,
          x + w * (v - 0.5),
          y + (side * h) / 2,
          z + side * d * (u - 0.5),
          0,
          side,
          0,
        ),
      );
      this.grid(1, 1, (u, v) =>
        this.vertex(
          color,
          x + side * w * (u - 0.5),
          y + h * (v - 0.5),
          z + (side * d) / 2,
          0,
          0,
          side,
        ),
      );
    }
  }
  jointMatrices?: Float32Array;
  private skin?: SkinningVertexData;

  // Bands duplicate boundary rings for hard colour changes without breaking the silhouette.
  sleeve(
    matrices: Float32Array,
    pivot: number,
    spread: number,
    bands: readonly (readonly [number, number, string])[],
  ) {
    this.jointMatrices = matrices;
    for (let i = 1; i < bands.length; i++) {
      const from = bands[i - 1],
        to = bands[i];
      if (!from || !to) continue;
      const [x, r] = from;
      const [end, r2, color] = to;
      const length = end - x;
      // Round continuous runs with monotone Hermite slopes. Keep the
      // separate normals at cuffs, seams and the edge of the shoe.
      const before = bands[i - 2],
        after = bands[i + 1];
      const slope = (r2 - r) / length;
      const tangent = (a: number) => (a * slope <= 0 ? 0 : (2 * a * slope) / (a + slope));
      const startSlope =
        before && from[2] === color ? tangent((r - before[1]) / (x - before[0])) : slope;
      const endSlope =
        after && after[2] === color ? tangent((after[1] - r2) / (after[0] - end)) : slope;
      const q = startSlope + endSlope - 2 * slope;
      const p = 3 * slope - 2 * startSlope - endSlope;
      this.grid(this.detail, Math.max(1, Math.ceil(length / 3)), (v, u) => {
        const a = Math.cos(tau * v),
          b = Math.sin(tau * v);
        const radius = r + length * u * (startSlope + u * (p + u * q));
        this.vertex(
          color,
          x + u * length,
          a * radius,
          b * radius,
          -(startSlope + u * (2 * p + 3 * u * q)),
          a,
          b,
        );
      });
    }
    const count = this.p.length / 3;
    const joints = new Uint16Array(count * 4),
      weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const d = ((this.p[i * 3] ?? 0) - pivot) / spread;
      const first = Math.max(0, Math.min(matrices.length / 16 - 2, Math.floor(d + 1)));
      const u = Math.max(0, Math.min(1, d + 1 - first));
      const t = u * u * (3 - 2 * u);
      joints[i * 4] = first;
      joints[i * 4 + 1] = first + 1;
      weights[i * 4] = 1 - t;
      weights[i * 4 + 1] = t;
    }
    this.skin = { joints, weights };
  }
  // Each ribbon cross section belongs to a single station. Longitudinal
  // interpolation happens in the triangles between neighbouring sections.
  bindStations(matrices: Float32Array) {
    this.jointMatrices = matrices;
    const count = this.p.length / 3;
    const joints = new Uint16Array(count * 4),
      weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      joints[i * 4] = Math.round(this.p[i * 3] ?? 0);
      weights[i * 4] = 1;
      this.p[i * 3] = 0;
    }
    this.skin = { joints, weights };
  }
  bake(id: string) {
    const vertices = createInterleavedVertexBuffer(this.p, this.n, this.uv);
    const indices = createIndexArray(this.indices, vertices.vertexCount);
    const mesh = new Mesh(id, id, [
      new MeshPrimitive({ id, vertices, indices, skinning: this.skin }),
    ]);
    this.p.length = this.n.length = this.uv.length = this.indices.length = 0;
    return mesh;
  }
}

export class Workshop {
  private readonly colors = new Map<string, number>();
  private readonly groups = new Map<Part, Joint[]>();
  constructor(
    private readonly detail: number,
    private readonly prefix = 'brass',
  ) {}
  part() {
    const part = new Part(this.colors, this.detail);
    this.groups.set(part, [part]);
    return part;
  }
  clone(source: Part) {
    const joint = new Joint();
    this.groups.get(source)?.push(joint);
    return joint;
  }
  upload(renderer: ForwardRenderer) {
    const paletteId = this.prefix + '-enamel';
    const data = new Uint8Array(256 * 4);
    const surface = new Uint8Array(data.length);
    const emission = new Uint8Array(data.length);
    const metal = new Set([
      '#e2a048',
      '#ffda7a',
      '#a25426',
      '#e7aa57',
      '#ffd98c',
      '#a45b32',
      '#ffd581',
      '#adcccd',
      '#496981',
      '#88a1aa',
      '#235d85',
    ]);
    const lacquer = new Set(['#702c21', '#087a86', '#25495b', '#254e72', '#c9faff']);
    const luminous = new Set([
      '#fff5c1',
      '#ffdf83',
      '#7efaff',
      '#47f9ff',
      '#cbffff',
      '#9cffff',
      '#18c8ff',
      '#fff3cf',
    ]);
    for (const [hex, u] of this.colors) {
      const i = Math.floor(u * 256) * 4;
      surface.set(
        metal.has(hex)
          ? [255, 69, 201, 255]
          : lacquer.has(hex)
            ? [255, 53, 82, 255]
            : [255, 154, 14, 255],
        i,
      );
      const rgb = parseInt(hex.slice(1), 16);
      data.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], i);
    }
    for (const [hex, u] of this.colors) {
      if (luminous.has(hex)) {
        const i = Math.floor(u * 256) * 4;
        emission.set(data.subarray(i, i + 4), i);
      }
    }
    const map = (suffix: string, bytes: Uint8Array) =>
      renderer.uploadTexture({
        id: paletteId + suffix,
        width: 256,
        height: 1,
        data: bytes,
        minFilter: 'nearest',
        magFilter: 'nearest',
        generateMipmaps: false,
      });
    const material = new Material({
      id: paletteId,
      shadingModel: 'pbr',
      stylized:
        this.prefix === 'pilot' || this.prefix === 'orbit'
          ? {
              rimColor: { r: 0.2, g: 0.82, b: 1, a: 1 },
              rimIntensity: 0.46,
              rimPower: 3.4,
              clearcoat: 0.28,
              clearcoatRoughness: 0.24,
            }
          : this.prefix === 'brass' || this.prefix === 'escapement'
            ? {
                rimColor: { r: 1, g: 0.53, b: 0.18, a: 1 },
                rimIntensity: 0.24,
                rimPower: 3.6,
                clearcoat: 0.16,
                clearcoatRoughness: 0.28,
              }
            : undefined,
      metallic: 1,
      roughness: 1,
      metallicRoughnessTexture: map('-finish', surface),
      emissiveColor: { r: 2, g: 2, b: 2, a: 1 },
      emissiveTexture: map('-glow', emission),
      baseColorTexture: renderer.uploadTexture({
        id: paletteId,
        width: 256,
        height: 1,
        data,
        minFilter: 'nearest',
        magFilter: 'nearest',
        generateMipmaps: false,
      }),
    });
    const items = [];
    let index = 0;
    for (const [part, joints] of this.groups) {
      const mesh = renderer.uploadMesh(part.bake(this.prefix + '-part-' + index++));
      for (const joint of joints)
        items.push({
          mesh,
          material,
          worldMatrix: joint.worldMatrix,
          jointMatrices: part.jointMatrices,
        });
    }
    return items;
  }
}
