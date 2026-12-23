import { LINEAR_DEPTH_CHUNK, OUTPUT_ENCODING_CHUNK } from './shader-chunks';

/**
 * Next-Gen GLSL ES 3.00 Stylized Particle Shaders (ADR-0024):
 * - True 3D screen-projected velocity-stretched billboards (`layout(location = 4) a_instVel`)
 * - Procedural UV-scrolled FBM alpha erosion, blackbody HDR fire ramps & Dual-Blend Fire->Smoke
 * - Analytic spherical pseudo-normal sun lighting for volumetric smoke & cold frost clouds
 * - Crystalline hexagonal frost glints & stepped-flicker crackling electric ion sparks
 */

export const BILLBOARD_FX_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_instPosSize;
layout(location = 2) in vec4 a_instColor;
layout(location = 3) in vec4 a_instParams;
layout(location = 4) in vec3 a_instVel;

uniform mat4 u_viewMatrix;
uniform mat4 u_viewProjection;
uniform vec2 u_tiles;
uniform int u_hasVelocity;
uniform float u_stretchFactor;
uniform vec4 u_dofParams;
uniform vec4 u_viewRow2;
uniform vec4 u_dofScale;

out vec2 v_uv;
out vec2 v_localUv;
out vec4 v_color;
out vec2 v_lifeSeed;

void main() {
  vec3 camRight = vec3(u_viewMatrix[0][0], u_viewMatrix[1][0], u_viewMatrix[2][0]);
  vec3 camUp = vec3(u_viewMatrix[0][1], u_viewMatrix[1][1], u_viewMatrix[2][1]);
  float instSize = a_instPosSize.w;
  vec4 instCol = a_instColor;
  if (u_dofScale.z > 0.5 && instSize > 0.0) {
    float vz = max(-dot(vec4(a_instPosSize.xyz, 1.0), u_viewRow2), 0.05);
    float focalPx = max(u_dofScale.x, 1.0);
    float px = instSize * focalPx / vz;
    float minPx = max(u_dofParams.w, 0.5);
    float sharp = max(px, minPx);
    float delta = abs(vz - u_dofParams.x) - 0.5 * u_dofParams.y;
    float coc = clamp(delta / max(1.15 * u_dofParams.y, 0.4), 0.0, 1.0) * u_dofParams.z;
    float dPx = max(sharp, coc * 1.6);
    instSize = (dPx * vz) / focalPx;
    float cov = clamp(px / minPx, 0.0, 1.0) * clamp(pow(sharp / max(dPx, 0.001), 2.0) * 1.2, 0.07, 1.0);
    instCol.a *= cov;
  }

  vec3 worldPos;
  if (u_hasVelocity == 2) {
    float nLen = length(a_instVel);
    vec3 N = nLen > 1e-4 ? a_instVel / nLen : vec3(0.0, 1.0, 0.0);
    vec3 ref = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(ref, N));
    vec3 B = cross(N, T);
    float rot = a_instParams.x;
    float c = cos(rot);
    float s = sin(rot);
    vec2 scaled = a_corner * a_instParams.zw * instSize;
    vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
    worldPos = a_instPosSize.xyz + T * rotated.x + B * rotated.y;
  } else if (u_hasVelocity == 1) {
    vec2 velScreen = vec2(dot(a_instVel, camRight), dot(a_instVel, camUp));
    float spdScreen = length(velScreen);
    vec2 axisY = spdScreen > 0.05 ? velScreen / spdScreen : vec2(0.0, 1.0);
    vec2 axisX = vec2(axisY.y, -axisY.x);
    float spd3d = length(a_instVel);
    float stretch = clamp(1.0 + spd3d * (0.28 + u_stretchFactor * 2.2), 1.0, 6.0);
    vec2 local = vec2(
      a_corner.x * a_instParams.z,
      a_corner.y * max(a_instParams.w, stretch)
    ) * instSize;
    vec2 planePos = axisX * local.x + axisY * local.y;
    worldPos = a_instPosSize.xyz + camRight * planePos.x + camUp * planePos.y;
  } else {
    float rot = a_instParams.x;
    float c = cos(rot);
    float s = sin(rot);
    vec2 scaled = a_corner * a_instParams.zw * instSize;
    vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
    worldPos = a_instPosSize.xyz + camRight * rotated.x + camUp * rotated.y;
  }

  gl_Position = u_viewProjection * vec4(worldPos, 1.0);

  vec2 localUv = a_corner + 0.5;
  v_localUv = localUv;
  float tilesX = max(u_tiles.x, 1.0);
  float tilesY = max(u_tiles.y, 1.0);
  if (tilesX * tilesY > 1.5) {
    float frame = floor(a_instParams.y + 0.5);
    float tx = mod(frame, tilesX);
    float ty = floor(frame / tilesX);
    v_uv = (vec2(tx, ty) + localUv) / vec2(tilesX, tilesY);
    v_lifeSeed = vec2(0.0, a_instParams.x);
  } else {
    v_uv = localUv;
    v_lifeSeed = vec2(clamp(a_instParams.y, 0.0, 1.0), a_instParams.x);
  }
  v_color = instCol;
}
`;

export const BILLBOARD_FX_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec2 v_localUv;
in vec4 v_color;
in vec2 v_lifeSeed;

uniform int u_hasTexture;
uniform sampler2D u_particleMap;
uniform int u_shadingMode;
uniform int u_premultiplied;
uniform float u_time;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform mat4 u_viewMatrix;

uniform int u_hasSceneDepth;
uniform sampler2D u_sceneDepth;
uniform vec2 u_viewportSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform float u_softFadeDistance;
uniform vec4 u_dofScale;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

out vec4 outColor;
${LINEAR_DEPTH_CHUNK}
${OUTPUT_ENCODING_CHUNK}

float pHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float pNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pHash21(i), pHash21(i + vec2(1.0, 0.0)), u.x),
    mix(pHash21(i + vec2(0.0, 1.0)), pHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float pFbm2(vec2 p) {
  float a = pNoise2(p) * 0.56;
  float b = pNoise2(p * 2.17 + vec2(4.1, -2.3)) * 0.29;
  float c = pNoise2(p * 4.43 - vec2(1.7, 5.1)) * 0.15;
  return a + b + c;
}

vec3 computeSmokeLitColor(vec2 centered, float r2, vec3 tint) {
  vec3 camRight = vec3(u_viewMatrix[0][0], u_viewMatrix[1][0], u_viewMatrix[2][0]);
  vec3 camUp = vec3(u_viewMatrix[0][1], u_viewMatrix[1][1], u_viewMatrix[2][1]);
  vec3 camFwd = vec3(u_viewMatrix[0][2], u_viewMatrix[1][2], u_viewMatrix[2][2]);
  vec3 fakeN = normalize(camRight * centered.x * 1.45 + camUp * centered.y * 1.45 + camFwd * sqrt(max(0.06, 1.0 - r2)));
  float sunWrap = clamp((dot(fakeN, normalize(u_sunDir)) + 0.45) / 1.45, 0.0, 1.0);
  vec3 hemi = mix(u_ambientGround, u_ambientSky, fakeN.y * 0.5 + 0.5);
  return tint * (hemi * 0.52 + u_sunColor * (sunWrap * 0.92 + 0.12));
}

void main() {
  vec2 centered = v_localUv * 2.0 - 1.0;
  float r2 = dot(centered, centered);
  float r = sqrt(r2);
  float lifeT = v_lifeSeed.x;
  float seed = v_lifeSeed.y;

  vec3 rgb = v_color.rgb;
  float alpha = v_color.a;
  float addWeight = 0.0;

  if (u_shadingMode == 0) {
    vec4 tex = u_hasTexture == 1 ? texture(u_particleMap, v_uv) : vec4(1.0);
    rgb *= tex.rgb;
    alpha *= tex.a;
  } else if (u_shadingMode == 1) {
    // Mode 1: Dual-Blend Inferno Fire -> Sun-Lit Charcoal Smoke with pointed FBM flame tongues
    vec2 flowUv = vec2(v_localUv.x * 3.1 + seed * 3.1, v_localUv.y * 2.6 - u_time * 3.2);
    float n1 = pFbm2(flowUv);
    float n2 = pFbm2(flowUv * 2.1 + vec2((n1 - 0.5) * 1.35, -u_time * 2.1));
    vec2 warped = centered + vec2((n1 - 0.5) * 0.48, (n2 - 0.5) * 0.28);
    float taperX = 1.0 + v_localUv.y * 1.15;
    float teardrop = clamp(1.0 - length(vec2(warped.x * taperX, warped.y * 0.78 + 0.14)), 0.0, 1.0);
    float erode = 0.1 + lifeT * 0.56;
    float shape = smoothstep(erode, erode + 0.24, teardrop * (0.45 + 0.95 * n2));
    float core = pow(clamp(shape * (1.0 - r * 0.62) * (1.0 - lifeT * 0.62), 0.0, 1.0), 1.35);
    vec3 blackbody = mix(
      mix(vec3(0.75, 0.09, 0.01), v_color.rgb * 1.55, smoothstep(0.06, 0.45, core)),
      vec3(4.6, 3.25, 1.45),
      smoothstep(0.42, 0.88, core)
    ) * (1.25 + 1.75 * core);
    float smokePhase = smoothstep(0.46, 0.88, lifeT);
    vec3 smokeCol = computeSmokeLitColor(centered, min(r2, 0.99), vec3(0.14, 0.13, 0.14));
    rgb = mix(blackbody, smokeCol, smokePhase);
    alpha *= shape * (1.0 - smoothstep(0.78, 1.0, lifeT));
    addWeight = (1.0 - smokePhase * 0.94);
  } else if (u_shadingMode == 2) {
    // Mode 2: Volumetric Sun-Lit Billowing Smoke / Fog Puff with FBM erosion
    vec2 puffUv = v_localUv * 3.1 + vec2(seed * 2.3, -u_time * 0.42);
    float n = pFbm2(puffUv);
    float disk = clamp(1.0 - r, 0.0, 1.0);
    float erode = 0.14 + lifeT * 0.55;
    float mask = smoothstep(erode, erode + 0.34, disk * (0.55 + 0.85 * n));
    rgb = computeSmokeLitColor(centered, min(r2, 0.99), v_color.rgb);
    alpha *= mask * (1.0 - smoothstep(0.72, 1.0, lifeT));
    addWeight = 0.0;
  } else if (u_shadingMode == 3) {
    // Mode 3: Velocity-Stretched Razor HDR Spark / Ember / Ice Needle
    float needle = exp(-centered.x * centered.x * 16.0 - centered.y * centered.y * 2.8);
    float core = exp(-centered.x * centered.x * 42.0 - centered.y * centered.y * 8.0);
    float flicker = 0.82 + 0.18 * sin(u_time * 34.0 + seed * 19.0);
    rgb = (v_color.rgb * 1.45 + vec3(2.8, 2.5, 2.2) * core) * flicker;
    alpha *= clamp(needle * 1.35, 0.0, 1.0);
    addWeight = 0.96;
  } else if (u_shadingMode == 4) {
    // Mode 4: Crystalline Hexagonal Frost Mist & Shimmering Ice Facets
    float ang = atan(centered.y, centered.x) + seed;
    float hex = abs(mod(ang + 3.14159, 1.0472) - 0.5236);
    float crystal = clamp(1.0 - r / max(0.45, 0.92 - hex * 0.52), 0.0, 1.0);
    float mistN = pFbm2(v_localUv * 3.4 + vec2(seed * 4.1, u_time * 0.35));
    float erode = 0.15 + lifeT * 0.52;
    float mask = smoothstep(erode, erode + 0.32, mix(clamp(1.0 - r, 0.0, 1.0), crystal, 0.52) * (0.52 + 0.85 * mistN));
    float glint = pow(clamp(crystal * mistN * 1.5, 0.0, 1.0), 4.0) * (0.65 + 0.35 * sin(u_time * 11.0 + seed * 13.0));
    vec3 litFrost = computeSmokeLitColor(centered, min(r2, 0.99), v_color.rgb);
    rgb = litFrost + vec3(1.6, 2.2, 2.8) * glint;
    alpha *= mask * (1.0 - smoothstep(0.72, 1.0, lifeT));
    addWeight = 0.25 + glint * 0.65;
  } else {
    // Mode 5: Crackling Stepped-Flicker Electric Plasma Star & Ion Sparks
    float stepTick = floor(u_time * 22.0 + seed * 11.0);
    float ang = atan(centered.y, centered.x);
    float rays = 0.55 + 0.45 * abs(sin(ang * 3.0 + stepTick * 1.7));
    float arc = exp(-r * r * (6.5 / max(rays, 0.25)));
    float hotCore = exp(-r2 * 22.0);
    float pulse = 0.72 + 0.28 * pHash21(vec2(stepTick, seed));
    rgb = (v_color.rgb * 1.65 * arc + vec3(3.6, 4.1, 5.0) * hotCore) * pulse;
    alpha *= clamp(arc * 1.25, 0.0, 1.0);
    addWeight = 0.98;
  }

  if (u_hasSceneDepth == 1 && u_softFadeDistance > 0.001) {
    vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
    float sceneZ = linearizeSceneDepth(texture(u_sceneDepth, screenUV).r, u_cameraNearFar, u_isOrtho);
    float partZ = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
    float softT = clamp((sceneZ - partZ) / u_softFadeDistance, 0.0, 1.0);
    alpha *= softT * softT * (3.0 - 2.0 * softT);
  }

  if (alpha < max(0.004, u_dofScale.y)) discard;

  if (u_applyOutputEncoding == 1) {
    rgb = applyToneMappingAndGamma(rgb, u_toneMappingMode, u_exposure, u_gamma);
  }

  if (u_premultiplied == 1) {
    outColor = vec4(rgb * alpha, alpha * clamp(1.0 - addWeight * 0.94, 0.0, 1.0));
  } else {
    outColor = vec4(rgb, alpha);
  }
}
`;

/**
 * Ultra-lean GLSL ES 3.00 standard sprite particle fragment shader (ADR-0097).
 * Omits procedural FBM / smoke / frost / electric branches, `sqrt`, soft-depth reads, and
 * redundant `discard` to minimize VGPR register pressure under heavy particle overdraw.
 */
export const BILLBOARD_STANDARD_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;

uniform int u_hasTexture;
uniform sampler2D u_particleMap;
uniform vec4 u_dofScale;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

out vec4 outColor;
${OUTPUT_ENCODING_CHUNK}

void main() {
  vec4 tex = u_hasTexture == 1 ? texture(u_particleMap, v_uv) : vec4(1.0);
  vec3 rgb = v_color.rgb * tex.rgb;
  float alpha = v_color.a * tex.a;
  if (u_dofScale.y > 0.0 && alpha < u_dofScale.y) discard;
  if (u_applyOutputEncoding == 1) {
    rgb = applyToneMappingAndGamma(rgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(rgb, alpha);
}
`;
