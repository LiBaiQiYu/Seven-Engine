import { LINEAR_DEPTH_CHUNK, OCT_NORMAL_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 SSR Post-Stages (ADR-0018):
 * 1. `SSR_BLUR_FRAGMENT_SHADER`: Roughness-controlled normal- & depth-aware bilateral separable blur
 * 2. `SSR_TEMPORAL_FRAGMENT_SHADER`: History-frame reprojection + 3x3 AABB variance clamping
 * 3. `SSR_COMPOSITE_FRAGMENT_SHADER`: Physical Schlick-Roughness Fresnel composite + live debug views
 */

export const SSR_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_ssrTex;
uniform sampler2D u_sceneSurface;
uniform sampler2D u_sceneDepth;
uniform vec2 u_texelDirection;
uniform float u_blurRadius;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;

out vec4 outColor;
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}

void main() {
  vec4 centerSsr = texture(u_ssrTex, v_uv);
  vec4 centerSurf = texture(u_sceneSurface, v_uv);
  float roughness = centerSurf.b;

  // Keep mirror-smooth surfaces (obsidian, wet puddles <= 0.06) razor-sharp while giving
  // rippling water (0.10-0.22) and glossy metals smooth roughness-controlled bilateral blur!
  float roughNorm = clamp((roughness - 0.06) / 0.46, 0.0, 1.0);
  float radius = pow(roughNorm, 0.75) * u_blurRadius;
  if (radius <= 0.15 || centerSurf.a <= 0.005) {
    outColor = centerSsr;
    return;
  }

  vec3 nCenter = decodeOctNormal(centerSurf.rg);
  float zCenter = linearizeSceneDepth(texture(u_sceneDepth, v_uv).r, u_cameraNearFar, u_isOrtho);

  const float weights[5] = float[5](0.24, 0.21, 0.14, 0.075, 0.03);
  // Confidence-weighted RGB normalization prevents missed (black, alpha=0) neighbors from
  // double-darkening soft blurred reflection edges into muddy grey/brown!
  vec3 rgbAcc = centerSsr.rgb * (centerSsr.a * weights[0]);
  float rgbWSum = centerSsr.a * weights[0];
  float alphaAcc = centerSsr.a * weights[0];
  float wSum = weights[0];

  for (int i = 1; i <= 4; i++) {
    vec2 stepUv = u_texelDirection * (float(i) * radius * 0.42);
    for (int s = -1; s <= 1; s += 2) {
      vec2 suv = clamp(v_uv + stepUv * float(s), vec2(0.001), vec2(0.999));
      vec4 tapSsr = texture(u_ssrTex, suv);
      vec4 tapSurf = texture(u_sceneSurface, suv);
      vec3 nTap = decodeOctNormal(tapSurf.rg);
      float zTap = linearizeSceneDepth(texture(u_sceneDepth, suv).r, u_cameraNearFar, u_isOrtho);

      float wNorm = pow(max(dot(nCenter, nTap), 0.0), 10.0);
      float wDepth = exp(-abs(zCenter - zTap) * 2.2);
      float wRough = exp(-abs(roughness - tapSurf.b) * 6.0);
      float w = weights[i] * wNorm * wDepth * wRough;
      rgbAcc += tapSsr.rgb * (tapSsr.a * w);
      rgbWSum += tapSsr.a * w;
      alphaAcc += tapSsr.a * w;
      wSum += w;
    }
  }

  vec3 blurredRgb = rgbWSum > 1e-4 ? (rgbAcc / rgbWSum) : vec3(0.0);
  float blurredAlpha = alphaAcc / max(wSum, 1e-4);
  outColor = vec4(blurredRgb, blurredAlpha);
}
`;

export const SSR_TEMPORAL_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_ssrCurrent;
uniform sampler2D u_ssrHistory;
uniform sampler2D u_sceneDepth;
uniform mat4 u_invViewProjection;
uniform mat4 u_prevViewProjection;
uniform vec2 u_texelSize;
uniform float u_temporalBlend;
uniform int u_hasHistory;

out vec4 outColor;

void main() {
  vec4 curr = texture(u_ssrCurrent, v_uv);
  if (u_hasHistory == 0 || u_temporalBlend <= 0.001) {
    outColor = curr;
    return;
  }

  float depth0 = texture(u_sceneDepth, v_uv).r;
  if (depth0 >= 0.9997) {
    outColor = vec4(0.0);
    return;
  }

  // Reproject current world surface point into previous frame clip/UV space
  vec4 clipPos = vec4(v_uv * 2.0 - 1.0, depth0 * 2.0 - 1.0, 1.0);
  vec4 worldH = u_invViewProjection * clipPos;
  vec3 worldPos = worldH.xyz / (abs(worldH.w) < 1e-5 ? 1e-5 : worldH.w);
  vec4 prevClip = u_prevViewProjection * vec4(worldPos, 1.0);
  if (prevClip.w <= 1e-4) {
    outColor = curr;
    return;
  }
  vec2 prevUV = (prevClip.xy / prevClip.w) * 0.5 + 0.5;
  if (prevUV.x < 0.002 || prevUV.x > 0.998 || prevUV.y < 0.002 || prevUV.y > 0.998) {
    outColor = curr;
    return;
  }

  // 3x3 neighborhood AABB variance clamping eliminates disocclusion ghosting & trails
  vec4 nMin = curr;
  vec4 nMax = curr;
  vec4 m1 = vec4(0.0);
  vec4 m2 = vec4(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec4 tap = texture(u_ssrCurrent, clamp(v_uv + vec2(float(x), float(y)) * u_texelSize, vec2(0.001), vec2(0.999)));
      nMin = min(nMin, tap);
      nMax = max(nMax, tap);
      m1 += tap;
      m2 += tap * tap;
    }
  }
  vec4 mean = m1 / 9.0;
  vec4 sigma = sqrt(max(m2 / 9.0 - mean * mean, vec4(0.0)));
  vec4 clampMin = max(nMin, mean - sigma * 1.05);
  vec4 clampMax = min(nMax, mean + sigma * 1.05);

  vec4 rawHist = texture(u_ssrHistory, prevUV);
  vec4 hist = clamp(rawHist, clampMin, clampMax);

  // Reject stale history on fast-moving reflected objects (e.g., orbiting debris) to eliminate smear trails
  float alphaDiff = abs(curr.a - rawHist.a);
  float lumaCurr = dot(curr.rgb, vec3(0.3, 0.59, 0.11));
  float lumaHist = dot(rawHist.rgb, vec3(0.3, 0.59, 0.11));
  float relLumaDiff = abs(lumaCurr - lumaHist) / max(max(lumaCurr, lumaHist), 0.22);
  float disocc = clamp(alphaDiff * 1.65 + relLumaDiff * 0.6, 0.0, 1.0);

  float motion = length((v_uv - prevUV) * vec2(16.0, 9.0));
  float effBlend = u_temporalBlend * clamp(1.0 - motion * 0.65, 0.2, 1.0) * (1.0 - disocc * 0.85);
  outColor = mix(curr, hist, effBlend);
}
`;

export const SSR_COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneSurface;
uniform sampler2D u_sceneDepth;
uniform sampler2D u_ssrResolved;
uniform highp sampler2D u_hiZDepth;

uniform mat4 u_invViewProjection;
uniform vec3 u_cameraPos;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform int u_hiZIsFloat;
uniform float u_intensity;
uniform int u_debugView;

out vec4 outColor;
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}

void main() {
  vec3 sceneCol = texture(u_sceneColor, v_uv).rgb;
  vec4 surf = texture(u_sceneSurface, v_uv);
  vec4 ssr = texture(u_ssrResolved, v_uv);

  if (u_debugView == 1) {
    // Pure stabilized SSR reflection buffer
    outColor = vec4(ssr.rgb * ssr.a, 1.0);
    return;
  }
  if (u_debugView == 2) {
    // Visualized Hi-Z Depth Pyramid (4 tiled mip levels: 0, 1, 2, 3)
    // Split at exact pixel centers, including the center row of odd viewports.
    ivec2 size = textureSize(u_sceneColor, 0);
    ivec2 pixel = ivec2(gl_FragCoord.xy) * 2 + 1;
    int mip = (pixel.x < size.x ? 0 : 1) + (pixel.y > size.y ? 0 : 2);
    vec2 subUv = vec2(pixel % size) / vec2(size);
    vec4 hv = textureLod(u_hiZDepth, subUv, float(mip));
    float d = u_hiZIsFloat == 1 ? hv.r : (hv.r + hv.g / 255.0);
    float lin = linearizeSceneDepth(d, u_cameraNearFar, u_isOrtho);
    float vis = d >= 0.9994
      ? 0.02
      : pow(1.0 - clamp(log(1.0 + lin * 0.35) / log(1.0 + u_cameraNearFar.y * 0.35), 0.0, 1.0), 1.25);
    vec3 tint = mip == 0 ? vec3(0.75, 0.96, 1.0) : mip == 1 ? vec3(0.45, 0.9, 1.0) : mip == 2 ? vec3(0.35, 0.72, 1.0) : vec3(0.68, 0.58, 1.0);
    outColor = vec4(tint * vis, 1.0);
    return;
  }
  if (u_debugView == 3) {
    // Split diagnostic: left = Octahedral World Normals, right = Roughness (G) & Reflectivity (B)
    vec3 N = decodeOctNormal(surf.rg);
    vec3 vis = v_uv.x < 0.5 ? (N * 0.5 + 0.5) : vec3(surf.a, 1.0 - surf.b, surf.a);
    outColor = vec4(vis, 1.0);
    return;
  }

  float roughness = surf.b;
  float reflMask = surf.a;
  float depth0 = texture(u_sceneDepth, v_uv).r;
  if (depth0 >= 0.9997 || reflMask <= 0.005 || ssr.a <= 0.001) {
    outColor = vec4(sceneCol, 1.0);
    return;
  }

  vec3 N = decodeOctNormal(surf.rg);
  vec4 clipPos = vec4(v_uv * 2.0 - 1.0, depth0 * 2.0 - 1.0, 1.0);
  vec4 worldH = u_invViewProjection * clipPos;
  vec3 worldPos = worldH.xyz / (abs(worldH.w) < 1e-5 ? 1e-5 : worldH.w);
  vec3 V = normalize(u_cameraPos - worldPos);
  float NdotV = clamp(dot(N, V), 0.0, 1.0);

  // Physical Schlick-Roughness Fresnel weighting
  float F0 = clamp(reflMask, 0.03, 1.0);
  float t = 1.0 - NdotV;
  float t2 = t * t;
  float fresnel = F0 + (max(1.0 - roughness, F0) - F0) * (t2 * t2 * t);

  float weight = clamp(fresnel * ssr.a * u_intensity, 0.0, 0.95);
  // Energy-conserving replacement of indirect IBL ambient with crisp screen-space radiance
  vec3 finalRgb = sceneCol * (1.0 - weight * mix(0.45, 0.78, reflMask)) + ssr.rgb * weight;
  outColor = vec4(finalRgb, 1.0);
}
`;
