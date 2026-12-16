import {
  type Mesh,
  createBoxGeometry,
  createCapsuleGeometry,
  createCylinderGeometry,
  createSphereGeometry,
} from '@ure/geometry';
import { Quaternion, Vector3 } from '@ure/math';
import { type ForwardRenderer, Material } from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { EraId } from './eras';

export interface Pelican3DRig {
  readonly root: SceneNode;
  readonly setEraStyle: (era: EraId) => void;
  readonly update: (
    dt: number,
    time: number,
    speed: number,
    jumpOffset: number,
    leanAngle: number,
    visible: boolean,
  ) => void;
}

const DEG = Math.PI / 180;

export function buildPelican3DRig(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): Pelican3DRig {
  const upload = (mesh: Mesh): Mesh => {
    renderer.uploadMesh(mesh);
    return mesh;
  };

  const sphereM = upload(
    createSphereGeometry({ radius: 0.5, widthSegments: 22, heightSegments: 16, id: 'p3d:sphere' }),
  );
  const boxM = upload(createBoxGeometry({ width: 1, height: 1, depth: 1, id: 'p3d:box' }));
  const cylM = upload(
    createCylinderGeometry({
      radiusTop: 0.5,
      radiusBottom: 0.5,
      height: 1,
      radialSegments: 22,
      id: 'p3d:cyl',
    }),
  );
  const capM = upload(
    createCapsuleGeometry({
      radius: 0.35,
      length: 0.9,
      radialSegments: 16,
      capSegments: 8,
      id: 'p3d:cap',
    }),
  );

  const registerMat = (mat: Material): Material => {
    materials.set(mat.id, mat);
    return mat;
  };

  const featherMat = registerMat(
    new Material({
      id: 'mat:p3d-feather',
      shadingModel: 'pbr',
      baseColor: { r: 0.96, g: 0.94, b: 0.89, a: 1 },
      roughness: 0.62,
      metallic: 0.04,
    }),
  );
  const wingTipMat = registerMat(
    new Material({
      id: 'mat:p3d-wingtip',
      shadingModel: 'pbr',
      baseColor: { r: 0.24, g: 0.28, b: 0.36, a: 1 },
      roughness: 0.52,
      metallic: 0.12,
    }),
  );
  const beakMat = registerMat(
    new Material({
      id: 'mat:p3d-beak',
      shadingModel: 'pbr',
      baseColor: { r: 0.98, g: 0.54, b: 0.14, a: 1 },
      roughness: 0.36,
      metallic: 0.08,
    }),
  );
  const pouchMat = registerMat(
    new Material({
      id: 'mat:p3d-pouch',
      shadingModel: 'pbr',
      baseColor: { r: 0.96, g: 0.66, b: 0.22, a: 1 },
      roughness: 0.44,
      metallic: 0.05,
    }),
  );
  const eyeMat = registerMat(
    new Material({
      id: 'mat:p3d-eye',
      shadingModel: 'pbr',
      baseColor: { r: 0.05, g: 0.06, b: 0.09, a: 1 },
      roughness: 0.14,
      metallic: 0.2,
    }),
  );
  const visorMat = registerMat(
    new Material({
      id: 'mat:p3d-visor',
      shadingModel: 'pbr',
      baseColor: { r: 0.12, g: 0.14, b: 0.18, a: 1 },
      emissiveColor: { r: 0.06, g: 0.55, b: 0.88, a: 1 },
      roughness: 0.12,
      metallic: 0.85,
    }),
  );
  const frameMat = registerMat(
    new Material({
      id: 'mat:p3d-frame',
      shadingModel: 'pbr',
      baseColor: { r: 0.82, g: 0.58, b: 0.22, a: 1 },
      emissiveColor: { r: 0.02, g: 0.01, b: 0.0, a: 1 },
      roughness: 0.28,
      metallic: 0.86,
    }),
  );
  const wheelMat = registerMat(
    new Material({
      id: 'mat:p3d-wheel',
      shadingModel: 'pbr',
      baseColor: { r: 0.16, g: 0.16, b: 0.19, a: 1 },
      emissiveColor: { r: 0.0, g: 0.0, b: 0.0, a: 1 },
      roughness: 0.48,
      metallic: 0.35,
    }),
  );
  const rimGlowMat = registerMat(
    new Material({
      id: 'mat:p3d-rimglow',
      shadingModel: 'pbr',
      baseColor: { r: 0.9, g: 0.72, b: 0.32, a: 1 },
      emissiveColor: { r: 0.4, g: 0.24, b: 0.05, a: 1 },
      roughness: 0.2,
      metallic: 0.9,
    }),
  );
  const shieldMat = registerMat(
    new Material({
      id: 'mat:p3d-cyber-shield',
      shadingModel: 'pbr',
      transmission: 0.94,
      ior: 1.12,
      refractionThickness: 0.16,
      chromaticDispersion: 0.14,
      refractionStyle: 'shield',
      refractionWaveScale: 3.6,
      refractionWaveStrength: 0.07,
      fresnelRimColor: { r: 0.22, g: 0.88, b: 1.0, a: 1 },
      fresnelRimIntensity: 0.78,
      fresnelPower: 3.6,
      refractionTint: { r: 0.9, g: 0.97, b: 1.0, a: 1 },
      intersectionEdgeWidth: 0.35,
      intersectionEdgeColor: { r: 0.35, g: 0.92, b: 1.0, a: 1 },
      intersectionEdgeIntensity: 1.15,
      doubleSided: true,
    }),
  );

  const root = scene.createNode({ id: 'p3d-root', name: 'Pelican3DRoot' });

  const makePart = (
    id: string,
    parent: SceneNode,
    mesh: Mesh,
    mat: Material,
    pos: readonly [number, number, number],
    scale: readonly [number, number, number],
    rotDeg?: readonly [number, number, number],
  ): SceneNode => {
    const node = scene.createNode({
      id,
      name: id,
      renderable: {
        meshId: mesh.id,
        materialId: mat.id,
        localBounds: mesh.bounds,
        castShadow: mat.id !== shieldMat.id,
        receiveShadow: true,
      },
    });
    node.transform.setPosition(pos[0], pos[1], pos[2]);
    node.transform.setScale(scale[0], scale[1], scale[2]);
    if (rotDeg) {
      node.transform.rotation.fromEuler(rotDeg[0] * DEG, rotDeg[1] * DEG, rotDeg[2] * DEG, 'YXZ');
    }
    parent.addChild(node);
    return node;
  };

  // --- Bicycle Assembly (faces +X) ---
  const bikeGroup = scene.createNode({ id: 'p3d-bike', name: 'Bicycle' });
  root.addChild(bikeGroup);

  const frontWheelPivot = scene.createNode({ id: 'p3d-fw-pivot', name: 'FrontWheelPivot' });
  frontWheelPivot.transform.setPosition(1.05, 0.78, 0);
  bikeGroup.addChild(frontWheelPivot);

  const rearWheelPivot = scene.createNode({ id: 'p3d-rw-pivot', name: 'RearWheelPivot' });
  rearWheelPivot.transform.setPosition(-1.02, 0.72, 0);
  bikeGroup.addChild(rearWheelPivot);

  const buildWheel = (prefix: string, pivot: SceneNode): void => {
    makePart(`${prefix}-tire`, pivot, cylM, wheelMat, [0, 0, 0], [1.45, 0.16, 1.45], [90, 0, 0]);
    makePart(`${prefix}-rim`, pivot, cylM, rimGlowMat, [0, 0, 0], [1.14, 0.19, 1.14], [90, 0, 0]);
    for (let s = 0; s < 3; s++) {
      makePart(
        `${prefix}-spoke-${s}`,
        pivot,
        boxM,
        rimGlowMat,
        [0, 0, 0],
        [1.18, 0.06, 0.22],
        [0, 0, s * 60],
      );
    }
  };
  buildWheel('p3d-fw', frontWheelPivot);
  buildWheel('p3d-rw', rearWheelPivot);

  makePart(
    'p3d-top-tube',
    bikeGroup,
    boxM,
    frameMat,
    [0.02, 1.24, 0],
    [1.7, 0.11, 0.11],
    [0, 0, 6],
  );
  makePart(
    'p3d-down-tube',
    bikeGroup,
    boxM,
    frameMat,
    [0.42, 0.96, 0],
    [1.35, 0.11, 0.11],
    [0, 0, 36],
  );
  makePart(
    'p3d-seat-tube',
    bikeGroup,
    boxM,
    frameMat,
    [-0.28, 1.05, 0],
    [0.11, 1.08, 0.11],
    [0, 0, 14],
  );
  makePart(
    'p3d-rear-stay',
    bikeGroup,
    boxM,
    frameMat,
    [-0.66, 0.95, 0],
    [1.02, 0.09, 0.22],
    [0, 0, -28],
  );
  makePart('p3d-fork', bikeGroup, boxM, frameMat, [0.96, 1.28, 0], [0.11, 1.15, 0.24], [0, 0, 16]);
  makePart(
    'p3d-handlebar',
    bikeGroup,
    cylM,
    rimGlowMat,
    [0.82, 1.84, 0],
    [0.09, 1.06, 0.09],
    [90, 0, 0],
  );
  makePart('p3d-saddle', bikeGroup, boxM, wingTipMat, [-0.42, 1.56, 0], [0.48, 0.12, 0.32]);
  const steamChimney = makePart(
    'p3d-steam-chimney',
    bikeGroup,
    cylM,
    rimGlowMat,
    [-0.96, 1.48, 0],
    [0.2, 0.62, 0.2],
  );
  makePart('p3d-headlight', bikeGroup, sphereM, rimGlowMat, [1.06, 1.72, 0], [0.28, 0.24, 0.24]);

  const crankPivot = scene.createNode({ id: 'p3d-crank', name: 'CrankPivot' });
  crankPivot.transform.setPosition(-0.08, 0.66, 0);
  bikeGroup.addChild(crankPivot);
  makePart('p3d-gear', crankPivot, cylM, rimGlowMat, [0, 0, 0], [0.46, 0.1, 0.46], [90, 0, 0]);
  makePart('p3d-pedal-l', crankPivot, boxM, beakMat, [0.24, 0, 0.28], [0.24, 0.07, 0.14]);
  makePart('p3d-pedal-r', crankPivot, boxM, beakMat, [-0.24, 0, -0.28], [0.24, 0.07, 0.14]);

  // --- Articulated 3D Pelican Rider ---
  const pelicanBody = scene.createNode({ id: 'p3d-pelican', name: 'PelicanRider' });
  pelicanBody.transform.setPosition(-0.22, 1.98, 0);
  root.addChild(pelicanBody);

  makePart(
    'p3d-torso',
    pelicanBody,
    sphereM,
    featherMat,
    [0, 0, 0],
    [1.26, 0.92, 0.88],
    [0, 0, -14],
  );
  makePart(
    'p3d-tail',
    pelicanBody,
    boxM,
    wingTipMat,
    [-0.66, 0.1, 0],
    [0.46, 0.16, 0.48],
    [0, 0, 26],
  );
  makePart(
    'p3d-neck',
    pelicanBody,
    capM,
    featherMat,
    [0.42, 0.56, 0],
    [0.58, 0.72, 0.58],
    [0, 0, -18],
  );

  const headPivot = scene.createNode({ id: 'p3d-head-pivot', name: 'HeadPivot' });
  headPivot.transform.setPosition(0.56, 1.04, 0);
  pelicanBody.addChild(headPivot);

  makePart('p3d-head', headPivot, sphereM, featherMat, [0, 0, 0], [0.68, 0.62, 0.62]);
  makePart(
    'p3d-crest',
    headPivot,
    boxM,
    featherMat,
    [-0.24, 0.28, 0],
    [0.3, 0.14, 0.22],
    [0, 0, 28],
  );
  makePart(
    'p3d-beak-top',
    headPivot,
    boxM,
    beakMat,
    [0.76, 0.04, 0],
    [1.18, 0.16, 0.28],
    [0, 0, -4],
  );
  makePart(
    'p3d-beak-pouch',
    headPivot,
    sphereM,
    pouchMat,
    [0.68, -0.14, 0],
    [1.06, 0.42, 0.34],
    [0, 0, -6],
  );
  makePart('p3d-eye-l', headPivot, sphereM, eyeMat, [0.18, 0.14, 0.26], [0.14, 0.14, 0.12]);
  makePart('p3d-eye-r', headPivot, sphereM, eyeMat, [0.18, 0.14, -0.26], [0.14, 0.14, 0.12]);
  const visorNode = makePart(
    'p3d-visor',
    headPivot,
    boxM,
    visorMat,
    [0.24, 0.13, 0],
    [0.26, 0.2, 0.68],
  );

  const leftWing = makePart(
    'p3d-wing-l',
    pelicanBody,
    sphereM,
    featherMat,
    [0.38, -0.02, 0.44],
    [1.05, 0.34, 0.22],
    [18, -22, -16],
  );
  const rightWing = makePart(
    'p3d-wing-r',
    pelicanBody,
    sphereM,
    featherMat,
    [0.38, -0.02, -0.44],
    [1.05, 0.34, 0.22],
    [-18, 22, -16],
  );
  const leftLeg = makePart(
    'p3d-leg-l',
    pelicanBody,
    capM,
    beakMat,
    [0.06, -0.78, 0.24],
    [0.24, 0.72, 0.24],
  );
  const rightLeg = makePart(
    'p3d-leg-r',
    pelicanBody,
    capM,
    beakMat,
    [0.06, -0.78, -0.24],
    [0.24, 0.72, 0.24],
  );

  const shieldBubble = scene.createNode({
    id: 'p3d-shield-bubble',
    name: 'CyberShieldBubble',
    visible: false,
    renderable: {
      meshId: sphereM.id,
      materialId: shieldMat.id,
      localBounds: sphereM.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });
  shieldBubble.transform.setPosition(0.1, 1.85, 0);
  shieldBubble.transform.setScale(4.3, 4.3, 4.3);
  root.addChild(shieldBubble);

  let wheelAngle = 0;
  const qTmp = new Quaternion();

  const setEraStyle = (era: EraId): void => {
    if (era === 2) {
      frontWheelPivot.transform.setPosition(0.95, 1.06, 0);
      frontWheelPivot.transform.setScale(1.42, 1.42, 1.0);
      rearWheelPivot.transform.setPosition(-1.05, 0.46, 0);
      rearWheelPivot.transform.setScale(0.62, 0.62, 1.0);
      steamChimney.setVisible(true);
      shieldBubble.setVisible(false);
      frameMat.baseColor.set(0.84, 0.56, 0.2, 1);
      frameMat.emissiveColor.set(0.06, 0.02, 0.0, 1);
      wheelMat.baseColor.set(0.24, 0.16, 0.1, 1);
      wheelMat.emissiveColor.set(0, 0, 0, 1);
      rimGlowMat.baseColor.set(0.95, 0.72, 0.28, 1);
      rimGlowMat.emissiveColor.set(0.45, 0.22, 0.04, 1);
      visorMat.baseColor.set(0.42, 0.26, 0.1, 1);
      visorMat.emissiveColor.set(0.32, 0.16, 0.02, 1);
      featherMat.baseColor.set(0.97, 0.93, 0.84, 1);
      featherMat.metallic = 0.04;
      visorNode.transform.setScale(0.24, 0.22, 0.66);
    } else if (era === 3) {
      frontWheelPivot.transform.setPosition(1.06, 0.76, 0);
      frontWheelPivot.transform.setScale(1.02, 1.02, 0.85);
      rearWheelPivot.transform.setPosition(-1.04, 0.76, 0);
      rearWheelPivot.transform.setScale(1.02, 1.02, 0.85);
      steamChimney.setVisible(false);
      shieldBubble.setVisible(false);
      frameMat.baseColor.set(0.1, 0.68, 0.94, 1);
      frameMat.emissiveColor.set(0.02, 0.08, 0.14, 1);
      wheelMat.baseColor.set(0.11, 0.12, 0.15, 1);
      wheelMat.emissiveColor.set(0, 0, 0, 1);
      rimGlowMat.baseColor.set(0.92, 0.95, 0.98, 1);
      rimGlowMat.emissiveColor.set(0.05, 0.12, 0.18, 1);
      visorMat.baseColor.set(0.05, 0.06, 0.09, 1);
      visorMat.emissiveColor.set(0.02, 0.06, 0.1, 1);
      featherMat.baseColor.set(0.99, 0.99, 0.98, 1);
      featherMat.metallic = 0.04;
      visorNode.transform.setScale(0.22, 0.18, 0.68);
    } else {
      frontWheelPivot.transform.setPosition(1.14, 0.78, 0);
      frontWheelPivot.transform.setScale(1.08, 1.08, 1.45);
      rearWheelPivot.transform.setPosition(-1.12, 0.78, 0);
      rearWheelPivot.transform.setScale(1.08, 1.08, 1.55);
      steamChimney.setVisible(false);
      shieldBubble.setVisible(true);
      frameMat.baseColor.set(0.12, 0.16, 0.28, 1);
      frameMat.emissiveColor.set(0.08, 0.55, 0.95, 1);
      wheelMat.baseColor.set(0.06, 0.09, 0.16, 1);
      wheelMat.emissiveColor.set(0.08, 0.42, 0.72, 1);
      rimGlowMat.baseColor.set(0.45, 0.96, 1.0, 1);
      rimGlowMat.emissiveColor.set(0.35, 1.85, 2.4, 1);
      visorMat.baseColor.set(0.15, 0.85, 1.0, 1);
      visorMat.emissiveColor.set(0.35, 1.65, 2.2, 1);
      featherMat.baseColor.set(0.86, 0.92, 1.0, 1);
      featherMat.metallic = 0.42;
      visorNode.transform.setScale(0.3, 0.22, 0.72);
    }
  };

  setEraStyle(2);

  return {
    root,
    setEraStyle,
    update(dt, time, speed, jumpOffset, leanAngle, visible) {
      root.setVisible(visible);
      if (!visible) return;

      wheelAngle -= speed * dt * 2.1;
      qTmp.fromAxisAngle(Vector3.UNIT_Z, wheelAngle);
      frontWheelPivot.transform.rotation.copy(qTmp);
      rearWheelPivot.transform.rotation.copy(qTmp);
      crankPivot.transform.rotation.copy(qTmp);

      const pedalSin = Math.sin(wheelAngle);
      const bob = Math.abs(pedalSin) * 0.07;
      root.transform.setPosition(0, jumpOffset + bob, 0);
      root.transform.rotation.fromEuler(leanAngle * 0.15, 0, jumpOffset > 0.05 ? 0.12 : 0, 'YXZ');

      leftLeg.transform.setPosition(
        0.06 + pedalSin * 0.16,
        -0.78 + Math.cos(wheelAngle) * 0.16,
        0.24,
      );
      rightLeg.transform.setPosition(
        0.06 - pedalSin * 0.16,
        -0.78 - Math.cos(wheelAngle) * 0.16,
        -0.24,
      );
      headPivot.transform.rotation.fromEuler(0, 0, Math.sin(time * 5.2) * 0.08, 'YXZ');
      leftWing.transform.rotation.fromEuler(
        (18 + Math.sin(time * 7) * 5) * DEG,
        -22 * DEG,
        -16 * DEG,
        'YXZ',
      );
      rightWing.transform.rotation.fromEuler(
        (-18 - Math.sin(time * 7) * 5) * DEG,
        22 * DEG,
        -16 * DEG,
        'YXZ',
      );

      if (shieldBubble.visibleSelf) {
        shieldMat.refractionPhase = time;
      }
    },
  };
}
