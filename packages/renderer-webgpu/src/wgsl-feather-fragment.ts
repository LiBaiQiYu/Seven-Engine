/** Feather fragment shading & A2C entry points WGSL (ADR-0107). */
export const WGSL_FEATHER_FRAGMENT = /* wgsl */ `
fn featherShade(i: FeatherOut, front: bool) -> SurfaceOut {
  let geomN = normalize(select(-i.normal, i.normal, front));
  let V = normalize(u.camera.xyz - i.world);
  let sunL = normalize(u.sun.xyz);
  let iriN = normalize(select(-i.iriN, i.iriN, front));
  let uv = i.uv;
  let uu = uv.x;
  let vv = uv.y;
  let au = abs(uu);
  let rnd = i.fdata.x;
  let channel = i.fdata.y;
  let liftAngle = i.fdata.z;
  let looseData = i.fdata.w;
  let fFuzz = channel > 3.5;
  let flight = channel > 2.5 && !fFuzz;
  let scale = channel > 0.5 && !flight && !fFuzz;
  let scallop = scale && channel < 1.5;
  let loose = select(i.tip.a, 0.0, flight);
  let plush = select(smoothstep(0.62, 0.85, loose), 0.0, scale);
  let cover = i.iri2.a;
  var pig = i.tip.rgb;
  var fIriMask = 0.0;
  var fBarb = 0.0;
  var fEdge = 0.0;
  var fBarbRand = 0.5;
  var fBarbHue = 0.5;
  var fSoft = 0.0;
  var fTilt = 0.0;
  var alphaOut = 1.0;
  var roughV = 0.92;

  // Derivative builtins must stay in uniform control flow: compute all screen-space footprints
  // before the per-feather branch on the interpolated channel attribute.
  let lodF = clamp(fwidth(uu) * 1.3, 0.0, 1.0);
  let outline = mix(0.5, 1.0, smoothstep(0.0, 0.5, vv)) *
    pow(max(1.0 - pow(clamp((vv - 0.5) / 0.5, 0.0, 1.0), 1.9), 0.0001), 0.53);
  let fanX = uu * outline / (vv + 0.4) * 1.4;
  var sFan = uu / (0.5 + 0.6 * vv);
  sFan += (fract(rnd * 23.7) - 0.5) * 0.5 * vv * vv;
  sFan += 0.035 * sin(sFan * 9.0 + rnd * 40.0 + vv * 2.5) + 0.018 * sin(sFan * 23.0 + rnd * 91.0 - vv * 4.0);
  var arg = fanX * mix(8.5, 6.5, loose) * 6.2832 + rnd * 6.28;
  if (scale) {
    arg = sFan * 7.0 * 6.2832 + rnd * 6.28;
  }
  if (flight) {
    arg = vv * 520.0 - au * 38.0 + rnd * 6.28;
  }
  if (scallop) {
    arg = sFan * mix(8.0, 12.5, fract(rnd * 57.3)) * 6.2832 + rnd * 6.28;
  }
  let argW = fwidth(arg);
  if (isClipped(i.world)) { discard; }
  let lod = smoothstep(1.2, 3.0, argW);
  let id = floor(arg / 6.2832 + 0.5);
  let h = fract(sin(id * 12.9898 + rnd * 78.233) * 43758.5453);
  let h2 = fract(sin(id * 39.3468 + rnd * 11.135) * 24634.6345);
  let strand = select(
    smoothstep(0.3, 0.78, 0.5 + 0.5 * cos(arg)),
    smoothstep(0.03 + 0.14 * h, 0.3 + 0.3 * h, 0.5 + 0.5 * cos(arg)),
    scallop,
  );
  let ridge = 0.5 + 0.5 * cos(arg);
  let edge = select(
    max(au, (vv - 0.55) / 0.45),
    select(au * 0.85, length(vec2f(uu, (vv - 0.5) * 2.0)), vv > 0.5),
    scallop,
  );
  let aa = max(fwidth(edge), 1e-4);

  if (fFuzz) {
    let layer = i.iri2.a;
    let density = i.tip.a * mix(1.0, 0.55, layer);
    let sway = sin(vv * 11.0 + floor(uu * 0.07) * 2.1) * 1.3 + sin(vv * 4.3 + uu * 0.021) * 2.2;
    var alpha = 0.0;
    var tone = 0.5;
    var dash = 0.0;
    var pick = 0.5;
    let plushF = smoothstep(0.82, 1.0, i.tip.a);
    for (var o: i32 = 0; o < 2; o = o + 1) {
      let fo = f32(o);
      let cx = (uu + sway) * (1.0 + 0.63 * fo) + fo * 17.3 + layer * 5.7;
      let colId = floor(cx);
      let hc = fract(sin(colId * 12.9898 + fo * 4.1 + layer * 9.7) * 43758.5453);
      let len = mix(0.018, 0.045, hc);
      let sy = vv / len + hc * 13.0;
      let seg = floor(sy);
      let fy = fract(sy);
      let hs = fract(sin((colId + seg * 57.0) * 78.233 + fo * 1.7) * 24634.6345);
      let fx = fract(cx) - 0.5 + (hs - 0.5) * 0.5 * fy + sin(vv * 70.0 + hc * 40.0) * 0.12;
      let w = 1.0 - smoothstep(0.14, 0.36, abs(fx));
      let taper = smoothstep(0.0, 0.12, fy) * (1.0 - smoothstep(0.5, 1.0, fy));
      let a = step(1.0 - density, hs) * w * taper;
      if (a > alpha) {
        alpha = a;
        tone = fract(hs * 7.31);
        dash = smoothstep(0.25, 0.5, fy) * (1.0 - smoothstep(0.5, 0.8, fy)) * w;
        pick = fract(hs * 3.17 + hc);
      }
    }
    alpha = mix(alpha, density * 0.45, lodF);
    alpha *= smoothstep(0.34, 0.74, abs(dot(geomN, V)));
    pig = mix(i.base.rgb, i.tip.rgb, 0.75) *
      mix(mix(0.55, 0.75, plushF) + mix(0.9, 0.4, plushF) * tone, mix(1.0, 0.95, plushF), lodF);
    let ign = fract(52.9829189 * fract(dot(i.clip.xy, vec2f(0.06711056, 0.00583715))));
    alphaOut = clamp(alpha + (ign - 0.5) * 0.3 * min(alpha * 3.0, 1.0), 0.0, 1.0);
    fBarb = 0.0;
    fEdge = 0.0;
    fSoft = 1.0;
    fTilt = 0.35;
    fBarbRand = mix(pick, 0.5, lodF);
    fBarbHue = mix(tone, 0.5, lodF);
    fIriMask = mix(step(0.62, pick) * dash * 2.6, 0.4, lodF);
    roughV = clamp(0.95 + 0.06 * fBarb, 0.08, 1.0);
  } else {
    // ---- vane path ----
  fBarb = (ridge * 2.0 - 1.0) * (1.0 - lod);
  fBarbRand = mix(h2, 0.5, lod);
  let shaft = 1.0 - smoothstep(0.0, select(0.09, 0.07, flight), au);
  pig = mix(i.base.rgb, i.tip.rgb,
    select(mix(smoothstep(0.3, 1.0, vv), 0.62 + 0.3 * vv, plush), 0.5, flight));
  let coverShadow = cover * (1.0 - clamp(liftAngle * 1.6, 0.0, 0.8));
  let bare = smoothstep(coverShadow - 0.3, coverShadow + 0.12, vv + 0.1 * (1.0 - au));
  let occ = select(
    mix(select(mix(0.74, 0.96, plush), 0.42, scale), 1.0, bare),
    mix(0.5, 1.0, smoothstep(0.0, 0.25, vv)),
    flight,
  );
  let rim = select(0.0, -smoothstep(0.8, 1.0, edge) * 0.45, scale);
  pig *= occ * (1.0 + select(select(0.0, 0.35, scale), 0.26, flight) * fBarb) * (1.0 + rim);
  if (!flight && !scale) {
    pig *= mix(mix(mix(0.3, 0.74, plush), mix(1.3, 1.08, plush), strand), 0.86, lod) *
      (0.88 + 0.24 * mix(h, 0.5, lod));
  }
  fBarbHue = select(
    mix(0.55 * fract(rnd * 5.31) + 0.45 * fract(h2 * 3.7 + h), 0.5, lod * 0.6),
    0.5,
    flight || scale,
  );
  if (!flight && !scale) {
    let r1 = fract(rnd * 17.13);
    let r2 = fract(rnd * 41.71);
    pig *= mix(vec3f(1.05, 0.98, 0.93), vec3f(0.95, 0.98, 1.06), r1);
    pig *= mix(0.87 + 0.26 * r2, 0.76 + 0.08 * r2, plush);
    pig *= 1.0 + 0.2 * step(0.95, fract(rnd * 7.73)) * smoothstep(0.6, 1.0, vv);
  }
  if (flight) {
    let lead = uu * sign(cover - 0.5) * select(-1.0, 1.0, front);
    let strip = smoothstep(-0.5, 1.0, lead);
    pig *= mix(vec3f(1.12, 0.96, 0.9), vec3f(0.9, 0.96, 1.12), rnd);
    pig *= mix(0.42, 1.25, strip * strip);
    let quill = 1.0 - smoothstep(0.012, 0.05, au);
    let groove = smoothstep(0.03, 0.07, au) * (1.0 - smoothstep(0.07, 0.16, au));
    pig *= 1.0 - 0.3 * groove;
    pig = mix(pig, i.base.rgb * 2.6 + 0.004, quill * (1.0 - smoothstep(0.55, 0.95, vv)) * 0.85);
    pig += i.base.rgb * 1.2 * smoothstep(0.8, 0.98, lead) + i.base.rgb * 0.5 * smoothstep(0.88, 1.0, au);
    if (!front) {
      pig = pig * 2.0 + vec3f(0.006, 0.006, 0.008) * (0.4 + strip);
    }
    fEdge = (smoothstep(0.8, 0.97, lead) + 0.35 * smoothstep(0.9, 1.0, au)) * select(1.0, 0.3, front);
  } else {
    pig *= mix(1.0, 0.72, shaft * select(0.7 - 0.5 * plush, 0.0, scallop));
  }

  // Alpha-to-coverage comb outline
  if (!flight) {
    var cut = mix(select(mix(0.62, 0.45, loose), 0.7, scale), 1.03, h * h) -
      select(0.0, 0.45, h2 < 0.05 + 0.1 * loose);
    if (scallop) {
      cut = 1.0 - 0.13 * h2 * h2 - select(0.0, 0.12, h < 0.07);
    }
    var alive = 1.0 - smoothstep(cut - aa, cut + aa, edge);
    if (scallop) {
      alive *= 1.0 - (1.0 - strand) * smoothstep(0.78, 0.93, edge);
    }
    let open = select(0.0,
      smoothstep(mix(0.55, 0.1, loose), mix(0.95, 0.7, loose), max(edge, vv * 0.9)) * mix(0.75, 1.0, loose),
      !scale);
    let gap = (1.0 - strand) * open;
    let fine = alive * (1.0 - gap);
    let farA = 1.0 - smoothstep(mix(0.82, 0.5, loose), 1.06, edge) * mix(0.35, 0.8, loose);
    alphaOut = mix(fine, farA, lod);
  } else {
    let notch = step(h2, 0.035) * smoothstep(0.55, 0.75, au) * (1.0 - lod);
    alphaOut = 1.0 - notch * smoothstep(0.2, 0.5, 1.0 - ridge);
  }
  let streak = mix(strand * (0.25 + 2.3 * h * h), 0.55 * (1.0 + 1.6 * step(0.9, fract(rnd * 3.77))), lod);
  let scaleEdge = 1.0 - 0.6 * smoothstep(0.8, 1.0, edge);
  let scaleIriMask = select(bare, mix(0.3, 1.0, bare), scallop) *
    mix((0.3 + 0.95 * strand) * select(1.0, 0.62 + 0.85 * h * h, scallop), 0.62 + 0.18 * ridge, lod) *
    (1.0 - select(0.3, 0.0, scallop) * shaft) * scaleEdge;
  fIriMask = select(
    select(bare * streak, scaleIriMask, scale),
    1.0,
    flight,
  );
  fSoft = select(0.0, 1.0, !flight && !scale);
  fTilt = select(fSoft * 0.35, 0.16, scallop);
  roughV = clamp((0.92 + 0.06 * fBarb), 0.08, 1.0);
  if (flight) { roughV = clamp(0.8 + 0.06 * fBarb, 0.08, 1.0); }
  if (scale) { roughV = clamp(0.55 + 0.06 * fBarb, 0.08, 1.0); }
  }

  let base = pig;
  let directSpecScale = select(select(0.22, 0.06, fSoft > 0.5), 0.18, flight);
  let sunLnorm = sunL;
  let NdotL = max(dot(geomN, sunLnorm), 0.0);
  let NdotV = max(dot(geomN, V), 0.001);
  let sunVis = visibility(i.world, geomN, NdotL) * worldCloudShadow(i.world, sunLnorm);
  let sunRadiance = u.light.rgb * (u.sun.w * sunVis);
  var lo = vec3f(0.0);
  if (NdotL > 0.0) {
    let h = normalize(V + sunLnorm);
    let ndh = max(dot(geomN, h), 0.0);
    let hdv = max(dot(h, V), 0.0);
    let F0 = vec3f(0.04);
    let dd = distributionGGX(ndh, roughV);
    let vis = visibilitySmithGGX(NdotV, NdotL, roughV);
    let f = fresnelSchlick(hdv, F0);
    let fDiel = fresnelSchlick(hdv, vec3f(0.04)).r;
    let diffuseTerm = ((1.0 - fDiel) * base) / 3.14159265;
    let specTerm = (dd * vis) * f * directSpecScale;
    lo += (diffuseTerm + specTerm) * sunRadiance * NdotL;
  }
  lo += subsurface(geomN, V, sunLnorm, sunRadiance, base);
  lo += dynamicLights(i.world, geomN, V, base, 0.0, roughV, vec3f(0.04));
  var ambient = vec3f(0.0);
  var ambientIrr = mix(u.ground.rgb, u.sky.rgb, geomN.y * 0.5 + 0.5) * u.sky.w;
  if (lights.iblParams.x > 0.5) {
    let nRot = rotateEnvY(geomN, lights.iblParams.z);
    let rRot = rotateEnvY(specularDominantDir(geomN, reflect(-V, geomN), roughV), lights.iblParams.z);
    let brdfUv = vec2f(clamp(NdotV, 0.001, 0.999), clamp(roughV, 0.001, 0.999));
    let brdfSample = textureSampleLevel(brdfLut, envSampler, brdfUv, 0.0).rg;
    let fss = vec3f(0.04) * brdfSample.x + brdfSample.y;
    let ess = brdfSample.x + brdfSample.y;
    let ems = max(1.0 - ess, 0.0);
    let favg = vec3f(0.04) + (vec3f(1.0) - vec3f(0.04)) / 21.0;
    let fms = (fss * favg) / max(vec3f(1.0) - favg * ems, vec3f(1e-4));
    let fmsEms = select(vec3f(0.0), fms * ems, lights.iblParams.w > 0.5);
    let prefiltered = textureSampleLevel(envMap, envSampler, rRot, roughV * lights.iblParams.y).rgb;
    let hasSh = lights.irradianceSh[0].w > 0.5;
    let envIrr = select(mix(u.ground.rgb, u.sky.rgb, geomN.y * 0.5 + 0.5), evalEnvIrradianceSh(nRot), hasSh);
    let multiIrr = select(prefiltered, envIrr, hasSh);
    let indirectSpecScale = select(select(0.3, 0.06, fSoft > 0.5), 0.12, flight);
    let specIbl = (prefiltered * fss + multiIrr * fmsEms) * (u.ground.w * indirectSpecScale);
    ambientIrr = envIrr * u.sky.w;
    let ks = clamp(fss + fmsEms, vec3f(0.0), vec3f(1.0));
    let diffIbl = (vec3f(1.0) - ks) * base * ambientIrr;
    ambient = diffIbl + specIbl;
  } else {
    let fDiel = fresnelSchlickRoughness(NdotV, vec3f(0.04), roughV).r;
    ambient = (1.0 - fDiel) * base * ambientIrr;
  }
  let ambientRadiance = select(
    ambientIrr / 3.14159265,
    ambientIrr,
    lights.iblParams.x > 0.5 && lights.irradianceSh[0].w > 0.5,
  );
  let cc = clamp(dot(iriN, V) + (fBarbRand - 0.5) * fTilt, 0.0, 1.0);
  let power = max(i.iri.a * 32.0, 1.0);
  let strength = i.base.a * 4.0;
  var colV = mix(i.iri2.rgb, i.iri.rgb, smoothstep(0.3, 0.8, cc));
  let fGold = fSoft * clamp((0.4 - fBarbHue) / 0.4, 0.0, 1.0) * 0.85;
  let fTeal = fSoft * clamp((fBarbHue - 0.68) / 0.32, 0.0, 1.0) * 0.6;
  colV = mix(colV, vec3f(colV.g * 1.15, colV.g * 1.05, colV.b * 0.25), fGold);
  colV = mix(colV, vec3f(colV.r * 0.5, colV.g * 0.95, colV.g * 0.95), fTeal);
  let lobeV = pow(cc, power);
  var flash = colV * lobeV * (ambientRadiance * 2.2 + 0.05) * u.fParams.w;
  let hSun = normalize(sunLnorm + V);
  let nh = max(dot(iriN, hSun), 0.0);
  let cl = max(dot(iriN, sunLnorm), 0.0);
  var colL = mix(i.iri2.rgb, i.iri.rgb, smoothstep(0.3, 0.8, nh));
  colL = mix(colL, vec3f(colL.g * 1.15, colL.g * 1.05, colL.b * 0.25), fGold);
  colL = mix(colL, vec3f(colL.r * 0.5, colL.g * 0.95, colL.g * 0.95), fTeal);
  flash += colL * pow(nh, power * 8.0) * cl * (u.light.rgb * u.sun.w) * 0.35 * u.fPivot.w;
  let extraDirCount = min(i32(lights.extraDirMeta.x + 0.5), MAX_EXTRA_DIRS);
  for (var di: i32 = 0; di < extraDirCount; di = di + 1) {
    let eDir = normalize(lights.extraDirDirs[di].xyz);
    let eCol = lights.extraDirColors[di];
    let hExtra = normalize(eDir + V);
    let nhE = max(dot(iriN, hExtra), 0.0);
    let clE = max(dot(iriN, eDir), 0.0);
    var colE = mix(i.iri2.rgb, i.iri.rgb, smoothstep(0.3, 0.8, nhE));
    colE = mix(colE, vec3f(colE.g * 1.15, colE.g * 1.05, colE.b * 0.25), fGold);
    colE = mix(colE, vec3f(colE.r * 0.5, colE.g * 0.95, colE.g * 0.95), fTeal);
    flash += colE * pow(nhE, power * 8.0) * clE * (eCol.rgb * eCol.w) * 0.35 * u.fPivot.w;
  }
  var fl = max(flash * strength, vec3f(0.0));
  let fm = max(max(fl.r, fl.g), fl.b);
  fl *= 1.0 / (1.0 + fm / 0.55);
  var structural = fl * fIriMask;
  structural += vec3f(0.55, 0.6, 0.75) * fEdge * (ambientRadiance * 0.22 + 0.003);
  let fres = pow(clamp(1.0 - dot(geomN, V), 0.0, 1.0), 3.0);
  let rimDiffuse = base * ambientRadiance * fres * mix(2.5, 1.6, fSoft);
  var color = lo + ambient + rimDiffuse + structural;
  if (u.encoding.w == 1.0) {
    return SurfaceOut(vec4f(geomN * 0.5 + 0.5, alphaOut), neutralSurface);
  }
  if (u.encoding.w == 2.0) {
    let z = saturate(length(u.camera.xyz - i.world) / max(u.camera.w, 1.0));
    return SurfaceOut(vec4f(vec3f(1.0 - log(1.0 + z * 24.0) / log(25.0)), alphaOut), neutralSurface);
  }
  let alphaMin = select(0.02, 0.03, fFuzz);
  if (alphaOut < alphaMin) { discard; }
  color = applyWorldOverlay(color, i.world);
  return SurfaceOut(vec4f(min(encode(color), vec3f(65504.0)), alphaOut), packSurface(geomN, roughV, 0.0));
}
@fragment fn fs_feather(
  i: FeatherOut, @builtin(front_facing) front: bool
) -> @location(0) vec4f {
  return featherShade(i, front).color;
}
@fragment fn fs_feather_mrt(
  i: FeatherOut, @builtin(front_facing) front: bool
) -> SurfaceOut {
  return featherShade(i, front);
}
`;
