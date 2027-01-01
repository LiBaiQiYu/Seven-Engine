import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
  createSphereGeometry,
  createTorusGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { TextureDesc } from '@ure/renderer-core';

/**
 * Procedural 4x4 (16-frame, 256x256) HDR linear VFX sprite atlas & customized 3D projectile/debris
 * meshes for Seven World (`apps/seven-world/src/render/vfx/`, zero external image/GLB deps).
 */

export const VFX_FRAME = {
  GLOW: 0,
  STAR_FLARE: 1,
  SPARK_DROP: 2,
  SHOCK_RING: 3,
  SMOKE_PUFF: 4,
  CRYSTAL_SHARD: 5,
  HEX_SHIELD: 6,
  ARCANE_RUNE: 7,
  FLAME_TONGUE: 8,
  FROST_STAR: 9,
  BLADE_GLARE: 10,
  MOLTEN_SPLAT: 11,
  BEAM_FLARE: 12,
  HEAL_FEATHER: 13,
  VOID_WISP: 14,
  DUST_PUFF: 15,
} as const;

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function evalAtlasTileAlpha(frame: number, u: number, v: number): number {
  const r = Math.hypot(u, v);
  const ang = Math.atan2(v, u);

  switch (frame) {
    case VFX_FRAME.GLOW:
      return Math.pow(Math.max(0, 1 - r), 2.15);
    case VFX_FRAME.STAR_FLARE: {
      const core = Math.pow(Math.max(0, 1 - r * 1.1), 2.5);
      const cross = Math.max(
        Math.exp(-Math.abs(u) * 7.2) * Math.max(0, 1 - Math.abs(v)),
        Math.exp(-Math.abs(v) * 7.2) * Math.max(0, 1 - Math.abs(u)),
      );
      return Math.min(1, core * 0.85 + cross * 0.9);
    }
    case VFX_FRAME.SPARK_DROP: {
      const ex = u * 2.1;
      const ey = v * 1.05;
      const er = Math.hypot(ex, ey);
      return Math.pow(Math.max(0, 1 - er), 1.9);
    }
    case VFX_FRAME.SHOCK_RING: {
      const ring = Math.exp(-Math.pow((r - 0.64) * 7.4, 2));
      const inner = Math.pow(Math.max(0, 1 - r), 3.1) * 0.22;
      return Math.min(1, ring * 0.96 + inner);
    }
    case VFX_FRAME.SMOKE_PUFF: {
      const n =
        smoothNoise(u * 2.4 + 5.1, v * 2.4 + 3.2) * 0.65 +
        smoothNoise(u * 5.2 + 11.7, v * 5.2 + 7.4) * 0.35;
      const mask = Math.pow(Math.max(0, 1 - r), 1.55);
      return mask * (0.45 + n * 0.72);
    }
    case VFX_FRAME.CRYSTAL_SHARD: {
      const diamond = Math.abs(u) * 1.65 + Math.abs(v) * 0.92;
      return diamond < 0.88 ? Math.pow(1 - diamond / 0.88, 0.75) : 0;
    }
    case VFX_FRAME.HEX_SHIELD: {
      const ax = Math.abs(u);
      const ay = Math.abs(v);
      const hex = Math.max(ax * 0.866 + ay * 0.5, ay);
      const rim = Math.exp(-Math.pow((hex - 0.76) * 11.5, 2));
      const fill = hex < 0.76 ? 0.14 + 0.14 * (hex / 0.76) : 0;
      return Math.min(1, rim * 0.95 + fill);
    }
    case VFX_FRAME.ARCANE_RUNE: {
      const outer = Math.exp(-Math.pow((r - 0.78) * 13.0, 2));
      const inner = Math.exp(-Math.pow((r - 0.46) * 12.0, 2)) * 0.8;
      const spokes = r > 0.44 && r < 0.78 ? Math.pow(Math.max(0, Math.cos(ang * 6)), 10) * 0.75 : 0;
      const hexStar =
        r < 0.78 ? Math.exp(-Math.pow((Math.abs(Math.sin(ang * 3)) * r - 0.28) * 14, 2)) * 0.5 : 0;
      return Math.min(1, outer + inner + spokes + hexStar);
    }
    case VFX_FRAME.FLAME_TONGUE: {
      const sway = Math.sin(v * 3.8) * 0.12 * (1 - v);
      const width = Math.max(0.12, 0.62 * Math.sqrt(Math.max(0, (v + 1) * 0.5)));
      const d = Math.abs(u + sway) / width;
      const n = 0.72 + 0.38 * smoothNoise(u * 3.5 + 2.1, v * 3.2 - 1.4);
      const body = Math.max(0, 1 - d * d) * Math.max(0, 1 - Math.max(0, -v) * 0.9);
      return Math.min(1, Math.pow(body, 1.35) * n);
    }
    case VFX_FRAME.FROST_STAR: {
      const rays = Math.pow(Math.max(0, Math.abs(Math.cos(ang * 3))), 8);
      const core = Math.pow(Math.max(0, 1 - r * 1.25), 2.0);
      return Math.min(1, core * 0.7 + rays * Math.max(0, 1 - r * 1.05) * 0.95);
    }
    case VFX_FRAME.BLADE_GLARE: {
      const band = Math.exp(-Math.pow(v * 4.8, 2));
      const len = Math.pow(Math.max(0, 1 - Math.abs(u)), 1.3);
      return band * len;
    }
    case VFX_FRAME.MOLTEN_SPLAT: {
      const warp = smoothNoise(Math.cos(ang) * 2.2 + 4.1, Math.sin(ang) * 2.2 + 8.3);
      const rad = 0.42 + warp * 0.46;
      return r < rad ? Math.pow(1 - r / rad, 0.85) : 0;
    }
    case VFX_FRAME.BEAM_FLARE: {
      const col = Math.exp(-Math.pow(u * 5.2, 2));
      const fade = Math.max(0, 1 - Math.abs(v) * 0.95);
      return col * Math.pow(fade, 1.4);
    }
    case VFX_FRAME.HEAL_FEATHER: {
      const taper = Math.max(0.08, 0.48 * Math.sin(clamp01((v + 1) * 0.5) * Math.PI));
      const dx = Math.abs(u - Math.sin(v * 2.0) * 0.08) / taper;
      return dx < 1 && Math.abs(v) < 0.92 ? Math.pow(1 - dx * dx, 1.4) : 0;
    }
    case VFX_FRAME.VOID_WISP: {
      const swirl = smoothNoise(
        u * 2.5 + Math.cos(ang + r * 3.0) * 0.9,
        v * 2.5 + Math.sin(ang + r * 3.0) * 0.9,
      );
      const ring = Math.exp(-Math.pow((r - 0.45) * 3.8, 2));
      return Math.min(1, ring * (0.4 + swirl * 0.72));
    }
    default: {
      // DUST_PUFF
      const n = smoothNoise(u * 3.0 + 9.2, v * 3.0 + 4.8);
      return Math.pow(Math.max(0, 1 - r), 1.85) * (0.38 + n * 0.55);
    }
  }
}

export function createVfxAtlasTextureDesc(id = 'sw.vfx.atlas4x4'): TextureDesc {
  const tile = 64;
  const cols = 4;
  const rows = 4;
  const width = tile * cols;
  const height = tile * rows;
  const data = new Uint8Array(width * height * 4);

  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const frame = ty * cols + tx;
      for (let py = 0; py < tile; py++) {
        const v = ((py + 0.5) / tile) * 2 - 1;
        for (let px = 0; px < tile; px++) {
          const u = ((px + 0.5) / tile) * 2 - 1;
          const a = clamp01(evalAtlasTileAlpha(frame, u, v));
          const o = ((ty * tile + py) * width + (tx * tile + px)) * 4;
          data[o] = 255;
          data[o + 1] = 255;
          data[o + 2] = 255;
          data[o + 3] = Math.round(a * 255);
        }
      }
    }
  }

  return {
    id,
    width,
    height,
    format: 'rgba8',
    colorSpace: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear',
    magFilter: 'linear',
    generateMipmaps: false,
    data,
  };
}

function reqPrim(m: Mesh): MeshPrimitive {
  const p = m.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${m.id}`);
  return p;
}

/** Radiant arcane tower projectile: elongated faceted octahedral spear + collar ring along +Z. */
export function buildRadiantTowerBoltMesh(id = 'sw.vfx.radTowerBolt'): Mesh {
  const fwd = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  const back = new Quaternion().fromAxisAngle(Vector3.RIGHT, -Math.PI * 0.5);
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createConeGeometry({ radius: 0.24, height: 1.05, radialSegments: 6 })),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: 0.42 }, fwd, { x: 1, y: 1, z: 1 }),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: 0.24, height: 0.72, radialSegments: 6 })),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: -0.44 }, back, { x: 1, y: 1, z: 1 }),
    },
    {
      primitive: createTorusGeometry({
        radius: 0.3,
        tubeRadius: 0.045,
        radialSegments: 6,
        tubularSegments: 14,
      }),
      matrix: new Matrix4().makeTranslation(0, 0, -0.06),
    },
  ]);
}

/** Dire volcanic tower projectile: jagged basalt meteorite shell + inner ember spike along +Z. */
export function buildDireTowerBoltMesh(id = 'sw.vfx.direTowerBolt'): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(
        createSphereGeometry({ radius: 0.32, widthSegments: 7, heightSegments: 5 }),
      ),
      matrix: new Matrix4().compose(
        { x: 0, y: 0, z: 0 },
        new Quaternion().fromEuler(0.35, 0.45, 0.2),
        { x: 0.92, y: 0.88, z: 1.38 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.32, height: 0.26, depth: 0.52 })),
      matrix: new Matrix4().compose(
        { x: 0.14, y: 0.09, z: -0.22 },
        new Quaternion().fromEuler(-0.3, 0.55, 0.4),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.28, height: 0.22, depth: 0.46 })),
      matrix: new Matrix4().compose(
        { x: -0.14, y: -0.1, z: -0.24 },
        new Quaternion().fromEuler(0.4, -0.45, -0.35),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

/** Siege cannon mortar shell: beveled iron sphere with raised waist flange band. */
export function buildSiegeShellMesh(id = 'sw.vfx.siegeShell'): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(
        createSphereGeometry({ radius: 0.44, widthSegments: 10, heightSegments: 8 }),
      ),
      matrix: new Matrix4(),
    },
    {
      primitive: createTorusGeometry({
        radius: 0.44,
        tubeRadius: 0.06,
        radialSegments: 6,
        tubularSegments: 14,
      }),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: 0 }, new Quaternion(), { x: 1, y: 1, z: 1 }),
    },
  ]);
}

/** Curved hexagonal backdoor deflection shield patch facing +Z outward from tower surface. */
export function buildBackdoorShieldMesh(
  id = 'sw.vfx.backdoorShield',
  radius = 1.65,
  arcHalfAngle = 0.78,
  height = 3.2,
  segsX = 8,
  segsY = 4,
): Mesh {
  const cols = segsX + 1;
  const rows = segsY + 1;
  const pos = new Float32Array(cols * rows * 3);
  const nor = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);
  const idx: number[] = [];

  for (let iy = 0; iy <= segsY; iy++) {
    const tv = iy / segsY;
    const py = (tv - 0.5) * height;
    const yBulb = Math.cos((tv - 0.5) * Math.PI * 0.72);
    for (let ix = 0; ix <= segsX; ix++) {
      const tu = ix / segsX;
      const ang = (tu * 2 - 1) * arcHalfAngle;
      const rx = Math.sin(ang) * radius * (0.85 + 0.15 * yBulb);
      const rz = Math.cos(ang) * radius * (0.85 + 0.15 * yBulb);
      const vIdx = iy * cols + ix;
      pos[vIdx * 3] = rx;
      pos[vIdx * 3 + 1] = py;
      pos[vIdx * 3 + 2] = rz;
      const len = Math.hypot(rx, rz) || 1;
      nor[vIdx * 3] = rx / len;
      nor[vIdx * 3 + 1] = 0.1;
      nor[vIdx * 3 + 2] = rz / len;
      uv[vIdx * 2] = tu;
      uv[vIdx * 2 + 1] = tv;
    }
  }
  for (let iy = 0; iy < segsY; iy++) {
    for (let ix = 0; ix < segsX; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(pos, nor, uv),
      indices: createIndexArray(idx, cols * rows),
    }),
  ]);
}

/** Angular irregular masonry chunk for multi-stage tower destruction debris. */
export function buildCollapseDebrisMesh(id = 'sw.vfx.collapseDebris'): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: 0.24,
          radiusBottom: 0.36,
          height: 0.38,
          radialSegments: 5,
        }),
      ),
      matrix: new Matrix4().compose(
        { x: 0, y: 0, z: 0 },
        new Quaternion().fromEuler(0.35, 0.25, -0.4),
        { x: 1.15, y: 0.82, z: 0.92 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.3, height: 0.2, depth: 0.26 })),
      matrix: new Matrix4().compose(
        { x: 0.16, y: 0.12, z: 0.08 },
        new Quaternion().fromEuler(-0.25, 0.7, 0.3),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

/** Ranged arrow / piercing bolt pointing along +Z: slender shaft, sharp cone head & twin fletchings. */
export function buildArrowBoltMesh(id = 'sw.vfx.arrowBolt'): Mesh {
  const fwd = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: 0.045,
          radiusBottom: 0.045,
          height: 1.15,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: -0.05 }, fwd, { x: 1, y: 1, z: 1 }),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: 0.13, height: 0.42, radialSegments: 5 })),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: 0.68 }, fwd, { x: 1, y: 1, z: 1 }),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.3, height: 0.025, depth: 0.26 })),
      matrix: new Matrix4().compose(
        { x: 0, y: 0, z: -0.5 },
        new Quaternion().fromEuler(0, 0, Math.PI * 0.25),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.3, height: 0.025, depth: 0.26 })),
      matrix: new Matrix4().compose(
        { x: 0, y: 0, z: -0.5 },
        new Quaternion().fromEuler(0, 0, -Math.PI * 0.25),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

/** Assassin 4-blade spinning shuriken resting on the XZ plane for Y-axis spin. */
export function buildShurikenMesh(id = 'sw.vfx.shuriken'): Mesh {
  const parts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: 0.18,
          radiusBottom: 0.18,
          height: 0.08,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4(),
    },
  ];
  const bladeCone = reqPrim(createConeGeometry({ radius: 0.14, height: 0.62, radialSegments: 4 }));
  for (let i = 0; i < 4; i++) {
    const yaw = (i * Math.PI) / 2;
    const tilt = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
    const spin = new Quaternion().fromAxisAngle(Vector3.UP, yaw);
    const q = new Quaternion().multiplyQuaternions(spin, tilt);
    parts.push({
      primitive: bladeCone,
      matrix: new Matrix4().compose({ x: Math.sin(yaw) * 0.36, y: 0, z: Math.cos(yaw) * 0.36 }, q, {
        x: 1.0,
        y: 1.0,
        z: 0.32,
      }),
    });
  }
  return mergeMeshes(id, id, parts);
}

/** Faceted dual-cone arcane crystal prism with slender equatorial halo pointing along +Z. */
export function buildCrystalPrismMesh(id = 'sw.vfx.crystalPrism'): Mesh {
  const fwd = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  const back = new Quaternion().fromAxisAngle(Vector3.RIGHT, -Math.PI * 0.5);
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createConeGeometry({ radius: 0.24, height: 0.6, radialSegments: 6 })),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: 0.3 }, fwd, { x: 1, y: 1, z: 1 }),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: 0.24, height: 0.52, radialSegments: 6 })),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: -0.26 }, back, { x: 1, y: 1, z: 1 }),
    },
    {
      primitive: createTorusGeometry({
        radius: 0.38,
        tubeRadius: 0.036,
        radialSegments: 6,
        tubularSegments: 14,
      }),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: 0 }, new Quaternion().fromEuler(0.28, 0, 0), {
        x: 1,
        y: 1,
        z: 1,
      }),
    },
  ]);
}

/** Ground-hugging curved shockwave wedge crest fanned along +Z for Vanguard Q (`van_q_wave`). */
export function buildSeismicCrestMesh(id = 'sw.vfx.seismicCrest'): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.85, height: 0.62, depth: 0.28 })),
      matrix: new Matrix4().compose(
        { x: 0, y: 0.14, z: 0.22 },
        new Quaternion().fromEuler(-0.34, 0, 0),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.66, height: 0.48, depth: 0.24 })),
      matrix: new Matrix4().compose(
        { x: -0.62, y: 0.06, z: -0.02 },
        new Quaternion().fromEuler(-0.28, -0.46, 0.1),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.66, height: 0.48, depth: 0.24 })),
      matrix: new Matrix4().compose(
        { x: 0.62, y: 0.06, z: -0.02 },
        new Quaternion().fromEuler(-0.28, 0.46, -0.1),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

/** Void singularity orb: compact faceted sphere core + tilted equatorial accretion ring. */
export function buildVoidOrbMesh(id = 'sw.vfx.voidOrb'): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(
        createSphereGeometry({ radius: 0.28, widthSegments: 9, heightSegments: 7 }),
      ),
      matrix: new Matrix4(),
    },
    {
      primitive: createTorusGeometry({
        radius: 0.46,
        tubeRadius: 0.04,
        radialSegments: 6,
        tubularSegments: 16,
      }),
      matrix: new Matrix4().compose(
        { x: 0, y: 0, z: 0 },
        new Quaternion().fromEuler(Math.PI * 0.36, 0.2, 0.35),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}
