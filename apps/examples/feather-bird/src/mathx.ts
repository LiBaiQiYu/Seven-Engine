import { Color, Matrix4, Quaternion, Vector3, type QuatLike, type Vec3Like } from '@ure/math';

/** Small adapters bridging the reference Three.js math idioms onto `@ure/math`. */

export const v3 = (x = 0, y = 0, z = 0): Vector3 => new Vector3(x, y, z);

export function v3From(a: readonly number[]): Vector3 {
  return new Vector3(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0);
}

/** `out = q * v` (rotation only, no translation). Safe when out aliases v. */
export function applyQuat(v: Vec3Like, q: QuatLike, out: Vector3): Vector3 {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  const vx = v.x;
  const vy = v.y;
  const vz = v.z;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

export function applyQuatInPlace(v: Vector3, q: QuatLike): Vector3 {
  return applyQuat(v, q, v);
}

/** Rotate `v` about unit `axis` by `angle` radians into `out`. */
export function applyAxisAngle(v: Vec3Like, axis: Vec3Like, angle: number, out: Vector3): Vector3 {
  const half = angle * 0.5;
  const s = Math.sin(half);
  const q = TMP_Q.set(axis.x * s, axis.y * s, axis.z * s, Math.cos(half));
  return applyQuat(v, q, out);
}

export function applyAxisAngleInPlace(v: Vector3, axis: Vec3Like, angle: number): Vector3 {
  return applyAxisAngle(v, axis, angle, v);
}

export function applyMat4Point(v: Vec3Like, m: Matrix4, out: Vector3): Vector3 {
  return m.transformPoint(v, out);
}

export function applyMat4PointInPlace(v: Vector3, m: Matrix4): Vector3 {
  return m.transformPoint(v, v);
}

export function applyMat4Dir(v: Vec3Like, m: Matrix4, out: Vector3): Vector3 {
  return m.transformDirection(v, out);
}

/** Column-major rotation matrix for `q` written into `out`. */
export function mat4FromQuat(q: QuatLike, out: Matrix4): Matrix4 {
  const x = q.x;
  const y = q.y;
  const z = q.z;
  const w = q.w;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  const e = out.elements;
  e[0] = 1 - (yy + zz);
  e[1] = xy + wz;
  e[2] = xz - wy;
  e[3] = 0;
  e[4] = xy - wz;
  e[5] = 1 - (xx + zz);
  e[6] = yz + wx;
  e[7] = 0;
  e[8] = xz + wy;
  e[9] = yz - wx;
  e[10] = 1 - (xx + yy);
  e[11] = 0;
  e[12] = 0;
  e[13] = 0;
  e[14] = 0;
  e[15] = 1;
  return out;
}

/** Extract the rotation basis columns (X, Y, Z) of quaternion `q`. */
export function basisFromQuat(q: QuatLike, x: Vector3, y: Vector3, z: Vector3): void {
  mat4FromQuat(q, TMP_M);
  const e = TMP_M.elements;
  x.set(e[0] ?? 1, e[1] ?? 0, e[2] ?? 0);
  y.set(e[4] ?? 0, e[5] ?? 1, e[6] ?? 0);
  z.set(e[8] ?? 0, e[9] ?? 0, e[10] ?? 1);
}

/** Write a rotation matrix whose columns are `(x, y, z)` into `out`. */
export function mat4MakeBasis(x: Vec3Like, y: Vec3Like, z: Vec3Like, out: Matrix4): Matrix4 {
  const e = out.elements;
  e[0] = x.x;
  e[1] = x.y;
  e[2] = x.z;
  e[3] = 0;
  e[4] = y.x;
  e[5] = y.y;
  e[6] = y.z;
  e[7] = 0;
  e[8] = z.x;
  e[9] = z.y;
  e[10] = z.z;
  e[11] = 0;
  e[12] = 0;
  e[13] = 0;
  e[14] = 0;
  e[15] = 1;
  return out;
}

const TMP_Q = new Quaternion();
const TMP_M = new Matrix4();
const TMP_X = new Vector3();
const TMP_Y = new Vector3();
const TMP_Z = new Vector3();

/** Quaternion whose +Z is `dir` and whose +Y leans toward `up`. */
export function basisQuat(dir: Vec3Like, up: Vec3Like, out = new Quaternion()): Quaternion {
  TMP_Z.copy(dir).normalize();
  TMP_X.crossVectors(up, TMP_Z).normalize();
  TMP_Y.crossVectors(TMP_Z, TMP_X);
  mat4MakeBasis(TMP_X, TMP_Y, TMP_Z, TMP_M);
  return out.fromRotationMatrix(TMP_M);
}

/** Rotation taking direction `a` to direction `b`. */
export function quatFromUnitVectors(a: Vec3Like, b: Vec3Like, out = new Quaternion()): Quaternion {
  return out.fromUnitVectors(a, b);
}

export function angleBetween(a: Vec3Like, b: Vec3Like): number {
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const c = Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb)));
  return Math.acos(c);
}

/** sRGB hex -> linear working-space `Color` (matching Three.js `new Color(hex)`). */
export function colorHex(hex: number): Color {
  return new Color().fromHex(hex).convertSRGBToLinear();
}

export function colorRGB(r: number, g: number, b: number): Color {
  return new Color(r, g, b, 1);
}

export function copyColor(c: ColorLike): Color {
  return new Color(c.r, c.g, c.b, c.a ?? 1);
}

type ColorLike = { r: number; g: number; b: number; a?: number };
