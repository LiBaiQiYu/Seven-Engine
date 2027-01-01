import {
  type CsmFrameData,
  type RenderCameraView,
  type RenderEnvironment,
  toneMappingModeToInt,
} from '@ure/renderer-core';
import { bindLightsUboBlock } from './gl-lights-ubo';
import type { GlCubemapRecord, GlTextureRecord } from './gl-resources';

/**
 * Shared per-frame WebGL2 `std140` Uniform Buffer (`SceneBlock`, ADR-0147).
 * Binding point 2 is reserved for scene/camera/CSM/IBL uniforms:
 *   - 0 = `LightsBlock` (`gl-lights-ubo.ts`)
 *   - 1 = `SkinPalette` (`gl-skinning-ubo.ts`)
 *   - 2 = `SceneBlock` (`gl-scene-ubo.ts`)
 *
 * Uses strictly `mat4` and `vec4` members for unambiguous cross-driver `std140` layout.
 */
export const SCENE_UBO_BINDING = 2;

const OFF_VP = 0; // 16 floats
const OFF_CSM = 16; // 64 floats (4 * 16)
const OFF_CAM_POS_FAR = 80; // 4
const OFF_AMB_SKY_INT = 84; // 4
const OFF_AMB_GND_IBL = 88; // 4
const OFF_SUN_DIR_INT = 92; // 4
const OFF_SUN_COL_DBG = 96; // 4
const OFF_SHADOW_PARAMS = 100; // 4 (bias, normalBias, pcf, csmCascadeCount)
const OFF_CSM_SPLITS = 104; // 4
const OFF_VIEW_ROW2 = 108; // 4
const OFF_ENCODING = 112; // 4 (applyOutputEncoding, toneMappingMode, exposure, gamma)
const OFF_ENV_PARAMS = 116; // 4 (hasEnvMap, envMaxMip, envRotation, envMultiScatter)
const OFF_CSM_BLEND_SH = 120; // 4 (csmBlendFraction, hasIrradianceSh, 0, 0)
const OFF_IRRADIANCE_SH = 124; // 36 floats (9 * vec4)
export const SCENE_UBO_FLOATS = OFF_IRRADIANCE_SH + 36; // 160 floats = 640 bytes

export const SCENE_UBO_CHUNK = /* glsl */ `
layout(std140) uniform SceneBlock {
  mat4 u_viewProjection;
  mat4 u_csmMatrices[4];
  vec4 u_sceneCameraPosFar;
  vec4 u_sceneAmbientSkyInt;
  vec4 u_sceneAmbientGroundIbl;
  vec4 u_sceneSunDirInt;
  vec4 u_sceneSunColorDebug;
  vec4 u_sceneShadowParams;
  vec4 u_sceneCsmSplits;
  vec4 u_sceneViewRow2;
  vec4 u_sceneEncoding;
  vec4 u_sceneEnvParams;
  vec4 u_sceneCsmBlendSh;
  vec4 u_sceneIrradianceSh[9];
};
#define u_cameraPos (u_sceneCameraPosFar.xyz)
#define u_cameraFar (u_sceneCameraPosFar.w)
#define u_ambientSky (u_sceneAmbientSkyInt.xyz)
#define u_ambientIntensity (u_sceneAmbientSkyInt.w)
#define u_ambientGround (u_sceneAmbientGroundIbl.xyz)
#define u_iblIntensity (u_sceneAmbientGroundIbl.w)
#define u_sunDir (u_sceneSunDirInt.xyz)
#define u_sunIntensity (u_sceneSunDirInt.w)
#define u_sunColor (u_sceneSunColorDebug.xyz)
#define u_debugViewMode (int(u_sceneSunColorDebug.w + 0.5))
#define u_shadowBias (u_sceneShadowParams.x)
#define u_shadowNormalBias (u_sceneShadowParams.y)
#define u_shadowPcf (int(u_sceneShadowParams.z + 0.5))
#define u_csmCascadeCount (int(u_sceneShadowParams.w + 0.5))
#define u_csmSplits (u_sceneCsmSplits)
#define u_viewRow2 (u_sceneViewRow2)
#define u_applyOutputEncoding (int(u_sceneEncoding.x + 0.5))
#define u_toneMappingMode (int(u_sceneEncoding.y + 0.5))
#define u_exposure (u_sceneEncoding.z)
#define u_gamma (u_sceneEncoding.w)
#define u_hasEnvMap (int(u_sceneEnvParams.x + 0.5))
#define u_envMaxMip (u_sceneEnvParams.y)
#define u_envRotation (u_sceneEnvParams.z)
#define u_envMultiScatter (int(u_sceneEnvParams.w + 0.5))
#define u_csmBlendFraction (u_sceneCsmBlendSh.x)
#define u_hasIrradianceSh (int(u_sceneCsmBlendSh.y + 0.5))
`;

export function bindSceneUboBlock(gl: WebGL2RenderingContext, program: WebGLProgram): void {
  if (
    typeof gl.getUniformBlockIndex !== 'function' ||
    typeof gl.uniformBlockBinding !== 'function'
  ) {
    return;
  }
  const blockIndex = gl.getUniformBlockIndex(program, 'SceneBlock');
  const invalid = gl.INVALID_INDEX ?? 0xffffffff;
  if (blockIndex !== invalid && blockIndex >= 0) {
    gl.uniformBlockBinding(program, blockIndex, SCENE_UBO_BINDING);
  }
}

export function bindProgramUbos(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  bindLights: boolean,
): void {
  bindSceneUboBlock(gl, program);
  if (bindLights) bindLightsUboBlock(gl, program);
}

/**
 * Persistent WebGL2 uniform buffer holding shared camera, sun, ambient, CSM, tone-mapping,
 * and HDR IBL state uploaded once per frame (or on state change) with zero steady-state allocations.
 */
export class GlSceneUbo {
  private buffer: WebGLBuffer | null = null;
  private readonly data = new Float32Array(SCENE_UBO_FLOATS);
  private uploadedThisFrame = false;
  private lastApplyEncoding = false;
  private lastCameraRef: RenderCameraView | null = null;
  private lastVp0 = NaN;
  private lastVp12 = NaN;
  private lastVp14 = NaN;
  private lastVp15 = NaN;
  private lastCsmCount = -1;
  private lastHasEnvMap = -1;
  private lastExposure = NaN;

  public initialize(gl: WebGL2RenderingContext): void {
    this.dispose(gl);
    const uboTarget = gl.UNIFORM_BUFFER ?? 0x8a11;
    const buf = gl.createBuffer();
    if (!buf) return;
    this.buffer = buf;
    gl.bindBuffer(uboTarget, buf);
    gl.bufferData(uboTarget, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(uboTarget, null);
    if (typeof gl.bindBufferBase === 'function') {
      gl.bindBufferBase(uboTarget, SCENE_UBO_BINDING, buf);
    }
    this.uploadedThisFrame = false;
  }

  public beginFrame(): void {
    this.uploadedThisFrame = false;
  }

  public ensureUploaded(
    gl: WebGL2RenderingContext,
    camera: RenderCameraView,
    env: RenderEnvironment,
    csm: CsmFrameData | null | undefined,
    applyOutputEncoding: boolean,
    cubemaps: ReadonlyMap<string, GlCubemapRecord>,
    textures: ReadonlyMap<string, GlTextureRecord>,
  ): void {
    if (!this.buffer) return;
    const vpe = camera.viewProjectionMatrix.elements;
    const vp0 = vpe[0] ?? 0;
    const vp12 = vpe[12] ?? 0;
    const vp14 = vpe[14] ?? 0;
    const vp15 = vpe[15] ?? 0;
    const csmCount = csm && csm.cascadeCount > 1 ? csm.cascadeCount : 1;
    const envCube = env.ambient.envMap ? (cubemaps.get(env.ambient.envMap.id) ?? null) : null;
    const brdfTex = env.ambient.brdfLut ? (textures.get(env.ambient.brdfLut.id) ?? null) : null;
    const hasEnvMap = envCube && brdfTex ? 1 : 0;
    const exposure = env.postProcess.exposure;

    if (
      this.uploadedThisFrame &&
      this.lastCameraRef === camera &&
      this.lastApplyEncoding === applyOutputEncoding &&
      this.lastVp0 === vp0 &&
      this.lastVp12 === vp12 &&
      this.lastVp14 === vp14 &&
      this.lastVp15 === vp15 &&
      this.lastCsmCount === csmCount &&
      this.lastHasEnvMap === hasEnvMap &&
      this.lastExposure === exposure
    ) {
      return;
    }

    this.uploadedThisFrame = true;
    this.lastCameraRef = camera;
    this.lastApplyEncoding = applyOutputEncoding;
    this.lastVp0 = vp0;
    this.lastVp12 = vp12;
    this.lastVp14 = vp14;
    this.lastVp15 = vp15;
    this.lastCsmCount = csmCount;
    this.lastHasEnvMap = hasEnvMap;
    this.lastExposure = exposure;

    const d = this.data;
    d.set(vpe, OFF_VP);
    if (csm && csmCount > 1) {
      d.set(csm.matrices, OFF_CSM);
      d[OFF_CSM_SPLITS] = csm.splitDepths[0] ?? 10;
      d[OFF_CSM_SPLITS + 1] = csm.splitDepths[1] ?? 25;
      d[OFF_CSM_SPLITS + 2] = csm.splitDepths[2] ?? 65;
      d[OFF_CSM_SPLITS + 3] = csm.splitDepths[3] ?? 120;
      const ve = camera.viewMatrix.elements;
      d[OFF_VIEW_ROW2] = ve[2] ?? 0;
      d[OFF_VIEW_ROW2 + 1] = ve[6] ?? 0;
      d[OFF_VIEW_ROW2 + 2] = ve[10] ?? -1;
      d[OFF_VIEW_ROW2 + 3] = ve[14] ?? 0;
      d[OFF_CSM_BLEND_SH] = csm.blendFraction;
    } else {
      d[OFF_CSM_BLEND_SH] = 0;
    }

    const cp = camera.worldPosition;
    d[OFF_CAM_POS_FAR] = cp.x;
    d[OFF_CAM_POS_FAR + 1] = cp.y;
    d[OFF_CAM_POS_FAR + 2] = cp.z;
    d[OFF_CAM_POS_FAR + 3] = camera.far;

    d[OFF_AMB_SKY_INT] = env.ambient.skyColor.r;
    d[OFF_AMB_SKY_INT + 1] = env.ambient.skyColor.g;
    d[OFF_AMB_SKY_INT + 2] = env.ambient.skyColor.b;
    d[OFF_AMB_SKY_INT + 3] = env.ambient.intensity;

    d[OFF_AMB_GND_IBL] = env.ambient.groundColor.r;
    d[OFF_AMB_GND_IBL + 1] = env.ambient.groundColor.g;
    d[OFF_AMB_GND_IBL + 2] = env.ambient.groundColor.b;
    d[OFF_AMB_GND_IBL + 3] = env.ambient.iblIntensity;

    d[OFF_SUN_DIR_INT] = env.sun.direction.x;
    d[OFF_SUN_DIR_INT + 1] = env.sun.direction.y;
    d[OFF_SUN_DIR_INT + 2] = env.sun.direction.z;
    d[OFF_SUN_DIR_INT + 3] = env.sun.intensity;

    const dbg = env.debugViewMode === 'normals' ? 1 : env.debugViewMode === 'depth' ? 2 : 0;
    d[OFF_SUN_COL_DBG] = env.sun.color.r;
    d[OFF_SUN_COL_DBG + 1] = env.sun.color.g;
    d[OFF_SUN_COL_DBG + 2] = env.sun.color.b;
    d[OFF_SUN_COL_DBG + 3] = dbg;

    d[OFF_SHADOW_PARAMS] = env.shadows.bias;
    d[OFF_SHADOW_PARAMS + 1] = env.shadows.enabled ? env.shadows.normalBias : 0;
    d[OFF_SHADOW_PARAMS + 2] = env.shadows.pcfEnabled ? 1 : 0;
    d[OFF_SHADOW_PARAMS + 3] = csmCount;

    d[OFF_ENCODING] = applyOutputEncoding ? 1 : 0;
    d[OFF_ENCODING + 1] = toneMappingModeToInt(env.postProcess.toneMapping);
    d[OFF_ENCODING + 2] = exposure;
    d[OFF_ENCODING + 3] = env.postProcess.gamma;

    d[OFF_ENV_PARAMS] = hasEnvMap;
    d[OFF_ENV_PARAMS + 1] = envCube ? Math.max(0, envCube.mipLevels - 1) : 0;
    d[OFF_ENV_PARAMS + 2] = env.ambient.envRotation ?? 0;
    d[OFF_ENV_PARAMS + 3] = env.ambient.multiScatterEnabled !== false ? 1 : 0;

    const sh = env.ambient.irradianceSh;
    const hasSh = Boolean(sh && sh.length >= 27);
    d[OFF_CSM_BLEND_SH + 1] = hasSh ? 1 : 0;
    if (hasSh && sh) {
      for (let i = 0; i < 9; i++) {
        const s = i * 3;
        const t = OFF_IRRADIANCE_SH + i * 4;
        d[t] = sh[s] ?? 0;
        d[t + 1] = sh[s + 1] ?? 0;
        d[t + 2] = sh[s + 2] ?? 0;
        d[t + 3] = 0;
      }
    }

    const uboTarget = gl.UNIFORM_BUFFER ?? 0x8a11;
    gl.bindBuffer(uboTarget, this.buffer);
    gl.bufferSubData(uboTarget, 0, d);
    gl.bindBuffer(uboTarget, null);
    if (typeof gl.bindBufferBase === 'function') {
      gl.bindBufferBase(uboTarget, SCENE_UBO_BINDING, this.buffer);
    }
  }

  public clearWithoutDelete(): void {
    this.buffer = null;
    this.uploadedThisFrame = false;
    this.lastCameraRef = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl && this.buffer) gl.deleteBuffer(this.buffer);
    this.clearWithoutDelete();
  }
}
