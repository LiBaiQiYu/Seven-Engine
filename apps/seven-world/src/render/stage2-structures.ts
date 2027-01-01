import {
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  createTorusGeometry,
  mergeMeshes,
  type Mesh,
  type MeshPrimitive,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  createProceduralEmissiveTexture,
  createStylizedMaterialParams,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
} from '@ure/renderer-core';
import type { StructureKind } from '../data/map-blueprint';
import type { M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildStaticTerrainRingMesh } from './terrain-overlay';
import type { IndicatorTextureAtlas } from './indicator-textures';
import type { Stage1PbrTextureCache, UploadedPbrTextureSet } from './stage1-pbr-cache';

function createSoftAoCollarTexture(
  renderer: ForwardRenderer,
  id: string,
  size = 64,
): TextureHandle {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      // Soft dark contact ring peaking under the outer masonry skirt and fading smoothly outward.
      const alpha = r >= 1 ? 0 : Math.pow(1 - r * r, 2.2) * (r < 0.42 ? 0.55 : 0.78);
      const o = (y * size + x) * 4;
      data[o] = 10;
      data[o + 1] = 14;
      data[o + 2] = 18;
      data[o + 3] = Math.round(Math.max(0, Math.min(255, alpha * 255)));
    }
  }
  return renderer.uploadTexture({
    id,
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear',
    magFilter: 'linear',
    generateMipmaps: false,
    data,
  });
}

function colorLin(hex: number, a = 1, lift = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.r *= lift;
  c.g *= lift;
  c.b *= lift;
  c.a = a;
  return c;
}

function reqPrim(mesh: Mesh): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

export interface StructureCoreAnchor {
  readonly id: string;
  readonly team: 'blue' | 'red';
  readonly kind: StructureKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface StructureEntry {
  readonly id: string;
  readonly team: 'blue' | 'red';
  readonly kind: StructureKind;
  readonly baseX: number;
  readonly baseY: number;
  readonly baseZ: number;
  readonly coreY: number;
  readonly coreRadius: number;
  readonly bodyMesh: MeshHandle;
  readonly trimMesh: MeshHandle;
  readonly coreMesh: MeshHandle;
  readonly ringMesh: MeshHandle | null;
  readonly rubbleMesh: MeshHandle;
  readonly model: Matrix4;
  readonly rubbleModel: Matrix4;
  readonly rangeMesh: MeshHandle | null;
  readonly rangeModel: Matrix4 | null;
  readonly ringBaseMesh: MeshHandle;
  readonly ringBaseModel: Matrix4;
  readonly aoCollarModel: Matrix4;
  readonly coreModel: Matrix4;
  readonly orbitModel: Matrix4;
}

interface FountainEntry {
  readonly team: 'blue' | 'red';
  readonly ringMesh: MeshHandle;
  readonly model: Matrix4;
  readonly aoCollarModel: Matrix4;
  readonly spireModel: Matrix4;
  readonly coreModel: Matrix4;
  readonly ringMat: Material;
  readonly baseX: number;
  readonly baseY: number;
  readonly baseZ: number;
}

interface ShopEntry {
  readonly team: 'blue' | 'red';
  readonly ringMesh: MeshHandle;
  readonly stallModel: Matrix4;
  readonly roofModel: Matrix4;
  readonly lanternL: Matrix4;
  readonly lanternR: Matrix4;
  readonly ringModel: Matrix4;
}

function buildRadiantTowerMeshes(
  id: string,
  radius: number,
  height: number,
): { body: Mesh; trim: Mesh; core: Mesh; ring: Mesh; coreY: number } {
  const r = radius;
  const h = height;
  const body = mergeMeshes(`${id}.body`, `${id}.body`, [
    // Subtle ground seat apron keeps octagonal bases firmly planted on uneven flagstones.
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 1.12,
          radiusBottom: r * 1.24,
          height: 0.28,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, -0.02, 0),
    },
    // Stepped octagonal marble plinth
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 1.02,
          radiusBottom: r * 1.14,
          height: 0.55,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.275, 0),
    },
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.86,
          radiusBottom: r * 0.96,
          height: 0.5,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.8, 0),
    },
    // Fluted sanctuary column shaft
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.46,
          radiusBottom: r * 0.64,
          height: h * 0.72,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.9 + h * 0.36, 0),
    },
    // Flared temple crown bowl
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.78,
          radiusBottom: r * 0.42,
          height: h * 0.16,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.9 + h * 0.78, 0),
    },
    // 4 chamfered vertical buttress ribs
    ...[0, 1, 2, 3].map((k) => {
      const ang = (k * Math.PI) / 2 + Math.PI / 4;
      const dist = r * 0.62;
      return {
        primitive: reqPrim(
          createBoxGeometry({ width: r * 0.24, height: h * 0.62, depth: r * 0.36 }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * dist, 1.0 + h * 0.31, Math.sin(ang) * dist),
          new Quaternion().fromAxisAngle(Vector3.UP, -ang + Math.PI / 2),
          new Vector3(1, 1, 1),
        ),
      };
    }),
  ]);

  const trim = mergeMeshes(`${id}.trim`, `${id}.trim`, [
    // Bronze sun-trim collar rings
    {
      primitive: createTorusGeometry({
        radius: r * 0.8,
        tubeRadius: 0.1,
        radialSegments: 8,
        tubularSegments: 20,
      }),
      matrix: new Matrix4().makeTranslation(0, 0.9 + h * 0.86, 0),
    },
    {
      primitive: createTorusGeometry({
        radius: r * 0.62,
        tubeRadius: 0.09,
        radialSegments: 8,
        tubularSegments: 18,
      }),
      matrix: new Matrix4().makeTranslation(0, 1.1, 0),
    },
    // 4 golden finial prongs framing the floating crystal
    ...[0, 1, 2, 3].map((k) => {
      const ang = (k * Math.PI) / 2;
      return {
        primitive: reqPrim(
          createConeGeometry({ radius: r * 0.12, height: h * 0.2, radialSegments: 5 }),
        ),
        matrix: new Matrix4().makeTranslation(
          Math.cos(ang) * r * 0.66,
          0.9 + h * 0.94,
          Math.sin(ang) * r * 0.66,
        ),
      };
    }),
  ]);

  const core = mergeMeshes(`${id}.core`, `${id}.core`, [
    // Sharp multi-faceted elongated diamond prism with equatorial crystal facets
    {
      primitive: reqPrim(createConeGeometry({ radius: r * 0.34, height: 0.96, radialSegments: 6 })),
      matrix: new Matrix4().makeTranslation(0, 0.48, 0),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: r * 0.34, height: 0.78, radialSegments: 6 })),
      matrix: new Matrix4().compose(
        new Vector3(0, -0.39, 0),
        new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI),
        new Vector3(1, 1, 1),
      ),
    },
    ...[0, 1, 2].map((k) => {
      const ang = (k * Math.PI * 2) / 3;
      return {
        primitive: reqPrim(
          createConeGeometry({ radius: r * 0.14, height: 0.56, radialSegments: 4 }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * r * 0.24, 0.04, Math.sin(ang) * r * 0.24),
          new Quaternion().fromEuler(0.18, ang, -0.2),
          new Vector3(0.85, 1.0, 0.85),
        ),
      };
    }),
  ]);

  const ring = mergeMeshes(`${id}.ring`, `${id}.ring`, [
    // Interlocking dual-ring gilded bronze astrolabe catching canyon HDR speculars
    {
      primitive: createTorusGeometry({
        radius: r * 0.54,
        tubeRadius: 0.068,
        radialSegments: 8,
        tubularSegments: 24,
      }),
      matrix: new Matrix4(),
    },
    {
      primitive: createTorusGeometry({
        radius: r * 0.44,
        tubeRadius: 0.052,
        radialSegments: 6,
        tubularSegments: 20,
      }),
      matrix: new Matrix4().compose(
        new Vector3(0, 0, 0),
        new Quaternion().fromEuler(Math.PI * 0.42, 0.35, 0),
        new Vector3(1, 1, 1),
      ),
    },
  ]);
  return { body, trim, core, ring, coreY: 0.9 + h * 0.98 + 0.38 };
}

function buildDireTowerMeshes(
  id: string,
  radius: number,
  height: number,
): { body: Mesh; trim: Mesh; core: Mesh; ring: Mesh; coreY: number } {
  const r = radius;
  const h = height;
  const body = mergeMeshes(`${id}.body`, `${id}.body`, [
    // Subtle ground seat apron keeps dark basalt bases planted solidly on uneven stone.
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 1.12,
          radiusBottom: r * 1.24,
          height: 0.28,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, -0.02, 0),
    },
    // Jagged dark basalt base
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.95,
          radiusBottom: r * 1.18,
          height: 0.72,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.36, 0),
    },
    // Tapered obsidian monolith shaft
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.42,
          radiusBottom: r * 0.74,
          height: h * 0.78,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.65 + h * 0.39, 0),
    },
    // 4 upward jagged basalt horn claws framing the molten core
    ...[0, 1, 2, 3].map((k) => {
      const ang = (k * Math.PI) / 2 + 0.3;
      const q = new Quaternion().fromAxisAngle(
        new Vector3(-Math.sin(ang), 0, Math.cos(ang)),
        -0.28,
      );
      return {
        primitive: reqPrim(
          createConeGeometry({ radius: r * 0.2, height: h * 0.32, radialSegments: 5 }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * r * 0.56, 0.68 + h * 0.86, Math.sin(ang) * r * 0.56),
          q,
          new Vector3(1, 1, 1),
        ),
      };
    }),
  ]);

  const trim = mergeMeshes(`${id}.trim`, `${id}.trim`, [
    {
      primitive: createTorusGeometry({
        radius: r * 0.72,
        tubeRadius: 0.11,
        radialSegments: 6,
        tubularSegments: 14,
      }),
      matrix: new Matrix4().makeTranslation(0, 0.72 + h * 0.74, 0),
    },
    ...[0, 1, 2].map((k) => {
      const ang = (k * Math.PI * 2) / 3;
      return {
        primitive: reqPrim(
          createBoxGeometry({ width: r * 0.18, height: h * 0.56, depth: r * 0.42 }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * r * 0.56, 0.7 + h * 0.28, Math.sin(ang) * r * 0.56),
          new Quaternion().fromAxisAngle(Vector3.UP, -ang + Math.PI / 2),
          new Vector3(1, 1, 1),
        ),
      };
    }),
  ]);

  const core = mergeMeshes(`${id}.core`, `${id}.core`, [
    // Sharp faceted inner molten crystal spire (replaces smooth egg sphere)
    {
      primitive: reqPrim(createConeGeometry({ radius: r * 0.28, height: 0.88, radialSegments: 6 })),
      matrix: new Matrix4().makeTranslation(0, 0.38, 0),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: r * 0.28, height: 0.68, radialSegments: 6 })),
      matrix: new Matrix4().compose(
        new Vector3(0, -0.32, 0),
        new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI),
        new Vector3(1, 1, 1),
      ),
    },
    // Tilted inner magma shards breaking silhouette symmetry
    {
      primitive: reqPrim(createConeGeometry({ radius: r * 0.14, height: 0.64, radialSegments: 5 })),
      matrix: new Matrix4().compose(
        new Vector3(r * 0.14, 0.08, 0),
        new Quaternion().fromEuler(0.18, 0.4, -0.34),
        new Vector3(1, 1, 1),
      ),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: r * 0.13, height: 0.58, radialSegments: 5 })),
      matrix: new Matrix4().compose(
        new Vector3(-r * 0.12, -0.02, r * 0.09),
        new Quaternion().fromEuler(-0.24, 1.2, 0.3),
        new Vector3(1, 1, 1),
      ),
    },
  ]);

  const ring = mergeMeshes(`${id}.ring`, `${id}.ring`, [
    // Cracked obsidian rib cage: equatorial iron collar + 4 arching claw ribs framing molten core
    {
      primitive: createTorusGeometry({
        radius: r * 0.54,
        tubeRadius: 0.085,
        radialSegments: 6,
        tubularSegments: 16,
      }),
      matrix: new Matrix4(),
    },
    ...[0, 1, 2, 3].map((k) => {
      const ang = (k * Math.PI) / 2 + Math.PI / 4;
      const dist = r * 0.48;
      return {
        primitive: reqPrim(createBoxGeometry({ width: r * 0.13, height: 0.96, depth: r * 0.16 })),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * dist, 0.02, Math.sin(ang) * dist),
          new Quaternion().fromEuler(0, -ang, 0.24),
          new Vector3(1, 1, 1),
        ),
      };
    }),
    ...[0, 1, 2, 3].map((k) => {
      const ang = (k * Math.PI) / 2;
      return {
        primitive: reqPrim(
          createConeGeometry({ radius: r * 0.09, height: 0.34, radialSegments: 4 }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * r * 0.58, 0.1, Math.sin(ang) * r * 0.58),
          new Quaternion().fromEuler(0, -ang, -1.1),
          new Vector3(1, 1, 1),
        ),
      };
    }),
  ]);
  return { body, trim, core, ring, coreY: 0.75 + h * 0.94 + 0.32 };
}

function buildInhibitorMeshes(
  id: string,
  team: 'blue' | 'red',
  radius: number,
  height: number,
): { body: Mesh; trim: Mesh; core: Mesh; ring: Mesh; coreY: number } {
  const r = radius;
  const isRad = team === 'blue';
  const sides = isRad ? 6 : 5;
  const body = mergeMeshes(`${id}.body`, `${id}.body`, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.92,
          radiusBottom: r * 1.12,
          height: 0.72,
          radialSegments: sides,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.36, 0),
    },
    ...[0, 1, 2, 3].map((k) => {
      const ang = (k * Math.PI) / 2 + (isRad ? 0 : 0.38);
      const q = new Quaternion().fromAxisAngle(
        new Vector3(-Math.sin(ang), 0, Math.cos(ang)),
        isRad ? 0.22 : -0.24,
      );
      return {
        primitive: reqPrim(
          createConeGeometry({ radius: r * 0.22, height: height * 0.62, radialSegments: sides }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * r * 0.72, height * 0.34, Math.sin(ang) * r * 0.72),
          q,
          new Vector3(1, 1, 1),
        ),
      };
    }),
  ]);
  const trim = mergeMeshes(`${id}.trim`, `${id}.trim`, [
    {
      primitive: createTorusGeometry({
        radius: r * 0.88,
        tubeRadius: 0.12,
        radialSegments: 8,
        tubularSegments: isRad ? 22 : 14,
      }),
      matrix: new Matrix4().makeTranslation(0, 0.74, 0),
    },
  ]);
  const core = mergeMeshes(`${id}.core`, `${id}.core`, [
    {
      primitive: reqPrim(
        createConeGeometry({ radius: r * 0.44, height: height * 0.48, radialSegments: 6 }),
      ),
      matrix: new Matrix4().makeTranslation(0, height * 0.24, 0),
    },
    {
      primitive: reqPrim(
        createConeGeometry({ radius: r * 0.44, height: height * 0.42, radialSegments: 6 }),
      ),
      matrix: new Matrix4().compose(
        new Vector3(0, -height * 0.21, 0),
        new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI),
        new Vector3(1, 1, 1),
      ),
    },
  ]);
  const ring = mergeMeshes(`${id}.ring`, `${id}.ring`, [
    {
      primitive: createTorusGeometry({
        radius: r * 0.72,
        tubeRadius: 0.085,
        radialSegments: 8,
        tubularSegments: 24,
      }),
      matrix: new Matrix4(),
    },
  ]);
  return { body, trim, core, ring, coreY: height * 0.68 };
}

function buildAncientMeshes(
  id: string,
  team: 'blue' | 'red',
  radius: number,
  height: number,
): { body: Mesh; trim: Mesh; core: Mesh; ring: Mesh; coreY: number } {
  const r = radius;
  const isRad = team === 'blue';
  const sides = isRad ? 12 : 6;
  const body = mergeMeshes(`${id}.body`, `${id}.body`, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 1.12,
          radiusBottom: r * 1.24,
          height: 0.55,
          radialSegments: sides,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.275, 0),
    },
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.88,
          radiusBottom: r * 1.02,
          height: 0.65,
          radialSegments: sides,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.88, 0),
    },
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: r * 0.62,
          radiusBottom: r * 0.78,
          height: 0.6,
          radialSegments: sides,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 1.5, 0),
    },
    // 6 surrounding temple arch pylons / jagged obsidian spire ribs
    ...[0, 1, 2, 3, 4, 5].map((k) => {
      const ang = (k * Math.PI) / 3;
      const q = new Quaternion().fromAxisAngle(
        new Vector3(-Math.sin(ang), 0, Math.cos(ang)),
        isRad ? 0.34 : -0.26,
      );
      return {
        primitive: reqPrim(
          createConeGeometry({
            radius: r * 0.16,
            height: height * 0.76,
            radialSegments: sides === 12 ? 6 : 5,
          }),
        ),
        matrix: new Matrix4().compose(
          new Vector3(Math.cos(ang) * r * 0.82, 1.15 + height * 0.32, Math.sin(ang) * r * 0.82),
          q,
          new Vector3(1, 1, 1),
        ),
      };
    }),
  ]);
  const trim = mergeMeshes(`${id}.trim`, `${id}.trim`, [
    {
      primitive: createTorusGeometry({
        radius: r * 0.96,
        tubeRadius: 0.14,
        radialSegments: 8,
        tubularSegments: 28,
      }),
      matrix: new Matrix4().makeTranslation(0, 1.24, 0),
    },
    {
      primitive: createTorusGeometry({
        radius: r * 0.68,
        tubeRadius: 0.11,
        radialSegments: 8,
        tubularSegments: 24,
      }),
      matrix: new Matrix4().makeTranslation(0, 1.84, 0),
    },
  ]);
  const core = mergeMeshes(`${id}.core`, `${id}.core`, [
    {
      primitive: reqPrim(
        createSphereGeometry({ radius: r * 0.44, widthSegments: 14, heightSegments: 10 }),
      ),
      matrix: new Matrix4().makeScale(0.95, 1.25, 0.95),
    },
  ]);
  const ring = mergeMeshes(`${id}.ring`, `${id}.ring`, [
    {
      primitive: createTorusGeometry({
        radius: r * 0.74,
        tubeRadius: 0.11,
        radialSegments: 8,
        tubularSegments: 28,
      }),
      matrix: new Matrix4(),
    },
  ]);
  return { body, trim, core, ring, coreY: height * 0.76 };
}

function buildRubbleMesh(id: string, radius: number): Mesh {
  // Low-profile shattered stone foundation (strictly <= 0.035m high) matching walkable navGrid
  // so contact shadows (0.04m), unit rings (0.08m), move pings (0.12-0.14m), indicators & paths never clip.
  return mergeMeshes(`${id}.rubble`, `${id}.rubble`, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: radius * 0.86,
          radiusBottom: radius * 1.02,
          height: 0.024,
          radialSegments: 8,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.012, 0),
    },
    {
      primitive: reqPrim(
        createBoxGeometry({ width: radius * 0.56, height: 0.032, depth: radius * 0.38 }),
      ),
      matrix: new Matrix4().compose(
        new Vector3(radius * 0.62, 0.016, radius * 0.32),
        new Quaternion().fromAxisAngle(Vector3.UP, 0.68),
        new Vector3(1, 1, 1),
      ),
    },
    {
      primitive: reqPrim(
        createBoxGeometry({ width: radius * 0.48, height: 0.03, depth: radius * 0.34 }),
      ),
      matrix: new Matrix4().compose(
        new Vector3(-radius * 0.58, 0.015, -radius * 0.36),
        new Quaternion().fromAxisAngle(Vector3.UP, -0.56),
        new Vector3(1, 1, 1),
      ),
    },
    {
      primitive: reqPrim(
        createBoxGeometry({ width: radius * 0.42, height: 0.034, depth: radius * 0.28 }),
      ),
      matrix: new Matrix4().compose(
        new Vector3(-radius * 0.46, 0.017, radius * 0.62),
        new Quaternion().fromAxisAngle(Vector3.UP, 1.15),
        new Vector3(1, 1, 1),
      ),
    },
    {
      primitive: reqPrim(
        createBoxGeometry({ width: radius * 0.4, height: 0.028, depth: radius * 0.3 }),
      ),
      matrix: new Matrix4().compose(
        new Vector3(radius * 0.48, 0.014, -radius * 0.6),
        new Quaternion().fromAxisAngle(Vector3.UP, -1.08),
        new Vector3(1, 1, 1),
      ),
    },
    {
      primitive: reqPrim(
        createBoxGeometry({ width: radius * 0.32, height: 0.03, depth: radius * 0.26 }),
      ),
      matrix: new Matrix4().compose(
        new Vector3(radius * 0.84, 0.015, -radius * 0.08),
        new Quaternion().fromAxisAngle(Vector3.UP, 0.32),
        new Vector3(1, 1, 1),
      ),
    },
  ]);
}

function buildFountainShrineMesh(id: string, team: 'blue' | 'red'): { base: Mesh; spire: Mesh } {
  const isRad = team === 'blue';
  const base = mergeMeshes(`${id}.base`, `${id}.base`, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: 2.3,
          radiusBottom: 2.7,
          height: 0.6,
          radialSegments: isRad ? 8 : 6,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.3, 0),
    },
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: 1.5,
          radiusBottom: 2.0,
          height: 0.7,
          radialSegments: isRad ? 8 : 6,
        }),
      ),
      matrix: new Matrix4().makeTranslation(0, 0.9, 0),
    },
  ]);
  const spire = mergeMeshes(`${id}.spire`, `${id}.spire`, [
    {
      primitive: reqPrim(
        createConeGeometry({ radius: 0.85, height: 4.8, radialSegments: isRad ? 8 : 5 }),
      ),
      matrix: new Matrix4().makeTranslation(0, 3.2, 0),
    },
    {
      primitive: createTorusGeometry({
        radius: 1.25,
        tubeRadius: 0.12,
        radialSegments: 8,
        tubularSegments: 24,
      }),
      matrix: new Matrix4().makeTranslation(0, 2.3, 0),
    },
  ]);
  return { base, spire };
}

/**
 * Stage 2 architectural dual-faction structures, glowing rotating cores, ancient monuments,
 * fountain shrines & merchant pavilions (replaces Stage 0 graybox cylinders/cones).
 */
export class Stage2StructuresLayer {
  private readonly entries: StructureEntry[] = [];
  private readonly coreAnchors: StructureCoreAnchor[] = [];
  private readonly fountains: FountainEntry[] = [];
  private readonly shops: ShopEntry[] = [];

  private readonly radStoneMat: Material;
  private readonly radTrimMat: Material;
  private readonly radCoreMat: Material;
  private readonly radCoreAggroMat: Material;
  private readonly radCoreLockedMat: Material;
  private readonly direStoneMat: Material;
  private readonly direTrimMat: Material;
  private readonly direCoreMat: Material;
  private readonly direCoreAggroMat: Material;
  private readonly direCoreLockedMat: Material;
  private readonly rubbleRadMat: Material;
  private readonly rubbleDireMat: Material;
  private readonly blueRangeMat: Material;
  private readonly redRangeMat: Material;
  private readonly vulnRingMat: Material;
  private readonly vulnHoverMat: Material;
  private readonly shopWoodMat: Material;
  private readonly shopRoofBlueMat: Material;
  private readonly shopRoofRedMat: Material;
  private readonly lanternMat: Material;
  private readonly shopRingMat: Material;

  private readonly fountainRadBaseMesh: MeshHandle;
  private readonly fountainRadSpireMesh: MeshHandle;
  private readonly fountainDireBaseMesh: MeshHandle;
  private readonly fountainDireSpireMesh: MeshHandle;
  private readonly fountainCoreMesh: MeshHandle;
  private readonly shopStallMesh: MeshHandle;
  private readonly shopRoofMesh: MeshHandle;
  private readonly shopLanternMesh: MeshHandle;
  private readonly aoCollarMesh: MeshHandle;
  private readonly aoCollarMat: Material;

  private readonly scratchQuat = new Quaternion();
  private readonly scratchQuatB = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly hitFlashTimers = new Map<string, number>();
  private lastEventTick = -1;
  private readonly hitFlashMat: Material;
  private readonly lockedHoverMat: Material;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    pbrCache: Stage1PbrTextureCache,
    indicators: IndicatorTextureAtlas,
    bastionTex?: UploadedPbrTextureSet,
  ) {
    const lime = pbrCache.getOrUpload('sw.s2.lime', 'carved-sanctuary-limestone', 256);
    const basalt = pbrCache.getOrUpload('sw.s2.basalt', 'fractured-basalt-paver', 256);
    const magma = pbrCache.getOrUpload('sw.s2.magma', 'molten-fissure-basalt', 256);
    const wood = pbrCache.getOrUpload('sw.s2.wood', 'weathered-wood', 256);
    const magmaEmissive = renderer.uploadTexture(
      createProceduralEmissiveTexture('sw.s2.magma', 'molten-fissure-basalt', 256),
    );
    const stoneSet = bastionTex ?? lime;
    this.aoCollarMesh = renderer.uploadMesh(
      createPlaneGeometry({ width: 1, depth: 1, id: 'sw.s2.aoCollar' }),
    );
    this.aoCollarMat = new Material({
      id: 'sw.s2.mat.aoCollar',
      shadingModel: 'unlit',
      baseColor: { r: 1, g: 1, b: 1, a: 0.72 },
      baseColorTexture: createSoftAoCollarTexture(renderer, 'sw.s2.aoCollarTex', 64),
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });

    // Warm carved sanctuary ashlar without high-contrast horizontal banding stripes.
    this.radStoneMat = new Material({
      id: 'sw.s2.mat.radStone',
      shadingModel: 'pbr',
      baseColor: colorLin(0xd6cfc2),
      baseColorTexture: stoneSet.albedo,
      normalTexture: stoneSet.normal,
      normalScale: 1.05,
      metallicRoughnessTexture: stoneSet.mr,
      uvScale: bastionTex ? [1.6, 1.8] : [2.0, 2.0],
      roughness: 0.82,
      metallic: 0.04,
      castShadow: true,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        rimColor: { r: 0.68, g: 0.76, b: 0.88, a: 1 },
        rimIntensity: 0.14,
        rimPower: 3.4,
        rimSkyBias: 0.72,
      }),
    });
    // Antique gilded bronze reflecting the outdoor canyon HDR IBL cleanly.
    this.radTrimMat = new Material({
      id: 'sw.s2.mat.radTrim',
      shadingModel: 'pbr',
      baseColor: colorLin(0xd4ad6a),
      roughness: 0.34,
      metallic: 0.76,
      castShadow: true,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        rimColor: { r: 0.96, g: 0.84, b: 0.56, a: 1 },
        rimIntensity: 0.22,
        rimPower: 2.8,
        rimSkyBias: 0.65,
      }),
    });
    this.radCoreMat = new Material({
      id: 'sw.s2.mat.radCore',
      shadingModel: 'pbr',
      baseColor: colorLin(0x4ee6ff),
      emissiveColor: { r: 0.28, g: 1.15, b: 1.65, a: 1 },
      roughness: 0.18,
      metallic: 0.1,
      castShadow: false,
      receiveShadow: false,
    });
    this.radCoreAggroMat = new Material({
      id: 'sw.s2.mat.radCoreAggro',
      shadingModel: 'pbr',
      baseColor: colorLin(0x7be8ff),
      emissiveColor: { r: 0.52, g: 1.45, b: 1.95, a: 1 },
      roughness: 0.14,
      metallic: 0.1,
      castShadow: false,
      receiveShadow: false,
    });
    this.radCoreLockedMat = new Material({
      id: 'sw.s2.mat.radCoreLock',
      shadingModel: 'pbr',
      baseColor: colorLin(0x4a6678),
      emissiveColor: { r: 0.06, g: 0.16, b: 0.24, a: 1 },
      roughness: 0.55,
      metallic: 0.2,
      castShadow: false,
      receiveShadow: true,
    });

    // Lifted charcoal-slate Dire basalt with cool sky-biased rim for clean silhouette separation.
    this.direStoneMat = new Material({
      id: 'sw.s2.mat.direStone',
      shadingModel: 'pbr',
      baseColor: colorLin(0x9094a2),
      baseColorTexture: basalt.albedo,
      normalTexture: basalt.normal,
      normalScale: 1.25,
      metallicRoughnessTexture: basalt.mr,
      roughness: 0.76,
      metallic: 0.14,
      castShadow: true,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        rimColor: { r: 0.58, g: 0.66, b: 0.84, a: 1 },
        rimIntensity: 0.26,
        rimPower: 3.1,
        rimSkyBias: 0.75,
      }),
    });
    this.direTrimMat = new Material({
      id: 'sw.s2.mat.direTrim',
      shadingModel: 'pbr',
      baseColor: colorLin(0xba9084),
      baseColorTexture: magma.albedo,
      normalTexture: magma.normal,
      normalScale: 1.15,
      emissiveTexture: magmaEmissive,
      emissiveColor: { r: 1.15, g: 0.62, b: 0.3, a: 1 },
      roughness: 0.46,
      metallic: 0.52,
      castShadow: true,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        rimColor: { r: 0.92, g: 0.56, b: 0.42, a: 1 },
        rimIntensity: 0.22,
        rimPower: 2.9,
        rimSkyBias: 0.65,
      }),
    });
    this.direCoreMat = new Material({
      id: 'sw.s2.mat.direCore',
      shadingModel: 'pbr',
      baseColor: colorLin(0xff4a1e),
      emissiveColor: { r: 1.48, g: 0.32, b: 0.08, a: 1 },
      roughness: 0.26,
      metallic: 0.14,
      castShadow: false,
      receiveShadow: false,
    });
    this.direCoreAggroMat = new Material({
      id: 'sw.s2.mat.direCoreAggro',
      shadingModel: 'pbr',
      baseColor: colorLin(0xff5a22),
      emissiveColor: { r: 1.85, g: 0.42, b: 0.11, a: 1 },
      roughness: 0.2,
      metallic: 0.14,
      castShadow: false,
      receiveShadow: false,
    });
    this.direCoreLockedMat = new Material({
      id: 'sw.s2.mat.direCoreLock',
      shadingModel: 'pbr',
      baseColor: colorLin(0x5a3e3c),
      emissiveColor: { r: 0.18, g: 0.05, b: 0.04, a: 1 },
      roughness: 0.62,
      metallic: 0.22,
      castShadow: false,
      receiveShadow: true,
    });

    this.rubbleRadMat = new Material({
      id: 'sw.s2.mat.rubbleRad',
      shadingModel: 'pbr',
      baseColor: colorLin(0x6e736a),
      baseColorTexture: lime.albedo,
      normalTexture: lime.normal,
      normalScale: 1.0,
      roughness: 0.9,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: true,
    });
    this.rubbleDireMat = new Material({
      id: 'sw.s2.mat.rubbleDire',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3a3b40),
      baseColorTexture: basalt.albedo,
      normalTexture: basalt.normal,
      normalScale: 1.0,
      roughness: 0.92,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });

    this.blueRangeMat = new Material({
      id: 'sw.s2.mat.rangeBlue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38e8b0, 0.5),
      baseColorTexture: indicators.rangeBand,
      uvScale: [28, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.redRangeMat = new Material({
      id: 'sw.s2.mat.rangeRed',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff5a52, 0.54, 1.12),
      baseColorTexture: indicators.rangeBand,
      uvScale: [28, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.vulnRingMat = new Material({
      id: 'sw.s2.mat.vuln',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.78, 1.12),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.vulnHoverMat = new Material({
      id: 'sw.s2.mat.vulnHover',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff4757, 0.94, 1.15),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.hitFlashMat = new Material({
      id: 'sw.s2.mat.hitFlash',
      shadingModel: 'pbr',
      baseColor: colorLin(0xd9cfc0),
      emissiveColor: { r: 0.72, g: 0.48, b: 0.28, a: 1 },
      roughness: 0.35,
      metallic: 0.15,
      castShadow: false,
      receiveShadow: false,
    });
    this.lockedHoverMat = new Material({
      id: 'sw.s2.mat.lockedHover',
      shadingModel: 'unlit',
      baseColor: colorLin(0xd97706, 0.68),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.shopWoodMat = new Material({
      id: 'sw.s2.mat.shopWood',
      shadingModel: 'pbr',
      baseColor: colorLin(0xb89672),
      baseColorTexture: wood.albedo,
      normalTexture: wood.normal,
      normalScale: 1.0,
      roughness: 0.86,
      metallic: 0.04,
      castShadow: true,
      receiveShadow: true,
    });
    this.shopRoofBlueMat = new Material({
      id: 'sw.s2.mat.shopRoofBlue',
      shadingModel: 'pbr',
      baseColor: colorLin(0x285f8c),
      roughness: 0.65,
      metallic: 0.14,
      castShadow: true,
      receiveShadow: true,
    });
    this.shopRoofRedMat = new Material({
      id: 'sw.s2.mat.shopRoofRed',
      shadingModel: 'pbr',
      baseColor: colorLin(0x7c2528),
      roughness: 0.65,
      metallic: 0.14,
      castShadow: true,
      receiveShadow: true,
    });
    this.lanternMat = new Material({
      id: 'sw.s2.mat.lantern',
      shadingModel: 'pbr',
      baseColor: colorLin(0xffd274),
      emissiveColor: { r: 2.2, g: 1.35, b: 0.45, a: 1 },
      roughness: 0.3,
      metallic: 0,
      castShadow: false,
      receiveShadow: false,
    });
    this.shopRingMat = new Material({
      id: 'sw.s2.mat.shopRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.56),
      baseColorTexture: indicators.rangeBand,
      uvScale: [22, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });

    for (const s of map.blueprint.structures) {
      const y = map.getHeightAt(s.x, s.z);
      const spec =
        s.kind === 'nexus'
          ? buildAncientMeshes(`sw.s2.${s.id}`, s.team, s.radius, s.height)
          : s.kind === 'crystal'
            ? buildInhibitorMeshes(`sw.s2.${s.id}`, s.team, s.radius, s.height)
            : s.team === 'blue'
              ? buildRadiantTowerMeshes(`sw.s2.${s.id}`, s.radius, s.height)
              : buildDireTowerMeshes(`sw.s2.${s.id}`, s.radius, s.height);
      const rangeMesh =
        s.attackRange > 0
          ? renderer.uploadMesh(
              buildStaticTerrainRingMesh(
                map,
                `sw.s2.range.${s.id}`,
                s.x,
                s.z,
                s.attackRange - 0.42,
                s.attackRange + 0.06,
                0.11,
                96,
                true,
                0.34,
              ),
            )
          : null;
      const ringBaseMesh = renderer.uploadMesh(
        buildStaticTerrainRingMesh(
          map,
          `sw.s2.base.${s.id}`,
          s.x,
          s.z,
          s.radius + 0.16,
          s.radius + 0.54,
          0.08,
          44,
          true,
          0.18,
        ),
      );
      this.entries.push({
        id: s.id,
        team: s.team,
        kind: s.kind,
        baseX: s.x,
        baseY: y,
        baseZ: s.z,
        coreY: y + spec.coreY,
        coreRadius: s.radius * 0.55,
        bodyMesh: renderer.uploadMesh(spec.body),
        trimMesh: renderer.uploadMesh(spec.trim),
        coreMesh: renderer.uploadMesh(spec.core),
        ringMesh: renderer.uploadMesh(spec.ring),
        rubbleMesh: renderer.uploadMesh(buildRubbleMesh(`sw.s2.${s.id}`, s.radius)),
        model: new Matrix4().makeTranslation(s.x, y, s.z),
        rubbleModel: new Matrix4().makeTranslation(s.x, y, s.z),
        rangeMesh,
        rangeModel: rangeMesh ? new Matrix4() : null,
        ringBaseMesh,
        ringBaseModel: new Matrix4(),
        aoCollarModel: new Matrix4().compose({ x: s.x, y: y + 0.015, z: s.z }, new Quaternion(), {
          x: s.radius * 3.15,
          y: 1,
          z: s.radius * 3.15,
        }),
        coreModel: new Matrix4().makeTranslation(s.x, y + spec.coreY, s.z),
        orbitModel: new Matrix4().makeTranslation(s.x, y + spec.coreY, s.z),
      });
      this.coreAnchors.push({
        id: s.id,
        team: s.team,
        kind: s.kind,
        x: s.x,
        y: y + spec.coreY,
        z: s.z,
      });
    }

    const fr = buildFountainShrineMesh('sw.s2.fountain.blue', 'blue');
    const fd = buildFountainShrineMesh('sw.s2.fountain.red', 'red');
    this.fountainRadBaseMesh = renderer.uploadMesh(fr.base);
    this.fountainRadSpireMesh = renderer.uploadMesh(fr.spire);
    this.fountainDireBaseMesh = renderer.uploadMesh(fd.base);
    this.fountainDireSpireMesh = renderer.uploadMesh(fd.spire);
    this.fountainCoreMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.65,
        widthSegments: 12,
        heightSegments: 10,
        id: 'sw.s2.fCore',
      }),
    );
    for (const sp of map.blueprint.spawnZones) {
      const backX = sp.team === 'blue' ? sp.x - 4.4 : sp.x + 4.4;
      const by = map.getHeightAt(backX, sp.z);
      const ringMesh = renderer.uploadMesh(
        buildStaticTerrainRingMesh(
          map,
          `sw.s2.fountainRing.${sp.id}`,
          sp.x,
          sp.z,
          4.54,
          5.04,
          0.08,
          56,
          true,
          0.18,
        ),
      );
      this.fountains.push({
        team: sp.team,
        ringMesh,
        baseX: backX,
        baseY: by,
        baseZ: sp.z,
        model: new Matrix4(),
        aoCollarModel: new Matrix4().compose(
          { x: backX, y: by + 0.025, z: sp.z },
          new Quaternion(),
          { x: 6.8, y: 1, z: 6.8 },
        ),
        spireModel: new Matrix4().makeTranslation(backX, by, sp.z),
        coreModel: new Matrix4().makeTranslation(backX, by + 6.1, sp.z),
        ringMat: sp.team === 'blue' ? this.blueRangeMat : this.redRangeMat,
      });
    }

    const counter = createBoxGeometry({ width: 4.4, height: 1.05, depth: 1.6 });
    const post = createBoxGeometry({ width: 0.3, height: 2.9, depth: 0.3 });
    this.shopStallMesh = renderer.uploadMesh(
      mergeMeshes('sw.s2.shop.stall', 'sw.s2.shop.stall', [
        { primitive: reqPrim(counter), matrix: new Matrix4().makeTranslation(0, 0.525, 0) },
        { primitive: reqPrim(post), matrix: new Matrix4().makeTranslation(-1.95, 1.45, -0.82) },
        { primitive: reqPrim(post), matrix: new Matrix4().makeTranslation(1.95, 1.45, -0.82) },
        { primitive: reqPrim(post), matrix: new Matrix4().makeTranslation(-1.95, 1.45, 0.82) },
        { primitive: reqPrim(post), matrix: new Matrix4().makeTranslation(1.95, 1.45, 0.82) },
      ]),
    );
    this.shopRoofMesh = renderer.uploadMesh(
      mergeMeshes('sw.s2.shop.roof', 'sw.s2.shop.roof', [
        {
          primitive: reqPrim(createBoxGeometry({ width: 5.2, height: 0.28, depth: 2.8 })),
          matrix: new Matrix4().makeTranslation(0, 2.95, 0),
        },
        {
          primitive: reqPrim(createConeGeometry({ radius: 2.35, height: 1.25, radialSegments: 4 })),
          matrix: new Matrix4().compose(
            new Vector3(0, 3.65, 0),
            new Quaternion().fromAxisAngle(Vector3.UP, Math.PI * 0.25),
            new Vector3(1.45, 1, 0.85),
          ),
        },
      ]),
    );
    this.shopLanternMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.2,
        widthSegments: 8,
        heightSegments: 6,
        id: 'sw.s2.lantern',
      }),
    );
    for (const sz of map.blueprint.shopZones) {
      const stY = map.getHeightAt(sz.stallX, sz.stallZ);
      const ringMesh = renderer.uploadMesh(
        buildStaticTerrainRingMesh(
          map,
          `sw.s2.shop.ring.${sz.id}`,
          sz.x,
          sz.z,
          10.02,
          10.52,
          0.08,
          76,
          true,
          0.18,
        ),
      );
      this.shops.push({
        team: sz.team,
        ringMesh,
        stallModel: new Matrix4().makeTranslation(sz.stallX, stY, sz.stallZ),
        roofModel: new Matrix4().makeTranslation(sz.stallX, stY, sz.stallZ),
        lanternL: new Matrix4().makeTranslation(sz.stallX - 2.1, stY + 2.45, sz.stallZ - 0.9),
        lanternR: new Matrix4().makeTranslation(sz.stallX + 2.1, stY + 2.45, sz.stallZ - 0.9),
        ringModel: new Matrix4(),
      });
    }
  }

  public getCoreAnchors(): readonly StructureCoreAnchor[] {
    return this.coreAnchors;
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const items: RenderSubmissionItem[] = [];
    const e0 = this.entries[0];
    if (e0) {
      items.push(
        { mesh: this.aoCollarMesh, material: this.aoCollarMat, worldMatrix: e0.aoCollarModel },
        { mesh: e0.bodyMesh, material: this.radStoneMat, worldMatrix: e0.model },
        { mesh: e0.trimMesh, material: this.radTrimMat, worldMatrix: e0.model },
        { mesh: e0.coreMesh, material: this.radCoreMat, worldMatrix: e0.coreModel },
        { mesh: e0.rubbleMesh, material: this.rubbleRadMat, worldMatrix: e0.rubbleModel },
        { mesh: e0.ringBaseMesh, material: this.vulnRingMat, worldMatrix: e0.ringBaseModel },
      );
      if (e0.rangeMesh && e0.rangeModel) {
        items.push({
          mesh: e0.rangeMesh,
          material: this.blueRangeMat,
          worldMatrix: e0.rangeModel,
        });
      }
    }
    const f0 = this.fountains[0];
    if (f0) {
      items.push({ mesh: f0.ringMesh, material: f0.ringMat, worldMatrix: f0.model });
    }
    const s0 = this.shops[0];
    if (s0) {
      items.push({ mesh: s0.ringMesh, material: this.shopRingMat, worldMatrix: s0.ringModel });
    }
    const ed = this.entries.find((e) => e.team === 'red');
    if (ed) {
      items.push(
        { mesh: ed.bodyMesh, material: this.direStoneMat, worldMatrix: ed.model },
        { mesh: ed.trimMesh, material: this.direTrimMat, worldMatrix: ed.model },
        { mesh: ed.coreMesh, material: this.direCoreMat, worldMatrix: ed.coreModel },
        { mesh: ed.rubbleMesh, material: this.rubbleDireMat, worldMatrix: ed.rubbleModel },
      );
    }
    return items;
  }

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: M0WorldSnapshot | SimWorldSnapshot,
    simTimeSec: number,
    hoveredStructureId: string | null,
    showTowerRanges: boolean,
    dt = 0.016,
  ): void {
    for (const [id, rem] of this.hitFlashTimers) {
      const next = rem - dt;
      if (next <= 0) this.hitFlashTimers.delete(id);
      else this.hitFlashTimers.set(id, next);
    }
    if ('combatEvents' in snapshot && snapshot.tick !== this.lastEventTick) {
      this.lastEventTick = snapshot.tick;
      for (let i = 0; i < snapshot.combatEvents.length; i++) {
        const ev = snapshot.combatEvents[i];
        if (ev && ev.kind === 'structureHit') {
          this.hitFlashTimers.set(ev.structureId, 0.09);
        }
      }
    }
    // Animate architectural ring flow (zero allocation).
    this.blueRangeMat.uvOffset[0] = (simTimeSec * 0.016) % 1;
    this.redRangeMat.uvOffset[0] = (-simTimeSec * 0.016) % 1;
    this.vulnRingMat.uvOffset[0] = (simTimeSec * 0.12) % 1;
    this.vulnHoverMat.uvOffset[0] = (-simTimeSec * 0.34) % 1;
    this.shopRingMat.uvOffset[0] = (simTimeSec * 0.03) % 1;

    // Base fountains & spires
    for (let i = 0; i < this.fountains.length; i++) {
      const fe = this.fountains[i];
      if (!fe) continue;
      const isBlue = fe.team === 'blue';
      out.push({
        mesh: fe.ringMesh,
        material: fe.ringMat,
        worldMatrix: fe.model,
        castShadow: false,
      });
      out.push({
        mesh: this.aoCollarMesh,
        material: this.aoCollarMat,
        worldMatrix: fe.aoCollarModel,
        castShadow: false,
      });
      out.push({
        mesh: isBlue ? this.fountainRadBaseMesh : this.fountainDireBaseMesh,
        material: isBlue ? this.radStoneMat : this.direStoneMat,
        worldMatrix: fe.spireModel,
        castShadow: true,
      });
      out.push({
        mesh: isBlue ? this.fountainRadSpireMesh : this.fountainDireSpireMesh,
        material: isBlue ? this.radTrimMat : this.direTrimMat,
        worldMatrix: fe.spireModel,
        castShadow: true,
      });
      const bob = Math.sin(simTimeSec * 2.1 + i * Math.PI) * 0.2;
      fe.coreModel.makeTranslation(fe.baseX, fe.baseY + 6.1 + bob, fe.baseZ);
      out.push({
        mesh: this.fountainCoreMesh,
        material: isBlue ? this.radCoreMat : this.direCoreMat,
        worldMatrix: fe.coreModel,
        castShadow: false,
      });
    }

    // Merchant pavilions
    for (let i = 0; i < this.shops.length; i++) {
      const se = this.shops[i];
      if (!se) continue;
      out.push({
        mesh: this.shopStallMesh,
        material: this.shopWoodMat,
        worldMatrix: se.stallModel,
        castShadow: true,
      });
      out.push({
        mesh: this.shopRoofMesh,
        material: se.team === 'blue' ? this.shopRoofBlueMat : this.shopRoofRedMat,
        worldMatrix: se.roofModel,
        castShadow: true,
      });
      out.push({
        mesh: this.shopLanternMesh,
        material: this.lanternMat,
        worldMatrix: se.lanternL,
        castShadow: false,
      });
      out.push({
        mesh: this.shopLanternMesh,
        material: this.lanternMat,
        worldMatrix: se.lanternR,
        castShadow: false,
      });
      out.push({
        mesh: se.ringMesh,
        material: this.shopRingMat,
        worldMatrix: se.ringModel,
        castShadow: false,
      });
    }

    // Dual-faction towers, inhibitors & ancients
    for (let i = 0; i < snapshot.structures.length; i++) {
      const st = snapshot.structures[i];
      const entry = this.entries[i];
      if (!st || !entry) continue;
      const isBlue = entry.team === 'blue';

      if (!st.alive) {
        out.push({
          mesh: this.aoCollarMesh,
          material: this.aoCollarMat,
          worldMatrix: entry.aoCollarModel,
          castShadow: false,
        });
        out.push({
          mesh: entry.rubbleMesh,
          material: isBlue ? this.rubbleRadMat : this.rubbleDireMat,
          worldMatrix: entry.rubbleModel,
          castShadow: false,
        });
        continue;
      }

      const aggro = 'targetUnitId' in st && st.targetUnitId !== null;
      const charge = 'attackChargeProgress' in st ? (st.attackChargeProgress ?? 0) : 0;
      const heat = 'heatStacks' in st ? (st.heatStacks ?? 0) : 0;
      const chargeRamp = charge >= 0.72 ? (charge - 0.72) / 0.28 : 0;
      const hitFlashing = this.hitFlashTimers.has(st.def.id);
      const lowHp = 'hp' in st && st.maxHp > 0 && st.hp / st.maxHp < 0.4;
      out.push({
        mesh: this.aoCollarMesh,
        material: this.aoCollarMat,
        worldMatrix: entry.aoCollarModel,
        castShadow: false,
      });
      out.push({
        mesh: entry.bodyMesh,
        material: isBlue ? this.radStoneMat : this.direStoneMat,
        worldMatrix: entry.model,
        castShadow: true,
      });
      out.push({
        mesh: entry.trimMesh,
        material: isBlue ? this.radTrimMat : this.direTrimMat,
        worldMatrix: entry.model,
        castShadow: true,
      });

      const bob = Math.sin(simTimeSec * (aggro ? 4.8 + chargeRamp * 4.5 : 2.3) + i * 1.1) * 0.16;
      const spin = simTimeSec * (aggro ? 2.6 + chargeRamp * 3.8 + heat * 0.4 : 0.95) + i * 0.7;
      const pulse =
        (aggro ? 1.14 + chargeRamp * 0.22 + heat * 0.04 + Math.sin(simTimeSec * 11) * 0.07 : 1.0) *
        (lowHp ? 0.88 : 1.0);
      this.scratchQuat.fromAxisAngle(Vector3.UP, spin);
      this.scratchScale.set(pulse, pulse, pulse);
      entry.coreModel.compose(
        { x: entry.baseX, y: entry.coreY + bob, z: entry.baseZ },
        this.scratchQuat,
        this.scratchScale,
      );
      const coreMat = hitFlashing
        ? this.hitFlashMat
        : isBlue
          ? !st.vulnerable
            ? this.radCoreLockedMat
            : aggro
              ? this.radCoreAggroMat
              : this.radCoreMat
          : !st.vulnerable
            ? this.direCoreLockedMat
            : aggro
              ? this.direCoreAggroMat
              : this.direCoreMat;
      out.push({
        mesh: entry.coreMesh,
        material: coreMat,
        worldMatrix: entry.coreModel,
        castShadow: false,
      });

      if (entry.ringMesh) {
        this.scratchQuatB.fromEuler(
          0.62 + Math.sin(simTimeSec * 0.8 + i) * 0.25,
          -spin * 1.25,
          0.35,
        );
        this.scratchScale.set(1, 1, 1);
        entry.orbitModel.compose(
          { x: entry.baseX, y: entry.coreY + bob, z: entry.baseZ },
          this.scratchQuatB,
          this.scratchScale,
        );
        out.push({
          mesh: entry.ringMesh,
          material: isBlue ? this.radTrimMat : this.direStoneMat,
          worldMatrix: entry.orbitModel,
          castShadow: false,
        });
      }

      if (st.vulnerable) {
        const isHovered = hoveredStructureId === st.def.id;
        out.push({
          mesh: entry.ringBaseMesh,
          material: isHovered ? this.vulnHoverMat : this.vulnRingMat,
          worldMatrix: entry.ringBaseModel,
          castShadow: false,
        });
      } else if (hoveredStructureId === st.def.id) {
        out.push({
          mesh: entry.ringBaseMesh,
          material: this.lockedHoverMat,
          worldMatrix: entry.ringBaseModel,
          castShadow: false,
        });
      }
      if (showTowerRanges && entry.rangeMesh && entry.rangeModel) {
        out.push({
          mesh: entry.rangeMesh,
          material: isBlue ? this.blueRangeMat : this.redRangeMat,
          worldMatrix: entry.rangeModel,
          castShadow: false,
        });
      }
    }
  }
}
