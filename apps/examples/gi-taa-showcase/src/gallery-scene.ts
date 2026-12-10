import {
  createBoxGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
} from '@ure/geometry';
import { clamp } from '@ure/math';
import {
  type ForwardRenderer,
  type GiBounceSurface,
  type GiOccluderBox,
  type GiPointEmitter,
  type IrradianceVolume,
  Material,
  type TextureDesc,
  type TextureHandle,
  bakeIrradianceVolume,
  createIrradianceVolume,
  getProbeWorldPosition,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';

export interface GallerySceneData {
  readonly probeVolume: IrradianceVolume;
  readonly probeVisualNodes: readonly SceneNode[];
  rebakeGi(renderer: ForwardRenderer): void;
  setProbeVisualsVisible(visible: boolean): void;
  updateAnimatedObjects(dt: number, time: number): void;
}

function createGalleryFloorTextures(renderer: ForwardRenderer): {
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
      const seam = fu < 0.028 || fu > 0.972 || fv < 0.028 || fv > 0.972;
      const checker = (Math.floor(u) + Math.floor(v)) % 2 === 0;
      const micro = Math.sin(x * 0.37) * Math.cos(y * 0.31) * 0.03;
      const base = seam ? 0.62 : (checker ? 0.91 : 0.85) + micro;

      albedo[idx] = Math.round(clamp(238 * base, 0, 255));
      albedo[idx + 1] = Math.round(clamp(234 * base, 0, 255));
      albedo[idx + 2] = Math.round(clamp(226 * base, 0, 255));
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
    albedo: renderer.uploadTexture({ ...base, id: 'gallery-tile-albedo', data: albedo }),
    normal: renderer.uploadTexture({ ...base, id: 'gallery-tile-normal', data: normal }),
  };
}

export function buildCornellGalleryScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): GallerySceneData {
  const floorTex = createGalleryFloorTextures(renderer);

  const floorGeo = createPlaneGeometry({
    id: 'gallery-floor',
    width: 14.5,
    depth: 15.0,
    widthSegments: 1,
    depthSegments: 1,
  });
  const boxGeo = createBoxGeometry({ id: 'gallery-box', width: 1, height: 1, depth: 1 });
  const sphereGeo = createSphereGeometry({
    id: 'gallery-sphere',
    radius: 0.5,
    widthSegments: 36,
    heightSegments: 24,
  });
  const cylGeo = createCylinderGeometry({
    id: 'gallery-cyl',
    radiusTop: 0.5,
    radiusBottom: 0.5,
    height: 1,
    radialSegments: 24,
  });

  const floorMesh = renderer.uploadMesh(floorGeo);
  const boxMesh = renderer.uploadMesh(boxGeo);
  const sphereMesh = renderer.uploadMesh(sphereGeo);
  const cylMesh = renderer.uploadMesh(cylGeo);

  const reg = (m: Material): Material => {
    materials.set(m.id, m);
    return m;
  };

  // Pure neutral-white gallery plaster & marble so red/emerald GI color bleeding stands out vividly
  const floorMat = reg(
    new Material({
      id: 'mat-gallery-floor',
      shadingModel: 'pbr',
      baseColor: { r: 0.88, g: 0.86, b: 0.84, a: 1 },
      baseColorTexture: floorTex.albedo,
      normalTexture: floorTex.normal,
      normalScale: 0.42,
      uvScale: [5.5, 5.5],
      roughness: 0.28,
      metallic: 0.04,
      ssrIntensity: 0.85,
    }),
  );

  const whitePlasterMat = reg(
    new Material({
      id: 'mat-white-plaster',
      shadingModel: 'pbr',
      baseColor: { r: 0.9, g: 0.89, b: 0.87, a: 1 },
      roughness: 0.82,
      metallic: 0.0,
    }),
  );

  const marbleSculptureMat = reg(
    new Material({
      id: 'mat-white-marble',
      shadingModel: 'pbr',
      baseColor: { r: 0.94, g: 0.93, b: 0.92, a: 1 },
      roughness: 0.64,
      metallic: 0.02,
    }),
  );

  const crimsonWallMat = reg(
    new Material({
      id: 'mat-crimson-wall',
      shadingModel: 'pbr',
      baseColor: { r: 0.86, g: 0.13, b: 0.11, a: 1 },
      roughness: 0.84,
      metallic: 0.0,
    }),
  );

  const emeraldWallMat = reg(
    new Material({
      id: 'mat-emerald-wall',
      shadingModel: 'pbr',
      baseColor: { r: 0.08, g: 0.72, b: 0.55, a: 1 },
      roughness: 0.84,
      metallic: 0.0,
    }),
  );

  const darkFrameMat = reg(
    new Material({
      id: 'mat-dark-frame',
      shadingModel: 'pbr',
      baseColor: { r: 0.16, g: 0.17, b: 0.2, a: 1 },
      roughness: 0.36,
      metallic: 0.72,
    }),
  );

  const brassMat = reg(
    new Material({
      id: 'mat-brushed-brass',
      shadingModel: 'pbr',
      baseColor: { r: 0.92, g: 0.74, b: 0.38, a: 1 },
      roughness: 0.18,
      metallic: 0.96,
      ssrIntensity: 1.2,
    }),
  );

  const chromeMat = reg(
    new Material({
      id: 'mat-mirror-chrome',
      shadingModel: 'pbr',
      baseColor: { r: 0.94, g: 0.96, b: 1.0, a: 1 },
      roughness: 0.06,
      metallic: 0.98,
      ssrIntensity: 1.4,
    }),
  );

  const amberGlowMat = reg(
    new Material({
      id: 'mat-amber-crystal',
      shadingModel: 'pbr',
      baseColor: { r: 1.0, g: 0.38, b: 0.15, a: 1 },
      emissiveColor: { r: 3.4, g: 0.65, b: 0.22, a: 1 },
      roughness: 0.2,
      metallic: 0.1,
    }),
  );

  const cyanGlowMat = reg(
    new Material({
      id: 'mat-cyan-crystal',
      shadingModel: 'pbr',
      baseColor: { r: 0.12, g: 0.95, b: 0.85, a: 1 },
      emissiveColor: { r: 0.25, g: 2.8, b: 2.2, a: 1 },
      roughness: 0.2,
      metallic: 0.1,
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
    diameter: number,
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
    n.transform.scale.set(diameter, diameter, diameter);
    return n;
  };

  // 1. Cornell Gallery Floor, Back Wall, Crimson Left Wall, Emerald Right Wall
  scene.createNode({
    id: 'gallery-floor-node',
    name: 'gallery-floor-node',
    renderable: {
      meshId: floorMesh.id,
      materialId: floorMat.id,
      localBounds: floorGeo.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });

  addBox('wall-left-crimson', -7.0, 3.25, 0.0, 0.45, 6.5, 14.5, crimsonWallMat);
  addBox('wall-right-emerald', 7.0, 3.25, 0.0, 0.45, 6.5, 14.5, emeraldWallMat);
  addBox('wall-back-white', 0.0, 3.25, -7.0, 14.5, 6.5, 0.45, whitePlasterMat);

  // Slotted Skylight Roof (4 slabs leaving a 5.2m x 4.4m central skylight aperture!)
  addBox('ceiling-north', 0.0, 6.45, -4.6, 14.5, 0.4, 4.8, whitePlasterMat);
  addBox('ceiling-south', 0.0, 6.45, 4.6, 14.5, 0.4, 4.8, whitePlasterMat);
  addBox('ceiling-west', -4.85, 6.45, 0.0, 4.7, 0.4, 4.4, whitePlasterMat);
  addBox('ceiling-east', 4.85, 6.45, 0.0, 4.7, 0.4, 4.4, whitePlasterMat);
  // Crisp dark skylight framing beams
  addBox('skylight-beam-w', -2.55, 6.32, 0.0, 0.22, 0.55, 4.5, darkFrameMat);
  addBox('skylight-beam-e', 2.55, 6.32, 0.0, 0.22, 0.55, 4.5, darkFrameMat);
  addBox('skylight-beam-mid', 0.0, 6.38, 0.0, 5.1, 0.26, 0.24, darkFrameMat);

  // 2. White Matte Architectural Pillars & Stepped Pedestals (Show GI Gradient!)
  for (const px of [-4.6, 4.6]) {
    const col = scene.createNode({
      id: `col-${px}`,
      name: `col-${px}`,
      renderable: {
        meshId: cylMesh.id,
        materialId: whitePlasterMat.id,
        localBounds: cylGeo.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    col.transform.position.set(px, 3.15, -4.4);
    col.transform.scale.set(0.95, 6.3, 0.95);
    addBox(`col-base-${px}`, px, 0.2, -4.4, 1.35, 0.4, 1.35, whitePlasterMat);
  }

  // Left Pedestal + Pure-White Marble Sphere (Bathed in Crimson GI Bounce!)
  addBox('pedestal-left', -3.7, 0.55, -1.2, 1.85, 1.1, 1.85, whitePlasterMat);
  addSphere('marble-left-crimson-gi', -3.7, 1.98, -1.2, 1.75, marbleSculptureMat);

  // Right Pedestal + Pure-White Marble Sphere (Bathed in Emerald GI Bounce!)
  addBox('pedestal-right', 3.7, 0.55, -1.2, 1.85, 1.1, 1.85, whitePlasterMat);
  addSphere('marble-right-emerald-gi', 3.7, 1.98, -1.2, 1.75, marbleSculptureMat);

  // Center Monumental Pedestal + Chrome & Brass Specular Reference Spheres
  addBox('pedestal-center', 0.0, 0.45, -3.4, 2.6, 0.9, 2.2, whitePlasterMat);
  addSphere('hero-chrome-orb', -0.68, 1.56, -3.4, 1.3, chromeMat);
  addSphere('hero-brass-orb', 0.68, 1.56, -3.4, 1.3, brassMat);

  // Glowing Accent Light Strips (Crimson-Amber Left + Cyan-Emerald Right)
  addBox('glow-bar-left', -6.68, 2.6, -1.2, 0.14, 3.6, 0.24, amberGlowMat, false);
  addBox('glow-bar-right', 6.68, 2.6, -1.2, 0.14, 3.6, 0.24, cyanGlowMat, false);

  // 3. Dynamic Gliding White Probe-Receiver Sphere (Moves between Crimson & Emerald Wings!)
  const glidingSphere = addSphere('gliding-gi-orb', 0.0, 1.85, 1.2, 1.52, marbleSculptureMat);

  // 4. TAA Sub-Pixel Anti-Aliasing Stress Architecture: Fine Brass Louver Grille + Spinning Ring
  addBox('louver-frame-top', 0.0, 4.45, -6.35, 5.2, 0.16, 0.22, darkFrameMat);
  addBox('louver-frame-bot', 0.0, 0.45, -6.35, 5.2, 0.16, 0.22, darkFrameMat);
  for (let i = 0; i < 19; i++) {
    const lx = -2.34 + i * 0.26;
    addBox(`louver-bar-${i}`, lx, 2.45, -6.35, 0.045, 3.9, 0.12, brassMat);
  }
  const kineticBars: SceneNode[] = [];
  for (let i = 0; i < 6; i++) {
    kineticBars.push(addBox(`gyro-bar-${i}`, 0, 3.4, -3.4, 0.055, 1.55, 0.055, brassMat));
  }

  // 5. 3D Irradiance Probe Volume (6 × 3 × 6 = 108 SH Probes) + Toggleable Visualizer Spheres
  const probeVolume = createIrradianceVolume({
    id: 'cornell-gallery-gi',
    boundsMin: { x: -6.4, y: 0.45, z: -6.4 },
    boundsMax: { x: 6.4, y: 5.75, z: 5.6 },
    gridX: 6,
    gridY: 3,
    gridZ: 6,
  });

  const probeVisualNodes: SceneNode[] = [];
  const pPos = { x: 0, y: 0, z: 0 };
  for (let iz = 0; iz < probeVolume.gridZ; iz++) {
    for (let iy = 0; iy < probeVolume.gridY; iy++) {
      for (let ix = 0; ix < probeVolume.gridX; ix++) {
        getProbeWorldPosition(probeVolume, ix, iy, iz, pPos);
        const node = addSphere(
          `probe-vis-${ix}-${iy}-${iz}`,
          pPos.x,
          pPos.y,
          pPos.z,
          0.32,
          marbleSculptureMat,
          false,
        );
        node.setVisible(false);
        probeVisualNodes.push(node);
      }
    }
  }

  // Analytical Bounce Reflectors & Ceiling Occluders for Instant Dynamic Re-Baking (< 0.5 ms)
  const bounceSurfaces: readonly GiBounceSurface[] = [
    // Sunlit Crimson Left Wall -> Strong Red Indirect Color Bleeding
    {
      position: { x: -6.8, y: 2.6, z: -0.5 },
      normal: { x: 1, y: 0, z: 0 },
      albedo: { r: 0.96, g: 0.12, b: 0.09, a: 1 },
      radius: 10.2,
      strength: 1.95,
      sunCoupled: true,
    },
    {
      position: { x: -6.8, y: 2.8, z: -1.2 },
      normal: { x: 1, y: 0, z: 0 },
      albedo: { r: 0.95, g: 0.16, b: 0.11, a: 1 },
      radius: 9.2,
      strength: 0.85,
      sunCoupled: false,
    },
    // Sunlit Emerald Right Wall -> Strong Emerald-Teal Indirect Color Bleeding
    {
      position: { x: 6.8, y: 2.6, z: -0.5 },
      normal: { x: -1, y: 0, z: 0 },
      albedo: { r: 0.06, g: 0.86, b: 0.64, a: 1 },
      radius: 10.2,
      strength: 1.95,
      sunCoupled: true,
    },
    {
      position: { x: 6.8, y: 2.8, z: -1.2 },
      normal: { x: -1, y: 0, z: 0 },
      albedo: { r: 0.08, g: 0.84, b: 0.66, a: 1 },
      radius: 9.2,
      strength: 0.85,
      sunCoupled: false,
    },
    // Skylight Sunlit Warm Limestone Floor Bounce -> Illuminates Ceilings & Undersides
    {
      position: { x: 0.0, y: 0.15, z: -0.6 },
      normal: { x: 0, y: 1, z: 0 },
      albedo: { r: 0.95, g: 0.9, b: 0.82, a: 1 },
      radius: 9.5,
      strength: 1.05,
      sunCoupled: true,
    },
  ];

  const occluderBoxes: readonly GiOccluderBox[] = [
    { min: { x: -7.2, y: 6.2, z: -7.2 }, max: { x: 7.2, y: 6.8, z: -2.2 }, skyOcclusion: 0.86 },
    { min: { x: -7.2, y: 6.2, z: 2.2 }, max: { x: 7.2, y: 6.8, z: 7.2 }, skyOcclusion: 0.86 },
    { min: { x: -7.2, y: 6.2, z: -2.2 }, max: { x: -2.5, y: 6.8, z: 2.2 }, skyOcclusion: 0.88 },
    { min: { x: 2.5, y: 6.2, z: -2.2 }, max: { x: 7.2, y: 6.8, z: 2.2 }, skyOcclusion: 0.88 },
  ];

  const pointEmitters: readonly GiPointEmitter[] = [
    {
      position: { x: -6.35, y: 2.6, z: -1.2 },
      color: { r: 1.0, g: 0.28, b: 0.12, a: 1 },
      intensity: 3.4,
      range: 8.5,
    },
    {
      position: { x: 6.35, y: 2.6, z: -1.2 },
      color: { r: 0.12, g: 0.95, b: 0.78, a: 1 },
      intensity: 3.4,
      range: 8.5,
    },
  ];

  const rebakeGi = (r: ForwardRenderer): void => {
    const env = r.environment;
    bakeIrradianceVolume(probeVolume, {
      sunDirection: env.sun.direction,
      sunColor: env.sun.color,
      sunIntensity: env.sun.intensity,
      skyColor: env.ambient.skyColor,
      groundColor: env.ambient.groundColor,
      ambientIntensity: env.ambient.intensity,
      bounceSurfaces,
      pointEmitters,
      occluderBoxes,
    });
  };

  const setProbeVisualsVisible = (visible: boolean): void => {
    for (let i = 0; i < probeVisualNodes.length; i++) {
      const n = probeVisualNodes[i];
      if (n) n.setVisible(visible);
    }
  };

  const updateAnimatedObjects = (_dt: number, time: number): void => {
    glidingSphere.transform.position.set(
      Math.sin(time * 0.55) * 3.85,
      1.75 + Math.sin(time * 1.1) * 0.18,
      1.25,
    );
    for (let i = 0; i < kineticBars.length; i++) {
      const bar = kineticBars[i];
      if (!bar) continue;
      const a = time * 0.65 + (i * Math.PI * 2) / kineticBars.length;
      bar.transform.position.set(
        Math.cos(a) * 1.15,
        3.35 + Math.sin(time * 1.3 + i) * 0.12,
        -3.4 + Math.sin(a) * 1.15,
      );
      bar.transform.rotation.fromEuler(0.32, a, 0.25);
    }
  };

  updateAnimatedObjects(0, 0);
  return { probeVolume, probeVisualNodes, rebakeGi, setProbeVisualsVisible, updateAnimatedObjects };
}
