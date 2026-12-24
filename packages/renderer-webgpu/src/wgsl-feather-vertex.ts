/** Feather vertex deformation & skinning WGSL (ADR-0107). */
export const WGSL_FEATHER_VERTEX = /* wgsl */ `
struct FeatherOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) iriN: vec3f,
  @location(3) uv: vec2f,
  @location(4) base: vec4f,
  @location(5) tip: vec4f,
  @location(6) iri: vec4f,
  @location(7) iri2: vec4f,
  @location(8) fdata: vec4f, // rand, channel, liftAngle, loose
}

struct FeatherLocal {
  pos: vec3f,
  normal: vec3f,
  iriN: vec3f,
  base: vec4f,
  tip: vec4f,
  iri: vec4f,
  iri2: vec4f,
  rand: f32,
  channel: f32,
  lift: f32,
  loose: f32,
}

fn featherRot(v: vec3f, k: vec3f, c: f32, s: f32) -> vec3f {
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}
fn featherWingSwing(v: vec3f, right: bool) -> vec3f {
  let a = select(vec2f(-u.fWingOut.x, u.fWingOut.y), vec2f(u.fWingOut.z, -u.fWingOut.w), right);
  let mm = vec3f(select(1.0, -1.0, right), 1.0, 1.0);
  let swung = featherRot(v, u.fSpan.xyz * mm, cos(a.y), sin(a.y));
  return featherRot(swung, u.fChord.xyz * mm, cos(a.x), sin(a.x));
}
fn featherDeform(
  position: vec3f,
  normalIn: vec3f,
  uv: vec2f,
  root: vec4f,
  hinge: vec4f,
  data: vec4f,
  iriIn: vec4f,
  baseIn: vec4f,
  tipIn: vec4f,
  iriInColor: vec4f,
  iri2In: vec4f,
) -> FeatherLocal {
  let fRand = root.w;
  let rawCoord = hinge.w;
  let coord = clamp(rawCoord, 0.0, 1.0) * 7.0;
  let fi = i32(min(floor(min(coord, 6.0)), 6.0));
  let station0 = resolveLift(fi);
  let station1 = resolveLift(fi + 1);
  let wave = mix(station0, station1, coord - f32(fi));
  let fGain = data.x;
  let channel = data.y;
  let loose = tipIn.w;
  let cover = iri2In.w;
  var ang = fGain * (u.fParams.x + wave) * (0.6 + 0.8 * fRand);
  if (channel > 0.5 && channel < 1.5) { ang += u.fParams.y; }
  if (channel > 1.5 && channel < 2.5) { ang += u.fParams.z; }
  let rest = rawCoord > 1.5 && rawCoord < 3.5;
  let real = rawCoord > 3.5;
  let right = (rawCoord > 2.5 && rawCoord < 3.5) || rawCoord > 4.5;
  let spread = select(u.fWing.x, u.fWing.y, right);
  let unfold = smoothstep(0.03, 0.35, spread);
  let beat = 1.0 - smoothstep(1.2, 1.6, spread);
  if (rest) {
    ang += select(u.fWing.z, u.fWing.w, right) * (0.5 + fRand);
  }
  let c = cos(ang);
  let s = sin(ang);
  let rootP = root.xyz;
  let hingeV = hinge.xyz;
  let nIn = normalize(normalIn);
  var transformed = select(
    rootP + featherRot(position - rootP, hingeV, c, s),
    position + nIn * max(ang, -0.1) * 0.05,
    channel > 3.5,
  );
  var objectNormal = featherRot(nIn, hingeV, c, s);
  let iriN0 = normalize(iriIn.xyz);
  var fIriN = featherRot(iriN0, hingeV, c, s);
  if (rest) {
    let pivot = vec3f(select(u.fPivot.x, -u.fPivot.x, right), u.fPivot.y, u.fPivot.z);
    transformed = pivot + featherWingSwing(transformed - pivot, right);
    objectNormal = featherWingSwing(objectNormal, right);
    fIriN = featherWingSwing(fIriN, right);
    transformed = mix(transformed, rootP - nIn * 0.03, unfold);
  }
  if (real) {
    transformed = mix(rootP, transformed, unfold * beat);
  }
  var base = vec4f(baseIn.rgb, baseIn.a);
  var tip = vec4f(tipIn.rgb, loose);
  var iri = vec4f(iriInColor.rgb, iriInColor.w);
  var iri2 = vec4f(iri2In.rgb, cover);
  if (channel > 0.5 && channel < 1.5) {
    let m = u.fPal[0];
    base = vec4f(max(m * base.rgb, vec3f(0.0)), base.a);
    tip = vec4f(max(m * tip.rgb, vec3f(0.0)), tip.a);
    iri = vec4f(max(m * iri.rgb, vec3f(0.0)), iri.a);
    iri2 = vec4f(max(m * iri2.rgb, vec3f(0.0)), iri2.a);
  } else if (channel > 1.5 && channel < 2.5) {
    let m = u.fPal[1];
    base = vec4f(max(m * base.rgb, vec3f(0.0)), base.a);
    tip = vec4f(max(m * tip.rgb, vec3f(0.0)), tip.a);
    iri = vec4f(max(m * iri.rgb, vec3f(0.0)), iri.a);
    iri2 = vec4f(max(m * iri2.rgb, vec3f(0.0)), iri2.a);
  } else {
    base = vec4f(max(u.fPal[2] * base.rgb, vec3f(0.0)), base.a);
    tip = vec4f(max(u.fPal[2] * tip.rgb, vec3f(0.0)), tip.a);
    iri = vec4f(max(u.fPal[3] * iri.rgb, vec3f(0.0)), iri.a);
    iri2 = vec4f(max(u.fPal[3] * iri2.rgb, vec3f(0.0)), iri2.a);
  }
  var o: FeatherLocal;
  o.pos = transformed;
  o.normal = objectNormal;
  o.iriN = fIriN;
  o.base = base;
  o.tip = tip;
  o.iri = iri;
  o.iri2 = iri2;
  o.rand = fRand;
  o.channel = channel;
  o.lift = ang;
  o.loose = loose;
  return o;
}
fn resolveLift(i: i32) -> f32 {
  let k = clamp(i, 0, 7);
  if (k == 0) { return u.fLiftA.x; }
  if (k == 1) { return u.fLiftA.y; }
  if (k == 2) { return u.fLiftA.z; }
  if (k == 3) { return u.fLiftA.w; }
  if (k == 4) { return u.fLiftB.x; }
  if (k == 5) { return u.fLiftB.y; }
  if (k == 6) { return u.fLiftB.z; }
  return u.fLiftB.w;
}
fn featherApplySkin(f: FeatherLocal, s: Skin) -> FeatherLocal {
  let skin = skinMatrix(s);
  let skin3 = mat3x3f(skin[0].xyz, skin[1].xyz, skin[2].xyz);
  var o = f;
  o.pos = (skin * vec4f(f.pos, 1.0)).xyz;
  o.normal = skin3 * f.normal;
  o.iriN = skin3 * f.iriN;
  return o;
}
fn featherVertexOut(f: FeatherLocal, uv: vec2f) -> FeatherOut {
  let world = u.model * vec4f(f.pos, 1.0);
  let m3 = mat3x3f(u.model[0].xyz, u.model[1].xyz, u.model[2].xyz);
  let wn = normalize(u.normal * f.normal);
  let inrm = normalize(m3 * f.iriN);
  var o: FeatherOut;
  o.clip = u.vp * world;
  o.world = world.xyz;
  o.normal = wn;
  o.iriN = inrm;
  o.uv = uv;
  o.base = f.base;
  o.tip = f.tip;
  o.iri = f.iri;
  o.iri2 = f.iri2;
  o.fdata = vec4f(f.rand, f.channel, f.lift, f.loose);
  return o;
}
@vertex fn vs_feather(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(7) root: vec4f, @location(8) hinge: vec4f, @location(9) data: vec4f,
  @location(10) iriN: vec4f, @location(11) base: vec4f, @location(13) tip: vec4f,
  @location(14) iri: vec4f, @location(15) iri2: vec4f,
) -> FeatherOut {
  let f = featherDeform(position, normal, uv, root, hinge, data, iriN, base, tip, iri, iri2);
  return featherVertexOut(f, uv);
}
@vertex fn vs_feather_skinned(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(7) root: vec4f, @location(8) hinge: vec4f, @location(9) data: vec4f,
  @location(10) iriN: vec4f, @location(11) base: vec4f, @location(13) tip: vec4f,
  @location(14) iri: vec4f, @location(15) iri2: vec4f, s: Skin,
) -> FeatherOut {
  var f = featherDeform(position, normal, uv, root, hinge, data, iriN, base, tip, iri, iri2);
  f = featherApplySkin(f, s);
  return featherVertexOut(f, uv);
}
`;
