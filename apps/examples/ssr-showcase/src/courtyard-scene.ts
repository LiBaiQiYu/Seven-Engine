import {
  createBoxGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
} from '@ure/geometry';
import { clamp } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type TextureDesc,
  type TextureHandle,
} from '@ure/renderer-core';
import { type Scene, type SceneNode } from '@ure/scene';
import { WaterSurface, createWaterGridMesh } from '@ure/water';

export interface SsrCourtyardData {
  readonly wetPlazaMaterial: Material;
  readonly obsidianMaterial: Material;
  readonly waterMaterial: Material;
  readonly waterSurface: WaterSurface;
  updateAnimatedObjects(dt: number, time: number): void;
}

function createObsidianTileTextures(renderer: ForwardRenderer): {
  albedo: TextureHandle;
  normal: TextureHandle;
} {
  const size = 256;
  const albedoData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = (x / size) * 4;
      const v = (y / size) * 4;
      const fu = u - Math.floor(u);
      const fv = v - Math.floor(v);
      const tileId = Math.floor(u) * 7 + Math.floor(v) * 13;
      const seam = fu < 0.025 || fu > 0.975 || fv < 0.025 || fv > 0.975;
      const grain = Math.sin(x * 0.19 + tileId) * Math.cos(y * 0.23 - tileId * 0.5) * 0.5 + 0.5;
      const shade = seam ? 0.45 : 0.85 + 0.15 * grain;

      albedoData[idx] = Math.round(clamp(30 * shade, 0, 255));
      albedoData[idx + 1] = Math.round(clamp(38 * shade, 0, 255));
      albedoData[idx + 2] = Math.round(clamp(54 * shade, 0, 255));
      albedoData[idx + 3] = 255;

      // Very gentle micro-bevel at tile joints, flat polish across tile centers
      const nx = fu < 0.04 ? -0.25 : fu > 0.96 ? 0.25 : (grain - 0.5) * 0.03;
      const ny = fv < 0.04 ? -0.25 : fv > 0.96 ? 0.25 : (grain - 0.5) * 0.03;
      const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
      normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }

  const baseDesc: Omit<TextureDesc, 'id' | 'data'> = {
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
  };
  return {
    albedo: renderer.uploadTexture({ ...baseDesc, id: 'ssr:obsidian-albedo', data: albedoData }),
    normal: renderer.uploadTexture({ ...baseDesc, id: 'ssr:obsidian-normal', data: normalData }),
  };
}

function createCobbleTextures(renderer: ForwardRenderer): {
  albedo: TextureHandle;
  normal: TextureHandle;
} {
  const size = 256;
  const heights = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * 8;
      const gy = (y / size) * 8;
      const row = Math.floor(gy);
      const staggeredX = gx + (row % 2 === 0 ? 0 : 0.5);
      const col = Math.floor(staggeredX);
      const fu = staggeredX - col;
      const fv = gy - row;

      const edgeX = Math.min(fu, 1 - fu);
      const edgeY = Math.min(fv, 1 - fv);
      const dome = clamp(Math.min(edgeX, edgeY) * 6.5, 0, 1);
      const stoneVar = Math.sin(col * 12.9898 + row * 78.233) * 43758.5453;
      const rand = stoneVar - Math.floor(stoneVar);
      const micro = Math.sin(x * 0.65 + y * 0.35) * 0.08 + Math.cos(x * 0.25 - y * 0.72) * 0.08;
      const h = clamp(dome * (0.72 + rand * 0.28) + micro, 0, 1);
      heights[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const mortar = dome < 0.25;
      const base = mortar ? 52 : 96 + rand * 44 + micro * 35;
      albedoData[idx] = Math.round(clamp(base * 0.96, 0, 255));
      albedoData[idx + 1] = Math.round(clamp(base * 0.99, 0, 255));
      albedoData[idx + 2] = Math.round(clamp(base * 1.08, 0, 255));
      albedoData[idx + 3] = 255;
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = ((heights[y * size + xp] ?? 0) - (heights[y * size + xm] ?? 0)) * 2.4;
      const dy = ((heights[yp * size + x] ?? 0) - (heights[ym * size + x] ?? 0)) * 2.4;
      const len = Math.hypot(-dx, -dy, 1) || 1;
      const idx = (y * size + x) * 4;
      normalData[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }

  const baseDesc: Omit<TextureDesc, 'id' | 'data'> = {
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
  };
  return {
    albedo: renderer.uploadTexture({ ...baseDesc, id: 'ssr:cobble-albedo', data: albedoData }),
    normal: renderer.uploadTexture({ ...baseDesc, id: 'ssr:cobble-normal', data: normalData }),
  };
}

function createBrushedMetalNormal(renderer: ForwardRenderer): TextureHandle {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const streak = Math.sin(x * 1.15 + Math.sin(y * 0.08) * 1.4) * 0.07;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((streak * 0.5 + 0.5) * 255);
      data[idx + 1] = 128;
      data[idx + 2] = 254;
      data[idx + 3] = 255;
    }
  }
  return renderer.uploadTexture({
    id: 'ssr:brushed-normal',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
  });
}

export function buildSsrCourtyardScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): SsrCourtyardData {
  const obsidianTex = createObsidianTileTextures(renderer);
  const cobbleTex = createCobbleTextures(renderer);
  const brushedNorm = createBrushedMetalNormal(renderer);

  // Shared unit primitives
  const unitBox = createBoxGeometry({ id: 'ssr:unit-box', width: 1, height: 1, depth: 1 });
  const unitSphere = createSphereGeometry({
    id: 'ssr:unit-sphere',
    radius: 0.5,
    widthSegments: 32,
    heightSegments: 20,
  });
  const unitCylinder = createCylinderGeometry({
    id: 'ssr:unit-cylinder',
    radiusTop: 0.5,
    radiusBottom: 0.5,
    height: 1,
    radialSegments: 24,
  });
  renderer.uploadMesh(unitBox);
  renderer.uploadMesh(unitSphere);
  renderer.uploadMesh(unitCylinder);

  const registerMat = (mat: Material): Material => {
    materials.set(mat.id, mat);
    return mat;
  };

  // --- Reflective Floor Materials ---
  const obsidianMaterial = registerMat(
    new Material({
      id: 'mat:ssr-obsidian',
      shadingModel: 'pbr',
      baseColor: { r: 0.85, g: 0.9, b: 1.0, a: 1 },
      baseColorTexture: obsidianTex.albedo,
      normalTexture: obsidianTex.normal,
      normalScale: 0.25,
      uvScale: [2.5, 3.2],
      metallic: 0.36,
      roughness: 0.045,
      ssrIntensity: 1.55,
    }),
  );

  const wetPlazaMaterial = registerMat(
    new Material({
      id: 'mat:ssr-wet-cobble',
      shadingModel: 'pbr',
      baseColor: { r: 0.88, g: 0.9, b: 0.95, a: 1 },
      baseColorTexture: cobbleTex.albedo,
      normalTexture: cobbleTex.normal,
      normalScale: 0.85,
      uvScale: [3.0, 6.5],
      metallic: 0.04,
      roughness: 0.86,
      wetness: 0.94,
      wetPuddleScale: 0.44,
      ssrIntensity: 1.5,
    }),
  );

  const metalRoughnesses = [0.46, 0.3, 0.16, 0.05] as const;
  const metalStripMats = metalRoughnesses.map((rough, idx) =>
    registerMat(
      new Material({
        id: `mat:ssr-metal-${idx}`,
        shadingModel: 'pbr',
        baseColor: { r: 0.28, g: 0.33, b: 0.42, a: 1 },
        normalTexture: brushedNorm,
        normalScale: 0.14,
        uvScale: [1.5, 8.0],
        metallic: 0.94,
        roughness: rough,
        ssrIntensity: 1.5,
      }),
    ),
  );

  // --- Architecture, Dark Chrome & Glass Materials ---
  const darkChromeMat = registerMat(
    new Material({
      id: 'mat:ssr-dark-chrome',
      shadingModel: 'pbr',
      baseColor: { r: 0.22, g: 0.27, b: 0.36, a: 1 },
      metallic: 0.9,
      roughness: 0.12,
      ssrIntensity: 1.25,
    }),
  );
  const mirrorChromeMat = registerMat(
    new Material({
      id: 'mat:ssr-mirror-chrome',
      shadingModel: 'pbr',
      baseColor: { r: 0.85, g: 0.9, b: 0.96, a: 1 },
      metallic: 0.98,
      roughness: 0.045,
      ssrIntensity: 1.5,
    }),
  );
  const darkSlateMat = registerMat(
    new Material({
      id: 'mat:ssr-slate',
      shadingModel: 'pbr',
      baseColor: { r: 0.14, g: 0.17, b: 0.24, a: 1 },
      metallic: 0.15,
      roughness: 0.72,
      ssrIntensity: 0.4,
    }),
  );
  const poolBasinMat = registerMat(
    new Material({
      id: 'mat:ssr-pool-basin',
      shadingModel: 'pbr',
      baseColor: { r: 0.08, g: 0.24, b: 0.34, a: 1 },
      metallic: 0.1,
      roughness: 0.75,
      ssrIntensity: 0.0,
    }),
  );

  // --- Vivid HDR Emissive Neon Beacon Materials ---
  const neonCyanMat = registerMat(
    new Material({
      id: 'mat:neon-cyan',
      shadingModel: 'pbr',
      baseColor: { r: 0.15, g: 0.95, b: 1.0, a: 1 },
      emissiveColor: { r: 0.28, g: 3.4, b: 4.4, a: 1 },
      metallic: 0.0,
      roughness: 0.2,
      ssrIntensity: 0.0,
    }),
  );
  const neonMagentaMat = registerMat(
    new Material({
      id: 'mat:neon-magenta',
      shadingModel: 'pbr',
      baseColor: { r: 1.0, g: 0.18, b: 0.56, a: 1 },
      emissiveColor: { r: 4.1, g: 0.38, b: 1.95, a: 1 },
      metallic: 0.0,
      roughness: 0.2,
      ssrIntensity: 0.0,
    }),
  );
  const neonAmberMat = registerMat(
    new Material({
      id: 'mat:neon-amber',
      shadingModel: 'pbr',
      baseColor: { r: 1.0, g: 0.72, b: 0.22, a: 1 },
      emissiveColor: { r: 4.2, g: 2.15, b: 0.35, a: 1 },
      metallic: 0.0,
      roughness: 0.2,
      ssrIntensity: 0.0,
    }),
  );
  const neonEmeraldMat = registerMat(
    new Material({
      id: 'mat:neon-emerald',
      shadingModel: 'pbr',
      baseColor: { r: 0.2, g: 1.0, b: 0.65, a: 1 },
      emissiveColor: { r: 0.35, g: 3.3, b: 1.65, a: 1 },
      metallic: 0.0,
      roughness: 0.2,
      ssrIntensity: 0.0,
    }),
  );

  const addBox = (
    id: string,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    mat: Material,
    castShadow = true,
  ): SceneNode => {
    const node = scene.createNode({
      id,
      name: id,
      renderable: {
        meshId: unitBox.id,
        materialId: mat.id,
        localBounds: unitBox.bounds,
        castShadow,
        receiveShadow: true,
      },
    });
    node.transform.position.set(x, y, z);
    node.transform.scale.set(sx, sy, sz);
    return node;
  };

  const addSphere = (
    id: string,
    x: number,
    y: number,
    z: number,
    diameter: number,
    mat: Material,
    castShadow = true,
  ): SceneNode => {
    const node = scene.createNode({
      id,
      name: id,
      renderable: {
        meshId: unitSphere.id,
        materialId: mat.id,
        localBounds: unitSphere.bounds,
        castShadow,
        receiveShadow: true,
      },
    });
    node.transform.position.set(x, y, z);
    node.transform.scale.set(diameter, diameter, diameter);
    return node;
  };

  const addCylinder = (
    id: string,
    x: number,
    y: number,
    z: number,
    diameter: number,
    height: number,
    mat: Material,
    castShadow = true,
  ): SceneNode => {
    const node = scene.createNode({
      id,
      name: id,
      renderable: {
        meshId: unitCylinder.id,
        materialId: mat.id,
        localBounds: unitCylinder.bounds,
        castShadow,
        receiveShadow: true,
      },
    });
    node.transform.position.set(x, y, z);
    node.transform.scale.set(diameter, height, diameter);
    return node;
  };

  // =========================================================================
  // 1. FOUR REFLECTIVE FLOOR ZONES (y = 0)
  // =========================================================================
  // Zone A (Center-Front): Mirror-Smooth Obsidian Promenade
  const obsidianMesh = createPlaneGeometry({
    id: 'ssr:floor-obsidian',
    width: 6.4,
    depth: 8.6,
    widthSegments: 2,
    depthSegments: 2,
  });
  renderer.uploadMesh(obsidianMesh);
  const obsidianNode = scene.createNode({
    id: 'floor-obsidian',
    name: 'ObsidianPromenade',
    renderable: {
      meshId: obsidianMesh.id,
      materialId: obsidianMaterial.id,
      localBounds: obsidianMesh.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });
  obsidianNode.transform.position.set(0, 0, 4.7);

  // Zone B (Left): 4 Brushed Metallic Roughness-Gradient Strips (0.46 -> 0.30 -> 0.16 -> 0.05)
  const metalStripMesh = createPlaneGeometry({
    id: 'ssr:floor-metal-strip',
    width: 1.56,
    depth: 15.2,
    widthSegments: 2,
    depthSegments: 2,
  });
  renderer.uploadMesh(metalStripMesh);
  for (let i = 0; i < metalStripMats.length; i++) {
    const stripMat = metalStripMats[i];
    if (!stripMat) continue;
    const xCenter = -8.95 + i * 1.66;
    const stripNode = scene.createNode({
      id: `floor-metal-strip-${i}`,
      name: `MetalStrip_${i}`,
      renderable: {
        meshId: metalStripMesh.id,
        materialId: stripMat.id,
        localBounds: metalStripMesh.bounds,
        castShadow: false,
        receiveShadow: true,
      },
    });
    stripNode.transform.position.set(xCenter, 0.002, 1.4);
  }
  // Dark metallic divider base beneath strips
  addBox('floor-metal-base', -6.46, -0.06, 1.4, 6.65, 0.1, 15.4, darkSlateMat, false);

  // Zone C (Right): Rain-Slick Wet Cobblestone & Procedural Puddles Plaza
  const cobbleMesh = createPlaneGeometry({
    id: 'ssr:floor-cobble',
    width: 6.6,
    depth: 15.2,
    widthSegments: 4,
    depthSegments: 4,
  });
  renderer.uploadMesh(cobbleMesh);
  const cobbleNode = scene.createNode({
    id: 'floor-cobble',
    name: 'WetCobblePlaza',
    renderable: {
      meshId: cobbleMesh.id,
      materialId: wetPlazaMaterial.id,
      localBounds: cobbleMesh.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });
  cobbleNode.transform.position.set(6.55, 0.002, 1.4);

  // Zone D (Center-Back): Recessed Reflecting Water Basin (@ure/water Gerstner waves)
  addBox('pool-floor', 0, -0.58, -2.9, 6.4, 0.14, 6.6, poolBasinMat, false);
  addBox('pool-curb-front', 0, -0.1, 0.42, 6.6, 0.24, 0.24, darkChromeMat, false);
  addBox('pool-curb-back', 0, -0.1, -6.22, 6.6, 0.24, 0.24, darkChromeMat, false);
  addBox('pool-curb-left', -3.22, -0.1, -2.9, 0.24, 0.24, 6.6, darkChromeMat, false);
  addBox('pool-curb-right', 3.22, -0.1, -2.9, 0.24, 0.24, 6.6, darkChromeMat, false);
  // Subtle underwater neon strip framing the reflecting basin
  addBox('pool-glow-strip-l', -3.02, -0.44, -2.9, 0.1, 0.08, 6.0, neonCyanMat, false);
  addBox('pool-glow-strip-r', 3.02, -0.44, -2.9, 0.1, 0.08, 6.0, neonCyanMat, false);

  const waterSurface = new WaterSurface({
    baseLevel: -0.02,
    preset: 'calmLake',
    chopScale: 0.42,
    shoreWaveDamping: 0.45,
  });
  const waterMesh = createWaterGridMesh({
    id: 'ssr:reflecting-pool',
    width: 6.18,
    depth: 6.38,
    segmentsX: 48,
    segmentsZ: 48,
    maxWaveHeightMargin: 0.4,
  });
  renderer.uploadMesh(waterMesh);
  const waterMaterial = registerMat(
    new Material({
      id: 'mat:ssr-water-pool',
      shadingModel: 'water',
      ssrIntensity: 1.5,
      water: {
        shallowColor: { r: 0.04, g: 0.34, b: 0.46, a: 1 },
        deepColor: { r: 0.01, g: 0.06, b: 0.14, a: 1 },
        absorptionRgb: [0.55, 0.22, 0.12],
        fresnelF0: 0.04,
        fresnelPower: 4.5,
        refractionStrength: 0.35,
        chromaticDispersion: 0.15,
        normalDetailScaleA: 0.85,
        normalDetailScaleB: 2.1,
        normalDetailStrength: 0.28,
        causticsScale: 0.9,
        causticsIntensity: 0.95,
        causticsSpeed: 0.9,
        causticsDepthFade: 0.4,
        foamCrestThreshold: 0.72,
        foamCrestIntensity: 0.3,
        foamShoreWidth: 0.16,
        foamShoreIntensity: 0.38,
        foamNoiseScale: 1.0,
        shoreWaveDamping: 0.5,
      },
    }),
  );
  if (waterMaterial.water) {
    waterSurface.packUniforms(
      waterMaterial.water.gerstnerWaves,
      waterMaterial.water.gerstnerParams,
    );
  }
  const poolNode = scene.createNode({
    id: 'reflecting-pool-water',
    name: 'ReflectingPoolWater',
    renderable: {
      meshId: waterMesh.id,
      materialId: waterMaterial.id,
      localBounds: waterMesh.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  poolNode.transform.position.set(0, -0.02, -2.9);

  // =========================================================================
  // 2. CENTRAL CYBER ARCHWAY MONUMENT (z = -5.8)
  // =========================================================================
  addBox('arch-pier-l', -2.55, 3.0, -5.8, 0.65, 6.0, 0.85, darkChromeMat);
  addBox('arch-pier-r', 2.55, 3.0, -5.8, 0.65, 6.0, 0.85, darkChromeMat);
  addBox('arch-beam-top', 0, 5.85, -5.8, 6.4, 0.55, 0.95, darkChromeMat);
  addBox('arch-beam-mid', 0, 4.75, -5.8, 4.5, 0.24, 0.55, darkChromeMat);
  // Crisp vertical + horizontal HDR neon strips inside the arch
  addBox('arch-neon-l', -2.18, 2.85, -5.45, 0.14, 5.4, 0.18, neonCyanMat, false);
  addBox('arch-neon-r', 2.18, 2.85, -5.45, 0.14, 5.4, 0.18, neonCyanMat, false);
  addBox('arch-neon-top', 0, 5.48, -5.36, 5.6, 0.18, 0.18, neonAmberMat, false);
  addBox('arch-neon-mid', 0, 4.75, -5.48, 4.1, 0.14, 0.16, neonMagentaMat, false);

  // Flanking mirror-chrome bollards along the reflecting pool
  addCylinder('pool-bollard-fl', -3.3, 0.85, 0.25, 0.42, 1.7, darkChromeMat);
  addCylinder('pool-bollard-fr', 3.3, 0.85, 0.25, 0.42, 1.7, darkChromeMat);
  addBox('bollard-glow-fl', -3.3, 1.76, 0.25, 0.28, 0.14, 0.28, neonCyanMat, false);
  addBox('bollard-glow-fr', 3.3, 1.76, 0.25, 0.28, 0.14, 0.28, neonAmberMat, false);

  // =========================================================================
  // 3. LEFT GALLERY: ROUGHNESS COMPARISON NEON TOTEMS (z = -5.2)
  // =========================================================================
  const stripColors = [neonMagentaMat, neonCyanMat, neonAmberMat, neonEmeraldMat] as const;
  for (let i = 0; i < 4; i++) {
    const xCenter = -8.95 + i * 1.66;
    const glowMat = stripColors[i] ?? neonCyanMat;
    addBox(`rough-pillar-${i}`, xCenter, 2.3, -5.4, 0.42, 4.6, 0.42, darkChromeMat);
    addBox(`rough-neon-${i}`, xCenter, 2.35, -5.14, 0.22, 4.1, 0.14, glowMat, false);
    addSphere(`rough-orb-${i}`, xCenter, 4.95, -5.3, 0.56, glowMat, false);
  }
  // Spanning horizontal neon reference bar across all 4 metallic strips
  addBox('rough-bar-frame', -6.46, 2.55, -5.52, 6.8, 0.28, 0.22, darkSlateMat);
  addBox('rough-bar-glow', -6.46, 2.55, -5.36, 6.4, 0.14, 0.14, neonMagentaMat, false);

  // =========================================================================
  // 4. RIGHT PLAZA: RAIN-SLICK PUDDLE STREETLAMPS & BILLBOARD
  // =========================================================================
  const lampZ = [-4.2, -0.4, 3.4] as const;
  const lampMats = [neonAmberMat, neonCyanMat, neonMagentaMat] as const;
  for (let i = 0; i < lampZ.length; i++) {
    const zPos = lampZ[i] ?? 0;
    const mat = lampMats[i] ?? neonAmberMat;
    addCylinder(`lamp-pole-${i}`, 9.3, 2.45, zPos, 0.22, 4.9, darkChromeMat);
    addBox(`lamp-arm-${i}`, 8.65, 4.75, zPos, 1.5, 0.18, 0.2, darkChromeMat);
    addBox(`lamp-head-${i}`, 8.05, 4.55, zPos, 0.72, 0.2, 0.36, mat, false);
    addBox(`lamp-strip-${i}`, 9.12, 2.1, zPos, 0.12, 3.4, 0.18, mat, false);
  }
  // Glowing neon arcade monolith at the back of the wet cobblestone plaza
  addBox('plaza-sign-frame', 6.45, 2.45, -5.45, 3.8, 4.9, 0.45, darkSlateMat);
  addBox('plaza-sign-cyan', 6.45, 3.65, -5.18, 3.2, 0.32, 0.14, neonCyanMat, false);
  addBox('plaza-sign-amber', 6.45, 2.45, -5.18, 2.6, 0.52, 0.14, neonAmberMat, false);
  addBox('plaza-sign-magenta', 6.45, 1.28, -5.18, 3.2, 0.28, 0.14, neonMagentaMat, false);

  // =========================================================================
  // 5. ARCHITECTURAL BACKDROP WALL (Depth silhouette + framed twilight sky)
  // =========================================================================
  addBox('backdrop-wall', 0, 2.1, -7.4, 21.8, 4.2, 0.5, darkSlateMat, false);
  for (let x = -9.6; x <= 9.6; x += 2.4) {
    addBox(`wall-rib-${x.toFixed(1)}`, x, 2.4, -7.08, 0.28, 4.8, 0.28, darkChromeMat, false);
  }

  // =========================================================================
  // 6. GLOSSY REFERENCE SPHERES & ANIMATED HERO OBJECTS (Temporal Stability!)
  // =========================================================================
  // Resting chrome + obsidian reflection spheres in foreground
  addBox('pedestal-l', -2.15, 0.25, 3.05, 0.85, 0.5, 0.85, darkSlateMat);
  addSphere('chrome-sphere-l', -2.15, 1.05, 3.05, 1.1, mirrorChromeMat);
  addBox('pedestal-r', 2.15, 0.25, 3.05, 0.85, 0.5, 0.85, darkSlateMat);
  addSphere('chrome-sphere-r', 2.15, 1.05, 3.05, 1.1, darkChromeMat);

  // Hovering rotating mirror-chrome prism monument over the reflecting pool
  const centerPrism = addBox('hero-center-prism', 0, 2.35, -2.8, 1.15, 1.15, 1.15, mirrorChromeMat);
  const centerRingA = addBox(
    'hero-prism-ring-a',
    0,
    2.35,
    -2.8,
    1.85,
    0.1,
    0.1,
    neonCyanMat,
    false,
  );
  const centerRingB = addBox(
    'hero-prism-ring-b',
    0,
    2.35,
    -2.8,
    0.1,
    0.1,
    1.85,
    neonMagentaMat,
    false,
  );

  // 3 animated orbiting emissive spheres proving temporal stability with zero trailing ghosting!
  const orbCyan = addSphere('orbit-orb-cyan', -1.8, 1.75, 1.2, 0.52, neonCyanMat, false);
  const orbMagenta = addSphere('orbit-orb-magenta', 1.8, 1.95, -0.5, 0.52, neonMagentaMat, false);
  const orbAmber = addSphere('orbit-orb-amber', 0.0, 2.1, 2.2, 0.52, neonAmberMat, false);

  return {
    wetPlazaMaterial,
    obsidianMaterial,
    waterMaterial,
    waterSurface,
    updateAnimatedObjects: (_dt, time) => {
      // Gentle water ripples
      if (waterMaterial.water) {
        waterMaterial.water.time = time;
        waterSurface.packUniforms(
          waterMaterial.water.gerstnerWaves,
          waterMaterial.water.gerstnerParams,
        );
      }

      // Rotating mirror prism centerpiece
      const prismY = 2.35 + Math.sin(time * 1.35) * 0.22;
      centerPrism.transform.position.set(0, prismY, -2.8);
      centerPrism.transform.rotation.fromEuler(time * 0.55, time * 0.85, time * 0.35);

      centerRingA.transform.position.set(0, prismY, -2.8);
      centerRingA.transform.rotation.fromEuler(0.4, -time * 1.1, 0.35);
      centerRingB.transform.position.set(0, prismY, -2.8);
      centerRingB.transform.rotation.fromEuler(-0.4, -time * 1.1, 0.35);

      // Orbiting HDR neon orbs gliding over mirror obsidian, metal strips, and wet puddles
      const a0 = time * 0.65;
      orbCyan.transform.position.set(
        Math.cos(a0) * 2.5,
        1.55 + Math.sin(time * 1.9) * 0.35,
        2.1 + Math.sin(a0) * 1.8,
      );
      const a1 = a0 + 2.094;
      orbMagenta.transform.position.set(
        -5.6 + Math.cos(a1) * 1.9,
        1.6 + Math.sin(time * 1.6 + 1.1) * 0.38,
        0.5 + Math.sin(a1) * 2.4,
      );
      const a2 = a0 + 4.188;
      orbAmber.transform.position.set(
        5.8 + Math.cos(a2) * 1.8,
        1.65 + Math.sin(time * 1.7 + 2.4) * 0.35,
        0.8 + Math.sin(a2) * 2.4,
      );
    },
  };
}
