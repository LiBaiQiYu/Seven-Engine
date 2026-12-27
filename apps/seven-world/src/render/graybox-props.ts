import {
  createBoxGeometry,
  createCylinderGeometry,
  createTorusGeometry,
  mergeMeshes,
  type Mesh,
  type MeshPrimitive,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { MapBlueprint } from '../data/map-blueprint';
import { buildRingMesh } from './graybox-mesh-builder';

/** Architectural dual-faction abyss piers and Hexgate fast-travel portal meshes. */

function appendSculptedPier(
  out: { primitive: MeshPrimitive; matrix: Matrix4 }[],
  x: number,
  topY: number,
  bottomY: number,
  z: number,
  isDire: boolean,
  isBase: boolean,
  prims: {
    radShaft: MeshPrimitive;
    direShaft: MeshPrimitive;
    corbelTop: MeshPrimitive;
    corbelMid: MeshPrimitive;
    collar: MeshPrimitive;
    archRib: MeshPrimitive;
    braceStrut: MeshPrimitive;
  },
): void {
  const height = Math.max(2, topY - bottomY);
  const centerY = (topY + bottomY) * 0.5;
  const baseScale = isBase ? 1.12 : 1.0;

  // Flared stepped upper corbel capital (2 tiers right below slab, zero Z-fighting)
  out.push({
    primitive: prims.corbelTop,
    matrix: new Matrix4().compose({ x, y: topY - 0.55, z }, new Quaternion(), {
      x: baseScale,
      y: 1,
      z: baseScale,
    }),
  });
  out.push({
    primitive: prims.corbelMid,
    matrix: new Matrix4().compose({ x, y: topY - 1.55, z }, new Quaternion(), {
      x: baseScale,
      y: 1,
      z: baseScale,
    }),
  });

  // Main shaft descending deep into chasm mist
  const shaftRot = isDire
    ? new Quaternion().fromAxisAngle(Vector3.UP, Math.PI / 6)
    : new Quaternion().fromAxisAngle(Vector3.UP, Math.PI / 8);
  out.push({
    primitive: isDire ? prims.direShaft : prims.radShaft,
    matrix: new Matrix4().compose({ x, y: centerY, z }, shaftRot, {
      x: baseScale,
      y: height / 68,
      z: baseScale,
    }),
  });

  // Rhythmic protruding stone tie-band collars communicating massive vertical scale
  const collarYs = [-8, -19, -30, -41];
  for (const cy of collarYs) {
    if (cy > topY - 2.6 || cy < bottomY + 4) continue;
    out.push({
      primitive: prims.collar,
      matrix: new Matrix4().compose({ x, y: cy, z }, shaftRot, {
        x: baseScale,
        y: 1,
        z: baseScale,
      }),
    });
  }

  // Vaulted arches / diagonal brace struts tucked under the slab margin
  const inwardZ = z > 0 ? -1 : 1;
  if (isDire) {
    const rot = new Quaternion().fromEuler(inwardZ * 0.62, 0, 0);
    out.push({
      primitive: prims.braceStrut,
      matrix: new Matrix4().compose({ x, y: topY - 2.75, z: z + inwardZ * 1.15 }, rot, {
        x: 1,
        y: 1,
        z: 1,
      }),
    });
  } else {
    const rot = new Quaternion().fromEuler(inwardZ * 0.42, 0, 0);
    out.push({
      primitive: prims.archRib,
      matrix: new Matrix4().compose({ x, y: topY - 2.45, z: z + inwardZ * 0.95 }, rot, {
        x: 1,
        y: 1,
        z: 1,
      }),
    });
  }
}

export function buildAbyssPierMeshes(bp: MapBlueprint, depth = 68): { radiant: Mesh; dire: Mesh } {
  // Tuck pier top capitals cleanly beneath the rounded cliff brow so no square caps poke through grass.
  const bridgeTopY = -1.75;
  const laneTopY = -4.2;
  const baseTopY = -1.8;
  const bottomY = -depth;

  const radShaft = createCylinderGeometry({
    radiusTop: 1.48,
    radiusBottom: 1.88,
    height: 68,
    radialSegments: 8,
  }).primitives[0];
  const direShaft = createCylinderGeometry({
    radiusTop: 1.54,
    radiusBottom: 2.02,
    height: 68,
    radialSegments: 6,
  }).primitives[0];
  const corbelTop = createBoxGeometry({ width: 3.4, height: 1.1, depth: 3.4 }).primitives[0];
  const corbelMid = createBoxGeometry({ width: 2.9, height: 1.0, depth: 2.9 }).primitives[0];
  const collar = createBoxGeometry({ width: 3.25, height: 0.72, depth: 3.25 }).primitives[0];
  const archRib = createBoxGeometry({ width: 1.05, height: 4.2, depth: 0.92 }).primitives[0];
  const braceStrut = createBoxGeometry({ width: 0.95, height: 4.8, depth: 0.86 }).primitives[0];

  if (!radShaft || !direShaft || !corbelTop || !corbelMid || !collar || !archRib || !braceStrut) {
    const fallback = createBoxGeometry({ width: 2.4, height: depth, depth: 2.4 });
    return { radiant: fallback, dire: fallback };
  }
  const prims = { radShaft, direShaft, corbelTop, corbelMid, collar, archRib, braceStrut };

  const bridge = bp.bridges[0];
  const bx = (bridge?.halfLengthX ?? bp.riverHalfLengthX) - 2.5;
  const bz = (bridge?.halfWidthZ ?? 4.5) + 0.9;
  const laneZ = bp.laneHalfWidth + 0.1;
  const bsx = bp.baseStartX + 6.0;
  const bmx = (bp.baseStartX + bp.baseEndX) * 0.5;
  const bex = bp.baseEndX - 5.2;
  const baseZ = bp.baseHalfWidth - 0.6;

  const radParts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];
  const direParts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];

  const deckXs = [-bx, bx, -36, 36, -70, 70];
  for (const x of deckXs) {
    const isBridge = Math.abs(x) === bx;
    const zUse = isBridge ? bz : laneZ;
    const topY = isBridge ? bridgeTopY : laneTopY;
    for (const side of [-1, 1]) {
      const target = x < 0 ? radParts : direParts;
      appendSculptedPier(target, x, topY, bottomY, side * zUse, x >= 0, false, prims);
    }
  }

  const baseXs = [-bsx, -bmx, -bex, bsx, bmx, bex];
  for (const x of baseXs) {
    for (const side of [-1, 1]) {
      const target = x < 0 ? radParts : direParts;
      appendSculptedPier(target, x, baseTopY, bottomY, side * baseZ, x >= 0, true, prims);
    }
  }

  // Under-bridge central vaulted arch ribs curving between bridge piers
  const segCount = 6;
  const spanX = bx * 2;
  const radSpanSeg = createBoxGeometry({
    width: spanX / segCount + 0.35,
    height: 1.05,
    depth: 1.35,
  }).primitives[0];
  if (radSpanSeg) {
    for (const side of [-1, 1]) {
      const az = side * bz;
      for (let i = 0; i < segCount; i++) {
        const u0 = i / segCount;
        const u1 = (i + 1) / segCount;
        const um = (u0 + u1) * 0.5;
        const ax = -bx + spanX * um;
        const y0 = -6.8 + Math.sin(u0 * Math.PI) * 4.8;
        const y1 = -6.8 + Math.sin(u1 * Math.PI) * 4.8;
        const ay = (y0 + y1) * 0.5;
        const pitch = Math.atan2(y1 - y0, spanX / segCount);
        const rot = new Quaternion().fromAxisAngle(Vector3.FORWARD, pitch);
        const dest = ax < 0 ? radParts : direParts;
        dest.push({
          primitive: radSpanSeg,
          matrix: new Matrix4().compose({ x: ax, y: ay, z: az }, rot, { x: 1, y: 1, z: 1 }),
        });
      }
    }
  }

  return {
    radiant: mergeMeshes('sw.abyss.piers.rad', 'AbyssPiersRadiant', radParts),
    dire: mergeMeshes('sw.abyss.piers.dire', 'AbyssPiersDire', direParts),
  };
}

export function buildAbyssPiersMesh(bp: MapBlueprint, depth = 68): Mesh {
  const { radiant, dire } = buildAbyssPierMeshes(bp, depth);
  const rp = radiant.primitives[0];
  const dp = dire.primitives[0];
  if (!rp || !dp) return radiant;
  return mergeMeshes('sw.abyss.piers', 'AbyssPiers', [
    { primitive: rp, matrix: new Matrix4() },
    { primitive: dp, matrix: new Matrix4() },
  ]);
}

export function buildFastTravelGateMeshes(): {
  frame: Mesh;
  portal: Mesh;
  pad: Mesh;
  landing: Mesh;
} {
  const pylon = createBoxGeometry({ width: 0.55, height: 3.8, depth: 0.72 });
  const crossbar = createBoxGeometry({ width: 3.2, height: 0.45, depth: 0.65 });
  const pylonP = pylon.primitives[0];
  const barP = crossbar.primitives[0];
  const frame =
    pylonP && barP
      ? mergeMeshes('sw.gate.frame', 'HexgateFrame', [
          { primitive: pylonP, matrix: new Matrix4().makeTranslation(-1.35, 1.9, 0) },
          { primitive: pylonP, matrix: new Matrix4().makeTranslation(1.35, 1.9, 0) },
          { primitive: barP, matrix: new Matrix4().makeTranslation(0, 3.85, 0) },
        ])
      : pylon;

  const ringP = createTorusGeometry({
    radius: 1.05,
    tubeRadius: 0.14,
    radialSegments: 12,
    tubularSegments: 28,
    id: 'sw.gate.ring',
  });
  const disc = createCylinderGeometry({
    radiusTop: 0.96,
    radiusBottom: 0.96,
    height: 0.08,
    radialSegments: 24,
    id: 'sw.gate.disc',
  });
  const discP = disc.primitives[0];
  const rotX = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  const ringMat = new Matrix4().makeTranslation(0, 1.95, 0);
  const discMat = new Matrix4().compose({ x: 0, y: 1.95, z: 0 }, rotX, { x: 1, y: 1, z: 1 });
  const portal = discP
    ? mergeMeshes('sw.gate.portal', 'HexgatePortal', [
        { primitive: ringP, matrix: ringMat },
        { primitive: discP, matrix: discMat },
      ])
    : disc;

  const pad = buildRingMesh('sw.gate.pad', 2.4, 2.9, 36);
  const landing = buildRingMesh('sw.gate.landing', 1.85, 2.25, 36);
  return { frame, portal, pad, landing };
}

/** Procedural graybox merchant stall for rear base shop courtyards. */
export function buildShopStallMesh(): Mesh {
  const counter = createBoxGeometry({ width: 4.2, height: 1.05, depth: 1.5 });
  const post = createBoxGeometry({ width: 0.28, height: 2.85, depth: 0.28 });
  const roof = createBoxGeometry({ width: 4.8, height: 0.3, depth: 2.4 });
  const cp = counter.primitives[0];
  const pp = post.primitives[0];
  const rp = roof.primitives[0];
  if (!cp || !pp || !rp) return counter;

  return mergeMeshes('sw.shop.stall', 'ShopStall', [
    { primitive: cp, matrix: new Matrix4().makeTranslation(0, 0.525, 0) },
    { primitive: pp, matrix: new Matrix4().makeTranslation(-1.95, 1.425, -0.82) },
    { primitive: pp, matrix: new Matrix4().makeTranslation(1.95, 1.425, -0.82) },
    { primitive: pp, matrix: new Matrix4().makeTranslation(-1.95, 1.425, 0.82) },
    { primitive: pp, matrix: new Matrix4().makeTranslation(1.95, 1.425, 0.82) },
    { primitive: rp, matrix: new Matrix4().makeTranslation(0, 2.95, 0) },
  ]);
}
