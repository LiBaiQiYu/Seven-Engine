// G008 Camera Projection (minus-one-to-one vs zero-to-one), viewport unproject, and linear depth reconstruction.
export const limits = {
  maxRelativeError: 5e-5,
  maxClipDepthMismatch: 1e-6,
  maxPeerRelativeDiff: 1e-6,
} as const;

export interface CameraSpec {
  readonly id: string;
  readonly near: number;
  readonly far: number;
  readonly isOrtho: boolean;
}

export const CAMERA_SPECS: readonly CameraSpec[] = [
  { id: 'persp-standard', near: 0.1, far: 200, isOrtho: false },
  { id: 'persp-wide-range', near: 0.05, far: 2000, isOrtho: false },
  { id: 'persp-tight', near: 1.0, far: 50, isOrtho: false },
  { id: 'persp-tiny-near', near: 0.01, far: 100, isOrtho: false },
  { id: 'ortho-standard', near: 0.1, far: 100, isOrtho: true },
  { id: 'ortho-deep', near: 0.5, far: 500, isOrtho: true },
];

export const samplesPerCamera = 128;
export const totalSamples = CAMERA_SPECS.length * samplesPerCamera;

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G008 sample at ' + index);
  return v;
}

// Right-handed projection depth in NDC for positive view-space distance d in [near, far].
export function projectNdcZ(
  d: number,
  near: number,
  far: number,
  isOrtho: boolean,
  clipDepth: 'minus-one-to-one' | 'zero-to-one',
) {
  const nf = 1 / (near - far);
  if (isOrtho) {
    if (clipDepth === 'zero-to-one') return -d * nf + near * nf;
    return -2 * d * nf + (far + near) * nf;
  }
  if (clipDepth === 'zero-to-one') {
    const zClip = far * nf * -d + far * near * nf;
    return zClip / d;
  }
  const zClip = (far + near) * nf * -d + 2 * far * near * nf;
  return zClip / d;
}

// Hardware depth buffer value zBuf in [0, 1] for both conventions.
export function depthBufferFromLinear(
  d: number,
  near: number,
  far: number,
  isOrtho: boolean,
  clipDepth: 'minus-one-to-one' | 'zero-to-one' = 'zero-to-one',
) {
  const ndc = projectNdcZ(d, near, far, isOrtho, clipDepth);
  return clipDepth === 'zero-to-one' ? ndc : ndc * 0.5 + 0.5;
}

export function referenceLinearDepth(zBuf: number, near: number, far: number, isOrtho: boolean) {
  const n = Math.max(near, 0.001);
  const f = Math.max(far, n + 0.01);
  if (isOrtho) return n + (f - n) * zBuf;
  const ndc = zBuf * 2 - 1;
  return (2 * n * f) / Math.max(f + n - ndc * (f - n), 0.0001);
}

// Generate deterministic zBuf samples per camera: exact endpoints [0, 1] + log-spaced linear depths.
export function cameraDepthSamples(spec: CameraSpec) {
  const zBufs = new Float32Array(samplesPerCamera);
  const expectedLinear = new Float64Array(samplesPerCamera);
  zBufs[0] = 0;
  zBufs[samplesPerCamera - 1] = 1;
  const ratio = spec.far / spec.near;
  for (let j = 1; j < samplesPerCamera - 1; j++) {
    const t = j / (samplesPerCamera - 1);
    const d = spec.isOrtho ? spec.near + (spec.far - spec.near) * t : spec.near * ratio ** t;
    zBufs[j] = Math.fround(
      depthBufferFromLinear(d, spec.near, spec.far, spec.isOrtho, 'zero-to-one'),
    );
  }
  for (let j = 0; j < samplesPerCamera; j++) {
    expectedLinear[j] = referenceLinearDepth(at(zBufs, j), spec.near, spec.far, spec.isOrtho);
  }
  return { zBufs, expectedLinear };
}

export function gpuSamples() {
  const pairs = new Float32Array(totalSamples * 2);
  let cursor = 0;
  for (const [cIdx, spec] of CAMERA_SPECS.entries()) {
    const { zBufs } = cameraDepthSamples(spec);
    for (let j = 0; j < samplesPerCamera; j++) {
      pairs[2 * cursor] = cIdx;
      pairs[2 * cursor + 1] = at(zBufs, j);
      cursor++;
    }
  }
  return { pairs };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  if (values.length !== totalSamples || (peer && peer.length !== totalSamples)) {
    throw Error(`Wrong G008 sample count: got ${values.length}, expected ${totalSamples}`);
  }
  let nonFinite = 0;
  let nonMonotonic = 0;
  let maxRelativeError = 0;
  let maxPeerRelativeDiff = 0;
  let worstCase = { id: '', zBuf: 0, actual: 0, expected: 0, relError: 0 };

  const rows = CAMERA_SPECS.map((spec, cIdx) => {
    const { zBufs, expectedLinear } = cameraDepthSamples(spec);
    const base = cIdx * samplesPerCamera;
    let prev = -Infinity;
    let camMaxRel = 0;
    for (let j = 0; j < samplesPerCamera; j++) {
      const actual = at(values, base + j);
      const expected = at(expectedLinear, j);
      if (!Number.isFinite(actual)) {
        nonFinite++;
        continue;
      }
      if (actual < prev - 1e-4) nonMonotonic++;
      prev = actual;
      const rel = Math.abs(actual - expected) / Math.max(Math.abs(expected), 1e-6);
      if (rel > camMaxRel) camMaxRel = rel;
      if (rel > maxRelativeError) {
        maxRelativeError = rel;
        worstCase = { id: spec.id, zBuf: at(zBufs, j), actual, expected, relError: rel };
      }
      if (peer) {
        const pVal = at(peer, base + j);
        const peerRel = Math.abs(actual - pVal) / Math.max(Math.abs(expected), 1e-6);
        if (peerRel > maxPeerRelativeDiff) maxPeerRelativeDiff = peerRel;
      }
    }
    const nearVal = at(values, base);
    const farVal = at(values, base + samplesPerCamera - 1);
    const endpointsOk =
      Math.abs(nearVal - spec.near) / spec.near < 1e-5 &&
      Math.abs(farVal - spec.far) / spec.far < 1e-5;
    return { id: spec.id, nearVal, farVal, endpointsOk, maxRelativeError: camMaxRel };
  });

  const endpointsOk = rows.every((r) => r.endpointsOk);
  const matchesStandard =
    nonFinite === 0 &&
    nonMonotonic === 0 &&
    endpointsOk &&
    maxRelativeError < limits.maxRelativeError;

  return {
    count: values.length,
    nonFinite,
    nonMonotonic,
    endpointsOk,
    matchesStandard,
    maxRelativeError,
    maxPeerRelativeDiff: peer ? maxPeerRelativeDiff : null,
    worstCase,
    rows,
  };
}
