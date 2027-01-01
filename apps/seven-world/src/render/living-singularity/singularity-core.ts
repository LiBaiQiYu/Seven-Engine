import { createSphereGeometry } from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type PointLightData,
  type RenderSubmissionItem,
  type TextureHandle,
  createPointLight,
} from '@ure/renderer-core';
import {
  buildErgosphereCoronaAndJetMesh,
  buildPhotonRingShellMesh,
  buildThickAccretionDiskMesh,
} from './black-hole-geometry';
import { createBhCoronaShaderExtension } from './bh-corona-shader';
import type { GravityField } from './gravity-field';
import { createPhotonRingShaderExtension } from './photon-ring-shader';
import { createSingularityDiskShaderExtension } from './singularity-disk-shader';
import { type SingularityCoreState } from './singularity-types';

/**
 * V6 Multi-Layer True 3D Black Hole renderer (ZERO `hero.yaw`, ZERO camera billboarding!):
 * 1. Opaque pitch-black Event Horizon sphere (`depthWrite: true` occludes far-side disks!)
 * 2. Razor-thin 3D grazing Photon Ring shell (`sw.ls.v6.photon-ring`)
 * 3. Closed thick 3D Inner Accretion Disk (fast Keplerian spin, light lag from `gravity.innerDisk`)
 * 4. Closed thick 3D Outer Accretion Disk (slower spin, heavy lag & plane tilt from `gravity.outerDisk`)
 * 5. Volumetric Ergosphere Corona & bipolar Relativistic Polar Jets along `gravity.source.spinAxis`
 * + Optional `DistortionRenderPass` surge sphere during cast/Black Hole channel & local point light.
 */
export class SingularityCore {
  private readonly horizonMesh: MeshHandle;
  private readonly horizonMat: Material;
  private readonly photonRingMesh: MeshHandle;
  private readonly photonRingMats: Material[] = [];
  private readonly innerDiskMesh: MeshHandle;
  private readonly innerDiskMats: Material[] = [];
  private readonly outerDiskMesh: MeshHandle;
  private readonly outerDiskMats: Material[] = [];
  private readonly coronaMesh: MeshHandle;
  private readonly coronaMats: Material[] = [];
  private readonly warpMesh: MeshHandle;
  private readonly warpMaterials: Material[] = [];
  private readonly localLights: PointLightData[] = [];
  private readonly horizonMatrices: Matrix4[] = [];
  private readonly photonMatrices: Matrix4[] = [];
  private readonly innerDiskMatrices: Matrix4[] = [];
  private readonly outerDiskMatrices: Matrix4[] = [];
  private readonly coronaMatrices: Matrix4[] = [];
  private readonly warpMatrices: Matrix4[] = [];
  private readonly scratchAxis = new Vector3(0, 1, 0);
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly identity = new Matrix4();

  public constructor(renderer: ForwardRenderer, whirlpoolFlowTex: TextureHandle, maxSlots = 2) {
    this.horizonMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 1.0,
        widthSegments: 24,
        heightSegments: 18,
        id: 'sw.ls.v6.horizon',
      }),
    );
    this.horizonMat = new Material({
      id: 'sw.ls.v6.mat.horizon',
      shadingModel: 'unlit',
      baseColor: { r: 0, g: 0, b: 0, a: 1 },
      emissiveColor: { r: 0, g: 0, b: 0, a: 1 },
      depthTest: true,
      depthWrite: true,
      castShadow: false,
      receiveShadow: false,
    });

    this.photonRingMesh = renderer.uploadMesh(buildPhotonRingShellMesh('sw.ls.v6.photonRing'));
    this.innerDiskMesh = renderer.uploadMesh(
      buildThickAccretionDiskMesh('sw.ls.v6.innerDisk', 0.21, 0.45, 0.024, 0.042, 13, 49),
    );
    this.outerDiskMesh = renderer.uploadMesh(
      buildThickAccretionDiskMesh('sw.ls.v6.outerDisk', 0.35, 0.78, 0.036, 0.068, 13, 49),
    );
    this.coronaMesh = renderer.uploadMesh(buildErgosphereCoronaAndJetMesh('sw.ls.v6.coronaJets'));
    this.warpMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.58,
        widthSegments: 22,
        heightSegments: 14,
        id: 'sw.ls.v6.warpSphere',
      }),
    );

    const diskExt = createSingularityDiskShaderExtension();
    const photonExt = createPhotonRingShaderExtension();
    const coronaExt = createBhCoronaShaderExtension();

    for (let i = 0; i < maxSlots; i++) {
      const p0 = this.photonRingMats[0];
      this.photonRingMats.push(
        i === 0 || !p0
          ? new Material({
              id: `sw.ls.v6.mat.photonRing.${i}`,
              shadingModel: 'unlit',
              baseColor: { r: 1, g: 1, b: 1, a: 1 },
              alphaMode: 'blend',
              blendMode: 'additive',
              depthTest: true,
              depthWrite: false,
              castShadow: false,
              receiveShadow: false,
              shaderExtension: photonExt,
            })
          : p0.clone(`sw.ls.v6.mat.photonRing.${i}`),
      );

      const id0 = this.innerDiskMats[0];
      this.innerDiskMats.push(
        i === 0 || !id0
          ? new Material({
              id: `sw.ls.v6.mat.innerDisk.${i}`,
              shadingModel: 'unlit',
              baseColor: { r: 1, g: 1, b: 1, a: 1 },
              baseColorTexture: whirlpoolFlowTex,
              alphaMode: 'blend',
              blendMode: 'alpha',
              doubleSided: false,
              depthTest: true,
              depthWrite: false,
              castShadow: false,
              receiveShadow: false,
              shaderExtension: diskExt,
            })
          : id0.clone(`sw.ls.v6.mat.innerDisk.${i}`),
      );

      const od0 = this.outerDiskMats[0];
      this.outerDiskMats.push(
        i === 0 || !od0
          ? new Material({
              id: `sw.ls.v6.mat.outerDisk.${i}`,
              shadingModel: 'unlit',
              baseColor: { r: 1, g: 1, b: 1, a: 1 },
              baseColorTexture: whirlpoolFlowTex,
              alphaMode: 'blend',
              blendMode: 'alpha',
              doubleSided: false,
              depthTest: true,
              depthWrite: false,
              castShadow: false,
              receiveShadow: false,
              shaderExtension: diskExt,
            })
          : od0.clone(`sw.ls.v6.mat.outerDisk.${i}`),
      );

      const c0 = this.coronaMats[0];
      this.coronaMats.push(
        i === 0 || !c0
          ? new Material({
              id: `sw.ls.v6.mat.corona.${i}`,
              shadingModel: 'unlit',
              baseColor: { r: 1, g: 1, b: 1, a: 1 },
              alphaMode: 'blend',
              blendMode: 'additive',
              doubleSided: true,
              depthTest: true,
              depthWrite: false,
              castShadow: false,
              receiveShadow: false,
              shaderExtension: coronaExt,
            })
          : c0.clone(`sw.ls.v6.mat.corona.${i}`),
      );

      this.warpMaterials.push(
        new Material({
          id: `sw.ls.v6.mat.warp.${i}`,
          shadingModel: 'distortion',
          cullMode: 'back',
          distortionMode: 'vortex',
          distortionStrength: 0.14,
          distortionSwirl: 1.5,
          distortionHorizonRadius: 0,
          distortionRingColor: { r: 0.92, g: 0.58, b: 0.94, a: 1 },
          distortionRingIntensity: 0.08,
          distortionChromatic: 0.08,
          distortionPhase: 0,
        }),
      );

      const light = createPointLight(
        { x: 0, y: 2.0, z: 0 },
        { r: 0.92, g: 0.62, b: 0.95, a: 1 },
        0,
        7.5,
        `sw-ls-core-light-${i}`,
      );
      light.enabled = false;
      renderer.environment.pointLights.push(light);
      this.localLights.push(light);

      this.horizonMatrices.push(new Matrix4());
      this.photonMatrices.push(new Matrix4());
      this.innerDiskMatrices.push(new Matrix4());
      this.outerDiskMatrices.push(new Matrix4());
      this.coronaMatrices.push(new Matrix4());
      this.warpMatrices.push(new Matrix4());
    }
  }

  public beginFrame(): void {
    for (let i = 0; i < this.localLights.length; i++) {
      const l = this.localLights[i];
      if (l) l.enabled = false;
    }
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const items: RenderSubmissionItem[] = [
      { mesh: this.horizonMesh, material: this.horizonMat, worldMatrix: this.identity },
    ];
    if (this.photonRingMats[0]) {
      items.push({
        mesh: this.photonRingMesh,
        material: this.photonRingMats[0],
        worldMatrix: this.identity,
      });
    }
    if (this.innerDiskMats[0]) {
      items.push({
        mesh: this.innerDiskMesh,
        material: this.innerDiskMats[0],
        worldMatrix: this.identity,
      });
    }
    if (this.outerDiskMats[0]) {
      items.push({
        mesh: this.outerDiskMesh,
        material: this.outerDiskMats[0],
        worldMatrix: this.identity,
      });
    }
    if (this.coronaMats[0]) {
      items.push({
        mesh: this.coronaMesh,
        material: this.coronaMats[0],
        worldMatrix: this.identity,
      });
    }
    if (this.warpMaterials[0]) {
      items.push({
        mesh: this.warpMesh,
        material: this.warpMaterials[0],
        worldMatrix: this.identity,
      });
    }
    return items;
  }

  public updateState(
    state: SingularityCoreState,
    dt: number,
    isCasting: boolean,
    isChanneling: boolean,
    hitFlash: number,
    fluidSwirlSpeed = 1.4,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const damp = safeDt > 0 ? 1 - Math.exp(-safeDt * 8.0) : 1;
    state.castEnergy += ((isCasting ? 1 : 0) - state.castEnergy) * damp;
    state.channelEnergy += ((isChanneling ? 1 : 0) - state.channelEnergy) * damp;

    const targetRadius = 0.145 + state.castEnergy * 0.025 + state.channelEnergy * 0.095;
    const targetSwirl =
      1.8 + fluidSwirlSpeed * 0.72 + state.castEnergy * 2.0 + state.channelEnergy * 5.0;
    const targetGlow =
      1.05 +
      Math.min(0.45, fluidSwirlSpeed * 0.12) +
      state.castEnergy * 0.42 +
      state.channelEnergy * 1.1 +
      hitFlash * 0.35;
    const targetLight = 1.6 + state.castEnergy * 1.35 + state.channelEnergy * 3.8;

    state.horizonRadius += (targetRadius - state.horizonRadius) * damp;
    state.swirlSpeed += (targetSwirl - state.swirlSpeed) * damp;
    state.glowIntensity += (targetGlow - state.glowIntensity) * damp;
    state.pointLightIntensity += (targetLight - state.pointLightIntensity) * damp;
  }

  public appendEffects(
    out: RenderSubmissionItem[],
    slotIndex: number,
    gravity: GravityField,
    heroScale: number,
    simTimeSec: number,
    state: SingularityCoreState,
    camX: number,
    camY: number,
    camZ: number,
    fluidSwirlSpeed: number,
    enableDistortion: boolean,
    enableLight: boolean,
    refractionEnabled: boolean,
  ): void {
    const s = gravity.source;
    const hr = state.horizonRadius * heroScale;
    const diskScale = heroScale * (state.horizonRadius / 0.155);

    // Layer 1: Opaque pitch-black Event Horizon sphere (writes true 3D depth)
    const hMat = this.horizonMatrices[slotIndex];
    if (hMat) {
      this.scratchQuat.identity();
      this.scratchScale.set(hr, hr, hr);
      hMat.compose({ x: s.x, y: s.y, z: s.z }, this.scratchQuat, this.scratchScale);
      out.push({
        mesh: this.horizonMesh,
        material: this.horizonMat,
        worldMatrix: hMat,
        castShadow: false,
        renderOrder: 8,
      });
    }

    // Layer 2: Razor-thin 3D grazing Photon Ring shell
    const pMat = this.photonRingMats[slotIndex];
    const pMatrix = this.photonMatrices[slotIndex];
    if (pMat && pMatrix) {
      const pr = hr * 1.18;
      this.scratchQuat.identity();
      this.scratchScale.set(pr, pr, pr);
      pMatrix.compose({ x: s.x, y: s.y, z: s.z }, this.scratchQuat, this.scratchScale);
      const ext = pMat.shaderExtension;
      if (ext) {
        const u = ext.uniforms;
        u[0] = s.x;
        u[1] = s.y;
        u[2] = s.z;
        u[3] = simTimeSec;
        u[4] = s.spinAxisX;
        u[5] = s.spinAxisY;
        u[6] = s.spinAxisZ;
        u[7] = state.glowIntensity;
        u[8] = camX;
        u[9] = camY;
        u[10] = camZ;
        u[11] = state.channelEnergy;
      }
      out.push({
        mesh: this.photonRingMesh,
        material: pMat,
        worldMatrix: pMatrix,
        castShadow: false,
        renderOrder: 9,
      });
    }

    // Layer 3: Thick 3D Inner Accretion Disk (fast Keplerian spin, light lag)
    this.submitDisk(
      out,
      this.innerDiskMesh,
      this.innerDiskMats[slotIndex],
      this.innerDiskMatrices[slotIndex],
      gravity.innerDisk,
      0,
      0.96,
      diskScale,
      simTimeSec,
      state,
      s.x,
      s.y,
      s.z,
      camX,
      camY,
      camZ,
      fluidSwirlSpeed,
      10,
    );

    // Layer 4: Thick 3D Outer Accretion Disk (slower spin, heavy momentum & plane lag)
    this.submitDisk(
      out,
      this.outerDiskMesh,
      this.outerDiskMats[slotIndex],
      this.outerDiskMatrices[slotIndex],
      gravity.outerDisk,
      1,
      0.76,
      diskScale,
      simTimeSec,
      state,
      s.x,
      s.y,
      s.z,
      camX,
      camY,
      camZ,
      fluidSwirlSpeed,
      11,
    );

    // Layer 5: Volumetric Ergosphere Corona & bipolar Relativistic Polar Jets along spinAxis
    const cMat = this.coronaMats[slotIndex];
    const cMatrix = this.coronaMatrices[slotIndex];
    if (cMat && cMatrix) {
      this.scratchAxis.set(s.spinAxisX, s.spinAxisY, s.spinAxisZ).normalize();
      this.scratchQuat.fromUnitVectors(Vector3.UP, this.scratchAxis);
      this.scratchScale.set(hr, hr, hr);
      cMatrix.compose({ x: s.x, y: s.y, z: s.z }, this.scratchQuat, this.scratchScale);
      const ext = cMat.shaderExtension;
      if (ext) {
        const u = ext.uniforms;
        u[0] = simTimeSec;
        u[1] = state.glowIntensity;
        u[2] = state.channelEnergy;
        u[3] = state.castEnergy;
        u[4] = camX;
        u[5] = camY;
        u[6] = camZ;
        u[7] = fluidSwirlSpeed;
      }
      out.push({
        mesh: this.coronaMesh,
        material: cMat,
        worldMatrix: cMatrix,
        castShadow: false,
        renderOrder: 12,
      });
    }

    const light = this.localLights[slotIndex];
    if (light && enableLight) {
      light.enabled = true;
      light.position.set(s.x, s.y, s.z);
      light.intensity = state.pointLightIntensity;
      light.range = 6.5 + state.channelEnergy * 4.5;
    }

    const warpMat = this.warpMaterials[slotIndex];
    const warpMatrix = this.warpMatrices[slotIndex];
    const warpActive = state.castEnergy + state.channelEnergy;
    if (warpMat && warpMatrix && enableDistortion && refractionEnabled && warpActive > 0.08) {
      warpMat.distortionStrength = 0.08 + state.castEnergy * 0.22 + state.channelEnergy * 0.56;
      warpMat.distortionSwirl = 1.2 + state.castEnergy * 1.1 + state.channelEnergy * 2.6;
      warpMat.distortionRingIntensity = 0.04 + state.castEnergy * 0.08 + state.channelEnergy * 0.2;
      warpMat.distortionChromatic = 0.04 + state.channelEnergy * 0.12;
      warpMat.distortionPhase = simTimeSec * (1 + state.channelEnergy * 1.6);
      const ws = heroScale * (0.95 + state.castEnergy * 0.22 + state.channelEnergy * 0.72);
      this.scratchQuat.identity();
      this.scratchScale.set(ws, ws, ws);
      warpMatrix.compose({ x: s.x, y: s.y, z: s.z }, this.scratchQuat, this.scratchScale);
      out.push({
        mesh: this.warpMesh,
        material: warpMat,
        worldMatrix: warpMatrix,
        castShadow: false,
      });
    }
  }

  private submitDisk(
    out: RenderSubmissionItem[],
    mesh: MeshHandle,
    mat: Material | undefined,
    matrix: Matrix4 | undefined,
    layer: GravityField['innerDisk'],
    diskKind: number,
    opacityScale: number,
    scale: number,
    simTimeSec: number,
    state: SingularityCoreState,
    coreX: number,
    coreY: number,
    coreZ: number,
    camX: number,
    camY: number,
    camZ: number,
    fluidSwirlSpeed: number,
    renderOrder: number,
  ): void {
    if (!mat || !matrix) return;
    this.scratchAxis.set(layer.axisX, layer.axisY, layer.axisZ).normalize();
    this.scratchQuat.fromUnitVectors(Vector3.UP, this.scratchAxis);
    this.scratchScale.set(scale, scale, scale);
    matrix.compose(
      { x: layer.posX, y: layer.posY, z: layer.posZ },
      this.scratchQuat,
      this.scratchScale,
    );
    const ext = mat.shaderExtension;
    if (ext) {
      const u = ext.uniforms;
      u[0] = simTimeSec;
      u[1] = layer.spinAngle;
      u[2] = layer.spinSpeed;
      u[3] = state.glowIntensity;
      u[4] = diskKind;
      u[5] = state.channelEnergy;
      u[6] = fluidSwirlSpeed;
      u[7] = opacityScale;
      u[8] = coreX;
      u[9] = coreY;
      u[10] = coreZ;
      u[11] = 1;
      u[12] = layer.axisX;
      u[13] = layer.axisY;
      u[14] = layer.axisZ;
      u[15] = 1;
      u[16] = camX;
      u[17] = camY;
      u[18] = camZ;
      u[19] = 1;
    }
    out.push({
      mesh,
      material: mat,
      worldMatrix: matrix,
      castShadow: false,
      renderOrder,
    });
  }
}
