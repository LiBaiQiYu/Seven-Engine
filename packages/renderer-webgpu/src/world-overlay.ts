import type { WorldOverlayConfig } from '@ure/renderer-core';
import { color, put } from './uniform-helpers';
export function packOverlay(
  d: Float32Array,
  offset: number,
  ov: WorldOverlayConfig,
  enabled: boolean,
) {
  if (!enabled) {
    d[offset + 7] = 0;
    return;
  }
  put(d, offset, ov.minX, ov.minZ, 1 / Math.max(1e-3, ov.sizeX), 1 / Math.max(1e-3, ov.sizeZ));
  color(d, offset + 4, ov.unseenTint, 1);
  color(d, offset + 8, ov.highlightColor, ov.minBrightness);
  color(d, offset + 12, ov.accentColor, ov.desaturation);
}
export const OVERLAY_FIELDS = 'overlayBounds:vec4f,unseen:vec4f,highlight:vec4f,accent:vec4f,';
export function wgslOverlay(flag: 'u.light.w' | 'u.unseen.w') {
  return /* wgsl */ `
@group(0) @binding(14) var overlayMap:texture_2d<f32>;
@group(0) @binding(15) var overlaySampler:sampler;
fn applyWorldOverlay(linearColor:vec3f, worldPos:vec3f)->vec3f {
  if (${flag}<0.5) {
    return linearColor;
  }
  let uv = clamp(
    (worldPos.xz - u.overlayBounds.xy) * u.overlayBounds.zw,
    vec2f(0.0),
    vec2f(1.0)
  );
  // C2 quintic texel-space smoothing eliminates grid-aligned diamond artifacts across diagonal cliffs
  let texSize = max(vec2f(textureDimensions(overlayMap)), vec2f(1.0));
  let st = uv * texSize + 0.5;
  let iuv = floor(st);
  let fuv = fract(st);
  let qf = fuv * fuv * fuv * (fuv * (fuv * 6.0 - 15.0) + 10.0);
  let smoothUv = clamp((iuv + qf - 0.5) / texSize, vec2f(0.0), vec2f(1.0));
  let mask = textureSampleLevel(overlayMap,overlaySampler,smoothUv,0);

  let rawVis = mask.r;
  // Organic painterly mist breakup restricted strictly to transition frontiers
  // (avoids saturating over explored memory fog plateau at 0.40)
  let liveFrontier = smoothstep(0.46, 0.74, rawVis) * (1.0 - smoothstep(0.74, 0.99, rawVis));
  let shroudFrontier = smoothstep(0.02, 0.19, rawVis) * (1.0 - smoothstep(0.19, 0.36, rawVis));
  let edgeBand = clamp(liveFrontier + shroudFrontier * 0.55, 0.0, 1.0);
  var wisp = 0.5;
  if (edgeBand > 0.01) {
    let wp = worldPos.xz * 0.34;
    wisp = noise2(wp) * 0.64 + noise2(wp * 2.25 + vec2f(5.7, -3.4)) * 0.36;
  }
  let vis = clamp(rawVis + (wisp - 0.5) * 0.14 * edgeBand, 0.0, 1.0);
  let smoothVis = smoothstep(0.015, 0.985, vis);
  let shadeT = 1.0 - smoothVis;

  let luma = dot(linearColor, vec3f(0.2126, 0.7152, 0.0722));
  let desat = mix(linearColor, vec3f(luma), u.accent.w * shadeT);
  let brightness = mix(u.highlight.w, 1.0, smoothVis);
  let coolTint = mix(vec3f(1.0), vec3f(0.85, 0.92, 1.08), shadeT * 0.65);
  var shaded = desat * coolTint * brightness + u.unseen.rgb * (shadeT * 0.18);

  // Softly frame the live-vision border with cool atmospheric veil
  let frontierVeil = smoothstep(0.08, 0.85, liveFrontier) * (0.45 + 0.55 * wisp);
  shaded = mix(shaded, shaded * 0.86 + u.unseen.rgb * 0.2, frontierVeil * 0.26);

  shaded += u.highlight.rgb * (mask.g * 0.85);
  shaded += u.accent.rgb * (mask.b * 0.65);
  return shaded;
}
`;
}
