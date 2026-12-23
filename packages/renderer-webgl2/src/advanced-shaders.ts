import { LINEAR_DEPTH_CHUNK, OUTPUT_ENCODING_CHUNK } from './shader-chunks';

/**
 * M5 GLSL ES 3.00 shaders for GPU-instanced billboards (particles),
 * multi-pass HDR Bloom (extract + separable Gaussian blur), and FXAA 3.11 antialiasing.
 */

export const BILLBOARD_INSTANCED_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_instPosSize;
layout(location = 2) in vec4 a_instColor;
layout(location = 3) in vec4 a_instParams;

uniform mat4 u_viewMatrix;
uniform mat4 u_viewProjection;
uniform vec2 u_tiles;

out vec2 v_uv;
out vec4 v_color;

void main() {
  vec3 camRight = vec3(u_viewMatrix[0][0], u_viewMatrix[1][0], u_viewMatrix[2][0]);
  vec3 camUp = vec3(u_viewMatrix[0][1], u_viewMatrix[1][1], u_viewMatrix[2][1]);

  float rot = a_instParams.x;
  float c = cos(rot);
  float s = sin(rot);
  vec2 scaled = a_corner * a_instParams.zw * a_instPosSize.w;
  vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);

  vec3 worldPos = a_instPosSize.xyz + camRight * rotated.x + camUp * rotated.y;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);

  vec2 localUv = a_corner + 0.5;
  float tilesX = max(u_tiles.x, 1.0);
  float tilesY = max(u_tiles.y, 1.0);
  float frame = floor(a_instParams.y + 0.5);
  float tx = mod(frame, tilesX);
  float ty = floor(frame / tilesX);
  v_uv = (vec2(tx, ty) + localUv) / vec2(tilesX, tilesY);
  v_color = a_instColor;
}
`;

export const BILLBOARD_INSTANCED_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;

uniform int u_hasTexture;
uniform sampler2D u_particleMap;
uniform int u_hasSceneDepth;
uniform sampler2D u_sceneDepth;
uniform vec2 u_viewportSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform float u_softFadeDistance;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

out vec4 outColor;
${LINEAR_DEPTH_CHUNK}
${OUTPUT_ENCODING_CHUNK}
void main() {
  vec4 tex = u_hasTexture == 1 ? texture(u_particleMap, v_uv) : vec4(1.0);
  vec3 rgb = v_color.rgb * tex.rgb;
  float alpha = v_color.a * tex.a;

  if (u_hasSceneDepth == 1 && u_softFadeDistance > 0.001) {
    vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
    float sceneZ = linearizeSceneDepth(texture(u_sceneDepth, screenUV).r, u_cameraNearFar, u_isOrtho);
    float partZ = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
    float softT = clamp((sceneZ - partZ) / u_softFadeDistance, 0.0, 1.0);
    alpha *= softT * softT * (3.0 - 2.0 * softT);
  }

  if (alpha < 0.004) discard;

  if (u_applyOutputEncoding == 1) {
    rgb = applyToneMappingAndGamma(rgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(rgb, alpha);
}
`;

export const BLOOM_EXTRACT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform float u_bloomThreshold;

out vec4 outColor;

void main() {
  vec3 hdr = clamp(texture(u_sceneColor, v_uv).rgb, vec3(0.0), vec3(12.0));
  float brightness = max(max(hdr.r, hdr.g), hdr.b);
  float knee = max(u_bloomThreshold * 0.35, 0.05);
  float soft = brightness - u_bloomThreshold + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = (soft * soft) / max(4.0 * knee, 0.0001);
  float contrib = max(soft, brightness - u_bloomThreshold) / max(brightness, 0.0001);
  outColor = vec4(hdr * max(contrib, 0.0), 1.0);
}
`;

export const BLOOM_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sourceTex;
uniform vec2 u_direction;

out vec4 outColor;

void main() {
  vec3 acc = texture(u_sourceTex, v_uv).rgb * 0.227027;
  acc += texture(u_sourceTex, v_uv + u_direction * 1.384615).rgb * 0.316216;
  acc += texture(u_sourceTex, v_uv - u_direction * 1.384615).rgb * 0.316216;
  acc += texture(u_sourceTex, v_uv + u_direction * 3.230769).rgb * 0.070270;
  acc += texture(u_sourceTex, v_uv - u_direction * 3.230769).rgb * 0.070270;
  outColor = vec4(acc, 1.0);
}
`;

export const BLOOM_DOWNSAMPLE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sourceTex;
uniform vec2 u_texelSize;

out vec4 outColor;

void main() {
  vec2 d = u_texelSize * 0.5;
  vec3 acc = texture(u_sourceTex, v_uv + vec2(-d.x, -d.y)).rgb;
  acc += texture(u_sourceTex, v_uv + vec2(d.x, -d.y)).rgb;
  acc += texture(u_sourceTex, v_uv + vec2(-d.x, d.y)).rgb;
  acc += texture(u_sourceTex, v_uv + vec2(d.x, d.y)).rgb;
  outColor = vec4(acc * 0.25, 1.0);
}
`;

export const FXAA_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sourceTex;
uniform vec2 u_texelSize;

out vec4 outColor;

float fxaaLuma(vec3 rgb) {
  return dot(rgb, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 rgbNW = texture(u_sourceTex, v_uv + vec2(-1.0, -1.0) * u_texelSize).rgb;
  vec3 rgbNE = texture(u_sourceTex, v_uv + vec2(1.0, -1.0) * u_texelSize).rgb;
  vec3 rgbSW = texture(u_sourceTex, v_uv + vec2(-1.0, 1.0) * u_texelSize).rgb;
  vec3 rgbSE = texture(u_sourceTex, v_uv + vec2(1.0, 1.0) * u_texelSize).rgb;
  vec3 rgbM = texture(u_sourceTex, v_uv).rgb;

  float lumaNW = fxaaLuma(rgbNW);
  float lumaNE = fxaaLuma(rgbNE);
  float lumaSW = fxaaLuma(rgbSW);
  float lumaSE = fxaaLuma(rgbSE);
  float lumaM = fxaaLuma(rgbM);

  float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
  float range = lumaMax - lumaMin;

  if (range < max(0.0312, lumaMax * 0.125)) {
    outColor = vec4(rgbM, 1.0);
    return;
  }

  vec2 dir;
  dir.x = -((lumaNW + lumaNE) - (lumaSW + lumaSE));
  dir.y = (lumaNW + lumaSW) - (lumaNE + lumaSE);

  float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.03125, 0.0078125);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * u_texelSize;

  vec3 rgbA = 0.5 * (
    texture(u_sourceTex, v_uv + dir * (1.0 / 3.0 - 0.5)).rgb +
    texture(u_sourceTex, v_uv + dir * (2.0 / 3.0 - 0.5)).rgb
  );
  vec3 rgbB = rgbA * 0.5 + 0.25 * (
    texture(u_sourceTex, v_uv + dir * -0.5).rgb +
    texture(u_sourceTex, v_uv + dir * 0.5).rgb
  );

  float lumaB = fxaaLuma(rgbB);
  outColor = vec4((lumaB < lumaMin || lumaB > lumaMax) ? rgbA : rgbB, 1.0);
}
`;

export const DEBUG_LINE_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color;

uniform mat4 u_viewProjection;

out vec4 v_color;

void main() {
  v_color = a_color;
  gl_Position = u_viewProjection * vec4(a_position, 1.0);
}
`;

export const DEBUG_LINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec4 v_color;
out vec4 outColor;

void main() {
  outColor = v_color;
}
`;
