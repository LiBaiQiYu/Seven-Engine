import { WindField } from '@ure/dynamics';
import {
  type ForwardRenderer,
  type GrassBatch,
  type PointLightData,
  type TextureHandle,
  applyDayNightToEnvironment,
  createColorGradingLutDesc,
  createPointLight,
  evaluateDayNightCycle,
} from '@ure/renderer-core';
import { type SevenWorldSceneConfig, parseHexColor } from './scene-schema';

export interface SevenWorldAtmosphereSystem {
  readonly windField: WindField;
  readonly grassBatches: readonly GrassBatch[];
  readonly pointLights: readonly PointLightData[];
  readonly applyTimeOfDay: (timeOfDay: number) => string;
  readonly update: (dt: number, time: number) => void;
}

export function buildSevenWorldAtmosphere(
  config: SevenWorldSceneConfig,
  _sampleGroundY: (x: number, z: number) => number,
  renderer: ForwardRenderer,
  isCompact: boolean,
): SevenWorldAtmosphereSystem {
  const env = renderer.environment;

  // 1. Base lighting & sky from scene.json + volumetric cumulus clouds
  env.sky.enabled = true;
  env.sky.cloudsEnabled = true;
  env.sky.cloudCoverage = 0.44;
  env.sky.cloudDensity = 0.88;
  env.sky.cloudSpeed = 0.25;
  env.sky.cloudShadowStrength = 0.16;

  Object.assign(env.sun.direction, {
    x: config.lighting.sun.direction[0],
    y: config.lighting.sun.direction[1],
    z: config.lighting.sun.direction[2],
  });
  Object.assign(env.sun.color, parseHexColor(config.lighting.sun.color));
  env.sun.intensity = config.lighting.sun.intensity;

  Object.assign(env.ambient.skyColor, parseHexColor(config.lighting.ambient.skyColor));
  Object.assign(env.ambient.groundColor, parseHexColor(config.lighting.ambient.groundColor));
  env.ambient.intensity = config.lighting.ambient.intensity;
  env.ambient.iblIntensity = config.lighting.ambient.iblIntensity;

  // 2. 3-Cascade CSM (csmMaxDistance: 90m for 256m MOBA map) + Contact Shadows
  env.shadows.enabled = config.lighting.sun.castShadow;
  env.shadows.technique = config.lighting.shadows.technique === 'csm' ? 'csm' : 'single-map';
  env.shadows.cascadeCount = config.lighting.shadows.cascadeCount;
  env.shadows.resolution = isCompact ? 1024 : 2048;
  env.shadows.csmMaxDistance = config.lighting.shadows.csmMaxDistance;
  env.shadows.csmBlendFraction = 0.14;
  env.shadows.far = 140;
  env.shadows.bias = 0.0014;
  env.shadows.normalBias = 0.042;
  env.shadows.pcfEnabled = true;
  env.shadows.contactShadowsEnabled = !isCompact;
  env.shadows.contactShadowLength = 0.36;
  env.shadows.contactShadowIntensity = 0.4;

  // 3. Dota 2 Stylized Readability: Bilateral GTAO, 16x TAA + CAS, Soft Blurred SSR, ACES + Dual LUT
  env.gtao.enabled = !isCompact;
  env.gtao.radius = 1.75;
  env.gtao.intensity = 1.28;

  env.taa.enabled = true;
  env.taa.jitterScale = 0.85;
  env.taa.historyWeight = 0.82;
  env.taa.varianceGamma = 1.05;
  env.taa.sharpenStrength = 0.36;
  env.taa.jitterPeriod = 16;

  env.refraction.enabled = true;
  env.refraction.quality = 'full';
  env.refraction.sceneColorPyramidEnabled = true;
  env.ssr.enabled = true;
  env.ssr.hiZEnabled = true;
  env.ssr.halfResolution = isCompact;
  env.ssr.intensity = 0.72;
  env.ssr.maxSteps = isCompact ? 28 : 40;
  env.ssr.maxRoughness = 0.42;
  env.ssr.blurRadius = 7.5;
  env.ssr.temporalBlend = 0.84;

  env.volumetricFog.enabled = false;
  env.postProcess.enabled = true;
  env.postProcess.toneMapping = 'aces';
  env.postProcess.exposure = 1.02;
  env.postProcess.contrast = 1.08;
  env.postProcess.saturation = 1.08;
  env.postProcess.vignette = 0.16;
  env.postProcess.bloomEnabled = true;
  env.postProcess.bloomThreshold = 1.16;
  env.postProcess.bloomIntensity = 0.36;
  env.postProcess.fxaaEnabled = true;

  // Upload Day / Dusk / Night 256x16 3D LUTs (ADR-0026)
  const dayLut: TextureHandle = renderer.uploadTexture(
    createColorGradingLutDesc('sw:lut-day', 'dota-day'),
  );
  const duskLut: TextureHandle = renderer.uploadTexture(
    createColorGradingLutDesc('sw:lut-dusk', 'dota-dusk'),
  );
  const nightLut: TextureHandle = renderer.uploadTexture(
    createColorGradingLutDesc('sw:lut-night', 'dota-night'),
  );
  const luts = { day: dayLut, dusk: duskLut, night: nightLut, intensity: 0.9 };

  // 4. Dynamic UBO Point Lights on every Nexus, Crystal, Spawn, Tower & Central Bridge (<= 32)
  const pointLights: PointLightData[] = [];
  const blueGlow = parseHexColor('#4DA8FF');
  const redGlow = parseHexColor('#FF525A');
  const warmLantern = parseHexColor('#FFB868');

  for (const bld of config.placements) {
    const fxSocket = bld.sockets['fx'];
    if (!fxSocket || bld.team === 'neutral') continue;
    const isMajor = bld.role === 'nexus' || bld.role === 'crystal' || bld.role === 'spawn';
    pointLights.push(
      createPointLight(
        { x: fxSocket[0], y: fxSocket[1], z: fxSocket[2] },
        bld.team === 'blue' ? blueGlow : redGlow,
        isMajor ? 5.2 : 3.2,
        isMajor ? 20 : 14,
      ),
    );
  }
  // 4 warm stone bridge lanterns framing the central clash zone
  const bridgeLanterns: readonly [number, number][] = [
    [-10, -4.4],
    [-10, 4.4],
    [10, -4.4],
    [10, 4.4],
  ];
  for (const [lx, lz] of bridgeLanterns) {
    pointLights.push(createPointLight({ x: lx, y: 2.2, z: lz }, warmLantern, 3.6, 15));
  }
  env.pointLights.length = 0;
  env.pointLights.push(...pointLights);

  // 5. Global Wind Field driving GPU-instanced GLB Brush (VEG_brush_a/b/c) & Perimeter Wind Trees
  const windField = new WindField({
    direction: { x: 0.78, y: 0, z: 0.62 },
    speed: 4.2,
    gustStrength: 0.55,
    gustFrequency: 0.72,
    turbulence: 0.4,
  });
  env.wind.enabled = true;
  Object.assign(env.wind.direction, windField.direction);
  env.wind.speed = windField.speed;
  env.wind.gustStrength = windField.gustStrength;
  env.wind.gustFrequency = windField.gustFrequency;
  env.wind.turbulence = windField.turbulence;

  // Procedural blade grass retired in favor of the 280 authored VEG_brush_a/b/c.glb instanced meshes
  const grassBatches: GrassBatch[] = [];

  const baseLightIntensities = pointLights.map((l) => l.intensity);
  const applyTimeOfDay = (timeOfDay: number): string => {
    const sample = evaluateDayNightCycle(timeOfDay, 62);
    applyDayNightToEnvironment(env, sample, luts);
    const nightBoost = 0.75 + sample.nightFactor * 1.45;
    for (let i = 0; i < pointLights.length; i++) {
      const l = pointLights[i];
      const baseInt = baseLightIntensities[i] ?? 3.2;
      if (l) l.intensity = baseInt * nightBoost;
    }
    return sample.phaseLabel;
  };

  // Start in crisp bright midday matching scene.json
  applyTimeOfDay(0.5);

  return {
    windField,
    grassBatches,
    pointLights,
    applyTimeOfDay,
    update: (dt: number, time: number) => {
      windField.update(dt);
      env.wind.time = windField.time;
      env.sky.cloudTime = time;
    },
  };
}
