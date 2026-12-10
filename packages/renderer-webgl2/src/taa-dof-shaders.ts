import { LINEAR_DEPTH_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 shaders for Temporal Anti-Aliasing (TAA with 5-tap Catmull-Rom history,
 * closest-depth 3x3 velocity dilation, and Karis-weighted 3x3 YCoCg variance clipping)
 * and 12-tap Vogel-disk linear HDR Depth of Field (Bokeh Gather) (ADR-0021).
 */

export const TAA_RESOLVE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_currColor;
uniform sampler2D u_historyColor;
uniform sampler2D u_sceneDepth;

uniform mat4 u_invViewProjection;
uniform mat4 u_prevViewProjection;
uniform vec2 u_texelSize;
uniform float u_historyWeight;
uniform float u_varianceGamma;
uniform int u_hasHistory;
uniform int u_debugView;

vec3 rgbToYCoCg(vec3 c) {
  float y = dot(c, vec3(0.25, 0.5, 0.25));
  float co = dot(c, vec3(0.5, 0.0, -0.5));
  float cg = dot(c, vec3(-0.25, 0.5, -0.25));
  return vec3(y, co, cg);
}

vec3 yCoCgToRgb(vec3 ycc) {
  float t = ycc.x - ycc.z;
  return max(vec3(t + ycc.y, ycc.x + ycc.z, t - ycc.y), vec3(0.0));
}

vec3 karisCompress(vec3 c) {
  float luma = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  return c / (1.0 + luma);
}

vec3 karisExpand(vec3 c) {
  float luma = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 0.995);
  return c / max(1.0 - luma, 0.005);
}

// 5-tap Catmull-Rom bicubic filter eliminating bilinear history blurring
vec3 sampleHistoryCatmullRom(sampler2D tex, vec2 uv, vec2 texelSize) {
  vec2 texSize = 1.0 / max(texelSize, vec2(1e-6));
  vec2 samplePos = uv * texSize;
  vec2 texPos1 = floor(samplePos - 0.5) + 0.5;
  vec2 f = samplePos - texPos1;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;

  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f2 * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f2 * (-0.5 + 0.5 * f);

  vec2 w12 = w1 + w2;
  vec2 offset12 = w2 / max(w12, vec2(1e-5));

  vec2 tc0 = clamp((texPos1 - 1.0) * texelSize, vec2(0.001), vec2(0.999));
  vec2 tc3 = clamp((texPos1 + 2.0) * texelSize, vec2(0.001), vec2(0.999));
  vec2 tc12 = clamp((texPos1 + offset12) * texelSize, vec2(0.001), vec2(0.999));

  vec3 res = vec3(0.0);
  res += texture(tex, vec2(tc12.x, tc0.y)).rgb * (w12.x * w0.y);
  res += texture(tex, vec2(tc0.x, tc12.y)).rgb * (w0.x * w12.y);
  res += texture(tex, vec2(tc12.x, tc12.y)).rgb * (w12.x * w12.y);
  res += texture(tex, vec2(tc3.x, tc12.y)).rgb * (w3.x * w12.y);
  res += texture(tex, vec2(tc12.x, tc3.y)).rgb * (w12.x * w3.y);
  float wSum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(res / max(wSum, 1e-4), vec3(0.0));
}

// Clip history point toward neighborhood center inside YCoCg variance AABB
vec3 clipToAabb(vec3 aabbMin, vec3 aabbMax, vec3 center, vec3 hist) {
  vec3 dir = hist - center;
  vec3 halfExt = max((aabbMax - aabbMin) * 0.5, vec3(1e-4));
  vec3 norm = abs(dir) / halfExt;
  float maxComp = max(norm.x, max(norm.y, norm.z));
  if (maxComp > 1.0) {
    return center + dir / maxComp;
  }
  return hist;
}

void main() {
  vec4 currSample = texture(u_currColor, v_uv);
  vec3 currRgb = max(currSample.rgb, vec3(0.0));

  // 3x3 closest-depth velocity dilation so silhouette edges track foreground motion
  float bestDepth = texture(u_sceneDepth, v_uv).r;
  vec2 bestUv = v_uv;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec2 suv = clamp(v_uv + vec2(float(x), float(y)) * u_texelSize, vec2(0.001), vec2(0.999));
      float d = texture(u_sceneDepth, suv).r;
      if (d < bestDepth) {
        bestDepth = d;
        bestUv = suv;
      }
    }
  }

  vec4 currClip = vec4(bestUv * 2.0 - 1.0, bestDepth * 2.0 - 1.0, 1.0);
  vec4 worldH = u_invViewProjection * currClip;
  vec3 worldPos = worldH.xyz / max(abs(worldH.w), 1e-5);
  vec4 prevClip = u_prevViewProjection * vec4(worldPos, 1.0);
  vec2 prevBestUv = (prevClip.xy / max(abs(prevClip.w), 1e-5)) * 0.5 + 0.5;
  vec2 velocity = bestUv - prevBestUv;
  vec2 prevUv = v_uv - velocity;

  if (u_debugView == 1) {
    // Motion vector diagnostic visualization (R = |vx|, G = |vy|, B = speed magnitude)
    float speed = length(velocity / max(u_texelSize, vec2(1e-5)));
    vec3 vis = vec3(
      clamp(abs(velocity.x) * 48.0, 0.0, 1.8),
      clamp(abs(velocity.y) * 48.0, 0.0, 1.8),
      clamp(speed * 0.055, 0.0, 1.2)
    );
    vec3 baseLuma = vec3(dot(currRgb, vec3(0.2126, 0.7152, 0.0722)) * 0.22);
    outColor = vec4(baseLuma + vis, 1.0);
    return;
  }

  if (
    u_hasHistory == 0 ||
    prevClip.w <= 0.001 ||
    prevUv.x < 0.001 ||
    prevUv.x > 0.999 ||
    prevUv.y < 0.001 ||
    prevUv.y > 0.999
  ) {
    outColor = vec4(currRgb, currSample.a);
    return;
  }

  // 3x3 Karis-weighted YCoCg variance neighborhood
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 suv = clamp(v_uv + vec2(float(x), float(y)) * u_texelSize, vec2(0.001), vec2(0.999));
      vec3 c = rgbToYCoCg(karisCompress(max(texture(u_currColor, suv).rgb, vec3(0.0))));
      m1 += c;
      m2 += c * c;
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
  vec3 boxMin = mean - sigma * u_varianceGamma;
  vec3 boxMax = mean + sigma * u_varianceGamma;

  vec3 currYcc = rgbToYCoCg(karisCompress(currRgb));
  vec3 histRgb = sampleHistoryCatmullRom(u_historyColor, prevUv, u_texelSize);
  vec3 histYcc = rgbToYCoCg(karisCompress(histRgb));
  vec3 clippedYcc = clipToAabb(boxMin, boxMax, mean, histYcc);

  // Adaptive weight drops smoothly during rapid camera motion to minimize ghosting
  float pixelSpeed = length(velocity / max(u_texelSize, vec2(1e-5)));
  float motionDecay = clamp(1.0 - pixelSpeed * 0.028, 0.45, 1.0);
  float blend = clamp(u_historyWeight * motionDecay, 0.0, 0.96);

  vec3 resolvedYcc = mix(currYcc, clippedYcc, blend);
  vec3 resolvedRgb = karisExpand(yCoCgToRgb(resolvedYcc));
  outColor = vec4(max(resolvedRgb, vec3(0.0)), currSample.a);
}
`;

export const DOF_BOKEH_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneDepth;
uniform vec2 u_texelSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform float u_focusDistance;
uniform float u_focusRange;
uniform float u_maxBlur;

${LINEAR_DEPTH_CHUNK}

float computeCoc(float linZ) {
  float delta = abs(linZ - u_focusDistance) - u_focusRange * 0.5;
  return clamp(delta / max(u_focusRange * 1.15, 0.4), 0.0, 1.0);
}

void main() {
  vec4 centerCol = texture(u_sceneColor, v_uv);
  float rawD = texture(u_sceneDepth, v_uv).r;
  float centerZ = linearizeSceneDepth(rawD, u_cameraNearFar, u_isOrtho);
  float centerCoc = computeCoc(centerZ);

  if (centerCoc <= 0.015 || u_maxBlur <= 0.25) {
    outColor = centerCol;
    return;
  }

  vec3 acc = centerCol.rgb;
  float wSum = 1.0;
  float radiusPx = centerCoc * u_maxBlur;

  // 12-tap Golden-Angle Vogel Disk bokeh gather with foreground edge bleed protection
  const float GOLDEN_ANGLE = 2.39996323;
  for (int i = 0; i < 12; i++) {
    float r = sqrt((float(i) + 0.5) / 12.0);
    float ang = float(i) * GOLDEN_ANGLE;
    vec2 dir = vec2(cos(ang), sin(ang)) * (r * radiusPx) * u_texelSize;
    vec2 suv = clamp(v_uv + dir, vec2(0.001), vec2(0.999));
    float sRaw = texture(u_sceneDepth, suv).r;
    float sZ = linearizeSceneDepth(sRaw, u_cameraNearFar, u_isOrtho);
    float sCoc = computeCoc(sZ);
    float w = sZ >= centerZ - 0.18 ? max(sCoc, 0.25) : sCoc;
    acc += texture(u_sceneColor, suv).rgb * w;
    wSum += w;
  }

  outColor = vec4(acc / max(wSum, 1e-4), centerCol.a);
}
`;
