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
import type { Scene, SceneNode } from '@ure/scene';

export interface FoundrySceneData {
  readonly jadeSssMat: Material;
  readonly amberSssMat: Material;
  readonly dissolveMat: Material;
  readonly hologramMat: Material;
  updateAnimatedObjects(dt: number, time: number, autoDissolve: boolean): void;
}

function createBasaltPlazaTextures(renderer: ForwardRenderer): {
  albedo: TextureHandle;
  normal: TextureHandle;
} {
  const size = 256;
  const albedo = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = (x / size) * 4;
      const v = (y / size) * 4;
      const fu = u - Math.floor(u);
      const fv = v - Math.floor(v);
      const tileId = Math.floor(u) * 13 + Math.floor(v) * 7;
      const seam = fu < 0.028 || fu > 0.972 || fv < 0.028 || fv > 0.972;
      const grain = Math.sin(x * 0.25 + tileId) * Math.cos(y * 0.29 - tileId) * 0.12 + 0.88;
      const shade = seam ? 0.44 : grain;

      albedo[idx] = Math.round(clamp(54 * shade, 0, 255));
      albedo[idx + 1] = Math.round(clamp(60 * shade, 0, 255));
      albedo[idx + 2] = Math.round(clamp(74 * shade, 0, 255));
      albedo[idx + 3] = 255;

      const nx = fu < 0.04 ? -0.35 : fu > 0.96 ? 0.35 : 0;
      const ny = fv < 0.04 ? -0.35 : fv > 0.96 ? 0.35 : 0;
      const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
      normal[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  const base: Omit<TextureDesc, 'id' | 'data'> = {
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
    albedo: renderer.uploadTexture({ ...base, id: 'foundry-basalt-albedo', data: albedo }),
    normal: renderer.uploadTexture({ ...base, id: 'foundry-basalt-normal', data: normal }),
  };
}

export function buildFoundryScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): FoundrySceneData {
  const basaltTex = createBasaltPlazaTextures(renderer);

  const floorGeo = createPlaneGeometry({ id: 'foundry-floor', width: 120, depth: 120 });
  const boxGeo = createBoxGeometry({ id: 'foundry-box', width: 1, height: 1, depth: 1 });
  const sphereGeo = createSphereGeometry({
    id: 'foundry-sphere',
    radius: 0.5,
    widthSegments: 36,
    heightSegments: 24,
  });
  const cylGeo = createCylinderGeometry({
    id: 'foundry-cyl',
    radiusTop: 0.45,
    radiusBottom: 0.52,
    height: 1,
    radialSegments: 20,
  });

  const floorMesh = renderer.uploadMesh(floorGeo);
  const boxMesh = renderer.uploadMesh(boxGeo);
  const sphereMesh = renderer.uploadMesh(sphereGeo);
  const cylMesh = renderer.uploadMesh(cylGeo);

  const reg = (m: Material): Material => {
    materials.set(m.id, m);
    return m;
  };

  const floorMat = reg(
    new Material({
      id: 'mat-foundry-floor',
      shadingModel: 'pbr',
      baseColor: { r: 0.56, g: 0.6, b: 0.68, a: 1 },
      baseColorTexture: basaltTex.albedo,
      normalTexture: basaltTex.normal,
      normalScale: 0.55,
      uvScale: [22, 22],
      roughness: 0.34,
      metallic: 0.14,
      wetness: 0.42,
      wetPuddleScale: 0.25,
      ssrIntensity: 1.1,
    }),
  );

  const obsidianMat = reg(
    new Material({
      id: 'mat-foundry-obsidian',
      shadingModel: 'pbr',
      baseColor: { r: 0.2, g: 0.22, b: 0.27, a: 1 },
      normalTexture: basaltTex.normal,
      normalScale: 0.7,
      roughness: 0.44,
      metallic: 0.32,
    }),
  );

  const goldTrimMat = reg(
    new Material({
      id: 'mat-foundry-gold',
      shadingModel: 'pbr',
      baseColor: { r: 0.92, g: 0.72, b: 0.34, a: 1 },
      roughness: 0.22,
      metallic: 0.94,
    }),
  );

  // Zone 2: Imperial Jade & Honey-Amber Subsurface Scattering (SSS) Sculptures
  const jadeSssMat = reg(
    new Material({
      id: 'mat-sss-jade',
      shadingModel: 'pbr',
      baseColor: { r: 0.14, g: 0.48, b: 0.34, a: 1 },
      roughness: 0.24,
      metallic: 0.02,
      subsurface: {
        strength: 1.85,
        color: { r: 0.18, g: 0.98, b: 0.62, a: 1 },
        power: 3.0,
        distortion: 0.48,
      },
    }),
  );

  const amberSssMat = reg(
    new Material({
      id: 'mat-sss-amber',
      shadingModel: 'pbr',
      baseColor: { r: 0.62, g: 0.28, b: 0.06, a: 1 },
      roughness: 0.18,
      metallic: 0.04,
      subsurface: {
        strength: 1.95,
        color: { r: 1.0, g: 0.56, b: 0.12, a: 1 },
        power: 2.8,
        distortion: 0.52,
      },
    }),
  );

  // Zone 3: Real-Time 3D Procedural Dissolve Sculpture with Blazing Molten HDR Rim
  const dissolveMat = reg(
    new Material({
      id: 'mat-dissolve-artifact',
      shadingModel: 'pbr',
      baseColor: { r: 0.76, g: 0.66, b: 0.46, a: 1 },
      roughness: 0.32,
      metallic: 0.78,
      doubleSided: true,
      dissolve: {
        progress: 0.35,
        edgeWidth: 0.095,
        edgeColor: { r: 1.0, g: 0.44, b: 0.08, a: 1 },
        edgeIntensity: 4.6,
        noiseScale: 2.35,
      },
    }),
  );

  // Zone 4: Sci-Fi / Arcane Cyan Hologram Projection Artifact
  const hologramMat = reg(
    new Material({
      id: 'mat-arcane-hologram',
      shadingModel: 'pbr',
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      baseColor: { r: 0.2, g: 0.85, b: 1.0, a: 0.85 },
      roughness: 0.2,
      hologram: {
        strength: 0.94,
        color: { r: 0.22, g: 0.92, b: 1.0, a: 1 },
        scanlineDensity: 36,
        phase: 0,
      },
    }),
  );

  const addBox = (
    name: string,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    mat: Material,
    castShadow = true,
  ): SceneNode => {
    const n = scene.createNode({
      id: name,
      name,
      renderable: {
        meshId: boxMesh.id,
        materialId: mat.id,
        localBounds: boxGeo.bounds,
        castShadow,
        receiveShadow: true,
      },
    });
    n.transform.position.set(x, y, z);
    n.transform.scale.set(sx, sy, sz);
    return n;
  };

  const addSphere = (
    name: string,
    x: number,
    y: number,
    z: number,
    d: number,
    mat: Material,
    castShadow = true,
  ): SceneNode => {
    const n = scene.createNode({
      id: name,
      name,
      renderable: {
        meshId: sphereMesh.id,
        materialId: mat.id,
        localBounds: sphereGeo.bounds,
        castShadow,
        receiveShadow: true,
      },
    });
    n.transform.position.set(x, y, z);
    n.transform.scale.set(d, d, d);
    return n;
  };

  // 1. Open-Air Basalt Sky-Observatory Plaza Floor + Perimeter Balustrade
  scene.createNode({
    id: 'foundry-floor-node',
    name: 'foundry-floor-node',
    renderable: {
      meshId: floorMesh.id,
      materialId: floorMat.id,
      localBounds: floorGeo.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });

  // 2. Center Hero Stone Portal Arch enclosing @ure/vfx ArcanePortalRecipe at (0.6, 0, -4.6)
  const px = 0.6;
  const pz = -4.6;
  addBox('portal-dais', px, 0.14, pz, 6.8, 0.28, 3.0, obsidianMat);
  addBox('portal-pillar-l', px - 2.55, 2.55, pz, 0.85, 4.7, 0.95, obsidianMat);
  addBox('portal-pillar-r', px + 2.55, 2.55, pz, 0.85, 4.7, 0.95, obsidianMat);
  addBox('portal-lintel', px, 5.15, pz, 6.4, 0.72, 1.1, obsidianMat);
  addBox('portal-gold-crown', px, 5.58, pz, 5.6, 0.22, 0.7, goldTrimMat);

  // Twin Arcane Tesla Pylons flanking the portal arch (anchors for @ure/vfx EnergyBeam!)
  for (const [id, x] of [
    ['pylon-l', -4.2],
    ['pylon-r', 5.4],
  ] as const) {
    addBox(`${id}-base`, x, 0.45, pz, 1.3, 0.9, 1.3, obsidianMat);
    const col = scene.createNode({
      id: `${id}-col`,
      name: `${id}-col`,
      renderable: {
        meshId: cylMesh.id,
        materialId: obsidianMat.id,
        localBounds: cylGeo.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    col.transform.position.set(x, 3.15, pz);
    col.transform.scale.set(0.55, 4.7, 0.55);
    addSphere(`${id}-coil`, x, 5.82, pz, 0.76, goldTrimMat);
  }

  // 3. Left-Center Pedestal: Backlit SSS Jade & Honey-Amber Sculptures
  addBox('pedestal-sss', -2.3, 0.45, -1.2, 2.5, 0.9, 1.8, obsidianMat);
  const jadeOrb = addSphere('sss-jade-orb', -2.85, 1.65, -1.2, 1.48, jadeSssMat);
  const amberCrystal = addBox(
    'sss-amber-crystal',
    -1.65,
    1.68,
    -1.1,
    0.76,
    1.55,
    0.76,
    amberSssMat,
  );

  // 4. Right-Center Pedestal: Real-Time Molten-Edge Dissolve Sculpture
  addBox('pedestal-dissolve', 3.45, 0.45, -1.35, 1.9, 0.9, 1.9, obsidianMat);
  const dissolveOrb = addSphere('dissolve-hero-orb', 3.45, 1.85, -1.35, 1.62, dissolveMat);
  const dissolveRing = addBox(
    'dissolve-hero-ring',
    3.45,
    1.85,
    -1.35,
    2.15,
    0.28,
    0.28,
    dissolveMat,
  );

  // 5. Far-Right Pedestal: Cyan Arcane Hologram Artifact (+ @ure/vfx HologramAuraRecipe)
  addBox('pedestal-holo', 5.45, 0.35, 1.45, 1.85, 0.7, 1.85, obsidianMat);
  const holoCore = addSphere('holo-core-orb', 5.45, 1.85, 1.45, 1.38, hologramMat, false);
  const holoCube = addBox(
    'holo-outer-cube',
    5.45,
    1.85,
    1.45,
    1.55,
    1.55,
    1.55,
    hologramMat,
    false,
  );

  const updateAnimatedObjects = (_dt: number, time: number, autoDissolve: boolean): void => {
    jadeOrb.transform.position.y = 1.68 + Math.sin(time * 1.1) * 0.08;
    amberCrystal.transform.rotation.fromEuler(0.18, time * 0.45, 0.14);

    dissolveOrb.transform.rotation.fromAxisAngle({ x: 0, y: 1, z: 0 }, time * 0.5);
    dissolveRing.transform.rotation.fromEuler(0.35, -time * 0.85, 0.4);
    if (autoDissolve && dissolveMat.dissolve) {
      dissolveMat.dissolve.progress = 0.2 + (0.5 - 0.5 * Math.cos(time * 0.85)) * 0.42;
    }

    holoCore.transform.position.y = 1.88 + Math.sin(time * 1.8) * 0.14;
    holoCube.transform.position.y = 1.88 + Math.sin(time * 1.8) * 0.14;
    holoCube.transform.rotation.fromEuler(time * 0.55, time * 0.78, 0.32);
    if (hologramMat.hologram) {
      hologramMat.hologram.phase = time;
    }
  };

  updateAnimatedObjects(0, 0, false);
  return { jadeSssMat, amberSssMat, dissolveMat, hologramMat, updateAnimatedObjects };
}
