import { WGSL_CAUSTICS } from './wgsl-caustics';
export const WGSL_UNDERWATER = /* wgsl */ `
${WGSL_CAUSTICS}
@fragment fn fs_underwater(i:Out)->@location(0) vec4f{
  let v_uv=vec2f(i.uv.x,1.0-i.uv.y);
  // Subtle organic liquid lens wobble damped smoothly toward viewport edges
  let edgeDamp = smoothstep(vec2f(0.0), vec2f(0.08), v_uv) * (1.0-smoothstep(vec2f(0.92), vec2f(1.0), v_uv));
  let edgeMask = edgeDamp.x * edgeDamp.y;
  let wobble = vec2f(
    sin(v_uv.y * 16.0 + u.eye.w * 2.2) + 0.5 * cos(v_uv.x * 11.0 - u.eye.w * 1.7),
    cos(v_uv.x * 14.0 + u.eye.w * 1.9) + 0.5 * sin(v_uv.y * 19.0 - u.eye.w * 2.4)
  ) * (0.0014 * u.caustic.w * u.light.w * edgeMask);
  let flipped = clamp(v_uv + wobble, vec2f(0.001), vec2f(0.999));

  let sampleUv=vec2f(flipped.x,1.0-flipped.y);
  let baseCol=readColor(sampleUv);
  var result = baseCol;

  let depthBuf=depthAt(sampleUv);
  let worldPos=reconstruct(sampleUv,depthBuf);
  let dpx=dpdx(worldPos);
  let dpy=-dpdy(worldPos);
  let rayVec = worldPos - u.eye.xyz;
  let camDist=select(28.0,length(rayVec),depthBuf<0.9995);
  let rayDir = normalize(rayVec + vec3f(0.0, 1e-5, 0.0));

  // 1. World-space animated seabed caustics across all submerged surfaces
  if (depthBuf < 0.9994 && u.caustic.x > 0.001) {
    let subDepth = u.deep.w - worldPos.y;
    if (subDepth > 0.03) {
      let surfN = normalize(cross(dpx, dpy) + vec3f(0.0, 1e-5, 0.0));
      // Horizontal seabed has |surfN.y| ~ 1 while vertical pillar walls have |surfN.y| ~ 0
      let upMask = smoothstep(0.38, 0.78, abs(surfN.y));
      let L = normalize(u.sun.xyz);
      let causticXZ = worldPos.xz - (L.xz / max(L.y, 0.25)) * subDepth * 0.65;
      let caustics = evaluateChromaticCaustics(causticXZ, u.eye.w * u.caustic.z, u.caustic.y);
      let distFade = exp(-camDist * 0.055);
      let depthFade = exp(-subDepth * 0.18) * smoothstep(0.03, 0.24, subDepth);
      result += caustics * u.light.rgb * (u.caustic.x * upMask * distFade * depthFade * 0.92);
    }
  }

  // 2. Wavelength-accurate RGB Beer-Lambert underwater distance fog (red absorbs first -> oceanic teal/blue)
  let fogScale = max(u.fog.w, 0.001) * 10.0;
  let transmittance = exp(-camDist * u.absorption.rgb * fogScale);
  // Looking upward toward Snell's Window lets brighter cyan-teal light penetrate
  let upT = clamp(rayDir.y * 0.5 + 0.5, 0.0, 1.0);
  let ambientFog = mix(u.deep.rgb, u.fog.rgb, pow(upT, 0.7));
  // Preserve bright sky seen directly through Snell's Window above the surface
  let aboveSurfaceBoost = smoothstep(0.32, 0.72, rayDir.y) * step(u.deep.w - 0.15, worldPos.y);
  let effectiveTrans = mix(transmittance, max(transmittance, vec3f(0.68)), aboveSurfaceBoost);
  result = result * effectiveTrans + ambientFog * (1.0 - effectiveTrans);

  // 3. Underwater Sunbeam Light Shafts (God Rays) streaming down through surface waves
  if (u.sun.w > 0.001) {
    let L = normalize(u.sun.xyz);
    let sunAlign = pow(max(dot(rayDir, L), 0.0), 4.0);
    let shaftPattern =
      0.5 +
      0.32 * sin(rayDir.x * 26.0 + rayDir.z * 19.0 - u.eye.w * 1.4) +
      0.18 * cos(rayDir.x * 47.0 - rayDir.z * 31.0 + u.eye.w * 2.1);
    let shaftMask = smoothstep(0.25, 0.95, shaftPattern) * smoothstep(-0.25, 0.65, rayDir.y);
    let distFactor = 1.0 - exp(-camDist * 0.12);
    let shaftTint = mix(u.fog.rgb, u.light.rgb, 0.45);
    result += shaftTint * (sunAlign * shaftMask * distFactor * u.sun.w * 0.55);
  }

  // 4. Soft deep-sea peripheral vignette
  if (u.absorption.w > 0.001) {
    let centered = v_uv - 0.5;
    let vig = 1.0 - dot(centered, centered) * u.absorption.w * 1.65;
    result *= clamp(vig, 0.35, 1.0);
  }

  result = mix(baseCol, result, clamp(u.light.w, 0.0, 1.0));

  return vec4f(result,1);
}
`;
