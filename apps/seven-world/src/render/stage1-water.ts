import { Matrix4 } from '@ure/math';
import {
  Material,
  createWaterNormalMapDesc,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
  type WaterDebugView,
} from '@ure/renderer-core';
import {
  WATER_WAVE_PRESETS,
  WaterFlowField,
  WaterRippleField,
  WaterSurface,
  createWaterGridMesh,
  packGerstnerUniforms,
  type WaterFlowObstacle,
  type WaterFlowSample,
} from '@ure/water';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';

const RIPPLE_RES = 128;
const FLOW_RES = 112;

function evaluateRiverBedRelief(wx: number, wz: number, depth: number): number {
  const b1 = Math.sin(wx * 0.62 + Math.cos(wz * 0.54) * 1.3) * Math.cos(wz * 0.48 - wx * 0.23);
  const b2 = Math.sin(wx * 1.45 - wz * 1.18) * 0.5 + 0.5;
  const centerChannel = Math.max(0, 1 - Math.abs(wx) / 7.5) * 0.22;
  const shallowRise = Math.max(0, 1 - depth / 1.1) * 0.2;
  return Math.max(
    0,
    Math.min(1, 0.5 + b1 * 0.24 + (b2 - 0.5) * 0.22 - centerChannel + shallowRise),
  );
}

/**
 * Shallow forest-river fluid system matching Dota 2 jade/olive boulder-bed reference (ADR-0136):
 * - Engine `createWaterNormalMapDesc(..., { style: 'river' })` & `WATER_WAVE_PRESETS.forestStream`
 * - Obstacle- and bank-deflected `WaterFlowField` driving Vlachos dual-phase shader advection
 *   and CPU floating willow-leaf drift
 * - Overhanging canopy reflection occlusion + boulder-vs-channel optical relief + submerged light halo
 * - Live `128×128` `WaterRippleField` for wading V-wakes, stationary waterline rings & spell splashes
 */
export class Stage1WaterLayer {
  private readonly surface: WaterSurface;
  private readonly flowField: WaterFlowField;
  private readonly rippleField: WaterRippleField;
  private readonly interactionRgba: Uint8Array;
  private readonly interactionTex: TextureHandle;
  private readonly flowTex: TextureHandle;
  private readonly waterMesh: MeshHandle;
  private readonly waterMat: Material;
  private readonly waterLevel: number;
  private readonly waterModel = new Matrix4();
  private readonly halfWidth: number;
  private readonly halfDepth: number;
  private readonly gerstnerWaves = new Float32Array(16);
  private readonly gerstnerParams = new Float32Array(16);
  private readonly renderer: ForwardRenderer;
  private lastEventTick = -1;
  private nextRunePulseAt = 0;

  public constructor(renderer: ForwardRenderer, map: CompiledMap) {
    this.renderer = renderer;
    const bp = map.blueprint;
    this.waterLevel = bp.waterLevel;
    this.halfWidth = bp.riverRampEndX + 3.0; // 21m -> 42m wide
    this.halfDepth = bp.riverOuterZ + 2.0; // 19.5m -> 39m deep
    const sizeX = this.halfWidth * 2;
    const sizeZ = this.halfDepth * 2;

    this.surface = new WaterSurface({
      baseLevel: bp.waterLevel,
      chopScale: 0.42,
      shoreWaveDamping: 0.88,
      waves: WATER_WAVE_PRESETS.forestStream,
    });
    packGerstnerUniforms(this.surface.getWaves(), this.gerstnerWaves, this.gerstnerParams, 0.42);

    this.flowField = new WaterFlowField({
      resolution: FLOW_RES,
      minX: -this.halfWidth,
      minZ: -this.halfDepth,
      sizeX,
      sizeZ,
      flowDirX: 0.14,
      flowDirZ: 0.99,
      baseSpeed: 1.0,
      bankSlowWidth: 2.6,
      deflectionStrength: 0.88,
    });
    const flowObstacles: WaterFlowObstacle[] = [
      // Bridge cutwater piers & wingwall feet deflecting streamlines around arches
      { x: -10.2, z: -6.05, radius: 1.8, strength: 0.95 },
      { x: -10.2, z: 6.05, radius: 1.8, strength: 0.95 },
      { x: -3.4, z: -6.05, radius: 1.5, strength: 0.9 },
      { x: -3.4, z: 6.05, radius: 1.5, strength: 0.9 },
      { x: 3.4, z: -6.05, radius: 1.5, strength: 0.9 },
      { x: 3.4, z: 6.05, radius: 1.5, strength: 0.9 },
      { x: 10.2, z: -6.05, radius: 1.8, strength: 0.95 },
      { x: 10.2, z: 6.05, radius: 1.8, strength: 0.95 },
      { x: -13.6, z: -6.05, radius: 1.4, strength: 0.85 },
      { x: -13.6, z: 6.05, radius: 1.4, strength: 0.85 },
      { x: 13.6, z: -6.05, radius: 1.4, strength: 0.85 },
      { x: 13.6, z: 6.05, radius: 1.4, strength: 0.85 },
      // Gentle eddies around shallow rune pools
      { x: 0, z: -12, radius: 2.2, strength: 0.35 },
      { x: 0, z: 12, radius: 2.2, strength: 0.35 },
    ];
    this.flowField.bakeFromHeightmap(
      (wx, wz) => map.getHeightAt(wx, wz),
      bp.waterLevel,
      flowObstacles,
      evaluateRiverBedRelief,
    );
    const flowRgba = new Uint8Array(FLOW_RES * FLOW_RES * 4);
    this.flowField.packFlowTexture(flowRgba);
    this.flowTex = renderer.uploadTexture({
      id: 'sw.stage1.water.flow',
      width: FLOW_RES,
      height: FLOW_RES,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear',
      magFilter: 'linear',
      generateMipmaps: false,
      data: flowRgba,
    });

    this.rippleField = new WaterRippleField({
      resolution: RIPPLE_RES,
      minX: -this.halfWidth,
      minZ: -this.halfDepth,
      sizeX,
      sizeZ,
      waveStiffness: 0.2,
      damping: 0.968,
      foamDecay: 1.55,
    });
    this.rippleField.bakeShorelineFromHeightmap(
      (wx, wz) => map.getHeightAt(wx, wz),
      bp.waterLevel,
      1.35,
    );

    this.interactionRgba = new Uint8Array(RIPPLE_RES * RIPPLE_RES * 4);
    this.rippleField.packInteractionTexture(this.interactionRgba);
    this.interactionTex = renderer.uploadTexture({
      id: 'sw.stage1.water.interaction',
      width: RIPPLE_RES,
      height: RIPPLE_RES,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear',
      magFilter: 'linear',
      generateMipmaps: false,
      data: this.interactionRgba,
    });

    this.waterMesh = renderer.uploadMesh(
      createWaterGridMesh({
        id: 'sw.stage1.waterGrid',
        width: sizeX,
        depth: sizeZ,
        segmentsX: 96,
        segmentsZ: 88,
        maxWaveHeightMargin: 0.4,
        strictRegionClip: true,
        regionPredicate: (lx, lz) => {
          const az = Math.abs(lz);
          const ax = Math.abs(lx);
          if (az < 5.25 || az > bp.riverOuterZ - 0.45) return false;
          if (ax > bp.riverRampEndX + 0.4) return false;
          // Allow water sheet to tuck seamlessly behind the solid stone bridge sidewall & wingwalls.
          if (ax <= 14.8 && az >= 5.25 && az <= 6.25) return true;
          const s = map.sampleAt(lx, lz);
          return s.zone !== 'void' && s.height <= bp.waterLevel + 0.22;
        },
      }),
    );

    const waterNormal = renderer.uploadTexture(
      createWaterNormalMapDesc('sw.stage1.water.normal', {
        size: 256,
        style: 'river',
        anisotropy: 2.6,
        strength: 1.5,
      }),
    );
    this.waterMat = new Material({
      id: 'sw.stage1.mat.water',
      shadingModel: 'water',
      normalTexture: waterNormal,
      normalScale: 1.0,
      castShadow: false,
      receiveShadow: true,
      water: {
        time: 0,
        gerstnerWaves: this.gerstnerWaves,
        gerstnerParams: this.gerstnerParams,
        shallowColor: { r: 0.058, g: 0.2, b: 0.185, a: 1 },
        deepColor: { r: 0.02, g: 0.085, b: 0.095, a: 1 },
        absorptionRgb: [1.38, 0.78, 0.85],
        ior: 1.333,
        fresnelF0: 0.02,
        fresnelPower: 5.0,
        refractionStrength: 0.44,
        chromaticDispersion: 0.005,
        normalDetailScaleA: 0.68,
        normalDetailScaleB: 1.4,
        normalDetailStrength: 0.58,
        normalScrollA: [0.03, 0.16],
        normalScrollB: [-0.04, 0.13],
        causticsScale: 0.58,
        causticsIntensity: 0.0,
        causticsSpeed: 0.52,
        causticsDepthFade: 0.48,
        foamColor: { r: 0.62, g: 0.74, b: 0.7, a: 1 },
        foamCrestThreshold: 0.82,
        foamCrestIntensity: 0.0,
        foamShoreWidth: 0.24,
        foamShoreIntensity: 0.085,
        foamNoiseScale: 1.2,
        shoreWaveDamping: 0.88,
        reflectionTint: { r: 0.58, g: 0.74, b: 0.7, a: 1 },
        reflectionIntensity: 0.64,
        shoreEdgeDarken: 0.16,
        shoreDarkenWidth: 0.62,
        canopyColor: { r: 0.014, g: 0.04, b: 0.038, a: 1 },
        canopyReflectionOcclusion: 0.62,
        specularRoughness: 0.15,
        flowTexture: this.flowTex,
        flowStrength: 0.58,
        flowCyclePeriod: 3.4,
        bedReliefDepthScale: 0.58,
        submergedLightScatter: 0.6,
        sunGlitterIntensity: 0.55,
        turbidity: 0.48,
        interactionTexture: this.interactionTex,
        interactionBounds: [-this.halfWidth, -this.halfDepth, sizeX, sizeZ],
        debugView: 'final',
      },
    });
    this.waterModel.makeTranslation(0, bp.waterLevel, 0);
  }

  public sampleFlow(worldX: number, worldZ: number, out: WaterFlowSample): WaterFlowSample {
    return this.flowField.sampleFlow(worldX, worldZ, out);
  }

  /** Switch a local diagnostic layer view (default `'final'`; no gameplay/HUD change). */
  public setDebugView(view: WaterDebugView): void {
    if (this.waterMat.water) this.waterMat.water.debugView = view;
  }

  public getDebugView(): WaterDebugView {
    return this.waterMat.water?.debugView ?? 'final';
  }

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot | null,
    simTimeSec: number,
    dt: number,
    camTargetX?: number,
  ): void {
    // Skip CPU ripple simulation, GPU texture upload, and water/refraction draw when river is off-screen.
    if (camTargetX !== undefined && Math.abs(camTargetX) > 74) {
      return;
    }

    // 1. Feed unit wading wakes, stationary waterline rings & combat splashes into the 2D wave solver.
    if (snapshot) {
      for (let i = 0; i < snapshot.units.length; i++) {
        const u = snapshot.units[i];
        if (!u || !u.alive || !u.visibleToActiveTeam) continue;
        if (Math.abs(u.x) > 20 || Math.abs(u.z) < 5.5 || u.y > this.waterLevel + 0.15) continue;
        const vx = (u.x - u.prevX) * 30;
        const vz = (u.z - u.prevZ) * 30;
        const isIdleHero = u.isHero && Math.hypot(vx, vz) < 0.25;
        this.rippleField.applyBodyInteraction({
          x: u.x,
          z: u.z,
          radius: u.radius * 1.15,
          submergedVolume: u.isHero ? 0.36 : 0.14,
          vx,
          vz,
          energy: isIdleHero ? 0.22 * (0.5 + 0.5 * Math.sin(simTimeSec * 3.4 + u.id)) : 0,
          deltaTime: dt,
        });
      }

      if (simTimeSec >= this.nextRunePulseAt) {
        let pulsed = false;
        for (let ri = 0; ri < snapshot.runes.length; ri++) {
          const rs = snapshot.runes[ri];
          if (!rs || rs.state === 'empty') continue;
          this.rippleField.addImpulse(rs.x, rs.z, 1.9, 0.34, 0.26);
          pulsed = true;
        }
        if (pulsed) this.nextRunePulseAt = simTimeSec + 0.72;
      }

      if (snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
        this.lastEventTick = snapshot.tick;
        for (let i = 0; i < snapshot.combatEvents.length; i++) {
          const ev = snapshot.combatEvents[i];
          if (!ev) continue;
          if (
            ev.kind === 'aoeDetonate' ||
            ev.kind === 'wallSlam' ||
            (ev.kind === 'projectileHit' && !ev.hitWall)
          ) {
            if (Math.abs(ev.x) <= this.halfWidth && Math.abs(ev.z) <= this.halfDepth) {
              this.rippleField.addImpulse(ev.x, ev.z, 2.4, 0.85, 0.65);
            }
          } else if (ev.kind === 'dash' || ev.kind === 'blink') {
            if (Math.abs(ev.toX) <= this.halfWidth && Math.abs(ev.toZ) <= this.halfDepth) {
              this.rippleField.addImpulse(
                ev.toX,
                ev.toZ,
                ev.kind === 'blink' ? 2.4 : 2.0,
                ev.kind === 'blink' ? 0.85 : 0.7,
                ev.kind === 'blink' ? 0.65 : 0.55,
              );
            }
          } else if (ev.kind === 'vortexOpen' || ev.kind === 'vortexCollapse') {
            if (Math.abs(ev.x) <= this.halfWidth && Math.abs(ev.z) <= this.halfDepth) {
              this.rippleField.addImpulse(
                ev.x,
                ev.z,
                ev.kind === 'vortexCollapse' ? 4.2 : 3.2,
                ev.kind === 'vortexCollapse' ? 1.2 : 0.95,
                ev.kind === 'vortexCollapse' ? 0.95 : 0.75,
              );
            }
          } else if (ev.kind === 'meleeSlash' && Math.abs(ev.z) >= 5.5) {
            if (Math.abs(ev.x) <= this.halfWidth && Math.abs(ev.z) <= this.halfDepth) {
              this.rippleField.addImpulse(ev.x, ev.z, 1.4, 0.42, 0.34);
            }
          }
        }
      }
    }

    // 2. Advance wave equation & upload dynamic RGBA8 interaction texture.
    this.rippleField.step(dt);
    this.rippleField.packInteractionTexture(this.interactionRgba);
    this.renderer.updateTexture(this.interactionTex.id, this.interactionRgba);

    // 3. Submit GPU WaterRenderPass mesh.
    if (this.waterMat.water) {
      this.waterMat.water.time = simTimeSec;
    }
    out.push({
      mesh: this.waterMesh,
      material: this.waterMat,
      worldMatrix: this.waterModel,
      castShadow: false,
    });
  }
}
