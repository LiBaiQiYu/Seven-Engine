import {
  createBoxGeometry,
  createCylinderGeometry,
  mergeMeshes,
  type Mesh,
  type MeshPrimitive,
} from '@ure/geometry';
import { Matrix4, Quaternion } from '@ure/math';
import type { MapBlueprint } from '../../data/map-blueprint';

/**
 * Procedural 3D solid stone arch bridge & retaining wingwall generator (visual-only).
 * Strictly aligned to `map-compiler.ts` & `NavGrid`:
 * - Walkable deck: `|x| <= 10.0`, `|z| <= 5.0`, exact height `y = 0.0`
 * - Blocked parapet/wall corridor: `|x| <= 15.0`, `|z| ∈ (5.0, 6.0)`
 * - Riverbed: `y = -1.40`, waterLevel: `-0.80` (foundations extend to `y = -1.85`)
 */

export interface CenterBridgeMeshes {
  readonly masonry: Mesh;
  readonly trim: Mesh;
}

function reqPrim(mesh: Mesh): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

export function buildCenterBridgeMeshes(bp: MapBlueprint): CenterBridgeMeshes {
  const bridge = bp.bridges[0];
  const halfLen = bridge?.halfLengthX ?? 10.0; // 10.0
  const yBase = bridge?.deckHeight ?? 0.0; // 0.0
  const riverBedY = bp.elevationTiers.find((t) => t.id === 'river')?.height ?? -1.4;
  const footBottomY = riverBedY - 0.45; // -1.85m (deeply embedded into riverbed)
  const wallCenterZ = 5.56;
  const wallThick = 0.72; // covers |z| ∈ [5.20, 5.92]
  const wallTopY = yBase + 0.02;
  const subWallH = wallTopY - footBottomY; // 1.87m
  const subWallMidY = (wallTopY + footBottomY) * 0.5;

  const wingLen = 4.8; // |x| ∈ [10.2, 15.0]
  const wingCenterX = halfLen + 0.2 + wingLen * 0.5; // 12.6

  const masonryParts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];
  const trimParts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];

  // Shared primitives
  const coreWallP = reqPrim(
    createBoxGeometry({ width: halfLen * 2 + 0.4, height: subWallH, depth: wallThick }),
  );
  const parapetWallP = reqPrim(
    createBoxGeometry({ width: halfLen * 2 + 0.4, height: 0.72, depth: 0.62 }),
  );
  const copingRailP = reqPrim(
    createBoxGeometry({ width: halfLen * 2 + 0.56, height: 0.14, depth: 0.76 }),
  );
  const kerbP = reqPrim(createBoxGeometry({ width: halfLen * 2 + 0.8, height: 0.1, depth: 0.24 }));
  const thresholdP = reqPrim(createBoxGeometry({ width: 0.65, height: 0.04, depth: 10.4 }));
  const spandrelP = reqPrim(createBoxGeometry({ width: 2.0, height: 1.0, depth: 0.26 }));
  const archKeystoneP = reqPrim(createBoxGeometry({ width: 0.62, height: 0.34, depth: 0.36 }));
  const archVoussoirP = reqPrim(createBoxGeometry({ width: 0.56, height: 0.26, depth: 0.32 }));
  const pierShaftP = reqPrim(
    createBoxGeometry({ width: 1.18, height: subWallH + 0.06, depth: 0.72 }),
  );
  const pierProwP = reqPrim(
    createCylinderGeometry({
      radiusTop: 0.54,
      radiusBottom: 0.66,
      height: subWallH + 0.04,
      radialSegments: 4,
    }),
  );
  const pierPlinthP = reqPrim(createBoxGeometry({ width: 1.38, height: 0.74, depth: 0.96 }));
  const midPostP = reqPrim(createBoxGeometry({ width: 0.86, height: 1.02, depth: 0.84 }));
  const midCapP = reqPrim(createBoxGeometry({ width: 1.02, height: 0.15, depth: 0.98 }));
  const wingBaseP = reqPrim(
    createBoxGeometry({ width: wingLen, height: subWallH, depth: wallThick }),
  );
  const wingStep1P = reqPrim(createBoxGeometry({ width: 2.4, height: 0.58, depth: 0.62 }));
  const wingStep1CapP = reqPrim(createBoxGeometry({ width: 2.48, height: 0.11, depth: 0.72 }));
  const wingStep2P = reqPrim(createBoxGeometry({ width: 2.1, height: 0.34, depth: 0.6 }));
  const wingStep2CapP = reqPrim(createBoxGeometry({ width: 2.18, height: 0.1, depth: 0.7 }));
  const newelP = reqPrim(createBoxGeometry({ width: 1.05, height: subWallH + 0.92, depth: 1.05 }));
  const newelCapP = reqPrim(createBoxGeometry({ width: 1.2, height: 0.14, depth: 1.2 }));
  const waterBeltP = reqPrim(
    createBoxGeometry({ width: halfLen * 2 + wingLen * 2 + 0.4, height: 0.16, depth: 0.22 }),
  );

  const prowRot = new Quaternion().fromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI * 0.25);
  const unitScale = { x: 1, y: 1, z: 1 };

  // Flush bridgehead stone threshold bands at x = ±10.2 (top y = +0.015m, zero Z-fighting)
  for (const xSign of [-1, 1] as const) {
    trimParts.push({
      primitive: thresholdP,
      matrix: new Matrix4().makeTranslation(xSign * (halfLen + 0.2), yBase - 0.005, 0),
    });
  }

  for (const zSign of [-1, 1] as const) {
    const zc = zSign * wallCenterZ;
    const outerFaceZ = zSign * 5.96;

    // 1. Solid backing bridge wall (y: -1.85 .. +0.02) sealing z=5->6 drop
    masonryParts.push({
      primitive: coreWallP,
      matrix: new Matrix4().makeTranslation(0, subWallMidY, zc),
    });

    // 2. Damp stone waterline belt along outer bridge & wingwall face
    trimParts.push({
      primitive: waterBeltP,
      matrix: new Matrix4().makeTranslation(0, bp.waterLevel + 0.06, outerFaceZ + zSign * 0.04),
    });

    // 3. Carved deck kerb framing walkable lane edge (|z| = 5.14, inner face 5.02 outside 5.0 NavGrid)
    trimParts.push({
      primitive: kerbP,
      matrix: new Matrix4().makeTranslation(0, yBase, zSign * 5.14),
    });

    // 4. Bridge parapet wall & overhanging coping rail (|z| ∈ [5.25, 5.87])
    masonryParts.push({
      primitive: parapetWallP,
      matrix: new Matrix4().makeTranslation(0, yBase + 0.36, zc),
    });
    trimParts.push({
      primitive: copingRailP,
      matrix: new Matrix4().makeTranslation(0, yBase + 0.79, zc),
    });

    // 5. Three-bay river-facing stone arches & spandrels spanning [-10.2, +10.2]
    const bayCenters: readonly number[] = [-6.8, 0.0, 6.8];
    const baySpan = 5.6;
    for (const bx of bayCenters) {
      // Upper spandrel masonry lintel between arch crown & bridge deck lip
      masonryParts.push({
        primitive: spandrelP,
        matrix: new Matrix4().compose({ x: bx, y: yBase - 0.14, z: outerFaceZ }, new Quaternion(), {
          x: baySpan / 2.0,
          y: 0.34,
          z: 1.0,
        }),
      });
      // Curved voussoir arch ring blocks descending below waterLevel (-0.80m)
      const segs = 7;
      for (let i = 0; i < segs; i++) {
        const u = i / (segs - 1); // 0..1
        const ang = (u - 0.5) * Math.PI * 0.86;
        const ax = bx + Math.sin(ang) * (baySpan * 0.52);
        const ay = bp.waterLevel - 0.32 + Math.cos(ang) * 0.66;
        const rot = new Quaternion().fromAxisAngle({ x: 0, y: 0, z: 1 }, -ang);
        const isKey = i === 3;
        trimParts.push({
          primitive: isKey ? archKeystoneP : archVoussoirP,
          matrix: new Matrix4().compose(
            { x: ax, y: ay, z: outerFaceZ + zSign * 0.06 },
            rot,
            unitScale,
          ),
        });
      }
    }

    // 6. Four angular cutwater piers & vertically aligned mid-span parapet pilasters
    const pierXs: readonly number[] = [-10.2, -3.4, 3.4, 10.2];
    for (const px of pierXs) {
      masonryParts.push({
        primitive: pierShaftP,
        matrix: new Matrix4().makeTranslation(px, subWallMidY + 0.03, zSign * 5.95),
      });
      // Pointed cutwater prow facing river current
      trimParts.push({
        primitive: pierProwP,
        matrix: new Matrix4().compose({ x: px, y: subWallMidY + 0.02, z: zSign * 6.22 }, prowRot, {
          x: 0.92,
          y: 1.0,
          z: 0.72,
        }),
      });
      // Submerged dark damp stone plinth footing
      trimParts.push({
        primitive: pierPlinthP,
        matrix: new Matrix4().makeTranslation(px, riverBedY + 0.25, zSign * 6.08),
      });
      // Mid-span pilasters rising above parapet deck (junction piers ±10.2 hold RoadBorderSystem braziers)
      if (Math.abs(px) < 5.0) {
        masonryParts.push({
          primitive: midPostP,
          matrix: new Matrix4().makeTranslation(px, yBase + 0.51, zc),
        });
        trimParts.push({
          primitive: midCapP,
          matrix: new Matrix4().makeTranslation(px, yBase + 1.09, zc),
        });
      }
    }

    // 7. Stepped bridgehead retaining wingwalls (|x| ∈ [10.2, 15.0]) + grounded terminal newel piers
    for (const xSign of [-1, 1] as const) {
      const wx = xSign * wingCenterX;
      // Solid foundation wall sealing lane-to-ramp height drop
      masonryParts.push({
        primitive: wingBaseP,
        matrix: new Matrix4().makeTranslation(wx, subWallMidY, zc),
      });
      // Step 1 upper parapet adjacent to bridgehead pilaster (supports faction banner base!)
      masonryParts.push({
        primitive: wingStep1P,
        matrix: new Matrix4().makeTranslation(xSign * 11.4, yBase + 0.29, zc),
      });
      trimParts.push({
        primitive: wingStep1CapP,
        matrix: new Matrix4().makeTranslation(xSign * 11.4, yBase + 0.635, zc),
      });
      // Step 2 lower descending parapet toward smooth ramp apron
      masonryParts.push({
        primitive: wingStep2P,
        matrix: new Matrix4().makeTranslation(xSign * 13.55, yBase + 0.17, zc),
      });
      trimParts.push({
        primitive: wingStep2CapP,
        matrix: new Matrix4().makeTranslation(xSign * 13.55, yBase + 0.39, zc),
      });
      // Terminal stone newel pier capping wingwall cleanly at |x| = 14.8
      masonryParts.push({
        primitive: newelP,
        matrix: new Matrix4().makeTranslation(xSign * 14.8, (footBottomY + yBase + 0.92) * 0.5, zc),
      });
      trimParts.push({
        primitive: newelCapP,
        matrix: new Matrix4().makeTranslation(xSign * 14.8, yBase + 0.99, zc),
      });
    }
  }

  return {
    masonry: mergeMeshes('sw.bridge.masonry', 'CenterBridgeMasonry', masonryParts),
    trim: mergeMeshes('sw.bridge.trim', 'CenterBridgeTrim', trimParts),
  };
}
