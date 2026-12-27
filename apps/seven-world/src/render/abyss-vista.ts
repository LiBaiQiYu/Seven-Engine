import {
  type MeshPrimitive,
  createBoxGeometry,
  createConeGeometry,
  mergeMeshes,
  type Mesh,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom, Vector3 } from '@ure/math';
import {
  Material,
  cloneShaderExtension,
  createStylizedMaterialParams,
  type ForwardRenderer,
  type MaterialShaderExtension,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { VistaBlueprint, VistaSpireDef } from '../data/vista-blueprint';
import type { UploadedPbrTextureSet } from './stage1-pbr-cache';
import { CanyonCloudSystem } from './env-assets/canyon-cloud-system';
import {
  buildSculptedMountainPrimitive,
  createMountainAtmoExtension,
  updateMountainAtmoUniforms,
  type MountainArchetype,
} from './env-assets/mountain-vista-library';
import { buildDireCharredTreeMesh } from './env-assets/dire-vegetation-library';
import { buildMediumForestConiferMesh } from './env-assets/vegetation-asset-library';

type Part = { primitive: MeshPrimitive; matrix: Matrix4 };

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function pickArchetype(
  s: VistaSpireDef,
  tier: 'near' | 'mid' | 'far',
  index: number,
): MountainArchetype {
  if (tier === 'far') {
    return index % 3 === 0 ? 'hogback-ridge' : 'horizon-range';
  }
  if (tier === 'near') {
    const nearPool: readonly MountainArchetype[] = [
      'fault-escarpment',
      'terraced-mesa',
      'twin-peak',
    ];
    return nearPool[index % nearPool.length] ?? 'fault-escarpment';
  }
  const midPool: readonly MountainArchetype[] = ['hogback-ridge', 'twin-peak', 'fault-escarpment'];
  return midPool[(index + (s.x < 0 ? 0 : 1)) % midPool.length] ?? 'hogback-ridge';
}

function appendSculptedCragParts(
  s: VistaSpireDef,
  tier: 'near' | 'mid' | 'far',
  spireIndex: number,
  rockOut: Part[],
  radBeaconOut: Part[],
  rng: SeededRandom,
  sharedPrims: {
    archPost: MeshPrimitive;
    archBeam: MeshPrimitive;
    needle: MeshPrimitive;
    beacon: MeshPrimitive;
  },
): void {
  const anchoredBaseY = Math.min(s.baseY, -165);
  const height = Math.max(1, s.topY - anchoredBaseY);
  const isDire = s.faction === 'dire';
  const unitScale = new Vector3(1, 1, 1);

  // 1. Sculpted non-cylindrical main geological massif (slope-aware UVs, zero zebra rings!)
  const mainPrim = buildSculptedMountainPrimitive(pickArchetype(s, tier, spireIndex), {
    radiusBottom: s.radiusBottom * (tier === 'far' ? 1.24 : 1.15),
    radiusTop: s.radiusTop * 0.92,
    height,
    seed: s.yaw * 7.1 + s.x * 0.03 + spireIndex * 1.1,
    isDire,
    detail: tier,
  });
  const tiltX = (rng.nextFloat() - 0.5) * 0.06;
  const tiltZ = (rng.nextFloat() - 0.5) * 0.06;
  rockOut.push({
    primitive: mainPrim,
    matrix: new Matrix4().compose(
      { x: s.x, y: anchoredBaseY + height * 0.5, z: s.z },
      new Quaternion().fromEuler(tiltX, s.yaw, tiltZ),
      unitScale,
    ),
  });

  // 2. Asymmetric flanking eroded shoulder ridges using distinct archetypes
  const shoulderCount = 2;
  for (let i = 0; i < shoulderCount; i++) {
    const ang = s.yaw + (i / shoulderCount) * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.7;
    const offR = s.radiusBottom * (0.52 + rng.nextFloat() * 0.28);
    const sx = s.x + Math.cos(ang) * offR;
    const sz = s.z + Math.sin(ang) * offR;
    const sh = height * (0.48 + rng.nextFloat() * 0.34);
    const shArch = i === 0 ? 'fault-escarpment' : 'hogback-ridge';
    const shPrim = buildSculptedMountainPrimitive(shArch, {
      radiusBottom: s.radiusBottom * (0.44 + rng.nextFloat() * 0.16),
      radiusTop: s.radiusTop * (0.28 + rng.nextFloat() * 0.2),
      height: sh,
      seed: s.yaw * 5.3 + i * 2.9 + sz * 0.02 + spireIndex,
      isDire,
      detail: tier === 'near' ? 'mid' : 'far',
    });
    rockOut.push({
      primitive: shPrim,
      matrix: new Matrix4().compose(
        { x: sx, y: anchoredBaseY + sh * 0.5, z: sz },
        new Quaternion().fromEuler(
          (rng.nextFloat() - 0.5) * 0.12,
          ang + 0.4,
          (rng.nextFloat() - 0.5) * 0.12,
        ),
        unitScale,
      ),
    });
  }

  // 3. Faction hero silhouette accents perched on key monoliths (embedded lava replaces hanging strips!)
  const facingZ = s.z < 0 ? 1 : -1;
  const yawToLane = Math.atan2(-s.x * 0.2, facingZ);
  if (s.accent === 'ruin-arch' || s.accent === 'sanctuary-spire') {
    const ay = s.topY - 1.5;
    const span = s.accent === 'ruin-arch' ? 5.6 : 4.2;
    const sc = s.layer === 'far' ? 1.85 : 1.0;
    const q = new Quaternion().fromAxisAngle(Vector3.UP, yawToLane);
    const mRoot = new Matrix4().compose({ x: s.x, y: ay, z: s.z }, q, { x: sc, y: sc, z: sc });
    rockOut.push({
      primitive: sharedPrims.archPost,
      matrix: new Matrix4().multiplyMatrices(
        mRoot,
        new Matrix4().makeTranslation(-span * 0.5, 4.2, 0),
      ),
    });
    rockOut.push({
      primitive: sharedPrims.archPost,
      matrix: new Matrix4().multiplyMatrices(
        mRoot,
        new Matrix4().makeTranslation(span * 0.5, 4.2, 0),
      ),
    });
    rockOut.push({
      primitive: sharedPrims.archBeam,
      matrix: new Matrix4().multiplyMatrices(mRoot, new Matrix4().makeTranslation(0, 8.8, 0)),
    });
    radBeaconOut.push({
      primitive: sharedPrims.beacon,
      matrix: new Matrix4().multiplyMatrices(mRoot, new Matrix4().makeTranslation(0, 12.6, 0)),
    });
  } else if (s.accent === 'citadel-needle') {
    const ay = s.topY - 1.2;
    const sc = s.layer === 'far' ? 1.9 : 1.0;
    rockOut.push({
      primitive: sharedPrims.needle,
      matrix: new Matrix4().compose(
        { x: s.x, y: ay + 7.5 * sc, z: s.z },
        new Quaternion().fromAxisAngle(Vector3.UP, s.yaw),
        { x: sc, y: sc, z: sc },
      ),
    });
    rockOut.push({
      primitive: sharedPrims.needle,
      matrix: new Matrix4().compose(
        { x: s.x + 2.8 * sc, y: ay + 4.8 * sc, z: s.z + 1.8 * sc },
        new Quaternion().fromEuler(0.18, s.yaw, -0.22),
        { x: sc * 0.65, y: sc * 0.72, z: sc * 0.65 },
      ),
    });
  }
}

function buildDeepViaductsAndChains(bp: VistaBlueprint): Mesh {
  const parts: Part[] = [];
  const deckP = createBoxGeometry({ width: 1, height: 1, depth: 1 }).primitives[0];
  if (!deckP) return createBoxGeometry({ width: 1, height: 1, depth: 1 });

  // Arched ancient stone viaduct spans anchored on heavy stepped masonry piers (zero floating slabs)
  for (let si = 0; si < bp.deepSpans.length; si++) {
    const span = bp.deepSpans[si];
    if (!span) continue;
    const len = Math.max(1, Math.abs(span.zEnd - span.zStart));
    const segs = Math.max(4, Math.round(len / 22));
    const segLen = len / segs;
    const archSteps = 6;
    const archLen = (segLen * 0.92) / archSteps;
    for (let k = 0; k < segs; k++) {
      const z0 = span.zStart + k * segLen;
      const cz = z0 + segLen * 0.5;
      parts.push({
        primitive: deckP,
        matrix: new Matrix4().compose({ x: span.x, y: span.y, z: cz }, new Quaternion(), {
          x: span.width * 1.25,
          y: span.thickness * 0.72,
          z: segLen * 0.98,
        }),
      });
      for (const side of [-1, 1]) {
        parts.push({
          primitive: deckP,
          matrix: new Matrix4().compose(
            { x: span.x + side * span.width * 0.54, y: span.y + span.thickness * 0.56, z: cz },
            new Quaternion(),
            { x: 0.48, y: 1.05, z: segLen * (k % 2 === 0 ? 0.92 : 0.72) },
          ),
        });
      }
      for (let a = 0; a < archSteps; a++) {
        const u0 = a / archSteps;
        const u1 = (a + 1) / archSteps;
        const um = (u0 + u1) * 0.5;
        const y0 = span.y - 7.8 + Math.sin(u0 * Math.PI) * 6.4;
        const y1 = span.y - 7.8 + Math.sin(u1 * Math.PI) * 6.4;
        const pitch = -Math.atan2(y1 - y0, archLen);
        parts.push({
          primitive: deckP,
          matrix: new Matrix4().compose(
            { x: span.x, y: (y0 + y1) * 0.5, z: z0 + segLen * (0.04 + um * 0.92) },
            new Quaternion().fromAxisAngle(Vector3.RIGHT, pitch),
            { x: span.width * 1.08, y: 1.4, z: archLen * 1.18 },
          ),
        });
      }
      parts.push({
        primitive: deckP,
        matrix: new Matrix4().compose({ x: span.x, y: span.y - 2.2, z: z0 }, new Quaternion(), {
          x: span.width * 1.38,
          y: 2.4,
          z: 4.8,
        }),
      });
      parts.push({
        primitive: deckP,
        matrix: new Matrix4().compose({ x: span.x, y: span.y - 42, z: z0 }, new Quaternion(), {
          x: span.width * 1.18,
          y: 80,
          z: 4.0,
        }),
      });
    }
    parts.push({
      primitive: deckP,
      matrix: new Matrix4().compose({ x: span.x, y: span.y - 42, z: span.zEnd }, new Quaternion(), {
        x: span.width * 1.24,
        y: 80,
        z: 4.4,
      }),
    });
  }

  // Slim wrought-iron Dire chasm chains anchored strictly at x >= 48 (zero floating river beams)
  const chainPairs: readonly [number, number, number, number, number, number][] = [
    [48, -6, -15, 62, 0, -46],
    [48, -6, 15, 62, -4, 46],
    [74, -7, -15, 112, 8, -48],
    [95, -9, -24, 112, 10, -48],
    [95, -9, 24, 112, -2, 50],
  ];
  const links = 12;
  for (const [x0, y0, z0, x1, y1, z1] of chainPairs) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const segBase = Math.hypot(dx, dy, dz) / links;
    for (let i = 0; i < links; i++) {
      const t0 = i / links;
      const t1 = (i + 1) / links;
      const tm = (t0 + t1) * 0.5;
      const sag0 = Math.sin(t0 * Math.PI) * 9.5;
      const sag1 = Math.sin(t1 * Math.PI) * 9.5;
      const p0x = x0 + dx * t0;
      const p0y = y0 + dy * t0 - sag0;
      const p0z = z0 + dz * t0;
      const p1x = x0 + dx * t1;
      const p1y = y0 + dy * t1 - sag1;
      const p1z = z0 + dz * t1;
      const vx = p1x - p0x;
      const vy = p1y - p0y;
      const vz = p1z - p0z;
      const len = Math.hypot(vx, vy, vz) || segBase;
      const yaw = Math.atan2(vx, vz);
      const horiz = Math.hypot(vx, vz) || 1e-4;
      const pitch = -Math.atan2(vy, horiz);
      parts.push({
        primitive: deckP,
        matrix: new Matrix4().compose(
          { x: x0 + dx * tm, y: y0 + dy * tm - (sag0 + sag1) * 0.5, z: z0 + dz * tm },
          new Quaternion().fromEuler(pitch, yaw, 0),
          { x: 0.34, y: 0.34, z: len * 1.06 },
        ),
      });
    }
  }

  return mergeMeshes('sw.vista.deepSpans', 'AbyssDeepViaducts', parts);
}

/**
 * Iteration 02 Faction-Asymmetric Abyssal Parallax Vista layer (visual-only, zero sim coupling):
 * - 3-tier non-cylindrical sculpted Radiant mountain massifs (`near`, `mid`, `far`) + Dire basalt peaks
 * - Shared `'sw.ext.mountainAtmo'` GLSL+WGSL atmospheric height-fog, aerial perspective & slope moss
 * - Real alpha-cutout tiered alpine pine crowns perched on near/mid mountain terraces
 * - 4-layer billowing domain-warped FBM canyon cloud sea (`CanyonCloudSystem`)
 */
export class AbyssVistaLayer {
  private readonly radNearMesh: MeshHandle | null;
  private readonly radMidMesh: MeshHandle | null;
  private readonly direMidMesh: MeshHandle | null;
  private readonly radFarMesh: MeshHandle | null;
  private readonly direFarMesh: MeshHandle | null;
  private readonly deepSpansMesh: MeshHandle | null;
  private readonly radBeaconsMesh: MeshHandle | null;
  private readonly radVistaForestMesh: MeshHandle | null;
  private readonly direVistaTreesMesh: MeshHandle | null;

  private readonly radNearMat: Material;
  private readonly radMidMat: Material;
  private readonly direMidMat: Material;
  private readonly radFarMat: Material;
  private readonly direFarMat: Material;
  private readonly deepSpansMat: Material;
  private readonly radBeaconsMat: Material;
  private readonly radVistaForestMat: Material;
  private readonly direVistaTreesMat: Material;

  private readonly radNearExt: MaterialShaderExtension;
  private readonly radMidExt: MaterialShaderExtension;
  private readonly radFarExt: MaterialShaderExtension;
  private readonly direMidExt: MaterialShaderExtension;
  private readonly direFarExt: MaterialShaderExtension;
  private readonly deepSpansExt: MaterialShaderExtension;
  private readonly cloudSystem: CanyonCloudSystem;
  private readonly identity = new Matrix4();

  constructor(
    renderer: ForwardRenderer,
    blueprint: VistaBlueprint,
    radRockTex?: UploadedPbrTextureSet,
    direRockTex?: UploadedPbrTextureSet,
    alpineRidgeTex?: UploadedPbrTextureSet,
    alpinePineLeafTex?: UploadedPbrTextureSet,
    bastionTex?: UploadedPbrTextureSet,
  ) {
    const rng = new SeededRandom(0xab155a1);
    const sharedPrims = {
      archPost: createBoxGeometry({ width: 1.5, height: 8.6, depth: 1.5 }).primitives[0],
      archBeam: createBoxGeometry({ width: 8.2, height: 1.4, depth: 1.9 }).primitives[0],
      needle: createConeGeometry({ radius: 2.2, height: 18, radialSegments: 5 }).primitives[0],
      beacon: createConeGeometry({ radius: 1.15, height: 5.2, radialSegments: 4 }).primitives[0],
    };
    const fallbackPrim = createBoxGeometry({ width: 1, height: 1, depth: 1 }).primitives[0];
    const safePrims = {
      archPost: sharedPrims.archPost ?? fallbackPrim,
      archBeam: sharedPrims.archBeam ?? fallbackPrim,
      needle: sharedPrims.needle ?? fallbackPrim,
      beacon: sharedPrims.beacon ?? fallbackPrim,
    };

    const radNearParts: Part[] = [];
    const radMidParts: Part[] = [];
    const direMidParts: Part[] = [];
    const radFarParts: Part[] = [];
    const direFarParts: Part[] = [];
    const radBeaconParts: Part[] = [];
    const forestParts: Part[] = [];
    const direTreeParts: Part[] = [];
    const vistaPinePrim =
      buildMediumForestConiferMesh('sw.vista.pineTemplate').canopy.primitives[0];
    const vistaDireTreePrim = buildDireCharredTreeMesh('sw.vista.direTreeTemplate').trunk
      .primitives[0];

    if (safePrims.archPost && safePrims.archBeam && safePrims.needle && safePrims.beacon) {
      const checked = {
        archPost: safePrims.archPost,
        archBeam: safePrims.archBeam,
        needle: safePrims.needle,
        beacon: safePrims.beacon,
      };
      const farPeaks: VistaSpireDef[] = [];
      for (let idx = 0; idx < blueprint.spires.length; idx++) {
        const s = blueprint.spires[idx];
        if (!s) continue;
        const isDire = s.faction === 'dire' || (s.faction === undefined && s.x > 0);
        const tier: 'near' | 'mid' | 'far' =
          s.layer === 'far'
            ? 'far'
            : !isDire && Math.abs(s.z) <= 68 && Math.abs(s.x) <= 185
              ? 'near'
              : 'mid';
        if (tier === 'far') farPeaks.push(s);
        const dest =
          tier === 'far'
            ? isDire
              ? direFarParts
              : radFarParts
            : tier === 'near'
              ? radNearParts
              : isDire
                ? direMidParts
                : radMidParts;
        appendSculptedCragParts(s, tier, idx, dest, radBeaconParts, rng, checked);

        // Scatter real alpha-cutout tiered alpine pine silhouettes on Radiant near/mid terraces
        if (!isDire && (tier === 'near' || tier === 'mid') && vistaPinePrim) {
          const crownCount = tier === 'near' ? 5 : 3;
          for (let ci = 0; ci < crownCount; ci++) {
            const ang = (ci / crownCount) * Math.PI * 2 + rng.nextFloat() * 0.6;
            const rOff = s.radiusTop * (0.28 + rng.nextFloat() * 0.62);
            const cy = s.topY - 2.6 + rng.nextFloat() * 2.4;
            const sc = (tier === 'near' ? 1.15 : 1.45) + rng.nextFloat() * 0.6;
            forestParts.push({
              primitive: vistaPinePrim,
              matrix: new Matrix4().compose(
                { x: s.x + Math.cos(ang) * rOff, y: cy, z: s.z + Math.sin(ang) * rOff },
                new Quaternion().fromAxisAngle(Vector3.UP, ang),
                { x: sc, y: sc * (0.9 + rng.nextFloat() * 0.25), z: sc },
              ),
            });
          }
        } else if (isDire && tier === 'mid' && vistaDireTreePrim) {
          // Sparse charred Dire deadwood silhouettes perched on volcanic ridges
          for (let ci = 0; ci < 2; ci++) {
            const ang = (ci / 2) * Math.PI * 2 + s.yaw;
            const rOff = s.radiusTop * (0.35 + rng.nextFloat() * 0.45);
            const sc = 1.2 + rng.nextFloat() * 0.45;
            direTreeParts.push({
              primitive: vistaDireTreePrim,
              matrix: new Matrix4().compose(
                { x: s.x + Math.cos(ang) * rOff, y: s.topY - 2.2, z: s.z + Math.sin(ang) * rOff },
                new Quaternion().fromAxisAngle(Vector3.UP, ang),
                { x: sc, y: sc * 1.1, z: sc },
              ),
            });
          }
        }
      }

      // Connect adjacent far peaks with lower ridge saddles for a continuous horizon range
      for (let i = 0; i < farPeaks.length; i++) {
        const a = farPeaks[i];
        const b = farPeaks[(i + 1) % farPeaks.length];
        if (!a || !b) continue;
        const dist = Math.hypot(b.x - a.x, b.z - a.z);
        if (dist > 280) continue;
        const mx = (a.x + b.x) * 0.5;
        const mz = (a.z + b.z) * 0.5;
        const isDireSaddle = mx > 0;
        const topY = Math.min(a.topY, b.topY) * 0.62 - 6;
        const baseY = -165;
        const h = Math.max(40, topY - baseY);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI * 0.5;
        const saddlePrim = buildSculptedMountainPrimitive('horizon-range', {
          radiusBottom: Math.max(58, dist * 0.36),
          radiusTop: Math.max(18, dist * 0.14),
          height: h,
          seed: 4.1 + i * 1.7,
          isDire: isDireSaddle,
          detail: 'far',
        });
        (isDireSaddle ? direFarParts : radFarParts).push({
          primitive: saddlePrim,
          matrix: new Matrix4().compose(
            { x: mx, y: baseY + h * 0.5, z: mz },
            new Quaternion().fromAxisAngle(Vector3.UP, yaw),
            { x: 1, y: 1, z: 1 },
          ),
        });
      }
    }

    // Share one compiled shader extension id ('sw.ext.mountainAtmo') across all 5 tiers
    this.radNearExt = createMountainAtmoExtension('sw.ext.mountainAtmo', 'near');
    this.radMidExt = cloneShaderExtension(this.radNearExt);
    this.radFarExt = cloneShaderExtension(this.radNearExt);
    this.direMidExt = cloneShaderExtension(this.radNearExt);
    this.direFarExt = cloneShaderExtension(this.radNearExt);
    this.deepSpansExt = cloneShaderExtension(this.radNearExt);

    const makeRockMat = (
      id: string,
      rockTex: UploadedPbrTextureSet | undefined,
      ext: MaterialShaderExtension,
      baseHex: number,
      botHex: number,
      topHex: number,
      minY: number,
      maxY: number,
      normalScale: number,
      rimHex: number,
      rimIntensity: number,
      gradientStrength: number,
      emissiveColor?: { r: number; g: number; b: number; a: number },
    ): Material =>
      new Material({
        id,
        shadingModel: 'pbr',
        baseColor: colorLin(baseHex),
        baseColorTexture: rockTex?.albedo ?? null,
        normalTexture: rockTex?.normal ?? null,
        normalScale,
        metallicRoughnessTexture: rockTex?.mr ?? null,
        ...(emissiveColor ? { emissiveColor } : {}),
        uvScale: [1, 1],
        roughness: 0.94,
        metallic: 0.02,
        castShadow: false,
        receiveShadow: false,
        shaderExtension: ext,
        stylized: createStylizedMaterialParams({
          triplanarScale: 0,
          gradientStrength,
          gradientMinY: minY,
          gradientMaxY: maxY,
          gradientBottomColor: colorLin(botHex),
          gradientTopColor: colorLin(topHex),
          rimColor: colorLin(rimHex),
          rimIntensity,
          rimPower: 3.1,
          rimSkyBias: 0.72,
        }),
      });

    this.radNearMesh =
      radNearParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.radNear', 'AbyssRadNear', radNearParts))
        : null;
    this.radMidMesh =
      radMidParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.radMid', 'AbyssRadMid', radMidParts))
        : null;
    this.direMidMesh =
      direMidParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.direMid', 'AbyssDireMid', direMidParts))
        : null;
    this.radFarMesh =
      radFarParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.radFar', 'AbyssRadFar', radFarParts))
        : null;
    this.direFarMesh =
      direFarParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.direFar', 'AbyssDireFar', direFarParts))
        : null;

    const ridgeTex = alpineRidgeTex ?? radRockTex;
    this.radNearMat = makeRockMat(
      'sw.mat.vista.radNear',
      radRockTex,
      this.radNearExt,
      0xe4e8e6,
      0x8ca4bc,
      0xd8dcd8,
      -82,
      20,
      0.95,
      0x88b4d0,
      0.07,
      0.34,
      { r: 0.012, g: 0.02, b: 0.03, a: 1 },
    );
    this.radMidMat = makeRockMat(
      'sw.mat.vista.radMid',
      ridgeTex,
      this.radMidExt,
      0xdce2e6,
      0x9cb2c8,
      0xd4dad8,
      -96,
      34,
      0.8,
      0x88b4d0,
      0.05,
      0.36,
      { r: 0.03, g: 0.05, b: 0.075, a: 1 },
    );
    this.direMidMat = makeRockMat(
      'sw.mat.vista.direMid',
      direRockTex,
      this.direMidExt,
      0xaba2a0,
      0x121522,
      0x8c6d5c,
      -82,
      20,
      1.05,
      0xb86d52,
      0.14,
      0.58,
    );
    this.radFarMat = makeRockMat(
      'sw.mat.vista.radFar',
      ridgeTex,
      this.radFarExt,
      0xd0dce8,
      0xa8bed4,
      0xcfd6d8,
      -120,
      108,
      0.65,
      0x9cc0d8,
      0.04,
      0.32,
      { r: 0.055, g: 0.085, b: 0.125, a: 1 },
    );
    this.direFarMat = makeRockMat(
      'sw.mat.vista.direFar',
      direRockTex,
      this.direFarExt,
      0x7c7480,
      0x121522,
      0x8c6d5c,
      -120,
      108,
      0.95,
      0x9e5e62,
      0.14,
      0.58,
    );
    this.radVistaForestMesh =
      forestParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.radForest', 'RadVistaForest', forestParts))
        : null;
    this.radVistaForestMat = new Material({
      id: 'sw.mat.vista.radForest',
      shadingModel: 'pbr',
      baseColor: alpinePineLeafTex ? { r: 1, g: 1, b: 1, a: 1 } : colorLin(0x2d4129),
      baseColorTexture: alpinePineLeafTex?.albedo ?? null,
      normalTexture: alpinePineLeafTex?.normal ?? null,
      normalScale: 0.8,
      metallicRoughnessTexture: alpinePineLeafTex?.mr ?? null,
      ...(alpinePineLeafTex
        ? { alphaMode: 'mask' as const, alphaCutoff: 0.42, doubleSided: true }
        : {}),
      roughness: 0.9,
      metallic: 0,
      castShadow: false,
      receiveShadow: false,
    });

    this.deepSpansMesh =
      blueprint.deepSpans.length > 0
        ? renderer.uploadMesh(buildDeepViaductsAndChains(blueprint))
        : null;
    const spanTex = bastionTex ?? radRockTex;
    this.deepSpansMat = new Material({
      id: 'sw.mat.vista.spans',
      shadingModel: 'pbr',
      baseColor: colorLin(0x9a9f9c),
      baseColorTexture: spanTex?.albedo ?? null,
      normalTexture: spanTex?.normal ?? null,
      normalScale: 1.35,
      uvScale: [2.4, 2.4],
      roughness: 0.88,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: false,
      shaderExtension: this.deepSpansExt,
    });

    this.radBeaconsMesh =
      radBeaconParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.radBeacons', 'RadVistaBeacons', radBeaconParts))
        : null;
    this.radBeaconsMat = new Material({
      id: 'sw.mat.vista.radBeacons',
      shadingModel: 'unlit',
      baseColor: { r: 0.55, g: 1.85, b: 2.25, a: 1 },
      castShadow: false,
      receiveShadow: false,
    });

    this.direVistaTreesMesh =
      direTreeParts.length > 0
        ? renderer.uploadMesh(mergeMeshes('sw.vista.direTrees', 'DireVistaTrees', direTreeParts))
        : null;
    this.direVistaTreesMat = new Material({
      id: 'sw.mat.vista.direTrees',
      shadingModel: 'pbr',
      baseColor: colorLin(0x282221),
      roughness: 0.94,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: false,
    });

    this.cloudSystem = new CanyonCloudSystem(renderer);
    this.update(0, 0, 0);
  }

  public update(
    simTimeSec: number,
    nightFactor: number,
    duskFactor: number,
    cameraPos?: { x: number; y: number; z: number },
  ): void {
    const wDusk = Math.max(0, Math.min(1, duskFactor));
    const wNight = Math.max(0, Math.min(1, nightFactor));
    const wDay = Math.max(0, 1 - wNight);

    this.cloudSystem.update(simTimeSec, wNight, wDusk, cameraPos);

    // Modulate aerial-perspective emissive lift so distant cliffs blend into Daylight mist yet darken at night.
    this.radNearMat.emissiveColor.set(0.012 * wDay, 0.02 * wDay, 0.03 * wDay);
    this.radMidMat.emissiveColor.set(0.03 * wDay, 0.05 * wDay, 0.075 * wDay);
    this.radFarMat.emissiveColor.set(0.055 * wDay, 0.085 * wDay, 0.125 * wDay);

    const mix3 = (d: number, k: number, n: number): number =>
      (d * wDay + n * wNight) * (1 - wDusk * 0.58) + k * wDusk * 0.58;
    const radFogR = mix3(0.17, 0.26, 0.028);
    const radFogG = mix3(0.21, 0.17, 0.055);
    const radFogB = mix3(0.31, 0.22, 0.12);
    const direFogR = mix3(0.16, 0.22, 0.025);
    const direFogG = mix3(0.15, 0.12, 0.035);
    const direFogB = mix3(0.23, 0.16, 0.07);

    const cx = cameraPos?.x ?? -110;
    const cy = cameraPos?.y ?? 32;
    const cz = cameraPos?.z ?? 32;

    updateMountainAtmoUniforms(this.radNearExt, {
      fogColorR: radFogR,
      fogColorG: radFogG,
      fogColorB: radFogB,
      heightFogDensity: 1.85,
      heightFogBaseY: -66,
      heightFogTopY: -10,
      distFogStart: 160,
      distFogEnd: 420,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.34,
      mossR: 0.06,
      mossG: 0.1,
      mossB: 0.04,
      slopeMossStrength: 0.68,
    });
    updateMountainAtmoUniforms(this.radMidExt, {
      fogColorR: radFogR,
      fogColorG: radFogG,
      fogColorB: radFogB,
      heightFogDensity: 2.45,
      heightFogBaseY: -66,
      heightFogTopY: 6,
      distFogStart: 120,
      distFogEnd: 460,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.62,
      mossR: 0.06,
      mossG: 0.1,
      mossB: 0.04,
      slopeMossStrength: 0.42,
    });
    updateMountainAtmoUniforms(this.radFarExt, {
      fogColorR: radFogR,
      fogColorG: radFogG,
      fogColorB: radFogB,
      heightFogDensity: 3.2,
      heightFogBaseY: -66,
      heightFogTopY: 38,
      distFogStart: 140,
      distFogEnd: 540,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.86,
      mossR: 0.05,
      mossG: 0.08,
      mossB: 0.04,
      slopeMossStrength: 0.08,
    });
    updateMountainAtmoUniforms(this.direMidExt, {
      fogColorR: direFogR,
      fogColorG: direFogG,
      fogColorB: direFogB,
      heightFogDensity: 2.15,
      heightFogBaseY: -66,
      heightFogTopY: -8,
      distFogStart: 130,
      distFogEnd: 460,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.56,
      mossR: 0,
      mossG: 0,
      mossB: 0,
      slopeMossStrength: 0,
      lavaStrength: 1.42 * (1 + wNight * 0.52),
      lavaTime: simTimeSec,
      lavaDistNear: 95,
      lavaDistFar: 320,
    });
    updateMountainAtmoUniforms(this.direFarExt, {
      fogColorR: direFogR,
      fogColorG: direFogG,
      fogColorB: direFogB,
      heightFogDensity: 3.1,
      heightFogBaseY: -66,
      heightFogTopY: 36,
      distFogStart: 150,
      distFogEnd: 540,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.82,
      mossR: 0,
      mossG: 0,
      mossB: 0,
      slopeMossStrength: 0,
      lavaStrength: 0.45 * (1 + wNight * 0.45),
      lavaTime: simTimeSec,
      lavaDistNear: 180,
      lavaDistFar: 460,
    });
    updateMountainAtmoUniforms(this.deepSpansExt, {
      fogColorR: radFogR,
      fogColorG: radFogG,
      fogColorB: radFogB,
      heightFogDensity: 3.4,
      heightFogBaseY: -62,
      heightFogTopY: -24,
      distFogStart: 130,
      distFogEnd: 460,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.65,
      mossR: 0,
      mossG: 0,
      mossB: 0,
      slopeMossStrength: 0,
      lavaStrength: 0,
    });

    const boost = 1 + wNight * 0.85 + wDusk * 0.45;
    const pulse = 0.92 + Math.sin(simTimeSec * 2.1) * 0.08;
    this.radBeaconsMat.baseColor.r = 0.5 * boost * pulse;
    this.radBeaconsMat.baseColor.g = 1.75 * boost * pulse;
    this.radBeaconsMat.baseColor.b = 2.2 * boost * pulse;
  }

  public appendSubmissions(out: RenderSubmissionItem[]): void {
    if (this.radFarMesh) {
      out.push({
        mesh: this.radFarMesh,
        material: this.radFarMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.direFarMesh) {
      out.push({
        mesh: this.direFarMesh,
        material: this.direFarMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.radMidMesh) {
      out.push({
        mesh: this.radMidMesh,
        material: this.radMidMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.direMidMesh) {
      out.push({
        mesh: this.direMidMesh,
        material: this.direMidMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.radNearMesh) {
      out.push({
        mesh: this.radNearMesh,
        material: this.radNearMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.radVistaForestMesh) {
      out.push({
        mesh: this.radVistaForestMesh,
        material: this.radVistaForestMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.deepSpansMesh) {
      out.push({
        mesh: this.deepSpansMesh,
        material: this.deepSpansMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.radBeaconsMesh) {
      out.push({
        mesh: this.radBeaconsMesh,
        material: this.radBeaconsMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.direVistaTreesMesh) {
      out.push({
        mesh: this.direVistaTreesMesh,
        material: this.direVistaTreesMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    this.cloudSystem.appendSubmissions(out);
  }
}
