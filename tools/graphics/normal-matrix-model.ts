// G007 Normal Matrix (inverse-transpose, non-uniform scale, shear, mirror, singular, and buffer layouts).
export const limits = {
  maxComponentError: 1e-5,
  maxOrthogonalityError: 1e-5,
  maxAngleErrorDeg: 0.001,
  maxUnitLengthError: 1e-5,
} as const;

export type Vec3 = readonly [number, number, number];
// Column-major 3x3 matrix: [c0x, c0y, c0z, c1x, c1y, c1z, c2x, c2y, c2z]
export type Mat3 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 1, 0];
}

function dot3(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G007 value at ' + index);
  return v;
}

function mulMat3(a: Mat3, b: Mat3): Mat3 {
  const out = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      out[col * 3 + row] =
        at(a, 0 * 3 + row) * at(b, col * 3 + 0) +
        at(a, 1 * 3 + row) * at(b, col * 3 + 1) +
        at(a, 2 * 3 + row) * at(b, col * 3 + 2);
    }
  }
  return out as unknown as Mat3;
}

export function mulMat3Vec3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];
}

function rotX(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [1, 0, 0, 0, c, s, 0, -s, c];
}
function rotY(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, 0, -s, 0, 1, 0, s, 0, c];
}
function rotZ(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, s, 0, -s, c, 0, 0, 0, 1];
}
function scale3(x: number, y: number, z: number): Mat3 {
  return [x, 0, 0, 0, y, 0, 0, 0, z];
}

export interface NormalCase {
  readonly id: string;
  readonly m: Mat3;
  readonly singular?: boolean;
}

export const NORMAL_CASES: readonly NormalCase[] = [
  { id: 'identity', m: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
  { id: 'rotation-xyz', m: mulMat3(rotY(37), mulMat3(rotX(-23), rotZ(51))) },
  { id: 'uniform-scale', m: scale3(3.5, 3.5, 3.5) },
  { id: 'non-uniform-scale', m: scale3(4, 0.5, 2) },
  { id: 'non-uniform-rot', m: mulMat3(rotY(40), scale3(5, 0.25, 1.5)) },
  { id: 'parent-scale-child-rot', m: mulMat3(scale3(4, 1, 1), rotZ(45)) },
  { id: 'explicit-shear', m: [1, 0, 0, 1.5, 1, 0, 0, 0.75, 1] },
  { id: 'mirrored-non-uniform', m: mulMat3(scale3(-3, 2, 0.5), rotX(30)) },
  { id: 'extreme-aspect', m: mulMat3(scale3(10, 0.1, 1), rotZ(20)) },
  { id: 'singular-collapsed', m: scale3(1, 0, 1), singular: true },
];

export const TEST_FRAMES: readonly { normal: Vec3; tangent: Vec3; bitangent: Vec3 }[] = (() => {
  const specs: readonly [Vec3, Vec3][] = [
    [
      [0, 1, 0],
      [1, 0, 0],
    ],
    [norm3([1, 1, 1]), norm3([1, -1, 0])],
    [norm3([0.3, -0.8, 0.5]), norm3([0.8, 0.3, 0])],
  ];
  return specs.map(([normal, tangent]) => ({
    normal,
    tangent,
    bitangent: norm3(cross3(normal, tangent)),
  }));
})();

export const totalFloats = NORMAL_CASES.length * TEST_FRAMES.length * 3;

export function inverseTransposeMat3(m: Mat3): Mat3 {
  const c0: Vec3 = [m[0], m[1], m[2]];
  const c1: Vec3 = [m[3], m[4], m[5]];
  const c2: Vec3 = [m[6], m[7], m[8]];
  const adj0 = cross3(c1, c2);
  const adj1 = cross3(c2, c0);
  const adj2 = cross3(c0, c1);
  const det = dot3(c0, adj0);
  if (Math.abs(det) <= 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const inv = 1 / det;
  return [
    adj0[0] * inv,
    adj0[1] * inv,
    adj0[2] * inv,
    adj1[0] * inv,
    adj1[1] * inv,
    adj1[2] * inv,
    adj2[0] * inv,
    adj2[1] * inv,
    adj2[2] * inv,
  ];
}

export function referenceNormal(m: Mat3, n: Vec3): Vec3 {
  return norm3(mulMat3Vec3(inverseTransposeMat3(m), n));
}

export function legacyScaleSqNormal(m: Mat3, n: Vec3): Vec3 {
  const sx = Math.max(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], 1e-6);
  const sy = Math.max(m[3] * m[3] + m[4] * m[4] + m[5] * m[5], 1e-6);
  const sz = Math.max(m[6] * m[6] + m[7] * m[7] + m[8] * m[8], 1e-6);
  return norm3(mulMat3Vec3(m, [n[0] / sx, n[1] / sy, n[2] / sz]));
}

export function rawModelNormal(m: Mat3, n: Vec3): Vec3 {
  return norm3(mulMat3Vec3(m, n));
}

// Pack 9-float column-major mat3 into WGSL std140 12-float mat3x3f layout (matching mesh-uniforms.ts).
export function packStd140Mat3(m: Mat3): Float32Array {
  const dst = new Float32Array(12);
  for (let i = 0; i < 9; i++) dst[i + Math.floor(i / 3)] = m[i] ?? 0;
  return dst;
}

export function mulStd140Mat3Vec3(packed: Float32Array, v: Vec3): Vec3 {
  return [
    at(packed, 0) * v[0] + at(packed, 4) * v[1] + at(packed, 8) * v[2],
    at(packed, 1) * v[0] + at(packed, 5) * v[1] + at(packed, 9) * v[2],
    at(packed, 2) * v[0] + at(packed, 6) * v[1] + at(packed, 10) * v[2],
  ];
}

export function gpuSamples() {
  const pairs = new Float32Array(totalFloats * 2);
  let cursor = 0;
  for (let c = 0; c < NORMAL_CASES.length; c++) {
    for (let f = 0; f < TEST_FRAMES.length; f++) {
      for (let ch = 0; ch < 3; ch++) {
        pairs[2 * cursor] = c;
        pairs[2 * cursor + 1] = f * 3 + ch;
        cursor++;
      }
    }
  }
  return { pairs };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  if (values.length !== totalFloats || (peer && peer.length !== totalFloats)) {
    throw Error(`Wrong G007 sample count: got ${values.length}, expected ${totalFloats}`);
  }
  let nonFinite = 0;
  let maxComponentError = 0;
  let maxOrthogonalityError = 0;
  let maxAngleErrorDeg = 0;
  let maxUnitLengthError = 0;
  let maxPeerDiff = 0;

  const rows: {
    id: string;
    normalIndex: number;
    actual: Vec3;
    expected: Vec3;
    angleErrorDeg: number;
    orthoError: number;
    unitError: number;
  }[] = [];

  for (const [cIdx, tc] of NORMAL_CASES.entries()) {
    for (const [fIdx, frame] of TEST_FRAMES.entries()) {
      const base = (cIdx * TEST_FRAMES.length + fIdx) * 3;
      const actual: Vec3 = [at(values, base), at(values, base + 1), at(values, base + 2)];
      const expected = referenceNormal(tc.m, frame.normal);
      if (peer) {
        for (let ch = 0; ch < 3; ch++) {
          maxPeerDiff = Math.max(maxPeerDiff, Math.abs(at(actual, ch) - at(peer, base + ch)));
        }
      }
      if (!actual.every(Number.isFinite)) {
        nonFinite++;
        continue;
      }
      const len = Math.hypot(actual[0], actual[1], actual[2]);
      const unitError = Math.abs(len - 1);
      maxUnitLengthError = Math.max(maxUnitLengthError, unitError);

      for (let ch = 0; ch < 3; ch++) {
        maxComponentError = Math.max(
          maxComponentError,
          Math.abs(at(actual, ch) - at(expected, ch)),
        );
      }
      const cosAng = Math.min(Math.max(dot3(actual, expected) / Math.max(len, 1e-12), -1), 1);
      const angleErrorDeg = (Math.acos(cosAng) * 180) / Math.PI;
      maxAngleErrorDeg = Math.max(maxAngleErrorDeg, angleErrorDeg);

      let orthoError = 0;
      if (!tc.singular) {
        const wt = norm3(mulMat3Vec3(tc.m, frame.tangent));
        const wb = norm3(mulMat3Vec3(tc.m, frame.bitangent));
        orthoError = Math.max(Math.abs(dot3(wt, actual)), Math.abs(dot3(wb, actual)));
        maxOrthogonalityError = Math.max(maxOrthogonalityError, orthoError);
      }

      rows.push({
        id: tc.id,
        normalIndex: fIdx,
        actual,
        expected,
        angleErrorDeg,
        orthoError,
        unitError,
      });
    }
  }

  const matchesStandard =
    nonFinite === 0 &&
    maxComponentError < limits.maxComponentError &&
    maxOrthogonalityError < limits.maxOrthogonalityError &&
    maxAngleErrorDeg < limits.maxAngleErrorDeg &&
    maxUnitLengthError < limits.maxUnitLengthError;

  return {
    count: values.length,
    nonFinite,
    matchesStandard,
    maxComponentError,
    maxOrthogonalityError,
    maxAngleErrorDeg,
    maxUnitLengthError,
    maxPeerDiff: peer ? maxPeerDiff : null,
    shearCase: rows.find((r) => r.id === 'parent-scale-child-rot' && r.normalIndex === 0) ?? null,
    rows,
  };
}
