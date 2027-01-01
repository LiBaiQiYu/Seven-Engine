import type { BackendPrewarmPlan } from '@ure/renderer-core/contract';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import type { GlBuiltInProgramKey } from './gl-program-specs';
import { hasGlslExtensionChunks } from './gl-shader-ext';

/**
 * Derive only the built-in WebGL2 shader programs actually referenced by a `BackendPrewarmPlan`
 * so `prewarm()` does not defeat lazy compilation by eagerly linking all 42 built-ins (ADR-0126).
 */
export function selectBuiltInProgramKeysForPlan(plan: BackendPrewarmPlan): GlBuiltInProgramKey[] {
  const keys = new Set<GlBuiltInProgramKey>();
  const env = plan.environment;

  for (const entry of plan.meshes) {
    const mat = entry.material;
    const hasExt = hasGlslExtensionChunks(mat.shaderExtension);
    if (mat.isWater) {
      keys.add('waterProgram');
      keys.add('underwaterProgram');
      continue;
    }
    if (mat.isDistortion) {
      keys.add('distortionProgram');
      keys.add('distortionResolveProgram');
      continue;
    }
    if (mat.isTerrainSplat) {
      keys.add('terrainSplatProgram');
    } else if (isFeatherMaterial(mat)) {
      keys.add('featherProgram');
    } else if (mat.transmission > 0.001) {
      if (!hasExt) keys.add('refractionProgram');
      if (mat.refractionDepthPrePass && !(hasExt && mat.shaderExtension?.glsl?.vertexTransform)) {
        keys.add('depthPrePassProgram');
      }
    } else if (mat.shadingModel === 'unlit') {
      if (!hasExt) keys.add(entry.instanced ? 'instancedPbrProgram' : 'unlitProgram');
    } else if (mat.shadingModel === 'lit-basic') {
      keys.add('litProgram');
    } else if (entry.instanced) {
      if (!hasExt) keys.add('instancedPbrProgram');
    } else if (!hasExt) {
      keys.add('pbrProgram');
    }

    if (plan.includeShadows && entry.castShadow) {
      if (isFeatherMaterial(mat)) {
        keys.add('featherShadowProgram');
      } else if (entry.instanced) {
        keys.add('instancedShadowProgram');
      } else if (!(
        hasExt &&
        mat.shaderExtension?.affectsShadow !== false &&
        mat.shaderExtension?.glsl?.vertexTransform
      )) {
        keys.add('shadowProgram');
      }
    }
  }

  if (plan.billboards.length > 0) {
    const hasRibbon = plan.billboards.some((b) => b.ribbon);
    const hasBillboard = plan.billboards.some((b) => !b.ribbon);
    if (hasBillboard) keys.add('billboardProgram');
    if (hasRibbon) keys.add('ribbonProgram');
  }
  if (plan.hasGrass) keys.add('grassProgram');
  if (plan.hasDecals) keys.add('decalProgram');
  if (plan.hasDebugLines) keys.add('debugLineProgram');
  if (plan.includeSky && env?.sky?.enabled) keys.add('skyProgram');

  const post = env?.postProcess;
  if (plan.includePostProcess && post?.enabled) {
    keys.add('postProcessProgram');
    if (post.bloomEnabled && post.bloomIntensity > 1e-4) {
      keys.add('bloomExtractProgram');
      keys.add('bloomBlurProgram');
      if ((post.bloomLevels ?? 1) > 1) keys.add('bloomDownsampleProgram');
    }
    if (post.dofEnabled) keys.add('dofBokehProgram');
    if ((post.motionBlur ?? 0) > 0.0001) keys.add('motionBlurProgram');
    const taaActive = Boolean(env.taa?.enabled);
    if (taaActive) {
      keys.add('taaResolveProgram');
    } else if (post.fxaaEnabled) {
      keys.add('fxaaProgram');
    }
    if (env.ssr?.enabled) {
      keys.add('hiZCopyProgram');
      keys.add('hiZDownsampleProgram');
      keys.add('ssrTraceProgram');
      keys.add('ssrBlurProgram');
      keys.add('ssrTemporalProgram');
      keys.add('ssrCompositeProgram');
    }
    if (env.gtao?.enabled) {
      keys.add('gtaoProgram');
      keys.add('gtaoBlurProgram');
      keys.add('gtaoCompositeProgram');
    }
    if (env.volumetricFog?.enabled) {
      keys.add('volDepthHalfProgram');
      keys.add('volRaymarchProgram');
      keys.add('volBlurProgram');
      keys.add('volCompositeProgram');
    }
  }

  return Array.from(keys);
}
