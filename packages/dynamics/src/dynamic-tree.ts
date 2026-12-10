import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { SeededRandom, type Vec3Like } from '@ure/math';

export type DynamicTreeArchetype = 'oak' | 'pine' | 'blossom';

export interface DynamicTreeOptions {
  readonly id?: string | undefined;
  readonly archetype?: DynamicTreeArchetype | undefined;
  readonly height?: number | undefined;
  readonly seed?: number | undefined;
}

export interface DynamicTreeGeometry {
  readonly trunkMesh: Mesh;
  readonly canopyMesh: Mesh;
  readonly treeHeight: number;
  readonly canopyRadius: number;
}

interface MeshAccumulator {
  readonly pos: number[];
  readonly norm: number[];
  readonly uv: number[];
  readonly idx: number[];
}

function createAcc(): MeshAccumulator {
  return { pos: [], norm: [], uv: [], idx: [] };
}

function finalizeAcc(acc: MeshAccumulator, id: string): Mesh {
  const vCount = acc.pos.length / 3;
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(acc.pos),
        Float32Array.from(acc.norm),
        Float32Array.from(acc.uv),
      ),
      indices: createIndexArray(acc.idx, vCount),
    }),
  ]);
}

/** Append a tapered, gently curved cylinder/branch tube from `start` to `end`. */
function appendBranchTube(
  acc: MeshAccumulator,
  start: Vec3Like,
  end: Vec3Like,
  rBottom: number,
  rTop: number,
  sides: number,
  rings: number,
  bendAmp: number,
): void {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const fx = dx / len;
  const fy = dy / len;
  const fz = dz / len;

  const upX = Math.abs(fy) > 0.9 ? 1 : 0;
  const upY = Math.abs(fy) > 0.9 ? 0 : 1;
  let ux = upY * fz;
  let uy = -upX * fz;
  let uz = upX * fy - upY * fx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  const vx = fy * uz - fz * uy;
  const vy = fz * ux - fx * uz;
  const vz = fx * uy - fy * ux;

  const baseVert = acc.pos.length / 3;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const rad = rBottom + (rTop - rBottom) * t;
    const bend = Math.sin(t * Math.PI) * bendAmp;
    const cx = start.x + dx * t + ux * bend;
    const cy = start.y + dy * t + uy * bend;
    const cz = start.z + dz * t + uz * bend;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = ux * ca + vx * sa;
      const ny = uy * ca + vy * sa;
      const nz = uz * ca + vz * sa;
      acc.pos.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
      acc.norm.push(nx, ny, nz);
      acc.uv.push(s / sides, t);
    }
  }

  const stride = sides + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const a = baseVert + r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      acc.idx.push(a, b, c, b, d, c);
    }
  }
}

/** Append an organic sculpted foliage leaf-cluster ellipsoid at `center`. */
function appendCanopyCluster(
  acc: MeshAccumulator,
  center: Vec3Like,
  rx: number,
  ry: number,
  rz: number,
  seed: number,
): void {
  const segW = 12;
  const segH = 8;
  const baseVert = acc.pos.length / 3;

  for (let iy = 0; iy <= segH; iy++) {
    const v = iy / segH;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let ix = 0; ix <= segW; ix++) {
      const u = ix / segW;
      const theta = u * Math.PI * 2;
      const nx = sinP * Math.cos(theta);
      const ny = cosP;
      const nz = sinP * Math.sin(theta);
      // Organic ruffled leaf silhouette perturbation (deterministic)
      const ruffle =
        1.0 + 0.14 * Math.sin(theta * 3 + seed) * sinP + 0.08 * Math.cos(phi * 4 - seed * 1.7);
      acc.pos.push(
        center.x + nx * rx * ruffle,
        center.y + ny * ry * ruffle,
        center.z + nz * rz * ruffle,
      );
      // Blend sphere normal outward + upward so canopy catches sunlit sky & SSS cleanly
      const bx = nx * 0.84;
      const by = ny * 0.84 + 0.28;
      const bz = nz * 0.84;
      const bLen = Math.hypot(bx, by, bz) || 1;
      acc.norm.push(bx / bLen, by / bLen, bz / bLen);
      acc.uv.push(u, 1 - v);
    }
  }

  const stride = segW + 1;
  for (let iy = 0; iy < segH; iy++) {
    for (let ix = 0; ix < segW; ix++) {
      const a = baseVert + iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Outward CCW winding in RHS Y-up coordinates so front faces are never back-face culled
      acc.idx.push(a, b, c, b, d, c);
    }
  }
}

/**
 * Procedurally construct a multi-branch sculpted dynamic tree (`trunkMesh` + `canopyMesh`)
 * whose local vertex heights and radial distances directly drive 3-tier GPU hierarchical wind
 * and wind-synchronized CSM shadows (`@ure/dynamics`, ADR-0023).
 */
export function createDynamicTreeGeometry(options: DynamicTreeOptions = {}): DynamicTreeGeometry {
  const archetype = options.archetype ?? 'oak';
  const id = options.id ?? `ure:tree-${archetype}`;
  const height = Math.max(2.5, options.height ?? (archetype === 'pine' ? 7.6 : 6.2));
  const rng = new SeededRandom(options.seed ?? 41809);

  const trunk = createAcc();
  const canopy = createAcc();
  let canopyRadius = height * 0.36;

  if (archetype === 'pine') {
    canopyRadius = height * 0.3;
    appendBranchTube(
      trunk,
      { x: 0, y: 0, z: 0 },
      { x: 0, y: height * 0.9, z: 0 },
      height * 0.055,
      height * 0.012,
      8,
      6,
      0.08,
    );
    const tiers = 5;
    for (let t = 0; t < tiers; t++) {
      const frac = t / (tiers - 1);
      const yBase = height * (0.28 + frac * 0.62);
      const tierRad = canopyRadius * (1.05 - frac * 0.68);
      const fronds = 5 + (tiers - t);
      for (let f = 0; f < fronds; f++) {
        const ang = (f / fronds) * Math.PI * 2 + t * 0.72 + rng.nextFloat() * 0.25;
        const bx = Math.cos(ang) * tierRad;
        const bz = Math.sin(ang) * tierRad;
        appendBranchTube(
          trunk,
          { x: 0, y: yBase + 0.2, z: 0 },
          { x: bx * 0.72, y: yBase - 0.18, z: bz * 0.72 },
          0.08 * (1 - frac * 0.5),
          0.025,
          5,
          2,
          0.04,
        );
        appendCanopyCluster(
          canopy,
          { x: bx * 0.62, y: yBase - 0.05, z: bz * 0.62 },
          tierRad * 0.58,
          height * 0.085,
          tierRad * 0.58,
          t * 7 + f * 3.1,
        );
      }
    }
    appendCanopyCluster(
      canopy,
      { x: 0, y: height * 0.96, z: 0 },
      canopyRadius * 0.34,
      height * 0.14,
      canopyRadius * 0.34,
      91,
    );
  } else {
    // Oak or Blossom: gnarled flared trunk + 5 angled boughs + multi-tier sculpted leaf clusters
    const isBlossom = archetype === 'blossom';
    canopyRadius = height * (isBlossom ? 0.44 : 0.4);
    const forkY = height * 0.44;
    appendBranchTube(
      trunk,
      { x: 0, y: 0, z: 0 },
      { x: isBlossom ? 0.24 : 0.08, y: forkY, z: 0 },
      height * 0.068,
      height * 0.036,
      9,
      5,
      isBlossom ? 0.24 : 0.12,
    );

    const boughCount = 5;
    for (let b = 0; b < boughCount; b++) {
      const ang = (b / boughCount) * Math.PI * 2 + rng.nextFloat() * 0.45;
      const spread = canopyRadius * (0.58 + rng.nextFloat() * 0.3);
      const tipY = height * (0.72 + rng.nextFloat() * 0.18);
      const startX = isBlossom ? 0.2 : 0.06;
      const endX = Math.cos(ang) * spread;
      const endZ = Math.sin(ang) * spread;
      appendBranchTube(
        trunk,
        { x: startX, y: forkY * (0.85 + (b % 2) * 0.14), z: 0 },
        { x: endX, y: tipY, z: endZ },
        height * 0.03,
        height * 0.011,
        6,
        3,
        0.15,
      );

      // Sub-cluster of 3 overlapping organic foliage puffs around every branch tip
      for (let k = 0; k < 3; k++) {
        const subA = ang + (k - 1) * 0.85;
        const off = canopyRadius * (0.18 + rng.nextFloat() * 0.16);
        const cr = canopyRadius * (0.34 + rng.nextFloat() * 0.14);
        appendCanopyCluster(
          canopy,
          {
            x: endX + Math.cos(subA) * off,
            y: tipY + (k === 1 ? 0.35 : -0.08) + rng.nextFloat() * 0.28,
            z: endZ + Math.sin(subA) * off,
          },
          cr,
          cr * (isBlossom ? 0.62 : 0.74),
          cr,
          b * 13 + k * 5.7,
        );
      }
    }

    // Crown apex clusters knitting the upper canopy smoothly together
    for (let c = 0; c < 4; c++) {
      const a = (c / 4) * Math.PI * 2 + 0.4;
      const cr = canopyRadius * 0.42;
      appendCanopyCluster(
        canopy,
        {
          x: Math.cos(a) * canopyRadius * 0.24,
          y: height * (0.86 + (c % 2) * 0.07),
          z: Math.sin(a) * canopyRadius * 0.24,
        },
        cr,
        cr * 0.7,
        cr,
        40 + c * 9,
      );
    }
  }

  return {
    trunkMesh: finalizeAcc(trunk, `${id}:trunk`),
    canopyMesh: finalizeAcc(canopy, `${id}:canopy`),
    treeHeight: height,
    canopyRadius,
  };
}
