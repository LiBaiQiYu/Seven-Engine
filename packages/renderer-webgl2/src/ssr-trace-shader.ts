import { LINEAR_DEPTH_CHUNK, OCT_NORMAL_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 Hi-Z Accelerated Screen-Space Reflection Ray-Marching Shader (ADR-0018):
 * - Depth-buffer ray marching in screen UVZ space with near-plane clipping
 * - Conservative Hi-Z min-depth pyramid traversal + 4-step binary refinement
 * - Temporal Interleaved Gradient Noise (IGN) roughness cone jitter
 * - Adaptive depth thickness, sky/back-ray rejection, and 4-edge screen fade
 */
export const SSR_TRACE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneSurface;
uniform highp sampler2D u_sceneDepth;
uniform highp sampler2D u_hiZDepth;

uniform mat4 u_viewMatrix;
uniform mat4 u_projectionMatrix;
uniform mat4 u_invViewProjection;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;

uniform int u_hiZEnabled;
uniform int u_hiZMaxMip;
uniform int u_hiZIsFloat;
uniform int u_maxSteps;
uniform float u_maxDistance;
uniform float u_thickness;
uniform float u_maxRoughness;
uniform float u_edgeFade;
uniform vec2 u_jitterOffset;
uniform vec2 u_hiZBaseSize;
uniform highp ivec2 u_traceSize;

out vec4 outColor;
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}

float ignNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

float sampleHiZ(vec2 uv, int mip) {
  vec4 v = textureLod(u_hiZDepth, uv, float(mip));
  return u_hiZIsFloat == 1 ? v.r : (v.r + v.g / 255.0);
}

vec3 projectViewToUvz(vec3 pView) {
  vec4 clip = u_projectionMatrix * vec4(pView, 1.0);
  float w = abs(clip.w) < 1e-5 ? 1e-5 : clip.w;
  return (clip.xyz / w) * 0.5 + 0.5;
}

void main() {
  // Half-resolution centers may land exactly on a depth texel boundary.
  ivec2 size = textureSize(u_sceneDepth, 0);
  highp ivec2 center = (ivec2(gl_FragCoord.xy) * 2 + 1) * size / (u_traceSize * 2);
  float depth0 = texelFetch(u_sceneDepth, center, 0).r;
  vec4 surf = texture(u_sceneSurface, v_uv);
  float roughness = surf.b;
  float reflMask = surf.a;

  if (depth0 >= 0.9997 || reflMask <= 0.005 || roughness > u_maxRoughness) {
    outColor = vec4(0.0);
    return;
  }

  vec3 Nworld = decodeOctNormal(surf.rg);
  vec4 clipPos = vec4(v_uv * 2.0 - 1.0, depth0 * 2.0 - 1.0, 1.0);
  vec4 worldH = u_invViewProjection * clipPos;
  vec3 worldPos = worldH.xyz / (abs(worldH.w) < 1e-5 ? 1e-5 : worldH.w);

  vec3 posV = (u_viewMatrix * vec4(worldPos, 1.0)).xyz;
  vec3 normV = normalize((u_viewMatrix * vec4(Nworld, 0.0)).xyz);
  vec3 viewDir = normalize(posV);
  vec3 reflV = reflect(viewDir, normV);

  // Stochastic GGX-like cone jitter driven by temporal IGN for glossy roughness surfaces
  float n1 = ignNoise(gl_FragCoord.xy + u_jitterOffset);
  float n2 = ignNoise(gl_FragCoord.xy + u_jitterOffset + vec2(37.0, 17.0));
  if (roughness > 0.065) {
    vec3 upRef = abs(reflV.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 tX = normalize(cross(upRef, reflV));
    vec3 tY = cross(reflV, tX);
    float coneAngle = roughness * roughness * 0.24;
    float phi = n1 * 6.2831853;
    float rad = sqrt(n2) * coneAngle;
    reflV = normalize(reflV + (tX * cos(phi) + tY * sin(phi)) * rad);
  }

  // Smooth rejection only when ray points nearly straight back into the camera lens
  // (top-down MOBA cameras with pitch > 45° have valid reflection rays with reflV.z ≈ 0.2..0.55)
  float backRayFade = smoothstep(0.82, 0.35, reflV.z);
  if (backRayFade <= 0.001) {
    outColor = vec4(0.0);
    return;
  }
  vec3 reflWorld = normalize(transpose(mat3(u_viewMatrix)) * reflV);

  float nearPlane = max(u_cameraNearFar.x, 0.05);
  vec3 startV = posV + normV * (0.028 + abs(posV.z) * 0.0065);
  float maxLen = u_maxDistance;
  if (startV.z + reflV.z * maxLen > -nearPlane - 0.02) {
    maxLen = max(0.05, (-nearPlane - 0.02 - startV.z) / max(reflV.z, 1e-4));
  }
  vec3 endV = startV + reflV * maxLen;

  vec3 startUVZ = projectViewToUvz(startV);
  vec3 endUVZ = projectViewToUvz(endV);
  vec3 rayDelta = endUVZ - startUVZ;

  // Clip ray segment to [0, 1]^3 screen frustum so all steps focus on visible pixels
  float tClip = 1.0;
  if (rayDelta.x > 1e-6) tClip = min(tClip, (0.999 - startUVZ.x) / rayDelta.x);
  else if (rayDelta.x < -1e-6) tClip = min(tClip, (0.001 - startUVZ.x) / rayDelta.x);
  if (rayDelta.y > 1e-6) tClip = min(tClip, (0.999 - startUVZ.y) / rayDelta.y);
  else if (rayDelta.y < -1e-6) tClip = min(tClip, (0.001 - startUVZ.y) / rayDelta.y);
  if (rayDelta.z > 1e-6) tClip = min(tClip, (0.9998 - startUVZ.z) / rayDelta.z);
  else if (rayDelta.z < -1e-6) tClip = min(tClip, (0.0001 - startUVZ.z) / rayDelta.z);

  if (tClip <= 1e-4) {
    outColor = vec4(0.0);
    return;
  }
  rayDelta *= tClip;

  // Guard degenerate rays
  float rayPixels = length(rayDelta.xy * max(u_hiZBaseSize, vec2(1.0)));
  if (rayPixels < 1.5) {
    outColor = vec4(0.0);
    return;
  }

  int totalSteps = clamp(u_maxSteps, 12, 96);
  float baseStep = 1.0 / float(totalSteps);
  float minStartT = 1.5 / rayPixels;
  float t = max(minStartT, baseStep * (0.45 + 0.55 * n1));
  float prevT = minStartT;
  float prevRayLin = linearizeSceneDepth(
    (startUVZ + rayDelta * minStartT).z,
    u_cameraNearFar,
    u_isOrtho
  );
  int maxTraceMip = min(4, u_hiZMaxMip);
  int mip = u_hiZEnabled == 1 ? min(2, maxTraceMip) : 0;

  bool hit = false;
  vec2 hitUV = vec2(0.0);
  float hitT = 1.0;
  float hitQuality = 1.0;

  for (int i = 0; i < 96; i++) {
    if (i >= totalSteps || t > 1.0) break;
    vec3 p = startUVZ + rayDelta * t;
    if (p.x <= 0.001 || p.x >= 0.999 || p.y <= 0.001 || p.y >= 0.999 || p.z <= 0.0 || p.z >= 0.9998) {
      break;
    }

    float cellDepth = u_hiZEnabled == 1 ? sampleHiZ(p.xy, mip) : texture(u_sceneDepth, p.xy).r;

    if (p.z < cellDepth) {
      // Ray is strictly in front of entire 2^mip Hi-Z cell: leap quickly and coarsen mip!
      prevT = t;
      prevRayLin = linearizeSceneDepth(p.z, u_cameraNearFar, u_isOrtho);
      float stride = u_hiZEnabled == 1 ? baseStep * (1.0 + float(mip) * 0.85) : baseStep;
      t += stride;
      if (u_hiZEnabled == 1 && mip < maxTraceMip) {
        mip++;
      }
    } else {
      // Ray crossed behind conservative cell depth: descend Hi-Z mip cleanly from prevT
      if (u_hiZEnabled == 1 && mip > 0) {
        mip--;
        t = prevT + baseStep * (0.5 + float(mip) * 0.45);
        continue;
      }

      // Fine level (mip == 0): validate true front-to-back depth crossing & reject floating-object false hits
      if (cellDepth < 0.9994) {
        float rayLin = linearizeSceneDepth(p.z, u_cameraNearFar, u_isOrtho);
        float sceneLin = linearizeSceneDepth(cellDepth, u_cameraNearFar, u_isOrtho);
        float deltaLin = rayLin - sceneLin;
        float adaptiveThick = u_thickness * (1.0 + sceneLin * 0.022);
        float stepSpan = abs(rayLin - prevRayLin);
        float coarseLimit = max(adaptiveThick * 2.0, stepSpan * 1.35 + adaptiveThick);

        // Require ray to have crossed from in front of the surface when moving away from camera;
        // for top-down cameras (pitch > 45°, rayLin decreasing), rely on refined depth thickness
        float guardPrevLin = min(prevRayLin, rayLin);
        if (guardPrevLin <= sceneLin + 0.08 && deltaLin >= 0.0 && deltaLin < coarseLimit) {
          float lo = prevT;
          float hi = t;
          for (int b = 0; b < 5; b++) {
            float mid = 0.5 * (lo + hi);
            vec3 mp = startUVZ + rayDelta * mid;
            float md = texture(u_sceneDepth, mp.xy).r;
            if (mp.z >= md) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          vec3 refined = startUVZ + rayDelta * hi;
          float refDepth = texture(u_sceneDepth, refined.xy).r;
          float refSceneLin = linearizeSceneDepth(refDepth, u_cameraNearFar, u_isOrtho);
          float refRayLin = linearizeSceneDepth(refined.z, u_cameraNearFar, u_isOrtho);
          float refDelta = refRayLin - refSceneLin;
          float refThick = u_thickness * (1.0 + refSceneLin * 0.022);
          float guardRefPrevLin = min(prevRayLin, refRayLin);

          // Skip optically-cloaked / stealthed refractive surfaces (tagged B < 0.015 & A < 0.01)
          // so invisible units do not cast solid ghost reflections in water!
          vec4 hitSurf = texture(u_sceneSurface, refined.xy);
          bool isStealthSurface = hitSurf.b < 0.015 && hitSurf.a < 0.01;
          bool hasValidHitNormal = !(
            abs(hitSurf.r - 0.5) < 0.01 &&
            abs(hitSurf.g - 0.5) < 0.01 &&
            hitSurf.b > 0.98
          );
          vec3 hitN = decodeOctNormal(hitSurf.rg);

          // Reject only true back-facing flat roofs (dot > 0.42) while keeping round tree crowns,
          // pillars, and characters in top-down views, and taper grazing thickness smoothly
          float backFaceFade = hasValidHitNormal ? smoothstep(0.72, 0.42, dot(reflWorld, hitN)) : 1.0;
          float thickFade = 1.0 - smoothstep(refThick * 0.62, refThick, max(refDelta, 0.0));
          float sampleQuality = backFaceFade * thickFade;

          if (
            !isStealthSurface &&
            refDepth < 0.9994 &&
            guardRefPrevLin <= refSceneLin + 0.06 &&
            refDelta >= -0.04 &&
            refDelta < refThick &&
            sampleQuality > 0.02
          ) {
            hit = true;
            hitUV = refined.xy;
            hitT = hi * tClip;
            hitQuality = sampleQuality;
            break;
          }
        }
      }

      prevT = t;
      prevRayLin = linearizeSceneDepth(p.z, u_cameraNearFar, u_isOrtho);
      t += baseStep;
    }
  }

  if (!hit) {
    outColor = vec4(0.0);
    return;
  }

  // Smooth 4-border Screen-Edge Fade, travel distance fade & roughness fade
  float edgeX = min(hitUV.x, 1.0 - hitUV.x);
  float edgeY = min(hitUV.y, 1.0 - hitUV.y);
  float edgeFade = smoothstep(0.0, max(u_edgeFade, 0.01), min(edgeX, edgeY));
  float distFade = 1.0 - smoothstep(0.72, 1.0, hitT);
  float roughFade = 1.0 - smoothstep(u_maxRoughness * 0.72, u_maxRoughness, roughness);
  float confidence = clamp(edgeFade * distFade * backRayFade * roughFade * hitQuality, 0.0, 1.0);

  vec3 hitColor = clamp(texture(u_sceneColor, hitUV).rgb, vec3(0.0), vec3(12.0));
  outColor = vec4(hitColor, confidence);
}
`;
