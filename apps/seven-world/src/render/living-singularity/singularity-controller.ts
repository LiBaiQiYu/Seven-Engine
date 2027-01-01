import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import { FluidBody } from './fluid-body';
import { FluidMotionField, type FluidFlowSnapshot } from './fluid-motion-field';
import { GravitationalField } from './gravitational-field';
import { GravityField } from './gravity-field';
import {
  InertiaController,
  type InterpolatedInertiaState,
  createInterpolatedInertiaState,
} from './inertia-controller';
import {
  type LivingSingularityTextures,
  createLivingSingularityTextures,
} from './living-singularity-textures';
import {
  LIVING_SINGULARITY_FIXED_DT,
  LIVING_SINGULARITY_MAX_SUBSTEPS,
  MotionDynamics,
} from './motion-dynamics';
import { OrbitingDebrisLayer } from './orbiting-debris';
import { PbfFluidBody, type PbfMetrics } from './pbf-fluid-body';
import { RestStateMorphology, type SilhouetteMetricsOut } from './rest-state-morphology';
import { SingularityCore } from './singularity-core';
import {
  type FluidBuildStage,
  SINGULARITY_CHEST_LOCAL,
  type SingularityCoreState,
  type SingularityMotionTelemetry,
  type SingularityPoseInput,
  resolveSingularityBudget,
} from './singularity-types';
import { VolumetricTendrilSystem } from './volumetric-tendrils';

const MAX_ENIGMA_SLOTS = 2;

interface SingularityInstanceState {
  readonly unitId: number;
  readonly slotIndex: number;
  readonly motion: MotionDynamics;
  readonly inertia: InertiaController;
  readonly flowField: FluidMotionField;
  readonly gravity: GravityField;
  readonly restMorphology: RestStateMorphology;
  readonly pbf: PbfFluidBody;
  readonly volTendrils: VolumetricTendrilSystem;
  readonly field: GravitationalField;
  readonly coreState: SingularityCoreState;
  readonly interpInertia: InterpolatedInertiaState;
  readonly interpFlow: FluidFlowSnapshot;
  readonly pbfMetrics: PbfMetrics;
  accumulator: number;
  lastSimTimeSec: number;
  hitFlash: number;
  stealth: number;
  stasis: number;
}

/**
 * V9 World-Space Orchestrator for Enigma: Living Singularity.
 *
 * Hero translation drives the black hole `GravityField` directly while all PBF fluid particles,
 * 8 hierarchical wave-sheet chains (including branching claw forks & ground breaking waves),
 * dynamic `36 x 48 x 36` voxel field, and accretion-disk inertia layers evolve strictly in
 * world space with ZERO `hero.yaw` rotation coupling or outer air walls.
 */
export class SingularityController {
  private readonly textures: LivingSingularityTextures;
  private readonly fluidBody: FluidBody;
  private readonly core: SingularityCore;
  private readonly debris: OrbitingDebrisLayer;
  private readonly instances = new Map<number, SingularityInstanceState>();
  private readonly activeInstanced: InstancedMeshBatch[] = [];
  private slotCursor = 0;
  private latestTelemetry: SingularityMotionTelemetry | null = null;
  private readonly silhouetteScratch: SilhouetteMetricsOut = {
    totalHeight: 0,
    totalWidth: 0,
    heightToWidthRatio: 1,
    coreWidthFraction: 0.4,
    lowerTaperRatio: 0.5,
    waistPinchRatio: 0.5,
    groundWaveSpread: 0,
    groundContactGap: 0,
    armWaveReach: 0,
    armAsymmetry: 0,
  };

  public constructor(private readonly renderer: ForwardRenderer) {
    this.textures = createLivingSingularityTextures(renderer);
    this.fluidBody = new FluidBody(renderer, this.textures.fluidFieldTex, MAX_ENIGMA_SLOTS);
    this.core = new SingularityCore(renderer, this.textures.whirlpoolFlowTex, MAX_ENIGMA_SLOTS);
    this.debris = new OrbitingDebrisLayer(renderer);
  }

  public beginFrame(): void {
    this.slotCursor = 0;
    this.fluidBody.beginFrame();
    this.core.beginFrame();
    this.debris.beginFrame();
  }

  public getLatestMotionTelemetry(): SingularityMotionTelemetry | null {
    return this.latestTelemetry;
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    return [...this.fluidBody.getPrewarmItems(), ...this.core.getPrewarmItems()];
  }

  public getPrewarmInstancedBatches(): readonly InstancedMeshBatch[] {
    return [
      ...this.debris.getPrewarmInstancedBatches(),
      ...this.fluidBody.getPrewarmInstancedBatches(),
    ];
  }

  public getPrewarmBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.debris.getPrewarmBillboardBatches();
  }

  public getActiveInstancedBatches(): readonly InstancedMeshBatch[] {
    const out = this.activeInstanced;
    out.length = 0;
    const debrisBatches = this.debris.getActiveInstancedBatches();
    for (let i = 0; i < debrisBatches.length; i++) {
      const b = debrisBatches[i];
      if (b) out.push(b);
    }
    const fbBatches = this.fluidBody.getActiveInstancedBatches();
    for (let i = 0; i < fbBatches.length; i++) {
      const b = fbBatches[i];
      if (b) out.push(b);
    }
    return out;
  }

  public getActiveBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.debris.getActiveBillboardBatches();
  }

  public appendEnigma(
    out: RenderSubmissionItem[],
    pose: SingularityPoseInput,
    camX: number,
    camY: number,
    camZ: number,
  ): void {
    if (this.slotCursor >= MAX_ENIGMA_SLOTS) return;
    const tStart = performance.now();
    const slotIndex = this.slotCursor++;
    const heroScale = 1.12;
    const hoverBob = 0.14 + Math.sin(pose.simTimeSec * 1.65 + pose.unitId) * 0.055;
    const originY = pose.y + hoverBob;
    const coreWorldX = pose.x;
    const coreWorldY = originY + SINGULARITY_CHEST_LOCAL[1] * heroScale;
    const coreWorldZ = pose.z;

    const st = this.getOrCreateState(
      pose.unitId,
      slotIndex,
      pose.x,
      originY,
      pose.z,
      coreWorldX,
      coreWorldY,
      coreWorldZ,
    );
    const frameDt = Math.min(0.1, Math.max(0, pose.dt));
    const damp = frameDt > 0 ? 1 - Math.exp(-frameDt * 9.0) : 1;
    const stage: FluidBuildStage = pose.fluidStage ?? 5;
    const enableBlackHole = stage >= 2;
    const enableTendrils = stage >= 4;
    const enableDecor = stage >= 5;

    const isCasting = pose.attackPhase === 'windup' || pose.attackPhase === 'backswing';
    st.hitFlash +=
      ((pose.hitFlashing ? 1 : 0) - st.hitFlash) * (frameDt > 0 ? 1 - Math.exp(-frameDt * 18) : 1);
    st.stealth += ((pose.inBrushStealth ? 1 : 0) - st.stealth) * damp;
    st.stasis += ((pose.inStasis ? 1 : 0) - st.stasis) * damp;

    const budget = resolveSingularityBudget(pose.qualityTier, pose.isInspectMode);
    const activeParticles = budget.pbfParticleCount;
    const activeTendrils = enableTendrils ? budget.volumetricTendrilCount : 0;
    const refractionEnabled = this.renderer.environment.refraction.enabled;

    const prevKinX = st.gravity.source.x;
    const prevKinY = st.gravity.source.y;
    const prevKinZ = st.gravity.source.z;
    const startSimTime = st.lastSimTimeSec;
    st.accumulator = Math.min(
      st.accumulator + frameDt,
      LIVING_SINGULARITY_FIXED_DT * LIVING_SINGULARITY_MAX_SUBSTEPS,
    );
    let substeps = 0;
    const clampedSteps = Math.min(
      LIVING_SINGULARITY_MAX_SUBSTEPS,
      Math.floor(st.accumulator / LIVING_SINGULARITY_FIXED_DT),
    );

    while (
      st.accumulator >= LIVING_SINGULARITY_FIXED_DT &&
      substeps < LIVING_SINGULARITY_MAX_SUBSTEPS
    ) {
      substeps++;
      st.accumulator -= LIVING_SINGULARITY_FIXED_DT;
      const frac = clampedSteps > 0 ? substeps / clampedSteps : 1;
      const stepCoreX = prevKinX + (coreWorldX - prevKinX) * frac;
      const stepCoreY = prevKinY + (coreWorldY - prevKinY) * frac;
      const stepCoreZ = prevKinZ + (coreWorldZ - prevKinZ) * frac;
      const stepTime = startSimTime + (pose.simTimeSec - startSimTime) * frac;

      // Telemetry tracker only (never rotates or clamps world-space fluid particles)
      const kin = st.motion.step(
        stepCoreX,
        stepCoreY - SINGULARITY_CHEST_LOCAL[1] * heroScale,
        stepCoreZ,
        pose.yaw,
        LIVING_SINGULARITY_FIXED_DT,
        isCasting,
        pose.channeling,
        st.inertia.getCurrentEnergy(),
        pose.vx,
        pose.vz,
        pose.overrideYawRate,
      );
      st.inertia.step(
        kin,
        LIVING_SINGULARITY_FIXED_DT,
        st.coreState.castEnergy,
        st.coreState.channelEnergy,
      );
      st.flowField.step(
        kin,
        LIVING_SINGULARITY_FIXED_DT,
        st.coreState.castEnergy,
        st.coreState.channelEnergy,
      );

      // Pure world-space gravity source & differential accretion disk inertia (NO hero.yaw!)
      const teleported = st.gravity.stepSource(
        stepCoreX,
        stepCoreY,
        stepCoreZ,
        LIVING_SINGULARITY_FIXED_DT,
        st.coreState.castEnergy,
        st.coreState.channelEnergy,
        st.pbfMetrics.swirlSpeed,
        pose.y,
      );
      if (teleported) {
        st.restMorphology.reset();
        st.pbf.reset(stepCoreX, stepCoreY, stepCoreZ);
        st.volTendrils.reset();
      }
      st.restMorphology.step(
        st.gravity.source,
        LIVING_SINGULARITY_FIXED_DT,
        stepTime,
        st.coreState.castEnergy,
        st.coreState.channelEnergy,
      );
      st.pbf.step({
        dt: LIVING_SINGULARITY_FIXED_DT,
        simTimeSec: stepTime,
        activeCount: activeParticles,
        enableBlackHole,
        castEnergy: st.coreState.castEnergy,
        channelEnergy: st.coreState.channelEnergy,
        gravity: st.gravity,
        restMorphology: enableBlackHole ? st.restMorphology : undefined,
      });
      if (enableTendrils && activeTendrils > 0) {
        st.volTendrils.stepFixed(
          st.pbf,
          st.gravity,
          activeParticles,
          activeTendrils,
          LIVING_SINGULARITY_FIXED_DT,
          stepTime,
          st.coreState.channelEnergy,
          enableBlackHole ? st.restMorphology : undefined,
        );
      }
      st.inertia.interpolate(1, st.interpInertia);
      st.field.update(
        LIVING_SINGULARITY_FIXED_DT,
        stepTime,
        kin.localVelX,
        kin.localVelZ,
        st.coreState.castEnergy,
        st.coreState.channelEnergy,
        kin.angularVel,
        null,
        st.interpInertia,
        budget.tipLagFactor,
      );
    }
    st.lastSimTimeSec = pose.simTimeSec;

    const alpha = Math.max(0, Math.min(1, st.accumulator / LIVING_SINGULARITY_FIXED_DT));
    const flow = st.flowField.interpolate(alpha, st.interpFlow);
    const kin = st.motion.snapshot;
    const pbfMetrics = st.pbf.computeMetrics(
      activeParticles,
      coreWorldX,
      coreWorldY,
      coreWorldZ,
      st.pbfMetrics,
    );

    this.core.updateState(
      st.coreState,
      frameDt,
      isCasting,
      pose.channeling,
      st.hitFlash,
      pbfMetrics.swirlSpeed,
    );

    let boxSpanMax = 2.5;
    if (refractionEnabled) {
      const vol = this.fluidBody.getVolumeField(slotIndex);
      if (vol) {
        const restWeight = enableBlackHole ? st.restMorphology.weight : 0;
        vol.fitWorldBounds(
          st.pbf,
          enableTendrils ? st.volTendrils : null,
          coreWorldX,
          coreWorldY,
          coreWorldZ,
          activeParticles,
          activeTendrils,
          alpha,
          pose.y,
          restWeight,
        );
        boxSpanMax = vol.getMaxSpan();
        vol.clear();
        vol.splatPbfParticles(st.pbf, alpha, activeParticles, restWeight, pose.y);
        if (enableTendrils && activeTendrils > 0) {
          st.volTendrils.splatIntoVolume(
            vol,
            alpha,
            activeTendrils,
            restWeight,
            enableBlackHole ? st.restMorphology : undefined,
          );
        }
        if (enableBlackHole) {
          vol.carveCavity(
            coreWorldX,
            coreWorldY,
            coreWorldZ,
            Math.max(0.22, st.coreState.horizonRadius * heroScale * 1.38),
          );
        }
        this.fluidBody.uploadVolumeAtlas(this.renderer, slotIndex);

        const volMat = this.fluidBody.getVolumetricMaterial(slotIndex);
        const ext = volMat?.shaderExtension;
        if (ext) {
          const u = ext.uniforms;
          const isoBase = stage === 1 ? 0.185 : stage <= 3 ? 0.19 : 0.185;
          u[0] = vol.minX;
          u[1] = vol.minY;
          u[2] = vol.minZ;
          u[3] = 1;

          u[4] = vol.maxX;
          u[5] = vol.maxY;
          u[6] = vol.maxZ;
          u[7] = pose.simTimeSec;

          u[8] = camX;
          u[9] = camY;
          u[10] = camZ;
          u[11] = budget.raySteps;

          u[12] = coreWorldX;
          u[13] = coreWorldY;
          u[14] = coreWorldZ;
          u[15] = enableBlackHole ? st.coreState.horizonRadius * heroScale : 0;

          u[16] = flow.flowAdvX;
          u[17] = flow.flowAdvY;
          u[18] = st.gravity.innerDisk.spinAngle;
          u[19] = stage;

          u[20] = st.coreState.castEnergy;
          u[21] = st.coreState.channelEnergy;
          u[22] = st.hitFlash;
          u[23] = st.stealth;

          u[24] = st.stasis;
          u[25] = st.coreState.glowIntensity;
          u[26] = enableDecor ? st.coreState.glowIntensity : 1.0;
          u[27] = isoBase;

          u[28] = st.gravity.source.spinAxisX;
          u[29] = st.gravity.source.spinAxisY;
          u[30] = st.gravity.source.spinAxisZ;
          u[31] = flow.flowEnergy;
        }
      }
    }

    this.fluidBody.appendBody(
      out,
      slotIndex,
      heroScale,
      refractionEnabled,
      st.pbf,
      activeParticles,
      alpha,
    );

    if (enableBlackHole) {
      // Pure world-space 5-layer 3D black hole driven by GravityField (zero hero.yaw!)
      this.core.appendEffects(
        out,
        slotIndex,
        st.gravity,
        heroScale,
        pose.simTimeSec,
        st.coreState,
        camX,
        camY,
        camZ,
        pbfMetrics.swirlSpeed,
        budget.enableDistortionSphere && enableDecor,
        budget.enableLocalLight,
        refractionEnabled,
      );
    }

    if (enableDecor) {
      this.debris.appendFromField(
        st.field,
        pose.x,
        originY,
        pose.z,
        0,
        heroScale,
        budget.debrisCount,
        0,
        budget.moteCount,
        st.coreState.glowIntensity,
        1 - st.stealth * 0.55,
      );
    }

    if (slotIndex === 0) {
      const simCpuMs = performance.now() - tStart;
      const od = st.gravity.outerDisk;
      const outerDiskLagDist = Math.hypot(
        od.posX - coreWorldX,
        od.posY - coreWorldY,
        od.posZ - coreWorldZ,
      );
      const morphologyFit = enableBlackHole
        ? st.restMorphology.computeMorphologyFit(
            st.pbf,
            activeParticles,
            coreWorldX,
            coreWorldY,
            coreWorldZ,
            pose.y,
          )
        : 0;
      const sil = st.restMorphology.computeSilhouetteMetrics(
        st.pbf,
        enableTendrils ? st.volTendrils : null,
        activeParticles,
        activeTendrils,
        coreWorldX,
        coreWorldY,
        coreWorldZ,
        this.silhouetteScratch,
        pose.y,
      );
      this.latestTelemetry = {
        state: kin.state,
        fluidStage: stage,
        speed: kin.speed,
        accelMag: kin.accelMag,
        angularVel: kin.angularVel,
        decelImpulse: kin.decelImpulse,
        coreLagMag: pbfMetrics.coreLagDist,
        innerLagMag: Math.hypot(
          st.gravity.innerDisk.posX - coreWorldX,
          st.gravity.innerDisk.posZ - coreWorldZ,
        ),
        outerLagMag: pbfMetrics.coreLagDist,
        outerLagZ: pbfMetrics.centroidZ,
        tipsLagMag: outerDiskLagDist,
        angLagRad: 0,
        turnBank: 0,
        stretchAmount: Math.min(1, Math.max(pbfMetrics.spreadX, pbfMetrics.spreadZ)),
        flowEnergy: flow.flowEnergy,
        volumeRatio: pbfMetrics.meanDensity / 20.0,
        activeTendrils,
        pbfParticles: activeParticles,
        pbfDetachedCount: pbfMetrics.detachedCount,
        pbfDensity: pbfMetrics.meanDensity,
        coreVelX: st.gravity.source.vx,
        coreVelZ: st.gravity.source.vz,
        fluidVelX: pbfMetrics.meanVelX,
        fluidVelZ: pbfMetrics.meanVelZ,
        coreLagDist: pbfMetrics.coreLagDist,
        outerDiskLagDist,
        boxSpanMax,
        restMorphWeight: enableBlackHole ? st.restMorphology.weight : 0,
        morphologyFit,
        restStage: enableBlackHole ? st.restMorphology.stage : 'free',
        heightToWidthRatio: sil.heightToWidthRatio,
        coreWidthFraction: sil.coreWidthFraction,
        lowerTaperRatio: sil.lowerTaperRatio,
        waistPinchRatio: sil.waistPinchRatio,
        groundWaveSpread: sil.groundWaveSpread,
        groundContactGap: sil.groundContactGap,
        armWaveReach: sil.armWaveReach,
        armAsymmetry: sil.armAsymmetry,
        restEpisode: st.restMorphology.episodeIndex,
        simCpuMs,
      };
    }
  }

  private getOrCreateState(
    unitId: number,
    slotIndex: number,
    x: number,
    originY: number,
    z: number,
    coreWorldX: number,
    coreWorldY: number,
    coreWorldZ: number,
  ): SingularityInstanceState {
    let st = this.instances.get(unitId);
    if (!st) {
      const motion = new MotionDynamics();
      motion.reset(x, originY, z, 0);
      const gravity = new GravityField();
      gravity.reset(coreWorldX, coreWorldY, coreWorldZ, originY - 0.14);
      const restMorphology = new RestStateMorphology();
      restMorphology.reset();
      const pbf = new PbfFluidBody(0x51a7c3f1 ^ (unitId * 0x45d9f3b));
      pbf.reset(coreWorldX, coreWorldY, coreWorldZ);
      st = {
        unitId,
        slotIndex,
        motion,
        inertia: new InertiaController(),
        flowField: new FluidMotionField(),
        gravity,
        restMorphology,
        pbf,
        volTendrils: new VolumetricTendrilSystem(),
        field: new GravitationalField(0x7c15a3d1 ^ (unitId * 0x45d9f3b)),
        coreState: {
          horizonRadius: 0.165,
          diskTilt: 0.56,
          swirlSpeed: 2.2,
          glowIntensity: 1.05,
          castEnergy: 0,
          channelEnergy: 0,
          pointLightIntensity: 1.6,
        },
        interpInertia: createInterpolatedInertiaState(),
        interpFlow: { flowAdvX: 0, flowAdvY: 0, flowSwirl: 0, flowEnergy: 0.22 },
        pbfMetrics: {
          meanSpeed: 0,
          meanDensity: 20,
          swirlSpeed: 0,
          meanVelX: 0,
          meanVelY: 0,
          meanVelZ: 0,
          centroidX: 0,
          centroidY: 0,
          centroidZ: 0,
          spreadX: 0,
          spreadY: 0,
          spreadZ: 0,
          coreLagDist: 0,
          detachedCount: 0,
        },
        accumulator: LIVING_SINGULARITY_FIXED_DT,
        lastSimTimeSec: 0,
        hitFlash: 0,
        stealth: 0,
        stasis: 0,
      };
      this.instances.set(unitId, st);
    }
    return st;
  }
}
