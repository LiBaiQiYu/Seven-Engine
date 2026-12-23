/**
 * Depth-reprojected camera motion blur fragment shader (GLSL ES 3.00, ADR-0129).
 * Reconstructs world position from scene depth (including sky/far-plane at `depth = 1.0` so
 * panning backgrounds do not leave sharp silhouette halos), projects with the previous frame's
 * view-projection, and averages up to 16 IGN-jittered linear HDR taps along the velocity vector.
 */
export const MOTION_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneDepth;
uniform mat4 u_invViewProjection;
uniform mat4 u_prevViewProjection;
uniform float u_shutter;
uniform float u_samples;
uniform float u_maxVelocity;

out vec4 outColor;

void main() {
  vec4 center = texture(u_sceneColor, v_uv);
  float depth = min(texture(u_sceneDepth, v_uv).r, 1.0);
  float shutter = clamp(u_shutter, 0.0, 1.0);
  if (shutter <= 0.0001) {
    outColor = center;
    return;
  }
  vec4 clip = vec4(v_uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 world = u_invViewProjection * clip;
  vec3 worldPos = world.xyz / max(abs(world.w), 1e-5);
  vec4 prev = u_prevViewProjection * vec4(worldPos, 1.0);
  if (prev.w <= 0.0001) {
    outColor = center;
    return;
  }
  vec2 prevUv = (prev.xy / prev.w) * 0.5 + 0.5;
  vec2 velocity = v_uv - prevUv;
  float speed = length(velocity);
  if (speed < 1e-5) {
    outColor = center;
    return;
  }
  if (speed > u_maxVelocity) velocity *= u_maxVelocity / speed;
  float samples = clamp(floor(u_samples + 0.5), 2.0, 16.0);
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (float(i) >= samples) break;
    float t = ((float(i) + ign) / samples - 0.5) * shutter;
    vec2 uv = clamp(v_uv + velocity * t, vec2(0.001), vec2(0.999));
    acc += texture(u_sceneColor, uv).rgb;
  }
  outColor = vec4(acc / samples, center.a);
}
`;
