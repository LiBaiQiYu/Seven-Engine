// Independent Float64 linear HDR supersampled reference and metric suite for G001 Specular AA.
// Evaluates exact ray-sphere intersection and standard Cook-Torrance PBR over unit-square
// pixel coverage, accumulating in linear radiance before Reinhard + gamma display encoding.

const PI = Math.PI;
const FOV_Y = 0.58;
const TAN_HALF_FOV = Math.tan(FOV_Y * 0.5);
const BASE_COLOR = [0.52, 0.21, 0.06];
const SUN_COLOR = [1.0, 0.96, 0.9];
const METALLIC = 1.0;
const GAMMA = 2.2;
const INV_GAMMA = 1.0 / GAMMA;
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

export const ROUGHNESS_LEVELS = [0.04, 0.1, 0.2, 0.31, 0.5];
export const FRAME_HALF = 16;
export const FRAME_COUNT = FRAME_HALF * 2 + 1;

export const HDR_CASES = [
  { id: 'close-81', size: 81, distance: 4, intensity: 0.06, motion: 'light' },
  { id: 'mid-81', size: 81, distance: 10, intensity: 0.06, motion: 'light' },
  { id: 'distant-81', size: 81, distance: 22, intensity: 0.06, motion: 'light' },
  { id: 'mid-161', size: 161, distance: 10, intensity: 0.06, motion: 'light' },
  { id: 'distant-161', size: 161, distance: 25, intensity: 0.06, motion: 'light' },
  { id: 'distant-81-hdr', size: 81, distance: 22, intensity: 2.0, motion: 'light' },
  { id: 'translate-81', size: 81, distance: 10, intensity: 0.06, motion: 'translate' },
];

export function frameState(config, k) {
  const t = k * 0.01;
  if (config.motion === 'translate') {
    const lx = 0.12;
    const ly = 0.0564;
    const lz = 1.0;
    const inv = 1 / Math.hypot(lx, ly, lz);
    return {
      sunDir: [lx * inv, ly * inv, lz * inv],
      center: [t, 0.47 * t, 0],
    };
  }
  const lx = Math.sin(t);
  const ly = 0.47 * Math.sin(t);
  const lz = Math.cos(t);
  const inv = 1 / Math.hypot(lx, ly, lz);
  return {
    sunDir: [lx * inv, ly * inv, lz * inv],
    center: [0, 0, 0],
  };
}

export function distributionGGXF64(ndoth, r) {
  const a = r * r;
  const a2 = a * a;
  const x = ndoth < 0 ? 0 : ndoth > 1 ? 1 : ndoth;
  const denom = (1 - x) * (1 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

function visibilitySmithGGX(ndotv, ndotl, r) {
  const a = r * r;
  const a2 = a * a;
  const ggxV = ndotl * Math.sqrt(ndotv * ndotv + a2 * (1 - ndotv) * (1 + ndotv));
  const ggxL = ndotv * Math.sqrt(ndotl * ndotl + a2 * (1 - ndotl) * (1 + ndotl));
  return 0.5 / Math.max(ggxV + ggxL, 1e-7);
}

export function evaluateDirectPbrF64(nx, ny, nz, vx, vy, vz, lx, ly, lz, intensity, r, out) {
  const ndotl = nx * lx + ny * ly + nz * lz;
  if (ndotl <= 0) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return;
  }
  const ndotv = Math.max(nx * vx + ny * vy + nz * vz, 0.001);
  let hx = vx + lx;
  let hy = vy + ly;
  let hz = vz + lz;
  const hInv = 1 / Math.hypot(hx, hy, hz);
  hx *= hInv;
  hy *= hInv;
  hz *= hInv;

  const ndoth = Math.max(nx * hx + ny * hy + nz * hz, 0);
  const hdotv = Math.max(hx * vx + hy * vy + hz * vz, 0);
  const d = distributionGGXF64(ndoth, r);
  const vis = visibilitySmithGGX(ndotv, ndotl, r);
  const t = Math.min(Math.max(1 - hdotv, 0), 1);
  const t5 = t * t * t * t * t;
  const specScale = d * vis;
  const scale = intensity * ndotl;

  for (let c = 0; c < 3; c++) {
    const f0 = 0.04 * (1 - METALLIC) + BASE_COLOR[c] * METALLIC;
    const f = f0 + (1 - f0) * t5;
    const diffuse = ((1 - f) * (1 - METALLIC) * BASE_COLOR[c]) / PI;
    out[c] = (diffuse + specScale * f) * SUN_COLOR[c] * scale;
  }
}

export function toneMapReinhardSrgb(r, g, b, out) {
  const mr = r > 0 ? r / (r + 1) : 0;
  const mg = g > 0 ? g / (g + 1) : 0;
  const mb = b > 0 ? b / (b + 1) : 0;
  out[0] = Math.pow(Math.min(Math.max(mr, 0), 1), INV_GAMMA);
  out[1] = Math.pow(Math.min(Math.max(mg, 0), 1), INV_GAMMA);
  out[2] = Math.pow(Math.min(Math.max(mb, 0), 1), INV_GAMMA);
}

function intersectUnitSphere(ez, cx, cy, cz, dx, dy, dz) {
  const ox = -cx;
  const oy = -cy;
  const oz = ez - cz;
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - 1;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : -1;
}

function samplePixelLinear(config, state, roughness, px, py, gridN, scratch) {
  const { size, distance, intensity } = config;
  const [lx, ly, lz] = state.sunDir;
  const [cx, cy, cz] = state.center;
  const invN = 1 / gridN;
  const invSize = 1 / size;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let hits = 0;
  for (let sy = 0; sy < gridN; sy++) {
    const ndcY = 1 - 2 * (py + (sy + 0.5) * invN) * invSize;
    const ry = ndcY * TAN_HALF_FOV;
    for (let sx = 0; sx < gridN; sx++) {
      const ndcX = 2 * (px + (sx + 0.5) * invN) * invSize - 1;
      const rx = ndcX * TAN_HALF_FOV;
      const invLen = 1 / Math.hypot(rx, ry, -1);
      const dx = rx * invLen;
      const dy = ry * invLen;
      const dz = -invLen;
      const hitT = intersectUnitSphere(distance, cx, cy, cz, dx, dy, dz);
      if (hitT < 0) continue;
      hits++;
      const nx = hitT * dx - cx;
      const ny = hitT * dy - cy;
      const nz = distance + hitT * dz - cz;
      evaluateDirectPbrF64(nx, ny, nz, -dx, -dy, -dz, lx, ly, lz, intensity, roughness, scratch);
      sr += scratch[0];
      sg += scratch[1];
      sb += scratch[2];
    }
  }
  const invCount = 1 / (gridN * gridN);
  scratch[0] = sr * invCount;
  scratch[1] = sg * invCount;
  scratch[2] = sb * invCount;
  return hits;
}

export function renderReferenceFrame(config, roughness, k, { baseGrid = 8, maxGrid = 256 } = {}) {
  const { size, distance } = config;
  const state = frameState(config, k);
  const [lx, ly, lz] = state.sunDir;
  const [cx, cy, cz] = state.center;
  const image = new Float64Array(size * size * 3);
  const scratch = new Float64Array(3);
  const alpha = roughness * roughness;

  // Conservative screen-space bounding circle for unit sphere at z = cz.
  const projScale = size / (2 * TAN_HALF_FOV);
  const sinMax = 1 / Math.max(distance - cz, 1.0001);
  const tanMax = sinMax / Math.sqrt(Math.max(1 - sinMax * sinMax, 1e-6));
  const radiusPx = tanMax * projScale;
  const centerPxX = size * 0.5 + (cx / (distance - cz)) * projScale;
  const centerPxY = size * 0.5 - (cy / (distance - cz)) * projScale;
  const minX = Math.max(0, Math.floor(centerPxX - radiusPx - 2));
  const maxX = Math.min(size - 1, Math.ceil(centerPxX + radiusPx + 2));
  const minY = Math.max(0, Math.floor(centerPxY - radiusPx - 2));
  const maxY = Math.min(size - 1, Math.ceil(centerPxY + radiusPx + 2));

  // Estimate normal angular span per pixel near sphere center for adaptive refinement.
  const centerNormalSpan = 1 / Math.max(radiusPx, 1);
  const fineGrid = Math.min(
    maxGrid,
    Math.max(
      baseGrid * 2,
      1 << Math.ceil(Math.log2(Math.max(16, (10 * centerNormalSpan) / alpha))),
    ),
  );
  const peakAngleMargin = Math.max(2.2 * centerNormalSpan, 8 * alpha);
  const cosPeakThreshold = Math.cos(Math.min(peakAngleMargin, PI * 0.5));

  for (let py = minY; py <= maxY; py++) {
    const ndcY = 1 - (2 * (py + 0.5)) / size;
    const ry = ndcY * TAN_HALF_FOV;
    for (let px = minX; px <= maxX; px++) {
      const ddx = px + 0.5 - centerPxX;
      const ddy = py + 0.5 - centerPxY;
      if (ddx * ddx + ddy * ddy > (radiusPx + 2.5) * (radiusPx + 2.5)) continue;

      const ndcX = (2 * (px + 0.5)) / size - 1;
      const rx = ndcX * TAN_HALF_FOV;
      const invLen = 1 / Math.hypot(rx, ry, -1);
      const dx = rx * invLen;
      const dy = ry * invLen;
      const dz = -invLen;
      const hitT = intersectUnitSphere(distance, cx, cy, cz, dx, dy, dz);

      let useGrid = baseGrid;
      if (hitT >= 0) {
        const nx = hitT * dx - cx;
        const ny = hitT * dy - cy;
        const nz = distance + hitT * dz - cz;
        const hx = -dx + lx;
        const hy = -dy + ly;
        const hz = -dz + lz;
        const hInv = 1 / Math.hypot(hx, hy, hz);
        const ndoth = (nx * hx + ny * hy + nz * hz) * hInv;
        if (ndoth >= cosPeakThreshold) {
          useGrid = fineGrid;
        }
      }
      const hits = samplePixelLinear(config, state, roughness, px, py, useGrid, scratch);
      // Refine silhouette pixels with partial coverage so edge radiance matches exact box coverage.
      if (useGrid === baseGrid && hits > 0 && hits < baseGrid * baseGrid) {
        samplePixelLinear(config, state, roughness, px, py, Math.min(32, maxGrid), scratch);
      }
      const idx = (py * size + px) * 3;
      image[idx] = scratch[0];
      image[idx + 1] = scratch[1];
      image[idx + 2] = scratch[2];
    }
  }
  return image;
}

export function frameMetrics(linearRgb, size) {
  const n = size * size;
  let fluxLuma = 0;
  let fluxG = 0;
  let peakLuma = 0;
  let peakG = 0;
  let cx = 0;
  let cy = 0;
  let ldrPeakG = 0;
  let ldrFluxG = 0;
  let ldrCx = 0;
  let ldrCy = 0;
  const srgb = new Float64Array(3);
  const lumaBuf = new Float64Array(n);
  const ldrGBuf = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const r = linearRgb[i * 3];
    const g = linearRgb[i * 3 + 1];
    const b = linearRgb[i * 3 + 2];
    const y = LUMA_R * r + LUMA_G * g + LUMA_B * b;
    lumaBuf[i] = y;
    const px = (i % size) + 0.5;
    const py = Math.floor(i / size) + 0.5;
    if (y > 0) {
      fluxLuma += y;
      fluxG += g;
      if (y > peakLuma) peakLuma = y;
      if (g > peakG) peakG = g;
      cx += px * y;
      cy += py * y;
    }
    toneMapReinhardSrgb(r, g, b, srgb);
    const lg = srgb[1];
    ldrGBuf[i] = lg;
    if (lg > 0) {
      ldrFluxG += lg;
      if (lg > ldrPeakG) ldrPeakG = lg;
      ldrCx += px * lg;
      ldrCy += py * lg;
    }
  }

  let sigmaHdr = 0;
  let hdrArea50 = 0;
  let hdrArea90 = 0;
  if (fluxLuma > 0) {
    cx /= fluxLuma;
    cy /= fluxLuma;
    let m2 = 0;
    const weights = [];
    for (let i = 0; i < n; i++) {
      const y = lumaBuf[i];
      if (y <= 0) continue;
      const dx = (i % size) + 0.5 - cx;
      const dy = Math.floor(i / size) + 0.5 - cy;
      m2 += (dx * dx + dy * dy) * y;
      weights.push(y);
    }
    sigmaHdr = Math.sqrt(m2 / fluxLuma);
    weights.sort((a, b) => b - a);
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      acc += weights[i];
      if (hdrArea50 === 0 && acc >= 0.5 * fluxLuma) hdrArea50 = i + 1;
      if (acc >= 0.9 * fluxLuma) {
        hdrArea90 = i + 1;
        break;
      }
    }
  }

  let sigmaLdr = 0;
  let ldrArea50 = 0;
  let ldrArea16 = 0;
  if (ldrFluxG > 0) {
    ldrCx /= ldrFluxG;
    ldrCy /= ldrFluxG;
    let m2 = 0;
    const halfPeak = ldrPeakG * 0.5;
    const thresh16 = 16 / 255;
    for (let i = 0; i < n; i++) {
      const lg = ldrGBuf[i];
      if (lg <= 0) continue;
      const dx = (i % size) + 0.5 - ldrCx;
      const dy = Math.floor(i / size) + 0.5 - ldrCy;
      m2 += (dx * dx + dy * dy) * lg;
      if (lg >= halfPeak) ldrArea50++;
      if (lg >= thresh16) ldrArea16++;
    }
    sigmaLdr = Math.sqrt(m2 / ldrFluxG);
  }

  return {
    fluxLuma,
    fluxG,
    peakLuma,
    peakG,
    sigmaHdr,
    sigmaHdrEff: Math.sqrt(sigmaHdr * sigmaHdr + 1 / 6),
    hdrArea50,
    hdrArea90,
    ldrPeakCode: Math.round(ldrPeakG * 255),
    ldrPeakG,
    ldrFluxG,
    sigmaLdr,
    ldrArea50,
    ldrArea16,
  };
}

export function compareFrameToReference(candidateRgb, refRgb, size) {
  const n = size * size;
  let hdrSqSum = 0;
  let hdrMaxAbs = 0;
  let ldrSqSum = 0;
  let ldrMaxAbs = 0;
  let activeCount = 0;
  const sC = new Float64Array(3);
  const sR = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const cr = candidateRgb[o];
    const cg = candidateRgb[o + 1];
    const cb = candidateRgb[o + 2];
    const rr = refRgb[o];
    const rg = refRgb[o + 1];
    const rb = refRgb[o + 2];
    if (cr === 0 && cg === 0 && cb === 0 && rr === 0 && rg === 0 && rb === 0) continue;
    activeCount++;
    const dr = cr - rr;
    const dg = cg - rg;
    const db = cb - rb;
    hdrSqSum += (dr * dr + dg * dg + db * db) / 3;
    hdrMaxAbs = Math.max(hdrMaxAbs, Math.abs(dr), Math.abs(dg), Math.abs(db));

    toneMapReinhardSrgb(cr, cg, cb, sC);
    toneMapReinhardSrgb(rr, rg, rb, sR);
    const lr = (sC[0] - sR[0]) * 255;
    const lg = (sC[1] - sR[1]) * 255;
    const lb = (sC[2] - sR[2]) * 255;
    ldrSqSum += (lr * lr + lg * lg + lb * lb) / 3;
    ldrMaxAbs = Math.max(ldrMaxAbs, Math.abs(lr), Math.abs(lg), Math.abs(lb));
  }
  const denom = Math.max(activeCount, 1);
  return {
    activeCount,
    hdrRmse: Math.sqrt(hdrSqSum / denom),
    hdrMaxAbs,
    ldrRmse: Math.sqrt(ldrSqSum / denom),
    ldrMaxAbs,
  };
}

export function summarizeSequence(frames, refFrames, size) {
  const stats = frames.map((f) => frameMetrics(f, size));
  const refStats = refFrames ? refFrames.map((f) => frameMetrics(f, size)) : stats;
  const count = stats.length;
  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const maxStep = (arr) =>
    arr.length < 2 ? 0 : Math.max(...arr.slice(1).map((v, i) => Math.abs(v - arr[i])));

  const fluxArr = stats.map((s) => s.fluxLuma);
  const refFluxArr = refStats.map((s) => s.fluxLuma);
  const meanFlux = mean(fluxArr);
  const refMeanFlux = mean(refFluxArr);
  const fluxVar = mean(fluxArr.map((v) => (v - meanFlux) ** 2));
  const fluxCv = meanFlux > 0 ? Math.sqrt(fluxVar) / meanFlux : 0;
  const fluxRelErrors = fluxArr.map((v, i) =>
    refFluxArr[i] > 0 ? Math.abs(v - refFluxArr[i]) / refFluxArr[i] : 0,
  );

  const sigmaHdrMean = mean(stats.map((s) => s.sigmaHdr));
  const refSigmaHdrMean = mean(refStats.map((s) => s.sigmaHdr));
  const sigmaHdrEffMean = mean(stats.map((s) => s.sigmaHdrEff));
  const refSigmaHdrEffMean = mean(refStats.map((s) => s.sigmaHdrEff));
  const hdrArea50Mean = mean(stats.map((s) => s.hdrArea50));
  const refHdrArea50Mean = mean(refStats.map((s) => s.hdrArea50));
  const hdrArea90Mean = mean(stats.map((s) => s.hdrArea90));
  const refHdrArea90Mean = mean(refStats.map((s) => s.hdrArea90));
  const sigmaLdrMean = mean(stats.map((s) => s.sigmaLdr));
  const refSigmaLdrMean = mean(refStats.map((s) => s.sigmaLdr));
  const ldrArea50Mean = mean(stats.map((s) => s.ldrArea50));
  const refLdrArea50Mean = mean(refStats.map((s) => s.ldrArea50));
  const ldrArea16Mean = mean(stats.map((s) => s.ldrArea16));
  const refLdrArea16Mean = mean(refStats.map((s) => s.ldrArea16));

  const ldrPeaks = stats.map((s) => s.ldrPeakCode);
  const refLdrPeaks = refStats.map((s) => s.ldrPeakCode);
  const hdrPeaks = stats.map((s) => s.peakLuma);
  const refHdrPeakMean = mean(refStats.map((s) => s.peakLuma));

  let hdrRmseMean = 0;
  let hdrRmseMax = 0;
  let hdrMaxAbs = 0;
  let ldrRmseMean = 0;
  let ldrRmseMax = 0;
  let ldrMaxAbs = 0;
  if (refFrames) {
    for (let i = 0; i < count; i++) {
      const c = compareFrameToReference(frames[i], refFrames[i], size);
      hdrRmseMean += c.hdrRmse;
      hdrRmseMax = Math.max(hdrRmseMax, c.hdrRmse);
      hdrMaxAbs = Math.max(hdrMaxAbs, c.hdrMaxAbs);
      ldrRmseMean += c.ldrRmse;
      ldrRmseMax = Math.max(ldrRmseMax, c.ldrRmse);
      ldrMaxAbs = Math.max(ldrMaxAbs, c.ldrMaxAbs);
    }
    hdrRmseMean /= count;
    ldrRmseMean /= count;
  }

  return {
    meanFlux,
    fluxRatio: refMeanFlux > 0 ? meanFlux / refMeanFlux : 1,
    fluxRelErrorMax: Math.max(...fluxRelErrors),
    fluxCv,
    fluxMaxStepRel: refMeanFlux > 0 ? maxStep(fluxArr) / refMeanFlux : 0,
    sigmaHdrMean,
    deltaSigmaHdr: sigmaHdrMean - refSigmaHdrMean,
    sigmaHdrEffMean,
    sigmaHdrEffRatio: refSigmaHdrEffMean > 0 ? sigmaHdrEffMean / refSigmaHdrEffMean : 1,
    hdrArea50Mean,
    hdrArea50Ratio: refHdrArea50Mean > 0 ? hdrArea50Mean / refHdrArea50Mean : 1,
    hdrArea90Mean,
    hdrArea90Ratio: refHdrArea90Mean > 0 ? hdrArea90Mean / refHdrArea90Mean : 1,
    sigmaLdrMean,
    sigmaLdrRatio: refSigmaLdrMean > 0 ? sigmaLdrMean / refSigmaLdrMean : 1,
    ldrArea50Mean,
    ldrArea50Ratio: refLdrArea50Mean > 0 ? ldrArea50Mean / refLdrArea50Mean : 1,
    ldrArea16Mean,
    ldrArea16Ratio: refLdrArea16Mean > 0 ? ldrArea16Mean / refLdrArea16Mean : 1,
    ldrPeakMin: Math.min(...ldrPeaks),
    ldrPeakMax: Math.max(...ldrPeaks),
    ldrPeakMaxStep: maxStep(ldrPeaks),
    ldrPeakErrMax: Math.max(...ldrPeaks.map((v, i) => Math.abs(v - refLdrPeaks[i]))),
    hdrPeakMaxStepRel: refHdrPeakMean > 0 ? maxStep(hdrPeaks) / refHdrPeakMean : 0,
    hdrRmseMean,
    hdrRmseMax,
    hdrMaxAbs,
    ldrRmseMean,
    ldrRmseMax,
    ldrMaxAbs,
  };
}

export function compareSequences(framesA, framesB, size) {
  let hdrMaxAbs = 0;
  let hdrMaxRel = 0;
  let ldrMaxAbs = 0;
  let hdrRmseMax = 0;
  for (let f = 0; f < framesA.length; f++) {
    const a = framesA[f];
    const b = framesB[f];
    const c = compareFrameToReference(a, b, size);
    hdrMaxAbs = Math.max(hdrMaxAbs, c.hdrMaxAbs);
    ldrMaxAbs = Math.max(ldrMaxAbs, c.ldrMaxAbs);
    hdrRmseMax = Math.max(hdrRmseMax, c.hdrRmse);
    for (let i = 0; i < a.length; i++) {
      const denom = Math.max(Math.abs(a[i]), Math.abs(b[i]));
      if (denom > 1e-4) {
        hdrMaxRel = Math.max(hdrMaxRel, Math.abs(a[i] - b[i]) / denom);
      }
    }
  }
  return { hdrMaxAbs, hdrMaxRel, hdrRmseMax, ldrMaxAbs };
}
