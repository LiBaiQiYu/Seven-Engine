import type { DrawPrimitiveCommand } from '@ure/renderer-core';
import { BLACKHOLE_GEODESIC_CHUNK } from './blackhole-shader-chunk';
import type { GlTextureRecord } from './gl-resources';
import type { GlFramebufferRecord } from './gl-targets';
import { type UniformUploadScratch, uploadSkinningUniforms } from './gl-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * GLSL ES 3.00 Screen-Space Optical Distortion & General-Relativistic Black Hole Shaders (ADR-0015).
 * Dual-MRT output:
 * - `location = 0` (`outDistortion`): `RG = UV offset`, `B = shadow/core mask`, `A = scalar ring glow`
 * - `location = 1` (`outEmission`): `RGB = HDR blackbody accretion + photon ring radiance`, `A = plasma opacity`
 */
export const DISTORTION_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;

uniform mat4 u_model;
uniform vec3 u_cameraPos;
uniform mat4 u_viewMatrix;
uniform int u_distortionMode;
uniform float u_distortionNoiseScale;
uniform float u_distortionStrength;
uniform float u_distortionSwirl;
uniform float u_distortionHorizonRadius;
uniform float u_distortionPhase;
uniform vec3 u_distortionRingColor;
uniform float u_distortionRingIntensity;
uniform int u_hasSceneDepth;
uniform sampler2D u_sceneDepth;
uniform vec2 u_viewportSize;
uniform int u_floatTarget;

layout(location = 0) out vec4 outDistortion;
layout(location = 1) out vec4 outEmission;
${BLACKHOLE_GEODESIC_CHUNK}
void main() {
  vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
  if (u_hasSceneDepth == 1) {
    float sceneDepth = texture(u_sceneDepth, screenUV).r;
    if (sceneDepth < gl_FragCoord.z - 0.0005) {
      discard;
    }
  }

  vec3 N = normalize(v_worldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(u_cameraPos - v_worldPos);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float r = sqrt(max(0.0, 1.0 - ndotv * ndotv));
  float outerFade = smoothstep(1.0, 0.22, r);
  if (outerFade <= 0.001) {
    discard;
  }

  vec3 Nview = normalize((u_viewMatrix * vec4(N, 0.0)).xyz);
  vec2 radialDir = normalize(Nview.xy + vec2(1e-5, 0.0));
  vec2 tangentDir = vec2(-radialDir.y, radialDir.x);

  vec2 uvOffset = vec2(0.0);
  float coreMask = 0.0;
  float ringGlow = 0.0;
  vec3 directEmission = vec3(0.0);
  float plasmaOpacity = 0.0;

  if (u_distortionMode == 2) {
    // Rising buoyant thermal convection heatwave (ADR-0016)
    float nScale = max(u_distortionNoiseScale, 0.1);
    float t = u_distortionPhase;
    float yFlow = v_worldPos.y * (3.2 * nScale) - t * 6.5;
    float xSum = (v_worldPos.x + v_worldPos.z) * (2.35 * nScale);
    float xDiff = (v_worldPos.x - v_worldPos.z) * (3.1 * nScale);
    float w1 = sin(yFlow + xSum * 1.15);
    float w2 = cos(yFlow * 1.73 - xDiff + t * 2.4);
    float w3 = sin(yFlow * 2.6 + (v_worldPos.x * 1.7 + v_worldPos.z * 2.3) * nScale);
    float edgeSoft = pow(ndotv, 1.35) * smoothstep(1.0, 0.24, r);
    vec2 heatDir = vec2(w1 * 0.65 + w3 * 0.35, 0.55 * w2 + 0.45 * w1);
    uvOffset = heatDir * (u_distortionStrength * 0.024 * edgeSoft);
    ringGlow = (0.3 + 0.7 * max(0.0, w1 * 0.5 + 0.5)) * edgeSoft * 0.35;
  } else if (u_distortionMode == 1) {
    // Expanding 3D spherical shockwave pressure crest (ADR-0016)
    float waveBand = exp(-pow((r - 0.76) * 8.5, 2.0));
    uvOffset = radialDir * (waveBand * u_distortionStrength * 0.055 * outerFade);
    ringGlow = waveBand * 0.95 * outerFade;
  } else if (u_distortionHorizonRadius > 0.001) {
    // Full General-Relativistic Gargantua Black Hole (Shadow + Photon Ring + Lensed Accretion Disk + Doppler)
    evaluateRelativisticBlackHole(
      v_worldPos,
      u_cameraPos,
      u_model,
      u_viewMatrix,
      u_distortionHorizonRadius,
      u_distortionStrength,
      u_distortionSwirl,
      u_distortionPhase,
      u_distortionRingColor,
      u_distortionRingIntensity,
      uvOffset,
      coreMask,
      directEmission,
      plasmaOpacity
    );
  } else {
    // Horizonless pure swirling gravitational vortex
    float lensPull = (1.0 / (r * 2.4 + 0.24)) * outerFade * outerFade;
    uvOffset = (-radialDir * u_distortionStrength * 0.08 + tangentDir * u_distortionSwirl * 0.03) * lensPull;
    ringGlow = exp(-pow((r - 0.62) * 8.5, 2.0)) * 0.85 * outerFade;
  }

  if (u_floatTarget == 1) {
    outDistortion = vec4(uvOffset.x, uvOffset.y, coreMask, ringGlow);
    outEmission = vec4(directEmission, plasmaOpacity);
  } else {
    outDistortion = vec4(
      clamp(uvOffset * 2.0 + 0.5, 0.0, 1.0),
      clamp(coreMask, 0.0, 1.0),
      clamp(ringGlow * 0.5, 0.0, 1.0)
    );
    outEmission = vec4(clamp(directEmission * 0.35, 0.0, 1.0), clamp(plasmaOpacity, 0.0, 1.0));
  }
}
`;

export const DISTORTION_RESOLVE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_distortionMap;
uniform sampler2D u_distortionEmission;
uniform int u_hasEmissionMap;
uniform vec3 u_ringColor;
uniform float u_ringIntensity;
uniform float u_chromatic;
uniform int u_floatTarget;

out vec4 outColor;

void main() {
  vec4 d = texture(u_distortionMap, v_uv);
  vec2 offset = u_floatTarget == 1 ? d.rg : (d.rg - 0.5) * 0.5;
  float coreMask = clamp(d.b, 0.0, 1.0);
  float ringGlow = u_floatTarget == 1 ? max(d.a, 0.0) : d.a * 2.0;

  float offsetMag = length(offset);
  vec3 color;
  if (offsetMag > 0.0002 && u_chromatic > 0.001) {
    vec2 uvR = clamp(v_uv + offset * (1.0 + u_chromatic * 0.26), vec2(0.001), vec2(0.999));
    vec2 uvG = clamp(v_uv + offset, vec2(0.001), vec2(0.999));
    vec2 uvB = clamp(v_uv + offset * (1.0 - u_chromatic * 0.26), vec2(0.001), vec2(0.999));
    color = vec3(
      texture(u_sceneColor, uvR).r,
      texture(u_sceneColor, uvG).g,
      texture(u_sceneColor, uvB).b
    );
  } else {
    vec2 uvWarped = clamp(v_uv + offset, vec2(0.001), vec2(0.999));
    color = texture(u_sceneColor, uvWarped).rgb;
  }

  // Deep gravitational light capture inside the Black Hole Shadow + opaque plasma attenuation
  vec4 emSample = u_hasEmissionMap == 1 ? texture(u_distortionEmission, v_uv) : vec4(0.0);
  vec3 hdrEmission = u_floatTarget == 1 ? max(emSample.rgb, vec3(0.0)) : emSample.rgb * 2.85;
  float plasmaOpacity = clamp(emSample.a, 0.0, 0.94);

  color *= (1.0 - coreMask * 0.995) * (1.0 - plasmaOpacity * 0.82);
  color += hdrEmission + u_ringColor * (ringGlow * u_ringIntensity);

  outColor = vec4(color, 1.0);
}
`;

export function uploadDistortionUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  cmd: DrawPrimitiveCommand,
  primHasSkinning: boolean,
  depthSource: GlFramebufferRecord | null,
  fallbackWhite: GlTextureRecord,
  hasFloatColorBuffer: boolean,
  scratch: UniformUploadScratch,
): void {
  const mat = cmd.material;
  uploadSkinningUniforms(gl, prog, primHasSkinning, cmd.jointMatrices);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_model'),
    false,
    cmd.modelMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_viewProjection'),
    false,
    cmd.camera.viewProjectionMatrix.elements,
  );
  gl.uniformMatrix3fv(
    getCachedUniformLocation(gl, prog, 'u_normalMatrix'),
    false,
    cmd.normalMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
    false,
    scratch.identityMat4,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowNormalBias'), 0);
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_uvScale'), 1, 1);
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_uvOffset'), 0, 0);

  const camPos = cmd.camera.worldPosition;
  gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_cameraPos'), camPos.x, camPos.y, camPos.z);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_viewMatrix'),
    false,
    cmd.camera.viewMatrix.elements,
  );
  const modeInt =
    mat.distortionMode === 'heatwave' ? 2 : mat.distortionMode === 'shockwave' ? 1 : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_distortionMode'), modeInt);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_distortionNoiseScale'),
    mat.distortionNoiseScale,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_distortionStrength'), mat.distortionStrength);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_distortionSwirl'), mat.distortionSwirl);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_distortionHorizonRadius'),
    mat.distortionHorizonRadius,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_distortionPhase'), mat.distortionPhase);
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_distortionRingColor'),
    mat.distortionRingColor.r,
    mat.distortionRingColor.g,
    mat.distortionRingColor.b,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_distortionRingIntensity'),
    mat.distortionRingIntensity,
  );
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_floatTarget'), hasFloatColorBuffer ? 1 : 0);

  const depthTex = depthSource?.depthTexture ?? null;
  gl.activeTexture(gl.TEXTURE0 + 8);
  gl.bindTexture(gl.TEXTURE_2D, depthTex ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepth'), 8);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasSceneDepth'), depthTex ? 1 : 0);

  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_viewportSize'),
    cmd.viewportPhysicalWidth ?? 1,
    cmd.viewportPhysicalHeight ?? 1,
  );
}
