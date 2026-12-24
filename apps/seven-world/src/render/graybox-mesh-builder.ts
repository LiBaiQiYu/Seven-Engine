import {
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  createBoxGeometry,
  createCapsuleGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
  createPlaneGeometry,
  mergeMeshes,
  type VertexAttributeDesc,
  type VertexBufferData,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { TextureDesc } from '@ure/renderer-core';
import type { BrushZoneDef, MapBlueprint, StructureKind } from '../data/map-blueprint';
import type { CompiledMap, ZoneKind } from '../sim/map-compiler';

/** Procedural Stage 0 Graybox mesh and grid-texture generator (zero external `.glb`). */

function hexToLinearRgb(hex: number): [number, number, number] {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  return [c.r, c.g, c.b];
}

const ZONE_LINEAR_COLORS: Readonly<Record<ZoneKind, [number, number, number]>> = {
  highground: hexToLinearRgb(0x7d8fa3),
  lane: hexToLinearRgb(0xa8adb5),
  ramp: hexToLinearRgb(0x98a2b0),
  bridge: hexToLinearRgb(0xb8bec7),
  river: hexToLinearRgb(0x4c6b7c),
  void: hexToLinearRgb(0x3e4652),
};

const CLIFF_COLOR = hexToLinearRgb(0x313842);
const CLIFF_RIM_COLOR = hexToLinearRgb(0x3a4454);
const CLIFF_MID_COLOR = hexToLinearRgb(0x232c3a);
const ABYSS_FLOOR_COLOR = hexToLinearRgb(0x0b1220);

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** Crisp 512x512 tiling texture representing a 5m x 5m architectural ruler grid (1m + 5m lines). */
export function buildMeterGridTexture(): TextureDesc {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const subCell = size / 5;

  for (let y = 0; y < size; y++) {
    const distMajorY = Math.min(y, size - y);
    const distMinorY = Math.min(y % subCell, subCell - (y % subCell));
    for (let x = 0; x < size; x++) {
      const distMajorX = Math.min(x, size - x);
      const distMinorX = Math.min(x % subCell, subCell - (x % subCell));

      let shade = 250;
      if (distMajorX <= 2.5 || distMajorY <= 2.5) {
        shade = 178;
      } else if (distMinorX <= 1.0 || distMinorY <= 1.0) {
        shade = 222;
      }
      const o = (y * size + x) * 4;
      data[o] = shade;
      data[o + 1] = shade;
      data[o + 2] = Math.min(255, shade + 2);
      data[o + 3] = 255;
    }
  }

  return {
    id: 'sw.graybox.grid',
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'repeat',
    wrapT: 'repeat',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 8,
    data,
  };
}

/** Build terrain mesh from the exact compiled Heightmap samples with zone elevation vertex colors. */
export function buildGrayboxTerrainMesh(map: CompiledMap): Mesh {
  const hm = map.heightmap;
  const w = hm.widthSamples;
  const d = hm.depthSamples;
  const vCount = w * d;
  const stride = 12; // pos(3) + normal(3) + uv(2) + color(4)
  const data = new Float32Array(vCount * stride);

  const sampleH = (ix: number, iz: number): number => {
    const cx = Math.max(0, Math.min(w - 1, ix));
    const cz = Math.max(0, Math.min(d - 1, iz));
    return hm.heights[cz * w + cx] ?? 0;
  };

  for (let iz = 0; iz < d; iz++) {
    const wz = hm.originZ + iz * hm.cellSizeZ;
    for (let ix = 0; ix < w; ix++) {
      const wx = hm.originX + ix * hm.cellSizeX;
      const wy = sampleH(ix, iz);
      const hL = sampleH(ix - 1, iz);
      const hR = sampleH(ix + 1, iz);
      const hD = sampleH(ix, iz - 1);
      const hU = sampleH(ix, iz + 1);
      const nxRaw = (hL - hR) / (2 * hm.cellSizeX);
      const nzRaw = (hD - hU) / (2 * hm.cellSizeZ);
      const nyRaw = 1.0;
      const nLen = Math.hypot(nxRaw, nyRaw, nzRaw) || 1;
      const nx = nxRaw / nLen;
      const ny = nyRaw / nLen;
      const nz = nzRaw / nLen;

      const sample = map.sampleAt(wx, wz);
      let r: number;
      let g: number;
      let b: number;
      let uvX = wx / 5;
      let uvY = wz / 5;
      if (sample.zone === 'void') {
        const tMid = Math.max(0, Math.min(1, (-wy - 3.0) / 8.0));
        const tDeep = Math.max(0, Math.min(1, (-wy - 10.5) / 9.5));
        const c1 = lerpRgb(CLIFF_RIM_COLOR, CLIFF_MID_COLOR, tMid);
        const c2 = lerpRgb(c1, ABYSS_FLOOR_COLOR, tDeep);
        const rockShade = 0.72 + ny * 0.35;
        r = c2[0] * rockShade;
        g = c2[1] * rockShade;
        b = c2[2] * rockShade;
        // Sample clean interior of tile so the 1m/5m ruler grid only renders on walkable ground.
        uvX = 0.5;
        uvY = 0.5;
      } else {
        const baseRgb = ZONE_LINEAR_COLORS[sample.zone];
        const cliffMix = ny < 0.82 ? Math.min(1, (0.82 - ny) / 0.35) : 0;
        r = baseRgb[0] + (CLIFF_COLOR[0] - baseRgb[0]) * cliffMix;
        g = baseRgb[1] + (CLIFF_COLOR[1] - baseRgb[1]) * cliffMix;
        b = baseRgb[2] + (CLIFF_COLOR[2] - baseRgb[2]) * cliffMix;
      }

      const dst = (iz * w + ix) * stride;
      data[dst] = wx;
      data[dst + 1] = wy;
      data[dst + 2] = wz;
      data[dst + 3] = nx;
      data[dst + 4] = ny;
      data[dst + 5] = nz;
      data[dst + 6] = uvX;
      data[dst + 7] = uvY;
      data[dst + 8] = r;
      data[dst + 9] = g;
      data[dst + 10] = b;
      data[dst + 11] = 1;
    }
  }

  const idxCount = hm.cellsX * hm.cellsZ * 6;
  const rawIdx: number[] = new Array<number>(idxCount);
  let k = 0;
  for (let iz = 0; iz < hm.cellsZ; iz++) {
    for (let ix = 0; ix < hm.cellsX; ix++) {
      const i00 = iz * w + ix;
      const i10 = i00 + 1;
      const i01 = i00 + w;
      const i11 = i01 + 1;
      // Match Heightmap diagonal split: (0,0)-(0,1)-(1,1) / (0,0)-(1,1)-(1,0).
      rawIdx[k++] = i00;
      rawIdx[k++] = i01;
      rawIdx[k++] = i11;
      rawIdx[k++] = i00;
      rawIdx[k++] = i11;
      rawIdx[k++] = i10;
    }
  }

  const attributes: VertexAttributeDesc[] = [
    {
      semantic: 'POSITION',
      location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
      components: 3,
      type: 'float32',
      strideBytes: stride * 4,
      offsetBytes: 0,
    },
    {
      semantic: 'NORMAL',
      location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
      components: 3,
      type: 'float32',
      strideBytes: stride * 4,
      offsetBytes: 12,
    },
    {
      semantic: 'TEXCOORD_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0,
      components: 2,
      type: 'float32',
      strideBytes: stride * 4,
      offsetBytes: 24,
    },
    {
      semantic: 'COLOR_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.COLOR_0,
      components: 4,
      type: 'float32',
      strideBytes: stride * 4,
      offsetBytes: 32,
    },
  ];
  const vertices: VertexBufferData = {
    data,
    vertexCount: vCount,
    strideBytes: stride * 4,
    attributes,
  };
  return new Mesh('sw.terrain', 'sw.terrain', [
    new MeshPrimitive({
      id: 'sw.terrain:p',
      vertices,
      indices: createIndexArray(rawIdx, vCount),
    }),
  ]);
}

export function buildBridgeParapetMesh(bp: MapBlueprint): Mesh {
  const bridge = bp.bridges[0];
  const halfLen = bridge?.halfLengthX ?? 10;
  const halfZ = bridge?.halfWidthZ ?? 4.5;
  const yBase = bridge?.deckHeight ?? 0;
  const curb = createBoxGeometry({ width: halfLen * 2, height: 0.44, depth: 0.55 });
  const p = curb.primitives[0];
  if (!p) return curb;
  const mN = new Matrix4().makeTranslation(0, yBase + 0.22, -(halfZ + 0.28));
  const mS = new Matrix4().makeTranslation(0, yBase + 0.22, halfZ + 0.28);
  return mergeMeshes('sw.bridge.parapets', 'BridgeParapets', [
    { primitive: p, matrix: mN },
    { primitive: p, matrix: mS },
  ]);
}

export function buildWaterPlaneMesh(bp: MapBlueprint): Mesh {
  return createPlaneGeometry({
    width: bp.riverRampEndX * 2 + 2,
    depth: bp.riverOuterZ * 2 + 2,
    widthSegments: 1,
    depthSegments: 1,
    id: 'sw.water',
  });
}

export function buildBrushVolumeMesh(brush: BrushZoneDef, map: CompiledMap): Mesh {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [px, pz] of brush.polygon) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const y = map.getHeightAt(cx, cz);
  const mesh = createBoxGeometry({
    width: Math.max(0.5, maxX - minX),
    height: 1.05,
    depth: Math.max(0.5, maxZ - minZ),
    id: `sw.brush.${brush.id}`,
  });
  const p = mesh.primitives[0];
  if (!p) return mesh;
  return mergeMeshes(`sw.brush.${brush.id}`, brush.id, [
    { primitive: p, matrix: new Matrix4().makeTranslation(cx, y + 0.525, cz) },
  ]);
}

export function buildRingMesh(id: string, innerR: number, outerR: number, segments = 48): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pos.push(ca * innerR, 0, sa * innerR, ca * outerR, 0, sa * outerR);
    nor.push(0, 1, 0, 0, 1, 0);
    uv.push(i / segments, 0, i / segments, 1);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(idx, vertices.vertexCount),
    }),
  ]);
}

export function buildStructureBodyMesh(kind: StructureKind, radius: number, height: number): Mesh {
  const plinth = createCylinderGeometry({
    radiusTop: radius * 0.92,
    radiusBottom: radius,
    height: 0.7,
    radialSegments: 16,
  });
  const plinthP = plinth.primitives[0];
  const plinthM = new Matrix4().makeTranslation(0, 0.35, 0);
  if (kind === 'nexus') {
    const core = createConeGeometry({ radius: radius * 0.78, height, radialSegments: 8 });
    const coreP = core.primitives[0];
    if (!plinthP || !coreP) return plinth;
    return mergeMeshes(`sw.struct.${kind}`, `Structure:${kind}`, [
      { primitive: plinthP, matrix: plinthM },
      { primitive: coreP, matrix: new Matrix4().makeTranslation(0, height * 0.5 + 0.5, 0) },
    ]);
  }
  if (kind === 'crystal') {
    const crystal = createBoxGeometry({
      width: radius * 1.1,
      height,
      depth: radius * 1.1,
    });
    const crystalP = crystal.primitives[0];
    if (!plinthP || !crystalP) return plinth;
    const rotY = new Quaternion().fromAxisAngle(Vector3.UP, Math.PI * 0.25);
    const crystalM = new Matrix4().compose(
      { x: 0, y: height * 0.5 + 0.5, z: 0 },
      rotY,
      { x: 1, y: 1, z: 1 },
    );
    return mergeMeshes(`sw.struct.${kind}`, `Structure:${kind}`, [
      { primitive: plinthP, matrix: plinthM },
      { primitive: crystalP, matrix: crystalM },
    ]);
  }
  const shaft = createCylinderGeometry({
    radiusTop: radius * 0.45,
    radiusBottom: radius * 0.68,
    height,
    radialSegments: 12,
  });
  const shaftP = shaft.primitives[0];
  if (!plinthP || !shaftP) return plinth;
  return mergeMeshes(`sw.struct.${kind}`, `Structure:${kind}`, [
    { primitive: plinthP, matrix: plinthM },
    { primitive: shaftP, matrix: new Matrix4().makeTranslation(0, height * 0.5 + 0.3, 0) },
  ]);
}

export function buildHeroAvatarMeshes(): { body: Mesh; arrow: Mesh; ring: Mesh } {
  const capsule = createCapsuleGeometry({ radius: 0.46, length: 1.05, id: 'sw.hero.cap' });
  const capP = capsule.primitives[0];
  const body = capP
    ? mergeMeshes('sw.hero.body', 'HeroBody', [
        { primitive: capP, matrix: new Matrix4().makeTranslation(0, 1.0, 0) },
      ])
    : capsule;
  const cone = createConeGeometry({ radius: 0.34, height: 0.75, radialSegments: 4 });
  const coneP = cone.primitives[0];
  const rotX = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  const arrowM = new Matrix4().compose({ x: 0, y: 0.28, z: 0.92 }, rotX, { x: 1, y: 1, z: 1 });
  const arrow = coneP
    ? mergeMeshes('sw.hero.arrow', 'HeroArrow', [{ primitive: coneP, matrix: arrowM }])
    : cone;
  const ring = buildRingMesh('sw.hero.ring', 0.58, 0.82, 32);
  return { body, arrow, ring };
}

export function buildPathLineMesh(id: string, maxSegments: number): { mesh: Mesh; data: Float32Array } {
  const vertexCount = maxSegments * 2;
  const stride = 6; // pos(3) + normal(3)
  const data = new Float32Array(vertexCount * stride);
  const vertices: VertexBufferData = {
    data,
    vertexCount,
    strideBytes: stride * 4,
    attributes: [
      {
        semantic: 'POSITION',
        location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
        components: 3,
        type: 'float32',
        strideBytes: stride * 4,
        offsetBytes: 0,
      },
      {
        semantic: 'NORMAL',
        location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
        components: 3,
        type: 'float32',
        strideBytes: stride * 4,
        offsetBytes: 12,
      },
    ],
  };
  const mesh = new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      topology: 'lines',
      vertices,
    }),
  ]);
  return { mesh, data };
}
