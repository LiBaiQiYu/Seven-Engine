export const WGSL_DECAL_PATTERNS = /* wgsl */ `
fn modulo(x:f32,y:f32)->f32{return x-y*floor(x/y);}
fn gaussian(x:f32)->f32{return exp(-x*x);}
fn decalFbm(p:vec2f)->f32{
  return latticeNoise(p)*0.56+latticeNoise(p*2.13+vec2f(3.7,-1.9))*0.29+latticeNoise(p*4.41-vec2f(1.3,5.2))*0.15;
}
struct Stamp{base:vec3f,alpha:f32,emission:f32,coverage:f32}
fn evaluateStamp(p:vec2f,r:f32,width:vec3f,dx:vec2f,dy:vec2f)->Stamp{
  let pattern=i32(u.light.w);
  let phase=u.encoding.w;
  let ang=atan2(p.y,p.x);
  let uv=p*0.5+0.5;
  var baseCol = u.color.rgb;
  var alphaMask = 0.0;
  var emissiveMask = 0.0;
  var coverage=0.0;

  if (pattern == 0) {
    let tex=textureSampleGrad(albedo,linearSampler,uv,dx,dy);
    baseCol *= pow(tex.rgb, vec3f(2.2));
    let edge = smoothstep(vec2f(0.0), vec2f(0.06), uv) * (1.0 - smoothstep(vec2f(0.94), vec2f(1.0), uv));
    alphaMask = tex.a * edge.x * edge.y;
    emissiveMask = alphaMask;
    coverage=alphaMask;
  } else if (pattern == 1) {
    // Pattern 1: Arcane Rune Circle (concentric rings + rotating sigil ticks + inner hexagram)
    let outerRing = gaussian((r - 0.86) * 26.0);
    let midRing = gaussian((r - 0.64) * 30.0);
    let innerRing = gaussian((r - 0.34) * 28.0);
    let ticks = smoothstep(0.45, 0.88, sin(ang * 18.0 + phase * 0.85)) *
      smoothstep(0.66, 0.70, r) * (1.0 - smoothstep(0.81, 0.85, r));
    let a1 = modulo(ang + phase * 0.22 + 3.14159, 1.0472) - 0.5236;
    let hexDist = abs(r * cos(a1) - 0.44);
    let hexLine = gaussian(hexDist * 30.0) * (1.0 - smoothstep(0.60, 0.65, r));
    let coreGlow = exp(-r * r * 10.0) * (0.65 + 0.35 * sin(phase * 2.4));
    let sigil = clamp(outerRing + midRing * 0.9 + innerRing * 0.75 + ticks * 0.85 + hexLine * 0.85 + coreGlow * 0.55, 0.0, 1.0);
    let darkHalo = (1.0-smoothstep(0.68,0.96,r)) * 0.26;
    alphaMask = clamp(max(darkHalo, sigil), 0.0, 1.0);
    coverage=sigil*0.65;
    emissiveMask = sigil * (0.85 + 0.2 * sin(phase * 2.8 - r * 5.0));
  } else if (pattern == 2) {
    // Pattern 2: Scorch Blast Crater (charred soot + glowing ember veins)
    let n = decalFbm(p * 3.1 + vec2f(1.4, -2.3));
    let nr = r + (n - 0.5) * 0.34;
    let soot = 1.0 - smoothstep(0.32, 0.92, nr);
    let charCore = 1.0 - smoothstep(0.08, 0.56, nr);
    let veins = smoothstep(0.56, 0.78, decalFbm(p * 6.5)) * charCore;
    alphaMask = clamp(soot * 0.95, 0.0, 1.0);
    coverage=charCore*0.7;
    emissiveMask = veins * (0.75 + 0.25 * sin(phase * 3.2 + n * 6.0));
    baseCol *= mix(1.0, 0.35, charCore);
  } else if (pattern == 3) {
    // Pattern 3: Radiating Stone Fracture Cracks
    let warp = (decalFbm(p * 4.2) - 0.5) * 0.42;
    let spoke1 = abs(sin((ang + warp) * 4.0));
    let spoke2 = abs(sin((ang * 7.0 - warp * 1.4) + 1.1));
    let crackMain = (1.0 - smoothstep(0.02, 0.11, spoke1 * max(r, 0.22))) * (1.0 - smoothstep(0.55, 0.95, r));
    let crackSub = (1.0 - smoothstep(0.015, 0.075, spoke2 * max(r, 0.32))) * (1.0 - smoothstep(0.38, 0.78, r));
    let crater = exp(-r * r * 14.0) * 0.75;
    alphaMask = clamp(max(max(crackMain, crackSub * 0.85), crater), 0.0, 1.0);
    emissiveMask = clamp(crater * 0.5 + crackMain * 0.25, 0.0, 1.0);
  } else if (pattern == 4) {
    // Pattern 4: Glossy Rain Puddle (dark wet porous border + mirror-smooth reflective pool)
    let n = decalFbm(p * 2.4 + vec2f(-2.1, 3.3));
    let shape = r + (n - 0.5) * 0.42;
    let dampRim = 1.0 - smoothstep(0.58, 0.96, shape);
    let poolCore = 1.0 - smoothstep(0.42, 0.72, shape);
    coverage=poolCore;
    alphaMask = clamp(dampRim * 0.58 + poolCore * 0.24, 0.0, 0.85);

    emissiveMask = 0.0;
  } else if (pattern == 5) {
    // Pattern 5: Shockwave Impact Ring
    let ring1 = gaussian((r - 0.76) * 18.0);
    let ring2 = gaussian((r - 0.52) * 24.0) * 0.65;
    let rays = smoothstep(0.55, 0.92, sin(ang * 24.0)) * smoothstep(0.45, 0.78, r) * (1.0 - smoothstep(0.80, 0.95, r));
    coverage=ring1*0.5;
    alphaMask = clamp(ring1 + ring2 + rays * 0.55, 0.0, 1.0);
    emissiveMask = alphaMask;
  } else if (pattern == 6) {
    // Pattern 6: Dendritic Glacial Frost & Cracked Ice Sheet (ADR-0024)
    let n = decalFbm(p * 3.8 + vec2f(2.1, -1.7));
    let hexAng = abs(modulo(ang + 3.14159, 1.0472) - 0.5236);
    let starR = r * (0.86 + hexAng * 0.34) + (n - 0.5) * 0.34;
    let iceSheet = 1.0 - smoothstep(0.32, 0.96, starR);
    let spokes = (1.0 - smoothstep(0.015, 0.095, hexAng * max(r, 0.25))) * (1.0 - smoothstep(0.52, 0.92, r));
    let subVeins = smoothstep(0.54, 0.76, decalFbm(p * 7.2 - vec2f(n * 1.4))) * iceSheet;
    let frostRim = gaussian((starR - 0.78) * 11.0) * (0.65 + 0.35 * sin(phase * 2.5 + ang * 6.0));
    baseCol = mix(baseCol, vec3f(0.82, 0.96, 1.0), clamp(spokes * 0.75 + subVeins * 0.65, 0.0, 1.0));
    coverage=iceSheet*0.85;
    alphaMask = clamp(iceSheet * 0.86 + spokes * 0.45, 0.0, 0.96);
    emissiveMask = clamp(spokes * 0.75 + frostRim * 0.85 + subVeins * 0.42, 0.0, 1.0);
  } else if (pattern == 7) {
    // Pattern 7: MOBA Right-Click Move Confirmation (4 converging diagonal double-chevrons + crisp ripple)
    let t = clamp(phase, 0.0, 1.0);
    let ease = 1.0 - pow(1.0 - t, 3.0);
    let aa = max(width.x, 0.01);
    let ap = abs(p);
    let diagU = (ap.x + ap.y) * 0.70710678;
    let diagV = abs(ap.x - ap.y) * 0.70710678;

    let tipR = mix(0.72, 0.16, ease);
    let armSpan1 = 0.22;
    let dWing1 = length(vec2f(abs((diagU - tipR) - clamp(diagV, 0.0, armSpan1) * 0.92), max(0.0, diagV - armSpan1)));
    let chev1 = 1.0 - smoothstep(0.028, 0.044 + aa, dWing1);

    let armSpan2 = 0.14;
    let dWing2 = length(vec2f(abs((diagU - (tipR + 0.17)) - clamp(diagV, 0.0, armSpan2) * 0.92), max(0.0, diagV - armSpan2)));
    let chev2 = (1.0 - smoothstep(0.018, 0.032 + aa, dWing2)) * (1.0 - t * 0.65) * 0.78;

    let ringR = mix(0.14, 0.94, ease);
    let ripple = (1.0 - smoothstep(0.014, 0.030 + aa, abs(r - ringR))) * (1.0 - t) * 0.92;
    let diamond = (1.0 - smoothstep(0.075, 0.115 + aa, ap.x + ap.y)) * (1.0 - smoothstep(0.06, 0.52, t));

    let fade = 1.0 - smoothstep(0.70, 1.0, t);
    let signalValue = clamp((chev1 + chev2 + ripple + diamond) * fade, 0.0, 1.0);
    alphaMask = signalValue;
    emissiveMask = signalValue * (1.28 - t * 0.32);
  } else if (pattern == 8) {
    // Pattern 8: Tactical Selection Ring / Cast Range Boundary / AoE Ground Indicator (constant crisp pixel width)
    let fw = max(width.x, 0.0025);
    let ringW = clamp(fw * 1.45, 0.004, 0.022);
    let outerRing = 1.0 - smoothstep(ringW * 0.55, ringW * 1.45, abs(r - 0.96));
    let rimGlow = gaussian((r - 0.96) / max(ringW * 2.8, 0.012)) * 0.26;
    let segWave = smoothstep(0.18, 0.44, sin(ang * 32.0 + phase * 1.0));
    let innerOffset = max(ringW * 3.8, 0.026);
    let innerDash = (1.0 - smoothstep(ringW * 0.4, ringW * 1.15, abs(r - (0.96 - innerOffset)))) * segWave * 0.52;
    // Cardinal brackets & center crosshair appear on focused unit/AoE rings (u.color.a >= 0.05), omitted on wide range rings
    let focusMask = smoothstep(0.035, 0.06, u.color.a);
    let cardAng = abs(sin(ang * 2.0));
    let brackets = (1.0 - smoothstep(0.014, 0.032, cardAng)) *
      smoothstep(0.82, 0.85, r) * (1.0 - smoothstep(0.95, 0.97, r)) * 0.78 * focusMask;
    let fillDisc = (1.0 - smoothstep(0.94, 0.965, r)) * mix(0.24, 1.0, smoothstep(0.2, 0.94, r)) * u.color.a;
    let showCross = smoothstep(0.10, 0.14, u.color.a);
    let crossRing = (1.0 - smoothstep(ringW * 0.5, ringW * 1.35, abs(r - 0.095))) * showCross * 0.78;
    let crossDot = (1.0 - smoothstep(ringW * 0.9, ringW * 1.8, r)) * showCross * 0.88;
    let crisp = clamp(outerRing + innerDash + brackets + crossRing + crossDot, 0.0, 1.0);
    alphaMask = clamp(max(crisp, max(rimGlow, fillDisc)), 0.0, 1.0);
    emissiveMask = clamp(crisp * 1.0 + rimGlow * 0.48 + fillDisc * 0.45, 0.0, 1.0);
  } else {
    // Pattern 9: Directional Skillshot Line Indicator (crisp pixel-width rails + flowing forward chevrons + arrowhead)
    let ax = abs(p.x);
    let ay = p.y;
    let fwX = max(width.y, 0.008);
    let fwY = max(width.z, 0.0035);
    let railW = clamp(fwX * 1.5, 0.018, 0.055);
    let barW = clamp(fwY * 1.5, 0.006, 0.022);
    let inHead = smoothstep(0.72, 0.75, ay);
    let headT = clamp((ay - 0.73) / 0.25, 0.0, 1.0);
    let halfW = mix(0.54, (1.0 - headT) * 0.92, inHead);
    let inside = (1.0 - smoothstep(halfW - fwX, halfW + fwX, ax)) *
      smoothstep(-0.98, -0.90, ay) * (1.0 - smoothstep(0.96, 1.0, ay));
    let sideRails = (1.0 - smoothstep(railW * 0.5, railW * 1.45, abs(ax - halfW))) *
      smoothstep(-0.96, -0.90, ay) * (1.0 - smoothstep(0.97, 1.0, ay));
    let baseBar = (1.0 - smoothstep(barW * 0.5, barW * 1.5, abs(ay + 0.94))) *
      (1.0 - smoothstep(0.52, 0.58, ax)) * 0.68;
    let headShoulder = (1.0 - smoothstep(barW * 0.5, barW * 1.5, abs(ay - 0.73))) *
      smoothstep(0.50, 0.56, ax) * (1.0 - smoothstep(0.90, 0.96, ax));
    let flow = fract((ay * 2.4 - ax * 0.34) - phase * 1.45);
    let chevrons = smoothstep(0.74, 0.86, flow) * (1.0 - smoothstep(0.91, 0.97, flow)) *
      inside * (1.0 - inHead) * 0.50;
    let fillBody = inside * (0.14 + 0.14 * smoothstep(-0.95, 0.9, ay));
    let crisp = clamp(sideRails + baseBar + headShoulder + chevrons, 0.0, 1.0);
    alphaMask = clamp(max(crisp, fillBody), 0.0, 1.0);
    emissiveMask = clamp(crisp * 1.0 + fillBody * 0.5, 0.0, 1.0);
  }

  return Stamp(baseCol,alphaMask,emissiveMask,coverage);
}
`;
