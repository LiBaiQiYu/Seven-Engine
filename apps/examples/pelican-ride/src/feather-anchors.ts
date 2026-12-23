import {
  createIndexArray,
  createInterleavedVertexBuffer,
  Mesh,
  MeshPrimitive,
} from '@ure/geometry';
import {
  FEATHER_REGIONS,
  type FeatherEra,
  type FeatherRegion,
  type ParentIndex,
} from './feather-regions';

export interface FeatherAnchor {
  readonly parent: ParentIndex;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tx: number;
  readonly ty: number;
  readonly tz: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly width: number;
  readonly length: number;
  readonly tintR: number;
  readonly tintG: number;
  readonly tintB: number;
  readonly phase: number;
  readonly flutter: number;
}

function nextRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildFeatherMesh(id: string): Mesh {
  const widths = [0.22, 0.5, 0.4, 0.035];
  const ridges = [0.01, 0.055, 0.035, -0.035];
  const rows = widths.length;
  const columns = 3;
  const positions: number[] = [];
  const grids: number[][][] = [];
  for (let row = 0; row < rows; row++) {
    const v = row / (rows - 1);
    const hw = widths[row] ?? 0.03;
    const ridge = ridges[row] ?? 0;
    const gridRow: number[][] = [];
    for (let col = 0; col < columns; col++) {
      const u = (col / (columns - 1)) * 2 - 1;
      const x = u * hw;
      const y = v;
      const z = ridge - 0.045 * u * u * hw;
      positions.push(x, y, z);
      gridRow.push([x, y, z]);
    }
    grids.push(gridRow);
  }
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const left = grids[row]?.[Math.max(0, col - 1)] ?? [0, 0, 0];
      const right = grids[row]?.[Math.min(columns - 1, col + 1)] ?? [0, 0, 0];
      const down = grids[Math.max(0, row - 1)]?.[col] ?? [0, 0, 0];
      const up = grids[Math.min(rows - 1, row + 1)]?.[col] ?? [0, 0, 0];
      const ux = (right[0] ?? 0) - (left[0] ?? 0);
      const uy = (right[1] ?? 0) - (left[1] ?? 0);
      const uz = (right[2] ?? 0) - (left[2] ?? 0);
      const vx = (up[0] ?? 0) - (down[0] ?? 0);
      const vy = (up[1] ?? 0) - (down[1] ?? 0);
      const vz = (up[2] ?? 0) - (down[2] ?? 0);
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      if (nz < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      normals.push(nx, ny, nz);
      uvs.push(col / (columns - 1), row / (rows - 1));
    }
  }
  const indices: number[] = [];
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < columns - 1; col++) {
      const a = row * columns + col;
      const b = a + columns;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  return new Mesh(id, id, [
    new MeshPrimitive({
      id,
      vertices,
      indices: createIndexArray(indices, vertices.vertexCount),
    }),
  ]);
}

/**
 * Builds one feather basis on a parent surface. The position is lifted along the normal and the
 * flow direction is projected into the tangent plane, so the result is orthonormal at rest.
 */
function appendFeather(
  anchors: FeatherAnchor[],
  parent: ParentIndex,
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  region: FeatherRegion,
  rand: () => number,
): void {
  const minLift = region.minLift ?? 0.7;
  const maxLift = region.maxLift ?? 2.3;
  const lift = minLift + (maxLift - minLift) * rand();
  const ax = px + nx * lift;
  const ay = py + ny * lift;
  const az = pz + nz * lift;
  let tx = region.flowX;
  let ty = -region.flowY;
  let tz = 0;
  const dot = tx * nx + ty * ny + tz * nz;
  tx -= nx * dot;
  ty -= ny * dot;
  tz -= nz * dot;
  let tLen = Math.hypot(tx, ty, tz);
  if (tLen < 1e-4) {
    const refX = Math.abs(nx) < 0.8 ? 1 : 0;
    const refY = Math.abs(nx) < 0.8 ? 0 : 1;
    tx = ny * 0 - nz * refY;
    ty = nz * refX - nx * 0;
    tz = nx * refY - ny * refX;
    tLen = Math.hypot(tx, ty, tz) || 1;
  }
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;
  let sx = ty * nz - tz * ny;
  let sy = tz * nx - tx * nz;
  let sz = tx * ny - ty * nx;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  sx /= sLen;
  sy /= sLen;
  sz /= sLen;
  const length = region.minLength + (region.maxLength - region.minLength) * (0.3 + 0.7 * rand());
  const width = length * region.widthRatio * (0.82 + 0.36 * rand());
  const shade = 0.9 + 0.12 * rand();
  anchors.push({
    parent,
    px: ax,
    py: ay,
    pz: az,
    sx,
    sy,
    sz,
    tx,
    ty,
    tz,
    nx,
    ny,
    nz,
    width,
    length,
    tintR: (region.tint[0] ?? 1) * shade,
    tintG: (region.tint[1] ?? 1) * shade,
    tintB: (region.tint[2] ?? 1) * shade,
    phase: rand() * Math.PI * 2,
    flutter: 0.65 + rand() * 0.65,
  });
}

export function buildAnchors(era: FeatherEra, density: number): FeatherAnchor[] {
  const rand = nextRandom(era === 'brass' ? 0x51a9b3 : 0x2c0a57);
  const scale = density >= 3 ? 1 : 0.72;
  const anchors: FeatherAnchor[] = [];
  for (const region of FEATHER_REGIONS[era]) {
    const count = Math.max(4, Math.round(region.count * scale));
    for (let i = 0; i < count; i++) {
      if (region.shape === 'ellipsoid') {
        let ex = 0;
        let ey = 0;
        let ez = 0;
        let found = false;
        for (let attempt = 0; attempt < 48; attempt++) {
          const x = rand() * 2 - 1;
          const y = rand() * 2 - 1;
          const z = rand() * 2 - 1;
          const len = Math.hypot(x, y, z);
          if (len < 1e-4 || len > 1) continue;
          ex = x / len;
          ey = y / len;
          ez = z / len;
          if (ez < 0.04) continue;
          if (region.eyMin !== undefined && ey < region.eyMin) continue;
          if (region.eyMax !== undefined && ey > region.eyMax) continue;
          if (region.exMax !== undefined && ex > region.exMax) continue;
          if (region.rejectFace && ex > 0.15 && ey > -0.72 && ey < 0.38 && ez > 0.1) continue;
          found = true;
          break;
        }
        if (!found) continue;
        const drawX = region.cx + region.rx * ex;
        const drawY = region.cy + region.ry * ey;
        const drawZ = region.cz + region.rz * ez;
        let nx = ex / region.rx;
        let ny = -ey / region.ry;
        let nz = ez / region.rz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;
        appendFeather(anchors, region.parent, drawX, -drawY, drawZ, nx, ny, nz, region, rand);
      } else {
        const dx = region.bx - region.ax;
        const dy = region.by - region.ay;
        const dz = region.bz - region.az;
        const axisLen = Math.hypot(dx, dy, dz) || 1;
        const ux = dx / axisLen;
        const uy = dy / axisLen;
        const uz = dz / axisLen;
        // `q` is +z projected perpendicular to the rod axis; `p = q x u` completes the frame.
        let qx = -ux * uz;
        let qy = -uy * uz;
        let qz = 1 - uz * uz;
        const qLen = Math.hypot(qx, qy, qz) || 1;
        qx /= qLen;
        qy /= qLen;
        qz /= qLen;
        const px = qy * uz - qz * uy;
        const py = qz * ux - qx * uz;
        const pz = qx * uy - qy * ux;
        const tMin = region.tMin ?? 0.03;
        const tMax = region.tMax ?? 0.97;
        const t = tMin + (tMax - tMin) * rand();
        const phi = (rand() * 2 - 1) * 1.46;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const radX = px * cp + qx * sp;
        const radY = py * cp + qy * sp;
        const radZ = pz * cp + qz * sp;
        const radius = region.ra + (region.rb - region.ra) * t;
        const drawX = region.ax + dx * t + radX * radius;
        const drawY = region.ay + dy * t + radY * radius;
        const drawZ = region.az + dz * t + radZ * radius;
        appendFeather(
          anchors,
          region.parent,
          drawX,
          -drawY,
          drawZ,
          radX,
          -radY,
          radZ,
          region,
          rand,
        );
      }
    }
  }
  return anchors;
}
