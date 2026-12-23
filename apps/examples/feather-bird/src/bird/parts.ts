import { Color, Vector3 } from '@ure/math';
import type { Mesh } from '@ure/geometry';
import { Material, createShaderExtension } from '@ure/renderer-core';
import type { Rig } from './rig';
import { SIDES, sideSign } from './rig';
import { buildSkinMesh } from './plumage-fuzz';
import { colorHex } from '../mathx';
import { PartBuilder, eyeRimGeo, eyeSphere, lidShell, tube, type Geo } from './parts-geometry';
import { DEG, lerp, smoothstep } from './util';

// The hard and bare parts: skin under the feathers, bill, eyes, eyelids,
// nictitating membranes, legs and toes. Each is authored in its bone's local
// space and baked to bind space, weighted to that single bone.

export interface PartEntry {
  mesh: Mesh;
  material: Material;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface Parts {
  entries: PartEntry[];
  meshes: Mesh[];
  dispose(): void;
}

/** Lid travel, shared with the pose solver. Angles in radians around the eye's X axis. */
export const LID = {
  upperOpen: 62 * DEG,
  lowerOpen: -72 * DEG,
  nictOpen: 150 * DEG,
};

export function buildParts(rig: Rig): Parts {
  const sp = rig.species;
  const R = sp.eye.radius;
  const skinCol = colorHex(sp.skin);
  const up = new Vector3(0, 1, 0);

  // --- skin: loft + lids + orbital ring ----------------------------------------
  const skinB = new PartBuilder(rig);
  const lidCol = colorHex(0x24262b);
  const ringCol = colorHex(0x77777c);
  for (const side of SIDES) {
    skinB.add(eyeRimGeo(R, side), `eye.${side}`, ringCol);
    skinB.add(lidShell(R * 1.04, 12 * DEG, 112 * DEG, 78 * DEG), `lidUpper.${side}`, lidCol);
    skinB.add(lidShell(R * 1.036, -106 * DEG, 16 * DEG, 78 * DEG), `lidLower.${side}`, lidCol);
  }
  // --- legs, toes & claws (dedicated satin-keratin material matching macro refs) --
  const feetB = new PartBuilder(rig);
  const legCol = colorHex(sp.legs.color);
  const clawCol = colorHex(0x040405);
  const Rp = sp.legs.perchRadius;
  for (const side of SIDES) {
    const sg = sideSign(side);
    const len = rig.tarsusLength;
    feetB.add(
      tube(
        [0, 0.25, 0.5, 0.75, 1, 1.15].map((t) => new Vector3(0, 0, t * len)),
        (t) => [lerp(0.007, 0.01, t), lerp(0.007, 0.01, t)],
        up,
        8,
      ),
      `tarsus.${side}`,
      legCol,
    );
    // Slender anisodactyl toes wrapping tightly around the twig (3 nearly parallel forward + 1 rear hallux)
    const rt = 0.0058;
    const toe = (i: number, th0: number, th1: number, x0: number, x1: number) => {
      const pts: Vector3[] = [];
      const N = 18;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const th = lerp(th0, th1, t);
        // Sharp crescent claw begins at t = 0.66 and hooks cleanly inward to a needle tip.
        const clawS = smoothstep(0.66, 1, t);
        const hook = clawS * clawS * 0.017;
        const lift = (1 - smoothstep(0, 0.16, t)) * 0.007;
        const rr = Rp + rt * 0.85 - hook + lift;
        pts.push(new Vector3(lerp(x0, x1, t), -Rp + rr * Math.cos(th), rr * Math.sin(th)));
      }
      const segs = 8;
      const g = tube(
        pts,
        (t) => {
          if (t > 0.66) {
            const ct = (t - 0.66) / 0.34;
            const blade = lerp(0.88, 0.05, Math.pow(ct, 0.85));
            return [rt * blade * 0.68, rt * blade * 1.12];
          }
          const scute = 1 + 0.08 * Math.sin(t * 28);
          return [rt * scute, rt * scute * 0.92];
        },
        new Vector3(1, 0, 0),
        segs,
      );
      const baseToeCol = legCol.clone().scaleRGB(1 - (i % 2) * 0.1);
      const col3: number[] = [];
      const tmp = new Color();
      for (let k = 0; k <= N; k++) {
        const clawMix = smoothstep(0.66, 0.78, k / N);
        tmp.copy(baseToeCol).lerp(clawCol, clawMix);
        for (let j = 0; j <= segs; j++) col3.push(tmp.r, tmp.g, tmp.b);
      }
      g.col3 = col3;
      feetB.add(g, `toe.${side}.${i}`, baseToeCol);
    };
    const fwd = sp.legs.toe / (Rp + rt);
    toe(1, -0.08, fwd * 0.92, -0.003 * sg, -0.016 * sg);
    toe(2, -0.08, fwd * 1.08, 0, 0.001 * sg);
    toe(3, -0.08, fwd * 0.95, 0.003 * sg, 0.018 * sg);
    toe(4, 0.04, -fwd * 0.82, 0, -0.004 * sg);
  }
  const skinMat = new Material({
    id: 'bird.bare.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.9,
    metallic: 0,
    doubleSided: true,
    castShadow: true,
    receiveShadow: true,
  });
  const feetMat = new Material({
    id: 'bird.feet.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.44,
    metallic: 0,
    specularStrength: 0.85,
    doubleSided: true,
    castShadow: true,
    receiveShadow: true,
  });
  const loftMat = new Material({
    id: 'bird.skin.mat',
    shadingModel: 'pbr',
    baseColor: skinCol.clone().scaleRGB(0.5),
    roughness: 1,
    metallic: 0,
    doubleSided: true,
    castShadow: true,
    receiveShadow: true,
  });
  const loftMesh = buildSkinMesh(rig, 'bird.skin');
  const bare = skinB.build('bird.bare');
  const feet = feetB.build('bird.feet');

  // --- bill ------------------------------------------------------------------------
  const billB = new PartBuilder(rig);
  const B = sp.bill;
  const billCol = colorHex(B.color);
  const mouthCol = colorHex(0x260e10);
  const taperAt = (tt: number) =>
    lerp(1, 0.17, Math.pow(tt, 0.8)) * (tt > 0.95 ? lerp(1, 0.05, (tt - 0.95) / 0.05) : 1);
  const mandible = (yOff: number, ry: number, rx: number, lenK: number): Geo => {
    const pts: Vector3[] = [];
    const N = 26;
    for (let k = 0; k <= N; k++) {
      const z = lerp(-0.07, B.length * lenK, k / N);
      const tt = Math.max(z / B.length, 0);
      pts.push(new Vector3(0, yOff * B.radius * taperAt(tt) - B.droop * tt * tt, z));
    }
    return tube(
      pts,
      (t) => {
        const tt = Math.max((t * (B.length * lenK + 0.07) - 0.07) / B.length, 0);
        return [B.radius * rx * taperAt(tt), B.radius * ry * taperAt(tt)];
      },
      up,
      12,
    );
  };
  /** y of the cutting edge at z, in bill space */
  const seamY = (z: number) => {
    const tt = Math.max(z / B.length, 0);
    return -B.droop * tt * tt;
  };
  billB.add(mandible(0.4, 0.58, 1, 1), 'bill', billCol, null, (p) =>
    p.y < seamY(p.z) + 0.1 * B.radius * taperAt(Math.max(p.z / B.length, 0)) ? mouthCol : null,
  );
  billB.add(
    mandible(-0.36, 0.5, 0.9, 0.985),
    'bill',
    billCol,
    () => 'jaw',
    (p) =>
      p.y > seamY(p.z) - 0.1 * B.radius * taperAt(Math.max(p.z / B.length, 0)) ? mouthCol : null,
  );
  // gape web: one quad per side, top edge on the upper mandible, bottom edge on the lower
  for (const sx of [1, -1]) {
    const x0 = sx * B.radius * 0.8;
    const x1 = sx * B.radius * 0.72;
    const web: Geo = {
      pos: [
        x0,
        0.0002,
        -0.05,
        x1,
        0.0002,
        0.09,
        x0,
        -0.0002,
        -0.05,
        x1,
        0.0002,
        0.09,
        x1,
        -0.0002,
        0.09,
        x0,
        -0.0002,
        -0.05,
      ],
      nor: [sx, 0, 0, sx, 0, 0, sx, 0, 0, sx, 0, 0, sx, 0, 0, sx, 0, 0],
      idx: [0, 1, 2, 3, 4, 5],
    };
    billB.add(web, 'bill', colorHex(0x060203), (p) => (p.y > 0 ? 'bill' : 'jaw'));
  }
  // tongue: a pale, wet ribbon about as wide as the bill is at its tip, split at the end
  const tongueB = new PartBuilder(rig);
  {
    const tongueCol = colorHex(0xf3d3d2);
    const z0 = 0.04;
    const z1 = B.length * 0.8;
    const seg = (p: Vector3) =>
      p.z < B.length * 0.5 ? 'tongue.1' : p.z < B.length * 0.7 ? 'tongue.2' : 'tongue.3';
    const line = (xa: number, xb: number, za: number, zb: number) => {
      const pts: Vector3[] = [];
      for (let k = 0; k <= 14; k++) {
        const z = lerp(za, zb, k / 14);
        const tt = z / B.length;
        const sag = Math.max((tt - 0.55) / 0.25, 0);
        pts.push(
          new Vector3(
            lerp(xa, xb, k / 14),
            -0.0008 * (1 - tt * 0.7) - B.droop * tt * tt - 0.0028 * sag * sag,
            z,
          ),
        );
      }
      return pts;
    };
    tongueB.add(
      tube(
        line(0, 0, z0, z1 - 0.012),
        (t) => [lerp(0.0036, 0.0027, t), lerp(0.0024, 0.002, t)],
        up,
        8,
      ),
      'bill',
      tongueCol,
      seg,
    );
    // the two rounded lobes of the tip
    for (const sx of [1, -1]) {
      tongueB.add(
        tube(
          line(sx * 0.0011, sx * 0.0015, z1 - 0.02, z1),
          (t) => [0.0015 * Math.sqrt(1 - t * t * 0.92), 0.0014 * Math.sqrt(1 - t * t * 0.92)],
          up,
          6,
        ),
        'bill',
        tongueCol,
        seg,
      );
    }
  }
  const tongueMat = new Material({
    id: 'bird.tongue.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.22,
    metallic: 0,
    specularStrength: 1,
    emissiveColor: colorHex(0x4a3634).scaleRGB(0.12),
    doubleSided: true,
    castShadow: false,
    receiveShadow: false,
  });
  const tongue = tongueB.build('bird.tongue');
  const billMat = new Material({
    id: 'bird.bill.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.68,
    metallic: 0,
    doubleSided: true,
    castShadow: true,
    receiveShadow: true,
  });
  const bill = billB.build('bird.bill');

  // --- eyes ------------------------------------------------------------------------
  const eyeB = new PartBuilder(rig);
  const white = new Color(1, 1, 1, 1);
  for (const side of SIDES) {
    eyeB.add(eyeSphere(R), `eye.${side}`, white);
  }
  const eyeGlintExt = createShaderExtension({
    id: 'feather-bird.eye-glint',
    affectsShadow: false,
    glsl: {
      fragmentSurface: `
vec3 eyeR = reflect(-extViewDir, normalize(extNormal));
float eyeNdotV = max(dot(normalize(extNormal), extViewDir), 0.0);
float eyeFresnel = pow(1.0 - eyeNdotV, 3.5);
float eyeSkyMask = smoothstep(-0.08, 0.45, eyeR.y);
float eyeBreak = smoothstep(0.35, 0.92, sin(eyeR.x * 5.2 + eyeR.z * 3.1) * cos(eyeR.y * 6.4 - eyeR.x * 2.3) * 0.5 + 0.5);
vec3 eyeCanopy = mix(vec3(0.03, 0.06, 0.04), vec3(0.55, 0.72, 0.88), eyeBreak) * eyeSkyMask;
float eyeKey = pow(max(dot(eyeR, normalize(vec3(0.45, 0.72, 0.52))), 0.0), 96.0);
float eyeFill = pow(max(dot(eyeR, normalize(vec3(-0.55, 0.48, 0.68))), 0.0), 28.0);
extEmissive += eyeCanopy * (0.08 + 0.35 * eyeFresnel) + vec3(1.15, 1.08, 0.96) * eyeKey + vec3(0.45, 0.58, 0.72) * (eyeFill * 0.28);`,
    },
    wgsl: {
      fragmentSurface: `
let eyeN = normalize(extNormal);
let eyeR = reflect(-extViewDir, eyeN);
let eyeNdotV = max(dot(eyeN, extViewDir), 0.0);
let eyeFresnel = pow(1.0 - eyeNdotV, 3.5);
let eyeSkyMask = smoothstep(-0.08, 0.45, eyeR.y);
let eyeBreak = smoothstep(0.35, 0.92, sin(eyeR.x * 5.2 + eyeR.z * 3.1) * cos(eyeR.y * 6.4 - eyeR.x * 2.3) * 0.5 + 0.5);
let eyeCanopy = mix(vec3f(0.03, 0.06, 0.04), vec3f(0.55, 0.72, 0.88), eyeBreak) * eyeSkyMask;
let eyeKey = pow(max(dot(eyeR, normalize(vec3f(0.45, 0.72, 0.52))), 0.0), 96.0);
let eyeFill = pow(max(dot(eyeR, normalize(vec3f(-0.55, 0.48, 0.68))), 0.0), 28.0);
extEmissive += eyeCanopy * (0.08 + 0.35 * eyeFresnel) + vec3f(1.15, 1.08, 0.96) * eyeKey + vec3f(0.45, 0.58, 0.72) * (eyeFill * 0.28);`,
    },
  });
  const eyeMaterial = new Material({
    id: 'bird.eye.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.06,
    metallic: 0,
    specularStrength: 1,
    doubleSided: true,
    castShadow: false,
    receiveShadow: false,
    shaderExtension: eyeGlintExt,
  });
  const eyes = eyeB.build('bird.eyes');

  // --- nictitating membranes ---------------------------------------------------
  const nictB = new PartBuilder(rig);
  for (const side of SIDES) {
    nictB.add(
      lidShell(R * 1.045, -100 * DEG, 100 * DEG, 80 * DEG, true),
      `nict.${side}`,
      colorHex(0x8ea4c8),
    );
  }
  const nictMat = new Material({
    id: 'bird.nict.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 0.3 },
    roughness: 0.45,
    metallic: 0,
    doubleSided: true,
    alphaMode: 'blend',
    blendMode: 'alpha',
    depthWrite: false,
    castShadow: false,
    receiveShadow: false,
  });
  const nict = nictB.build('bird.nict');

  const entries: PartEntry[] = [
    { mesh: loftMesh, material: loftMat, castShadow: true, receiveShadow: true },
    { mesh: bare, material: skinMat, castShadow: true, receiveShadow: true },
    { mesh: feet, material: feetMat, castShadow: true, receiveShadow: true },
    { mesh: bill, material: billMat, castShadow: true, receiveShadow: true },
    { mesh: tongue, material: tongueMat, castShadow: false, receiveShadow: false },
    { mesh: eyes, material: eyeMaterial, castShadow: false, receiveShadow: false },
    { mesh: nict, material: nictMat, castShadow: false, receiveShadow: false },
  ];
  return {
    entries,
    meshes: entries.map((e) => e.mesh),
    dispose() {},
  };
}
