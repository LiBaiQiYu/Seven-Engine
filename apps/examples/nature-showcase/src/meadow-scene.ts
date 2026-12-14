import {
  type ClothCollider,
  ClothSimulator,
  GrassTrampleTrail,
  type WindField,
  createDynamicTreeGeometry,
  createGrassBladeGeometry,
  scatterGrassField,
} from '@ure/dynamics';
import { createBoxGeometry, createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { type Frustum, Matrix4, Vector3, clamp, smoothstep } from '@ure/math';
import {
  type ForwardRenderer,
  type GrassBatch,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureDesc,
  type TextureHandle,
  createFoliageWindParams,
  createSubsurfaceParams,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import { Heightmap, Terrain } from '@ure/terrain';

export interface ClothEntry {
  readonly sim: ClothSimulator;
  readonly meshHandle: MeshHandle;
  readonly material: Material;
  readonly worldMatrix: Matrix4;
}

export interface MeadowSceneData {
  readonly heightmap: Heightmap;
  readonly terrain: Terrain;
  readonly treeCount: number;
  readonly cloths: readonly ClothEntry[];
  readonly grassBatch: GrassBatch;
  readonly trampleTrail: GrassTrampleTrail;
  readonly orbNode: SceneNode;
  readonly orbPosition: Vector3;
  readonly orbRadius: number;
  readonly bannerTarget: { readonly x: number; readonly z: number };
  readonly appendTerrainSubmissions: (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ) => void;
  readonly stepDynamics: (
    dt: number,
    wind: WindField,
    extraColliders?: readonly ClothCollider[],
  ) => void;
  readonly setClothStiffness: (stiffness: number) => void;
}

function evaluateMeadowHeight(x: number, z: number): number {
  const rollA = Math.sin(x * 0.14 + 0.4) * Math.cos(z * 0.15 - 0.3) * 0.55;
  const rollB = Math.sin((x - z) * 0.085) * 0.42;
  const rim = smoothstep(10.5, 19.0, Math.hypot(x, z)) * 1.85;
  // Keep central interactive meadow corridor gently sculpted and open
  const flatCore = 1 - smoothstep(1.5, 7.5, Math.hypot(x - 1.2, z - 0.8)) * 0.45;
  return Math.max(0.05, 0.55 + (rollA + rollB) * flatCore + rim);
}

function createMeadowGroundTexture(heightmap: Heightmap): TextureDesc {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const wz = heightmap.originZ + ((py + 0.5) / size) * heightmap.worldDepth;
    for (let px = 0; px < size; px++) {
      const wx = heightmap.originX + ((px + 0.5) / size) * heightmap.worldWidth;
      const h = heightmap.getHeightAt(wx, wz);
      const grain = Math.sin(wx * 2.4 + wz * 1.9) * 0.5 + Math.cos(wx * 4.8 - wz * 3.7) * 0.5;
      const dryPatch = smoothstep(1.2, 2.5, h);
      const r = 46 + dryPatch * 32 + grain * 7;
      const g = 88 + dryPatch * 14 + grain * 9;
      const b = 38 + dryPatch * 10 + grain * 5;
      const idx = (py * size + px) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }
  return {
    id: 'meadow:ground-albedo',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: true,
  };
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function createWovenFabricTexture(
  renderer: ForwardRenderer,
  id: string,
  primary: readonly [number, number, number],
  accent: readonly [number, number, number],
  pattern: 'flag' | 'banner' | 'awning',
): TextureHandle {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const weave =
        0.96 +
        0.04 * Math.sin(x * 1.55) * Math.cos(y * 1.55) +
        ((x + y) % 2 === 0 ? 0.015 : -0.015);
      let accentMix = 0;
      if (pattern === 'flag') {
        const border = Math.max(
          1 - smoothstep01(0.085, 0.1, v),
          smoothstep01(0.9, 0.915, v),
          1 - smoothstep01(0.045, 0.06, u),
          smoothstep01(0.94, 0.955, u),
        );
        const diamondDist = Math.abs(u - 0.36) * 1.45 + Math.abs(v - 0.5);
        const diamond =
          (1 - smoothstep01(0.21, 0.228, diamondDist)) * smoothstep01(0.115, 0.132, diamondDist);
        const stripe = 1 - smoothstep01(0.036, 0.048, Math.abs(v - 0.5));
        accentMix = Math.max(border, diamond, stripe);
      } else if (pattern === 'banner') {
        const sideBorder = Math.max(
          1 - smoothstep01(0.1, 0.116, u),
          smoothstep01(0.884, 0.9, u),
          1 - smoothstep01(0.065, 0.08, v),
          smoothstep01(0.92, 0.935, v),
        );
        const rDist = Math.abs(Math.hypot((u - 0.5) * 1.0, (v - 0.52) * 1.32) - 0.23);
        const ring = 1 - smoothstep01(0.028, 0.042, rDist);
        const starV =
          (1 - smoothstep01(0.022, 0.034, Math.abs(u - 0.5))) *
          (1 - smoothstep01(0.135, 0.155, Math.abs(v - 0.52)));
        const starH =
          (1 - smoothstep01(0.11, 0.128, Math.abs(u - 0.5))) *
          (1 - smoothstep01(0.02, 0.032, Math.abs(v - 0.52)));
        accentMix = Math.max(sideBorder, ring, starV, starH);
      } else {
        const stripeWave = Math.sin(u * Math.PI * 8);
        const stripe = smoothstep01(-0.08, 0.08, stripeWave);
        const edge = Math.max(1 - smoothstep01(0.06, 0.075, v), smoothstep01(0.925, 0.94, v));
        accentMix = Math.max(stripe, edge);
      }
      const r = primary[0] + (accent[0] - primary[0]) * accentMix;
      const g = primary[1] + (accent[1] - primary[1]) * accentMix;
      const b = primary[2] + (accent[2] - primary[2]) * accentMix;
      const idx = (y * size + x) * 4;
      data[idx] = clamp(Math.round(r * weave), 0, 255);
      data[idx + 1] = clamp(Math.round(g * weave), 0, 255);
      data[idx + 2] = clamp(Math.round(b * weave), 0, 255);
      data[idx + 3] = 255;
    }
  }
  return renderer.uploadTexture({
    id,
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: true,
  });
}

export function buildMeadowScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
  grassCount: number,
): MeadowSceneData {
  const worldSize = 38;
  const cells = 64;
  const samples = cells + 1;
  const heights = new Float32Array(samples * samples);
  const origin = -worldSize * 0.5;
  const step = worldSize / cells;

  for (let gz = 0; gz < samples; gz++) {
    const wz = origin + gz * step;
    for (let gx = 0; gx < samples; gx++) {
      const wx = origin + gx * step;
      heights[gz * samples + gx] = evaluateMeadowHeight(wx, wz);
    }
  }

  const heightmap = new Heightmap({
    widthSamples: samples,
    depthSamples: samples,
    worldWidth: worldSize,
    worldDepth: worldSize,
    heights,
    originX: origin,
    originZ: origin,
  });

  const terrain = new Terrain({
    id: 'meadow-terrain',
    heightmap,
    chunkCells: 16,
    maxLod: 2,
    lodDistances: [28, 48],
    lodHysteresis: 1.5,
  });

  const groundTex = renderer.uploadTexture(createMeadowGroundTexture(heightmap));
  const groundMat = new Material({
    id: 'mat:meadow-ground',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    baseColorTexture: groundTex,
    roughness: 0.9,
    metallic: 0.02,
    castShadow: false,
    receiveShadow: true,
  });
  materials.set(groundMat.id, groundMat);

  const chunkItems = new Map<string, RenderSubmissionItem>();
  const identityMat = new Matrix4();
  const appendTerrainSubmissions = (
    cameraPos: Vector3,
    frustum: Frustum,
    out: RenderSubmissionItem[],
  ): void => {
    terrain.update(cameraPos, frustum);
    for (const ch of terrain.getVisibleChunks()) {
      const m = ch.mesh;
      if (!m) continue;
      let item = chunkItems.get(m.id);
      if (!item) {
        item = {
          mesh: renderer.uploadMesh(m),
          material: groundMat,
          worldMatrix: identityMat,
          worldBounds: ch.bounds,
          castShadow: false,
        };
        chunkItems.set(m.id, item);
      }
      out.push(item);
    }
  };

  // Shared Architectural Props (Stone Archway, Bronze Flagpole, Pergola Posts, Interactive Brass Sphere)
  const boxGeo = createBoxGeometry({ id: 'meadow:box', width: 1, height: 1, depth: 1 });
  const cylGeo = createCylinderGeometry({
    id: 'meadow:cyl',
    radiusTop: 0.08,
    radiusBottom: 0.11,
    height: 1,
    radialSegments: 14,
  });
  const orbRadius = 0.72;
  const orbGeo = createSphereGeometry({
    id: 'meadow:orb',
    radius: orbRadius,
    widthSegments: 32,
    heightSegments: 22,
  });
  renderer.uploadMesh(boxGeo);
  renderer.uploadMesh(cylGeo);
  renderer.uploadMesh(orbGeo);

  const stoneMat = new Material({
    id: 'mat:meadow-stone',
    shadingModel: 'pbr',
    baseColor: { r: 0.54, g: 0.56, b: 0.58, a: 1 },
    roughness: 0.72,
    metallic: 0.06,
  });
  const bronzeMat = new Material({
    id: 'mat:meadow-bronze',
    shadingModel: 'pbr',
    baseColor: { r: 0.82, g: 0.64, b: 0.3, a: 1 },
    roughness: 0.24,
    metallic: 0.9,
  });
  const woodMat = new Material({
    id: 'mat:meadow-wood',
    shadingModel: 'pbr',
    baseColor: { r: 0.34, g: 0.22, b: 0.14, a: 1 },
    roughness: 0.82,
    metallic: 0.02,
  });
  const brassOrbMat = new Material({
    id: 'mat:meadow-orb',
    shadingModel: 'pbr',
    baseColor: { r: 0.95, g: 0.74, b: 0.32, a: 1 },
    emissiveColor: { r: 0.22, g: 0.12, b: 0.02, a: 1 },
    roughness: 0.16,
    metallic: 0.94,
  });
  materials.set(stoneMat.id, stoneMat);
  materials.set(bronzeMat.id, bronzeMat);
  materials.set(woodMat.id, woodMat);
  materials.set(brassOrbMat.id, brassOrbMat);

  const addProp = (
    id: string,
    meshId: string,
    matId: string,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
  ): SceneNode => {
    const n = scene.createNode({
      id,
      name: id,
      renderable: { meshId, materialId: matId, castShadow: true, receiveShadow: true },
    });
    n.transform.setPosition(x, y, z);
    n.transform.setScale(sx, sy, sz);
    return n;
  };

  // 1. Flagpole at (-1.5, z = -1.8) + Crimson Royal Flag PBD Cloth
  const flagX = -1.5;
  const flagZ = -1.8;
  const flagGroundY = heightmap.getHeightAt(flagX, flagZ);
  addProp('flag-base', boxGeo.id, stoneMat.id, flagX, flagGroundY + 0.2, flagZ, 0.85, 0.45, 0.85);
  addProp('flag-pole', cylGeo.id, bronzeMat.id, flagX, flagGroundY + 2.7, flagZ, 0.9, 5.1, 0.9);
  addProp(
    'flag-finial',
    orbGeo.id,
    bronzeMat.id,
    flagX,
    flagGroundY + 5.3,
    flagZ,
    0.22,
    0.22,
    0.22,
  );

  // 2. Carved Stone Banner Arch at x = 1.0..3.4, z = 0.7 + Azure Silk PBD Hanging Banner
  const archX1 = 0.85;
  const archX2 = 3.55;
  const archZ = 0.7;
  const archY = Math.max(
    heightmap.getHeightAt(archX1, archZ),
    heightmap.getHeightAt(archX2, archZ),
  );
  addProp('arch-pillar-l', boxGeo.id, stoneMat.id, archX1, archY + 1.9, archZ, 0.42, 4.0, 0.42);
  addProp('arch-pillar-r', boxGeo.id, stoneMat.id, archX2, archY + 1.9, archZ, 0.42, 4.0, 0.42);
  addProp(
    'arch-lintel',
    boxGeo.id,
    stoneMat.id,
    (archX1 + archX2) * 0.5,
    archY + 3.92,
    archZ,
    3.4,
    0.34,
    0.54,
  );
  const archBar = addProp(
    'arch-bar',
    cylGeo.id,
    bronzeMat.id,
    (archX1 + archX2) * 0.5,
    archY + 3.68,
    archZ,
    0.5,
    2.5,
    0.5,
  );
  archBar.transform.rotation.fromAxisAngle(Vector3.FORWARD, Math.PI * 0.5);

  // 3. Wooden Pergola Canopy Frame at (6.2, z = 2.6) + 4-Corner Pinned Awning PBD Cloth (clear of left HUD!)
  const pergX = 6.2;
  const pergZ = 2.6;
  const pergHalf = 1.45;
  const pergY = heightmap.getHeightAt(pergX, pergZ);
  for (const [tag, dx, dz] of [
    ['nw', -pergHalf, -pergHalf],
    ['ne', pergHalf, -pergHalf],
    ['sw', -pergHalf, pergHalf],
    ['se', pergHalf, pergHalf],
  ] as const) {
    addProp(
      `perg-post-${tag}`,
      cylGeo.id,
      woodMat.id,
      pergX + dx,
      pergY + 1.55,
      pergZ + dz,
      1.15,
      3.3,
      1.15,
    );
  }

  // Build 3 Real-Time PBD Cloth Simulations (uploaded with `dynamic: true` for zero-alloc bufferSubData!)
  const flagTex = createWovenFabricTexture(
    renderer,
    'meadow:tex-flag',
    [184, 34, 42],
    [244, 196, 72],
    'flag',
  );
  const bannerTex = createWovenFabricTexture(
    renderer,
    'meadow:tex-banner',
    [26, 86, 168],
    [238, 224, 178],
    'banner',
  );
  const awningTex = createWovenFabricTexture(
    renderer,
    'meadow:tex-awning',
    [206, 98, 52],
    [246, 232, 204],
    'awning',
  );

  const flagSim = new ClothSimulator({
    id: 'meadow:cloth-royal-flag',
    cols: 18,
    rows: 10,
    width: 2.95,
    height: 1.55,
    origin: { x: flagX + 0.08, y: flagGroundY + 5.1, z: flagZ },
    orientation: 'vertical-xy',
    pinPreset: 'left-edge',
    gravity: { x: 0, y: -3.2, z: 0 },
    stiffness: 0.9,
    bendStiffness: 0.25,
    windDrag: 8.5,
    iterations: 6,
  });

  const bannerSim = new ClothSimulator({
    id: 'meadow:cloth-silk-banner',
    cols: 14,
    rows: 18,
    width: 2.2,
    height: 2.9,
    origin: { x: archX1 + 0.25, y: archY + 3.65, z: archZ },
    orientation: 'vertical-xy',
    pinPreset: 'top-edge',
    stiffness: 0.88,
    bendStiffness: 0.22,
    windDrag: 2.4,
    iterations: 6,
    floorY: archY + 0.16,
  });

  const awningSim = new ClothSimulator({
    id: 'meadow:cloth-pergola-awning',
    cols: 14,
    rows: 14,
    width: pergHalf * 2,
    height: pergHalf * 2,
    origin: { x: pergX, y: pergY + 3.12, z: pergZ },
    orientation: 'horizontal-xz',
    pinPreset: 'four-corners',
    stiffness: 0.92,
    bendStiffness: 0.34,
    windDrag: 2.6,
    iterations: 6,
  });

  const makeClothEntry = (
    sim: ClothSimulator,
    tex: TextureHandle,
    sssCol: { r: number; g: number; b: number; a: number },
  ): ClothEntry => {
    const meshHandle = renderer.uploadMesh(sim.mesh, true);
    const material = new Material({
      id: `mat:${sim.id}`,
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: tex,
      roughness: 0.68,
      metallic: 0.04,
      doubleSided: true,
      subsurface: createSubsurfaceParams({
        strength: 0.82,
        color: sssCol,
        power: 2.6,
        distortion: 0.45,
      }),
      castShadow: true,
      receiveShadow: true,
    });
    materials.set(material.id, material);
    return { sim, meshHandle, material, worldMatrix: new Matrix4() };
  };

  const cloths: ClothEntry[] = [
    makeClothEntry(flagSim, flagTex, { r: 1.0, g: 0.36, b: 0.2, a: 1 }),
    makeClothEntry(bannerSim, bannerTex, { r: 0.32, g: 0.72, b: 1.0, a: 1 }),
    makeClothEntry(awningSim, awningTex, { r: 1.0, g: 0.65, b: 0.35, a: 1 }),
  ];

  // 4. Sculpted Hierarchical Dynamic Trees (Trunk + Multi-Cluster SSS Canopy + Wind-Synchronized CSM Shadows!)
  const barkMat = new Material({
    id: 'mat:meadow-bark',
    shadingModel: 'pbr',
    baseColor: { r: 0.32, g: 0.22, b: 0.15, a: 1 },
    roughness: 0.88,
    metallic: 0.02,
    foliageWind: createFoliageWindParams({
      trunkStrength: 0.34,
      branchStrength: 0.16,
      flutterStrength: 0.02,
      treeHeight: 7.0,
    }),
  });
  materials.set(barkMat.id, barkMat);

  const treeSpecs: readonly {
    id: string;
    archetype: 'oak' | 'pine' | 'blossom';
    x: number;
    z: number;
    height: number;
    seed: number;
    phase: number;
    leafColor: { r: number; g: number; b: number; a: number };
    sssColor: { r: number; g: number; b: number; a: number };
  }[] = [
    {
      id: 'tree-hero-oak',
      archetype: 'oak',
      x: 6.5,
      z: -3.2,
      height: 7.4,
      seed: 101,
      phase: 0.4,
      leafColor: { r: 0.16, g: 0.48, b: 0.18, a: 1 },
      sssColor: { r: 0.62, g: 0.96, b: 0.22, a: 1 },
    },
    {
      id: 'tree-blossom',
      archetype: 'blossom',
      x: -2.6,
      z: -6.2,
      height: 6.6,
      seed: 202,
      phase: 1.9,
      leafColor: { r: 0.92, g: 0.56, b: 0.68, a: 1 },
      sssColor: { r: 1.0, g: 0.72, b: 0.82, a: 1 },
    },
    {
      id: 'tree-pine-center',
      archetype: 'pine',
      x: 2.2,
      z: -8.6,
      height: 8.6,
      seed: 303,
      phase: 3.1,
      leafColor: { r: 0.1, g: 0.34, b: 0.2, a: 1 },
      sssColor: { r: 0.34, g: 0.76, b: 0.32, a: 1 },
    },
    {
      id: 'tree-pine-east',
      archetype: 'pine',
      x: 9.2,
      z: -6.4,
      height: 7.8,
      seed: 404,
      phase: 4.5,
      leafColor: { r: 0.12, g: 0.36, b: 0.22, a: 1 },
      sssColor: { r: 0.38, g: 0.8, b: 0.34, a: 1 },
    },
  ];

  for (const spec of treeSpecs) {
    const geom = createDynamicTreeGeometry({
      id: spec.id,
      archetype: spec.archetype,
      height: spec.height,
      seed: spec.seed,
    });
    const trunkH = renderer.uploadMesh(geom.trunkMesh);
    const canopyH = renderer.uploadMesh(geom.canopyMesh);

    const trunkMat = new Material({
      id: `mat:${spec.id}:trunk`,
      shadingModel: 'pbr',
      baseColor: { r: 0.34, g: 0.23, b: 0.15, a: 1 },
      roughness: 0.88,
      metallic: 0.02,
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.36,
        branchStrength: 0.18,
        flutterStrength: 0.02,
        treeHeight: spec.height,
        phaseOffset: spec.phase,
      }),
    });
    const canopyMat = new Material({
      id: `mat:${spec.id}:canopy`,
      shadingModel: 'pbr',
      baseColor: spec.leafColor,
      roughness: 0.56,
      metallic: 0.02,
      subsurface: createSubsurfaceParams({
        strength: 1.35,
        color: spec.sssColor,
        power: 2.9,
        distortion: 0.48,
      }),
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.36,
        branchStrength: 0.32,
        flutterStrength: 0.18,
        treeHeight: spec.height,
        phaseOffset: spec.phase,
      }),
    });
    materials.set(trunkMat.id, trunkMat);
    materials.set(canopyMat.id, canopyMat);

    const ty = heightmap.getHeightAt(spec.x, spec.z) - 0.08;
    const root = scene.createNode({ id: spec.id, name: spec.id });
    root.transform.setPosition(spec.x, ty, spec.z);
    scene.createNode(
      {
        id: `${spec.id}:trunk`,
        renderable: {
          meshId: trunkH.id,
          materialId: trunkMat.id,
          castShadow: true,
          receiveShadow: true,
        },
      },
      root,
    );
    scene.createNode(
      {
        id: `${spec.id}:canopy`,
        renderable: {
          meshId: canopyH.id,
          materialId: canopyMat.id,
          castShadow: true,
          receiveShadow: true,
        },
      },
      root,
    );
  }

  // 5. GPU-Instanced Interactive Meadow Grass (20,000 curved blades -> 1 draw call!)
  const bladeMesh = renderer.uploadMesh(createGrassBladeGeometry('meadow:grass-blade'));
  const scattered = scatterGrassField({
    count: grassCount,
    minX: -14.5,
    maxX: 14.5,
    minZ: -13.5,
    maxZ: 12.5,
    minHeight: 0.45,
    maxHeight: 1.05,
    minWidth: 0.08,
    maxWidth: 0.15,
    seed: 41805,
    getHeightAt: (x, z) => heightmap.getHeightAt(x, z),
    canPlaceAt: (x, z) => {
      if (Math.hypot(x - flagX, z - flagZ) < 0.72) return false;
      if (Math.hypot(x - archX1, z - archZ) < 0.48) return false;
      if (Math.hypot(x - archX2, z - archZ) < 0.48) return false;
      for (const t of treeSpecs) {
        if (Math.hypot(x - t.x, z - t.z) < 0.85) return false;
      }
      return true;
    },
  });
  const trampleTrail = new GrassTrampleTrail({ recoveryRate: 0.9, stampSpacing: 0.82 });

  const grassBatch: GrassBatch = {
    id: 'meadow:main-grass',
    bladeMesh,
    instanceData: scattered.instanceData,
    instanceCount: scattered.instanceCount,
    instanceVersion: 1,
    baseColor: { r: 0.06, g: 0.2, b: 0.06, a: 1 },
    tipColor: { r: 0.42, g: 0.76, b: 0.18, a: 1 },
    subsurfaceColor: { r: 0.9, g: 0.98, b: 0.28, a: 1 },
    subsurfaceStrength: 1.55,
    windStrength: 1.15,
    roughness: 0.46,
    interactors: trampleTrail.interactors,
  };

  // 6. Interactive Brass Sphere parting grass & colliding with the hanging silk banner!
  const startX = 2.1;
  const startZ = 2.6;
  const orbPosition = new Vector3(
    startX,
    heightmap.getHeightAt(startX, startZ) + orbRadius,
    startZ,
  );
  const orbNode = scene.createNode({
    id: 'meadow:interactive-orb',
    name: 'InteractiveBrassOrb',
    renderable: {
      meshId: orbGeo.id,
      materialId: brassOrbMat.id,
      castShadow: true,
      receiveShadow: true,
    },
  });
  orbNode.transform.setPosition(orbPosition.x, orbPosition.y, orbPosition.z);

  const collidersScratch: ClothCollider[] = [
    { kind: 'sphere', position: orbPosition, radius: orbRadius + 0.06 },
  ];

  const stepDynamics = (
    dt: number,
    wind: WindField,
    extraColliders?: readonly ClothCollider[],
  ): void => {
    trampleTrail.updatePrimary(orbPosition, orbRadius * 2.15, dt);

    const activeCols = extraColliders ? [...collidersScratch, ...extraColliders] : collidersScratch;
    for (let i = 0; i < cloths.length; i++) {
      const c = cloths[i];
      if (!c) continue;
      c.sim.step(dt, wind, activeCols);
      renderer.updateMeshVertices(c.meshHandle.id, 0, c.sim.vertexData);
    }
  };

  const setClothStiffness = (stiffness: number): void => {
    for (const c of cloths) {
      c.sim.stiffness = clamp(stiffness, 0.2, 1.0);
    }
  };

  return {
    heightmap,
    terrain,
    treeCount: treeSpecs.length,
    cloths,
    grassBatch,
    trampleTrail,
    orbNode,
    orbPosition,
    orbRadius,
    bannerTarget: { x: (archX1 + archX2) * 0.5, z: archZ },
    appendTerrainSubmissions,
    stepDynamics,
    setClothStiffness,
  };
}
