import { LINEAR_DEPTH_CHUNK, OCT_NORMAL_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 Half-Resolution Screen-Space GTAO + Depth-Aware Bilateral Blur +
 * Jimenez Multi-Bounce Chromatic Composite Shaders (ADR-0025).
 */

export const GTAO_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneDepth;
uniform sampler2D u_sceneSurface;
uniform mat4 u_viewMatrix;
uniform mat4 u_invProjection;
uniform vec2 u_projRadiusScale;
uniform vec2 u_fullSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform float u_radius;
uniform float u_intensity;
uniform float u_bias;
uniform int u_steps;
uniform float u_noisePhase;

layout(location = 0) out vec4 outGtao;
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}

float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

vec3 reconstructViewPos(vec2 uv, float depthBuf) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depthBuf * 2.0 - 1.0, 1.0);
  vec4 vp = u_invProjection * ndc;
  return vp.xyz / max(vp.w, 1e-5);
}

void main() {
  ivec2 fullCoord = clamp(ivec2(gl_FragCoord.xy) * 2, ivec2(0), ivec2(u_fullSize) - ivec2(1));
  vec2 centerUv = (vec2(fullCoord) + 0.5) / max(u_fullSize, vec2(1.0));
  float centerDepth = texelFetch(u_sceneDepth, fullCoord, 0).r;
  float linDepth = linearizeSceneDepth(centerDepth, u_cameraNearFar, u_isOrtho);
  float depthNorm = clamp(linDepth / max(u_cameraNearFar.y, 1.0), 0.0, 1.0);

  if (centerDepth >= 0.9998) {
    outGtao = vec4(1.0, 1.0, 0.0, 1.0);
    return;
  }

  vec3 viewPos = reconstructViewPos(centerUv, centerDepth);
  vec4 surf = texelFetch(u_sceneSurface, fullCoord, 0);
  vec3 worldN = decodeOctNormal(surf.xy);
  vec3 viewN = normalize(mat3(u_viewMatrix) * worldN);

  vec2 invFull = 1.0 / max(u_fullSize, vec2(1.0));
  vec2 screenRadius = u_isOrtho == 1
    ? u_radius * u_projRadiusScale
    : (u_radius / max(-viewPos.z, 0.25)) * u_projRadiusScale;
  screenRadius = clamp(screenRadius, invFull * 3.0, vec2(0.14));

  float ign = interleavedGradientNoise(gl_FragCoord.xy + vec2(u_noisePhase * 17.0, u_noisePhase * 31.0));
  float stepJitter = fract(ign * 7.31 + 0.25);
  int numSteps = clamp(u_steps, 2, 5);
  float occSum = 0.0;

  for (int d = 0; d < 4; d++) {
    float angle = (float(d) + ign) * 0.78539816; // PI / 4
    vec2 dir = vec2(cos(angle), sin(angle));

    for (int side = -1; side <= 1; side += 2) {
      vec2 stepDir = dir * float(side);
      float maxHorizon = 0.0;

      for (int s = 1; s <= 5; s++) {
        if (s > numSteps) break;
        float frac = (float(s) - 0.5 + stepJitter * 0.45) / float(numSteps);
        float radial = frac * frac * 0.72 + frac * 0.28;
        vec2 sampleUv = centerUv + stepDir * (screenRadius * radial);
        if (
          sampleUv.x <= 0.002 || sampleUv.x >= 0.998 ||
          sampleUv.y <= 0.002 || sampleUv.y >= 0.998
        ) {
          continue;
        }

        float sDepth = texture(u_sceneDepth, sampleUv).r;
        if (sDepth >= 0.9998) continue;
        vec3 sPos = reconstructViewPos(sampleUv, sDepth);
        vec3 delta = sPos - viewPos;
        float distSq = dot(delta, delta);
        if (distSq < 1e-5) continue;

        float dist = sqrt(distSq);
        float falloff = 1.0 - smoothstep(u_radius * 0.45, u_radius * 1.08, dist);
        if (falloff <= 0.001) continue;

        float elev = dot(delta, viewN) / dist - u_bias;
        float horizon = clamp(elev / max(1.0 - u_bias, 0.2), 0.0, 1.0) * falloff;
        maxHorizon = max(maxHorizon, horizon);
      }

      occSum += maxHorizon;
    }
  }

  float rawOcc = (occSum * 0.125) * u_intensity;
  float ao = clamp(pow(clamp(1.0 - rawOcc, 0.05, 1.0), 1.3), 0.05, 1.0);
  outGtao = vec4(ao, depthNorm, 0.0, 1.0);
}
`;

export const GTAO_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_gtaoTex;
uniform vec2 u_texelDirection;
uniform float u_cameraFar;
uniform float u_bilateralSharpness;

layout(location = 0) out vec4 outColor;

void main() {
  vec2 center = texture(u_gtaoTex, v_uv).rg;
  float cAo = center.r;
  float cDepth = center.g;
  if (cDepth >= 0.999) {
    outColor = vec4(1.0, cDepth, 0.0, 1.0);
    return;
  }

  const float weights[5] = float[5](0.12, 0.22, 0.32, 0.22, 0.12);
  float aoAcc = cAo * weights[2];
  float wAcc = weights[2];
  float depthScale = max(u_cameraFar, 1.0) * u_bilateralSharpness * 0.075;

  for (int i = -2; i <= 2; i++) {
    if (i == 0) continue;
    vec2 sampleUv = clamp(v_uv + u_texelDirection * float(i), vec2(0.001), vec2(0.999));
    vec2 s = texture(u_gtaoTex, sampleUv).rg;
    float dw = exp(-abs(s.g - cDepth) * depthScale);
    float w = weights[i + 2] * dw;
    aoAcc += s.r * w;
    wAcc += w;
  }

  outColor = vec4(aoAcc / max(wAcc, 1e-4), cDepth, 0.0, 1.0);
}
`;

export const GTAO_COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneDepth;
uniform sampler2D u_gtaoTex;
uniform vec2 u_halfTexelSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform float u_bilateralSharpness;
uniform int u_multiBounce;
uniform int u_debugView;

layout(location = 0) out vec4 outColor;
${LINEAR_DEPTH_CHUNK}

// Jimenez et al. (SIGGRAPH 2016) Multi-Bounce Chromatic AO: keeps crevices warm & saturated
vec3 evaluateMultiBounceAo(float vis, vec3 albedo) {
  vec3 a = 2.0404 * albedo - 0.3324;
  vec3 b = -4.7951 * albedo + 0.6417;
  vec3 c = 2.7552 * albedo + 0.6903;
  return max(vec3(vis), ((vis * a + b) * vis + c) * vis);
}

void main() {
  vec4 sceneCol = texture(u_sceneColor, v_uv);
  float depthBuf = texture(u_sceneDepth, v_uv).r;
  if (depthBuf >= 0.9998) {
    outColor = u_debugView == 1 ? vec4(1.0) : sceneCol;
    return;
  }

  float linDepth = linearizeSceneDepth(depthBuf, u_cameraNearFar, u_isOrtho);
  float depthNorm = clamp(linDepth / max(u_cameraNearFar.y, 1.0), 0.0, 1.0);
  float depthScale = max(u_cameraNearFar.y, 1.0) * u_bilateralSharpness * 0.085;

  // 4-tap depth-aware bilateral upsample from half-res GTAO avoids stair-stepping on silhouettes
  vec2 offsets[4] = vec2[4](
    vec2(-0.5, -0.5),
    vec2( 0.5, -0.5),
    vec2(-0.5,  0.5),
    vec2( 0.5,  0.5)
  );
  float aoSum = 0.0;
  float wSum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 sUv = clamp(v_uv + offsets[i] * u_halfTexelSize, vec2(0.001), vec2(0.999));
    vec2 g = texture(u_gtaoTex, sUv).rg;
    float w = exp(-abs(g.g - depthNorm) * depthScale) + 1e-4;
    aoSum += g.r * w;
    wSum += w;
  }
  float ao = clamp(aoSum / max(wSum, 1e-4), 0.05, 1.0);

  if (u_debugView == 1) {
    outColor = vec4(vec3(ao), 1.0);
    return;
  }

  // Emissive/bright HDR protection prevents dimming glowing spells, runes & sharp specular glints
  float luma = dot(sceneCol.rgb, vec3(0.2126, 0.7152, 0.0722));
  float emissiveProtect = 1.0 - smoothstep(0.95, 2.35, luma);
  vec3 tintBase = clamp(sceneCol.rgb / max(luma + 0.15, 0.25) * 0.55, vec3(0.04), vec3(0.92));
  vec3 aoFactor = u_multiBounce == 1 ? evaluateMultiBounceAo(ao, tintBase) : vec3(ao);
  vec3 finalMul = mix(vec3(1.0), aoFactor, emissiveProtect);

  outColor = vec4(sceneCol.rgb * finalMul, sceneCol.a);
}
`;
