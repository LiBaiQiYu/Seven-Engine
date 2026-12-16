import {
  type Mesh,
  createBoxGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  createSpriteQuadGeometry,
} from '@ure/geometry';
import { Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type PointLightData,
  createPointLight,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import { WaterSurface, createWaterGridMesh } from '@ure/water';
import type { ChronicleArtTextures } from './art-loader';
import type { EraId } from './eras';

interface ScrollingProp {
  readonly node: SceneNode;
  x: number;
  readonly baseY: number;
  readonly z: number;
  readonly span: number;
  readonly spinSpeed: number;
}

export interface ChronicleWorld {
  readonly eraLights: readonly PointLightData[];
  readonly update: (
    dt: number,
    time: number,
    era: EraId,
    speed: number,
    jumpOffset: number,
    warpPeak: number,
  ) => void;
}

export function buildChronicleWorld(
  scene: Scene,
  renderer: ForwardRenderer,
  art: ChronicleArtTextures,
  materials: Map<string, Material>,
): ChronicleWorld {
  const reg = (m: Material): Material => {
    materials.set(m.id, m);
    return m;
  };
  const upload = (mesh: Mesh): Mesh => {
    renderer.uploadMesh(mesh);
    return mesh;
  };

  // --- Shared 2D / 2.5D Quad Meshes ---
  const bgQuadM = upload(
    createSpriteQuadGeometry({ width: 22.5, height: 12.6, id: 'world:bg-quad' }),
  );
  const spriteQuadM = upload(
    createSpriteQuadGeometry({ width: 4.5, height: 4.5, id: 'world:sprite-quad' }),
  );
  const cloudStripM = upload(
    createSpriteQuadGeometry({ width: 24.0, height: 4.8, id: 'world:cloud-strip' }),
  );
  const reedStripM = upload(
    createSpriteQuadGeometry({ width: 24.0, height: 3.1, id: 'world:reed-strip' }),
  );

  // Era 1 (2D) nodes
  const era1Root = scene.createNode({ id: 'era1-2d-root', name: 'Era1_2D' });
  const era1BgMat = reg(
    new Material({
      id: 'mat:era1-bg',
      shadingModel: 'unlit',
      baseColorTexture: art.era1Bg,
      depthWrite: false,
      uvScale: [0.5, 1],
    }),
  );
  const era1BgNode = scene.createNode({
    id: 'era1-bg',
    renderable: {
      meshId: bgQuadM.id,
      materialId: era1BgMat.id,
      localBounds: bgQuadM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  era1BgNode.transform.setPosition(0, 0, -4.0);
  era1Root.addChild(era1BgNode);

  const era1SpriteMat = reg(
    new Material({
      id: 'mat:era1-pelican',
      shadingModel: 'unlit',
      baseColorTexture: art.era1Pelican,
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
    }),
  );
  const era1PelicanNode = scene.createNode({
    id: 'era1-pelican-sprite',
    renderable: {
      meshId: spriteQuadM.id,
      materialId: era1SpriteMat.id,
      localBounds: spriteQuadM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  era1PelicanNode.transform.setPosition(-2.1, -2.55, 0);
  era1Root.addChild(era1PelicanNode);

  // Era 2 (2.5D Parallax) nodes — distinct Z depths for genuine 2.5D layering!
  const era2Root = scene.createNode({ id: 'era2-25d-root', name: 'Era2_25D', visible: false });
  const era2BgMat = reg(
    new Material({
      id: 'mat:era2-bg',
      shadingModel: 'unlit',
      baseColorTexture: art.era2Bg,
      depthWrite: false,
      uvScale: [0.5, 1],
    }),
  );
  const era2BgNode = scene.createNode({
    id: 'era2-bg',
    renderable: {
      meshId: bgQuadM.id,
      materialId: era2BgMat.id,
      localBounds: bgQuadM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  era2BgNode.transform.setPosition(0, 0, -5.0);
  era2Root.addChild(era2BgNode);

  const era2CloudsMat = reg(
    new Material({
      id: 'mat:era2-clouds',
      shadingModel: 'unlit',
      baseColorTexture: art.era2Clouds,
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      uvScale: [1.5, 1],
    }),
  );
  const era2CloudsNode = scene.createNode({
    id: 'era2-clouds',
    renderable: {
      meshId: cloudStripM.id,
      materialId: era2CloudsMat.id,
      localBounds: cloudStripM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  era2CloudsNode.transform.setPosition(0, 2.2, -2.2);
  era2Root.addChild(era2CloudsNode);

  const era2SpriteMat = reg(
    new Material({
      id: 'mat:era2-pelican',
      shadingModel: 'unlit',
      baseColorTexture: art.era2Pelican,
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
    }),
  );
  const era2PelicanNode = scene.createNode({
    id: 'era2-pelican-sprite',
    renderable: {
      meshId: spriteQuadM.id,
      materialId: era2SpriteMat.id,
      localBounds: spriteQuadM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  era2PelicanNode.transform.setPosition(-2.0, -2.25, 0);
  era2Root.addChild(era2PelicanNode);

  const era2ReedsMat = reg(
    new Material({
      id: 'mat:era2-reeds',
      shadingModel: 'unlit',
      baseColorTexture: art.era2Reeds,
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      uvScale: [2.8, 1],
    }),
  );
  const era2ReedsNode = scene.createNode({
    id: 'era2-reeds',
    renderable: {
      meshId: reedStripM.id,
      materialId: era2ReedsMat.id,
      localBounds: reedStripM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  era2ReedsNode.transform.setPosition(0, -4.6, 1.8);
  era2Root.addChild(era2ReedsNode);

  // --- Shared 3D World Root (Eras 3, 4, 5) ---
  const world3DRoot = scene.createNode({ id: 'world-3d-root', name: 'World3D', visible: false });
  const boxM = upload(createBoxGeometry({ width: 1, height: 1, depth: 1, id: 'w3d:box' }));
  const cylM = upload(
    createCylinderGeometry({
      radiusTop: 0.5,
      radiusBottom: 0.5,
      height: 1,
      radialSegments: 20,
      id: 'w3d:cyl',
    }),
  );
  const sphereM = upload(
    createSphereGeometry({ radius: 0.5, widthSegments: 16, heightSegments: 12, id: 'w3d:sphere' }),
  );

  const deckM = upload(
    createPlaneGeometry({
      width: 120,
      depth: 7.4,
      widthSegments: 1,
      depthSegments: 1,
      id: 'w3d:deck',
    }),
  );
  const deckMat = reg(
    new Material({
      id: 'mat:w3d-deck',
      shadingModel: 'pbr',
      baseColorTexture: art.roadTex,
      baseColor: { r: 0.85, g: 0.85, b: 0.88, a: 1 },
      roughness: 0.65,
      metallic: 0.15,
      uvScale: [16, 1],
    }),
  );
  const deckNode = scene.createNode({
    id: 'w3d-deck',
    renderable: {
      meshId: deckM.id,
      materialId: deckMat.id,
      localBounds: deckM.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });
  deckNode.transform.setPosition(0, 0, 0);
  world3DRoot.addChild(deckNode);

  const railMat = reg(
    new Material({
      id: 'mat:w3d-rail',
      shadingModel: 'pbr',
      baseColor: { r: 0.72, g: 0.54, b: 0.24, a: 1 },
      emissiveColor: { r: 0.04, g: 0.02, b: 0.0, a: 1 },
      roughness: 0.34,
      metallic: 0.82,
    }),
  );
  for (const side of [-1, 1]) {
    const rail = scene.createNode({
      id: `w3d-rail-${side > 0 ? 'f' : 'b'}`,
      renderable: {
        meshId: boxM.id,
        materialId: railMat.id,
        localBounds: boxM.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    rail.transform.setPosition(0, 0.42, side * 3.6);
    rail.transform.setScale(120, 0.22, 0.22);
    world3DRoot.addChild(rail);
  }

  // Era 3 (Steam Clockwork): Rotating brass gears + Victorian streetlamps
  const steamGroup = scene.createNode({ id: 'w3d-steam-group', visible: false });
  world3DRoot.addChild(steamGroup);
  const brassGearMat = reg(
    new Material({
      id: 'mat:w3d-brass-gear',
      shadingModel: 'pbr',
      baseColor: { r: 0.86, g: 0.58, b: 0.22, a: 1 },
      emissiveColor: { r: 0.14, g: 0.06, b: 0.01, a: 1 },
      roughness: 0.26,
      metallic: 0.9,
    }),
  );
  const lampGlowMat = reg(
    new Material({
      id: 'mat:w3d-lamp-glow',
      shadingModel: 'pbr',
      baseColor: { r: 1.0, g: 0.84, b: 0.48, a: 1 },
      emissiveColor: { r: 2.2, g: 1.35, b: 0.42, a: 1 },
      roughness: 0.2,
    }),
  );
  const steamProps: ScrollingProp[] = [];
  for (let i = 0; i < 8; i++) {
    const x = -28 + i * 9;
    const gear = scene.createNode({ id: `steam-gear-${i}` });
    gear.transform.setPosition(x, 2.2 + (i % 2) * 1.4, -7.8 - (i % 3) * 1.6);
    const hub = scene.createNode({
      id: `steam-gear-hub-${i}`,
      renderable: {
        meshId: cylM.id,
        materialId: brassGearMat.id,
        localBounds: cylM.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    hub.transform.setScale(4.4, 0.35, 4.4);
    hub.transform.rotation.fromEuler(Math.PI * 0.5, 0, 0, 'YXZ');
    gear.addChild(hub);
    for (let t = 0; t < 4; t++) {
      const tooth = scene.createNode({
        id: `steam-gear-tooth-${i}-${t}`,
        renderable: {
          meshId: boxM.id,
          materialId: brassGearMat.id,
          localBounds: boxM.bounds,
          castShadow: false,
          receiveShadow: true,
        },
      });
      tooth.transform.setScale(5.2, 0.52, 0.44);
      tooth.transform.rotation.fromEuler(0, 0, (t * Math.PI) / 4, 'YXZ');
      gear.addChild(tooth);
    }
    steamGroup.addChild(gear);
    steamProps.push({
      node: gear,
      x,
      baseY: 2.2 + (i % 2) * 1.4,
      z: -7.8 - (i % 3) * 1.6,
      span: 72,
      spinSpeed: i % 2 === 0 ? 0.65 : -0.55,
    });

    const lampPost = scene.createNode({ id: `steam-lamp-${i}` });
    const pole = scene.createNode({
      id: `steam-pole-${i}`,
      renderable: {
        meshId: cylM.id,
        materialId: brassGearMat.id,
        localBounds: cylM.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    pole.transform.setPosition(0, 2.1, 0);
    pole.transform.setScale(0.18, 4.2, 0.18);
    lampPost.addChild(pole);
    const bulb = scene.createNode({
      id: `steam-bulb-${i}`,
      renderable: {
        meshId: sphereM.id,
        materialId: lampGlowMat.id,
        localBounds: sphereM.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    bulb.transform.setPosition(0, 4.3, 0);
    bulb.transform.setScale(0.62, 0.62, 0.62);
    lampPost.addChild(bulb);
    steamGroup.addChild(lampPost);
    steamProps.push({ node: lampPost, x: x + 4.5, baseY: 0, z: -3.6, span: 72, spinSpeed: 0 });
  }

  // Era 4 (Coastal Highway): Real `@ure/water` Gerstner Ocean + Bridge Arches + Palm Trees
  const coastalGroup = scene.createNode({ id: 'w3d-coastal-group', visible: false });
  world3DRoot.addChild(coastalGroup);

  const waterSurface = new WaterSurface({ baseLevel: -3.2, preset: 'coastal', chopScale: 0.9 });
  const waterMesh = upload(
    createWaterGridMesh({
      id: 'pelican:coastal-ocean',
      width: 120,
      depth: 96,
      segmentsX: 88,
      segmentsZ: 64,
      maxWaveHeightMargin: 2.5,
    }),
  );
  const waterMat = reg(
    new Material({
      id: 'mat:pelican-ocean',
      shadingModel: 'water',
      ssrIntensity: 0.85,
      water: {
        shallowColor: { r: 0.05, g: 0.48, b: 0.56, a: 1 },
        deepColor: { r: 0.01, g: 0.12, b: 0.28, a: 1 },
        absorptionRgb: [0.38, 0.13, 0.07],
        ior: 1.333,
        fresnelF0: 0.02,
        fresnelPower: 5.0,
        refractionStrength: 0.55,
        chromaticDispersion: 0.2,
        normalDetailScaleA: 0.45,
        normalDetailScaleB: 1.25,
        normalDetailStrength: 0.55,
        normalScrollA: [0.14, 0.06],
        normalScrollB: [-0.09, 0.15],
        causticsScale: 0.75,
        causticsIntensity: 0.65,
        causticsSpeed: 0.85,
        causticsDepthFade: 0.25,
        foamCrestThreshold: 0.52,
        foamCrestIntensity: 0.72,
        foamShoreWidth: 0.35,
        foamShoreIntensity: 0.45,
        foamNoiseScale: 1.0,
        shoreWaveDamping: 0.75,
      },
    }),
  );
  if (waterMat.water) {
    waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
  }
  const oceanNode = scene.createNode({
    id: 'w3d-ocean',
    renderable: {
      meshId: waterMesh.id,
      materialId: waterMat.id,
      localBounds: waterMesh.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });
  oceanNode.transform.setPosition(0, -3.2, -10);
  coastalGroup.addChild(oceanNode);

  const seabedMat = reg(
    new Material({
      id: 'mat:pelican-seabed',
      shadingModel: 'pbr',
      baseColor: { r: 0.52, g: 0.46, b: 0.34, a: 1 },
      roughness: 0.92,
    }),
  );
  const seabedM = upload(createPlaneGeometry({ width: 130, depth: 110, id: 'w3d:seabed' }));
  const seabedNode = scene.createNode({
    id: 'w3d-seabed',
    renderable: {
      meshId: seabedM.id,
      materialId: seabedMat.id,
      localBounds: seabedM.bounds,
      castShadow: false,
      receiveShadow: true,
    },
  });
  seabedNode.transform.setPosition(0, -7.2, -10);
  coastalGroup.addChild(seabedNode);

  const archMat = reg(
    new Material({
      id: 'mat:w3d-coastal-arch',
      shadingModel: 'pbr',
      baseColor: { r: 0.92, g: 0.95, b: 0.98, a: 1 },
      roughness: 0.35,
      metallic: 0.25,
    }),
  );
  const trunkMat = reg(
    new Material({
      id: 'mat:w3d-trunk',
      shadingModel: 'pbr',
      baseColor: { r: 0.44, g: 0.28, b: 0.16, a: 1 },
      roughness: 0.85,
    }),
  );
  const foliageMat = reg(
    new Material({
      id: 'mat:w3d-palm',
      shadingModel: 'pbr',
      baseColor: { r: 0.12, g: 0.56, b: 0.26, a: 1 },
      roughness: 0.68,
    }),
  );
  const coastalProps: ScrollingProp[] = [];
  for (let i = 0; i < 6; i++) {
    const x = -25 + i * 11;
    const arch = scene.createNode({ id: `coastal-arch-${i}` });
    for (const s of [-1, 1]) {
      const col = scene.createNode({
        id: `coastal-col-${i}-${s}`,
        renderable: {
          meshId: boxM.id,
          materialId: archMat.id,
          localBounds: boxM.bounds,
          castShadow: true,
          receiveShadow: true,
        },
      });
      col.transform.setPosition(0, 3.0, s * 3.8);
      col.transform.setScale(0.36, 6.2, 0.36);
      arch.addChild(col);
    }
    const beam = scene.createNode({
      id: `coastal-beam-${i}`,
      renderable: {
        meshId: boxM.id,
        materialId: archMat.id,
        localBounds: boxM.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    beam.transform.setPosition(0, 6.0, 0);
    beam.transform.setScale(0.38, 0.36, 8.0);
    arch.addChild(beam);

    // Bridge-side coastal planter pier + palm tree trunk + layered frond crown (no floating blobs!)
    const pier = scene.createNode({
      id: `coastal-pier-${i}`,
      renderable: {
        meshId: cylM.id,
        materialId: archMat.id,
        localBounds: cylM.bounds,
        castShadow: false,
        receiveShadow: true,
      },
    });
    pier.transform.setPosition(3.2, -1.7, -5.2);
    pier.transform.setScale(1.8, 3.6, 1.8);
    arch.addChild(pier);

    const trunk = scene.createNode({
      id: `coastal-trunk-${i}`,
      renderable: {
        meshId: cylM.id,
        materialId: trunkMat.id,
        localBounds: cylM.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    trunk.transform.setPosition(3.2, 1.45, -5.2);
    trunk.transform.setScale(0.34, 2.9, 0.34);
    arch.addChild(trunk);

    const crown = scene.createNode({
      id: `coastal-palm-${i}`,
      renderable: {
        meshId: sphereM.id,
        materialId: foliageMat.id,
        localBounds: sphereM.bounds,
        castShadow: true,
        receiveShadow: true,
      },
    });
    crown.transform.setPosition(3.2, 3.1, -5.2);
    crown.transform.setScale(2.15, 0.9, 2.15);
    arch.addChild(crown);

    coastalGroup.addChild(arch);
    coastalProps.push({ node: arch, x, baseY: 0, z: 0, span: 66, spinSpeed: 0 });
  }

  // Era 5 (Cyber Singularity Future): Glowing neon skyway arches & monoliths
  const cyberGroup = scene.createNode({ id: 'w3d-cyber-group', visible: false });
  world3DRoot.addChild(cyberGroup);
  const cyberCyanMat = reg(
    new Material({
      id: 'mat:w3d-cyber-cyan',
      shadingModel: 'pbr',
      baseColor: { r: 0.14, g: 0.85, b: 1.0, a: 1 },
      emissiveColor: { r: 0.25, g: 1.65, b: 2.35, a: 1 },
      roughness: 0.15,
      metallic: 0.85,
    }),
  );
  const cyberMagentaMat = reg(
    new Material({
      id: 'mat:w3d-cyber-magenta',
      shadingModel: 'pbr',
      baseColor: { r: 0.72, g: 0.22, b: 1.0, a: 1 },
      emissiveColor: { r: 1.45, g: 0.32, b: 2.2, a: 1 },
      roughness: 0.15,
      metallic: 0.85,
    }),
  );
  const cyberMonolithMat = reg(
    new Material({
      id: 'mat:w3d-cyber-monolith',
      shadingModel: 'pbr',
      baseColor: { r: 0.07, g: 0.09, b: 0.16, a: 1 },
      roughness: 0.18,
      metallic: 0.88,
    }),
  );
  const cyberProps: ScrollingProp[] = [];
  for (let i = 0; i < 8; i++) {
    const x = -28 + i * 9.5;
    const gate = scene.createNode({ id: `cyber-gate-${i}` });
    const glowM = i % 2 === 0 ? cyberCyanMat : cyberMagentaMat;
    // Tall neon pylon on far side (-Z) only so near camera line-of-sight stays unobstructed!
    const pylon = scene.createNode({
      id: `cyber-pylon-${i}`,
      renderable: {
        meshId: boxM.id,
        materialId: cyberMonolithMat.id,
        localBounds: boxM.bounds,
        castShadow: false,
        receiveShadow: true,
      },
    });
    pylon.transform.setPosition(0, 3.3, -4.4);
    pylon.transform.setScale(0.55, 6.8, 0.55);
    gate.addChild(pylon);

    const strip = scene.createNode({
      id: `cyber-strip-${i}`,
      renderable: {
        meshId: boxM.id,
        materialId: glowM.id,
        localBounds: boxM.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    strip.transform.setPosition(0, 3.3, -4.08);
    strip.transform.setScale(0.14, 6.4, 0.12);
    gate.addChild(strip);

    // Low glowing kerb beacon on near side (+Z)
    const kerb = scene.createNode({
      id: `cyber-kerb-${i}`,
      renderable: {
        meshId: boxM.id,
        materialId: glowM.id,
        localBounds: boxM.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    kerb.transform.setPosition(0, 0.52, 3.6);
    kerb.transform.setScale(2.4, 0.18, 0.16);
    gate.addChild(kerb);

    const tower = scene.createNode({
      id: `cyber-tower-${i}`,
      renderable: {
        meshId: boxM.id,
        materialId: cyberMonolithMat.id,
        localBounds: boxM.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    tower.transform.setPosition(0, 4.5 + (i % 3) * 2.2, -16 - (i % 3) * 4);
    tower.transform.setScale(1.8, 12 + (i % 3) * 5, 1.8);
    gate.addChild(tower);

    cyberGroup.addChild(gate);
    cyberProps.push({ node: gate, x, baseY: 0, z: 0, span: 76, spinSpeed: 0 });
  }

  const eraLights: PointLightData[] = [
    createPointLight(
      { x: -4, y: 4.2, z: -3.2 },
      { r: 1, g: 0.72, b: 0.35, a: 1 },
      10,
      22,
      'era-l0',
    ),
    createPointLight({ x: 4, y: 4.2, z: 3.2 }, { r: 0.2, g: 0.85, b: 1, a: 1 }, 10, 22, 'era-l1'),
  ];

  let scrollDistance = 0;

  return {
    eraLights,
    update(dt, time, era, speed, jumpOffset, warpPeak) {
      scrollDistance += speed * dt;

      era1Root.setVisible(era === 0);
      era2Root.setVisible(era === 1);
      world3DRoot.setVisible(era >= 2);
      steamGroup.setVisible(era === 2);
      coastalGroup.setVisible(era === 3);
      cyberGroup.setVisible(era === 4);

      if (era === 0) {
        era1BgMat.uvOffset[0] = (scrollDistance * 0.016) % 1;
        const bounce = Math.abs(Math.sin(scrollDistance * 1.8)) * 0.14;
        const squash = jumpOffset > 0.05 ? 1.07 : 1.0 - bounce * 0.14;
        era1PelicanNode.transform.setPosition(
          -1.4 + warpPeak * 1.4,
          -2.45 + jumpOffset * 0.9 + bounce,
          0,
        );
        era1PelicanNode.transform.setScale(1 / squash, squash, 1);
        era1PelicanNode.transform.rotation.fromAxisAngle(
          Vector3.UNIT_Z,
          Math.sin(scrollDistance * 1.8) * 0.045 + jumpOffset * 0.08,
        );
      } else if (era === 1) {
        era2BgMat.uvOffset[0] = (scrollDistance * 0.014) % 1;
        era2CloudsMat.uvOffset[0] = (scrollDistance * 0.045 + time * 0.015) % 1;
        era2ReedsMat.uvOffset[0] = (scrollDistance * 0.125) % 1;
        const glide = Math.sin(scrollDistance * 1.65) * 0.11;
        era2PelicanNode.transform.setPosition(
          -1.35 + warpPeak * 1.4,
          -2.2 + jumpOffset * 0.95 + glide,
          0,
        );
        era2PelicanNode.transform.rotation.fromAxisAngle(
          Vector3.UNIT_Z,
          Math.sin(scrollDistance * 1.65) * 0.035 + jumpOffset * 0.07,
        );
      } else {
        deckMat.uvOffset[0] = (scrollDistance * 0.135) % 1;

        if (era === 2) {
          deckMat.baseColor.set(0.68, 0.52, 0.38, 1);
          deckMat.roughness = 0.72;
          deckMat.metallic = 0.22;
          railMat.baseColor.set(0.84, 0.56, 0.2, 1);
          railMat.emissiveColor.set(0.08, 0.03, 0.0, 1);
          if (eraLights[0]) {
            Object.assign(eraLights[0].color, { r: 1.0, g: 0.68, b: 0.28, a: 1 });
            eraLights[0].intensity = 14;
          }
          if (eraLights[1]) {
            Object.assign(eraLights[1].color, { r: 1.0, g: 0.54, b: 0.22, a: 1 });
            eraLights[1].intensity = 10;
          }
        } else if (era === 3) {
          deckMat.baseColor.set(0.92, 0.94, 0.98, 1);
          deckMat.roughness = 0.62;
          deckMat.metallic = 0.08;
          railMat.baseColor.set(0.9, 0.94, 0.98, 1);
          railMat.emissiveColor.set(0.01, 0.03, 0.05, 1);
          if (waterMat.water) waterMat.water.time = time;
          if (eraLights[0]) eraLights[0].intensity = 3;
          if (eraLights[1]) eraLights[1].intensity = 3;
        } else {
          deckMat.baseColor.set(0.18, 0.22, 0.34, 1);
          deckMat.roughness = 0.16;
          deckMat.metallic = 0.85;
          railMat.baseColor.set(0.25, 0.9, 1.0, 1);
          railMat.emissiveColor.set(0.22, 1.35, 2.0, 1);
          if (eraLights[0]) {
            Object.assign(eraLights[0].color, { r: 0.18, g: 0.85, b: 1.0, a: 1 });
            eraLights[0].intensity = 22;
          }
          if (eraLights[1]) {
            Object.assign(eraLights[1].color, { r: 0.88, g: 0.28, b: 1.0, a: 1 });
            eraLights[1].intensity = 22;
          }
        }

        const activeProps = era === 2 ? steamProps : era === 3 ? coastalProps : cyberProps;
        for (const p of activeProps) {
          p.x -= speed * dt;
          if (p.x < -p.span * 0.5) p.x += p.span;
          p.node.transform.setPosition(p.x, p.baseY, p.z);
          if (p.spinSpeed !== 0) {
            p.node.transform.rotation.fromAxisAngle(Vector3.UNIT_Z, time * p.spinSpeed);
          }
        }
      }
    },
  };
}
