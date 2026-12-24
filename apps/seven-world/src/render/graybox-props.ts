import {
  createBoxGeometry,
  createCylinderGeometry,
  createTorusGeometry,
  mergeMeshes,
  type Mesh,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { MapBlueprint } from '../data/map-blueprint';
import { buildRingMesh } from './graybox-mesh-builder';

/** Architectural abyss piers and Hexgate fast-travel portal meshes. */

export function buildAbyssPiersMesh(bp: MapBlueprint, depth = 68): Mesh {
  // Keep pier tops 0.25 m below deck/base slabs so they never Z-fight with walkable ground.
  const deckTopY = -0.25;
  const baseTopY = 2.15;
  const deckHeight = Math.max(1, depth - 0.25);
  const baseHeight = Math.max(1, depth + baseTopY);
  const deckPierBox = createBoxGeometry({ width: 2.4, height: deckHeight, depth: 2.4 });
  const basePierBox = createBoxGeometry({ width: 2.6, height: baseHeight, depth: 2.6 });
  const dp = deckPierBox.primitives[0];
  const bpPrim = basePierBox.primitives[0];
  if (!dp || !bpPrim) return deckPierBox;

  const bridge = bp.bridges[0];
  const bx = (bridge?.halfLengthX ?? bp.riverHalfLengthX) - 2.5;
  const bz = (bridge?.halfWidthZ ?? 4.5) + 0.9;
  const laneZ = bp.laneHalfWidth + 1.1;
  const bsx = bp.baseStartX + 1.5;
  const bmx = (bp.baseStartX + bp.baseEndX) * 0.5;
  const bex = bp.baseEndX - 2.0;
  const baseZ = bp.baseHalfWidth + 1.1;
  const deckCenterY = deckTopY - deckHeight * 0.5;
  const baseCenterY = baseTopY - baseHeight * 0.5;

  const deckSpots: readonly [number, number, number][] = [
    // Central bridge support piers descending from y=-0.25 to y=-depth
    [-bx, deckCenterY, -bz],
    [bx, deckCenterY, -bz],
    [-bx, deckCenterY, bz],
    [bx, deckCenterY, bz],
    // Outer-lane buttresses under T1 (±36) and T2 (±70) flanks
    [-36, deckCenterY, -laneZ],
    [-36, deckCenterY, laneZ],
    [36, deckCenterY, -laneZ],
    [36, deckCenterY, laneZ],
    [-70, deckCenterY, -laneZ],
    [-70, deckCenterY, laneZ],
    [70, deckCenterY, -laneZ],
    [70, deckCenterY, laneZ],
  ];

  const baseSpots: readonly [number, number, number][] = [
    // Base highground fortress buttresses descending from y=+2.15 to y=-depth
    [-bsx, baseCenterY, -baseZ],
    [-bmx, baseCenterY, -baseZ],
    [-bex, baseCenterY, -baseZ],
    [bsx, baseCenterY, -baseZ],
    [bmx, baseCenterY, -baseZ],
    [bex, baseCenterY, -baseZ],
    [-bsx, baseCenterY, baseZ],
    [-bmx, baseCenterY, baseZ],
    [-bex, baseCenterY, baseZ],
    [bsx, baseCenterY, baseZ],
    [bmx, baseCenterY, baseZ],
    [bex, baseCenterY, baseZ],
  ];

  return mergeMeshes('sw.abyss.piers', 'AbyssPiers', [
    ...deckSpots.map(([x, y, z]) => ({
      primitive: dp,
      matrix: new Matrix4().makeTranslation(x, y, z),
    })),
    ...baseSpots.map(([x, y, z]) => ({
      primitive: bpPrim,
      matrix: new Matrix4().makeTranslation(x, y, z),
    })),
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
