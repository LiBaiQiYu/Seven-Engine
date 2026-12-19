import { createBoxGeometry, transformMeshPrimitive } from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { Vec3Tuple } from '../data';
import {
  type GeoNode,
  addChild,
  axialBladeGeometry,
  box,
  circlePath,
  createNode,
  cyl,
  labelPlane,
  makeRotorNode,
  meshNode,
  meshSheet,
  plateIn,
  rbox,
  rectPath,
  roundedRectPath,
  screwSet,
  torus,
  tube,
} from '../geo';
import type { MaterialPalette } from '../materials';

export const PSU_BOX = [63.5, 127, 198, 298, 2.8, 127.8] as const;
export const FAN_TOP = { x0: 100, x1: 125, y0: 179, y1: 299, z0: 172, z1: 292 };
export const FAN_BOTTOM = { x0: 100, x1: 125, y0: 51, y1: 171, z0: 172, z1: 292 };
export const CAGE = { x0: 85, x1: 127, y0: 41, y1: 173, z0: 4, z1: 161 };

interface CableRoute {
  readonly id: string;
  readonly r: number;
  readonly links: readonly string[];
  readonly pts: readonly Vec3Tuple[];
}

export const CABLE_ROUTES: readonly CableRoute[] = [
  {
    id: 'psuBackplane',
    r: 4.0,
    links: ['psu'],
    pts: [
      [75, 277, 129.4],
      [75, 277, 142],
      [72, 215, 152],
      [66, 187, 200],
      [61, 179, 250],
      [61, 176.5, 253],
    ],
  },
  {
    id: 'psuGpu1',
    r: 2.4,
    links: ['psu', 'gpuBoard'],
    pts: [
      [75, 221, 129.4],
      [75, 221, 139],
      [86.5, 197, 163.5],
      [86.5, 21, 163.5],
      [80, 17, 158],
      [71, 17, 112],
      [71, 22, 102],
      [71, 27.5, 102],
    ],
  },
  {
    id: 'psuGpu2',
    r: 2.4,
    links: ['psu', 'gpuBoard'],
    pts: [
      [93, 221, 129.4],
      [93, 221, 141],
      [89.5, 197, 166],
      [89.5, 21, 166],
      [84, 17, 160],
      [76, 17, 134],
      [71, 22, 124],
      [71, 27.5, 124],
    ],
  },
  {
    id: 'psuGpu3',
    r: 2.4,
    links: ['psu', 'gpuBoard'],
    pts: [
      [111, 221, 129.4],
      [111, 221, 143],
      [92.5, 197, 168.5],
      [92.5, 21, 168.5],
      [88, 17, 163],
      [80, 17, 156],
      [71, 22, 146],
      [71, 27.5, 146],
    ],
  },
  {
    id: 'fanTop',
    r: 2.2,
    links: ['fanTop'],
    pts: [
      [95.5, 182, 176],
      [90, 181, 182],
      [82, 171, 189],
      [76, 168, 191],
    ],
  },
  {
    id: 'fanBottom',
    r: 2.2,
    links: ['fanBottom'],
    pts: [
      [95.5, 168, 178],
      [90, 168, 186],
      [87, 164, 200],
      [81, 168, 209],
      [76, 168, 211],
    ],
  },
  {
    id: 'frontIO',
    r: 2.5,
    links: ['frontIO'],
    pts: [
      [57, 304.8, 318],
      [57, 296, 318],
      [57, 230, 316],
      [57, 180, 310],
      [57, 170.5, 306],
    ],
  },
  {
    id: 'sataHdd',
    r: 2.2,
    links: ['driveCage'],
    pts: [
      [77, 154, 164],
      [78, 148, 164],
      [86, 142, 164],
      [105, 135, 163],
      [108, 120, 162],
    ],
  },
  {
    id: 'sataSsd',
    r: 2.2,
    links: ['driveCage'],
    pts: [
      [77, 154, 146],
      [78, 148, 146],
      [84, 140, 140],
      [90, 135, 120],
      [91.5, 110, 115],
    ],
  },
];

export function buildPSU(M: MaterialPalette): { psu: GeoNode; psuFan: GeoNode } {
  const g = createNode('psu');
  const [x0, x1, y0, y1, z0, z1] = PSU_BOX;
  const t = 1.2;
  addChild(g, box(x0, x0 + t, y0, y1, z0, z1, M.psu));
  addChild(g, box(x0, x1, y1 - t, y1, z0, z1, M.psu));
  addChild(g, box(x0, x1, y0, y0 + t, z0, z1, M.psu));
  addChild(g, box(x0, x1, y0, y1, z0, z0 + t, M.psu));
  addChild(g, box(x0, x1, y0, y1, z1 - t, z1, M.psu));

  const fy = 248;
  const fz = 65;
  const fr = 45;
  addChild(
    g,
    plateIn(
      'yz',
      { outer: rectPath(z0, y0, z1, y1), holes: [circlePath(fz, fy, fr, 48)] },
      t,
      M.psu,
      x1 - t,
    ),
  );
  addChild(g, box(x0 + t, 108, y0 + t, y1 - t, z0 + t, z1 - t, M.usbBlack));

  const blade = axialBladeGeometry({
    rIn: 15,
    rOut: 42,
    chordIn: 16,
    chordOut: 26,
    pitchIn: 0.6,
    pitchOut: 0.32,
    sweep: 0.3,
    thick: 1.2,
  });
  const { holder, spin } = makeRotorNode({
    hubR: 15,
    hubLen: 14,
    hubX: 0,
    blades: 9,
    bladeGeo: blade,
    mat: M.fanBlade,
    modelX: 116,
    modelY: fy,
    modelZ: fz,
  });
  addChild(g, holder);
  addChild(g, cyl(13, 3, M.plastic, 124.6, fy, fz, 'x', 24));

  for (const r of [8, 18, 28, 38, 44]) {
    addChild(g, torus(r, 0.55, M.steelBright, 126.4, fy, fz, 'x', 6, 48));
  }
  const spokePrim = createBoxGeometry({ width: 0.9, height: fr * 2, depth: 1.1 }).primitives[0];
  if (!spokePrim) throw new Error('Failed to build PSU spoke primitive');
  for (let i = 0; i < 4; i++) {
    const q = new Quaternion().fromEuler((i * Math.PI) / 4, 0, 0);
    const m = new Matrix4().compose(new Vector3(-126.5, fy, fz), q, new Vector3(1, 1, 1));
    addChild(g, meshNode(transformMeshPrimitive(spokePrim, m), M.steelBright, 'psuSpoke'));
  }

  addChild(
    g,
    meshSheet(
      34,
      96,
      M.meshSheetMaterial(34, 96, 0x2e3138, 3.2),
      x0 + 19,
      (y0 + y1) / 2,
      z0 - 0.06,
      0,
      Math.PI,
    ),
  );
  addChild(g, box(105, 125, 250, 272, z0 - 0.3, z0 + 0.5, M.plastic));
  addChild(g, box(107, 123, 252, 270, z0 - 0.45, z0 - 0.2, M.usbBlack));
  for (const [px, py] of [
    [110.5, 266],
    [119.5, 266],
    [115, 257],
  ] as const) {
    addChild(g, box(px - 1, px + 1, py - 2.2, py + 2.2, z0 - 0.5, z0 - 0.1, M.chrome));
  }
  addChild(g, box(108, 122, 222, 240, z0 - 0.4, z0 + 0.4, M.plasticGloss));
  addChild(g, box(110, 120, 228, 234, z0 - 0.9, z0 - 0.3, M.plastic));
  addChild(g, labelPlane(62, 46.5, M.stickerPSU, [-1, 0, 0], [x0 - 0.08, 248, 65]));

  for (const [ry0, ry1] of [
    [262, 292],
    [206, 236],
  ] as const) {
    for (const [cx0, cx1] of [
      [68, 82],
      [86, 100],
      [104, 118],
    ] as const) {
      addChild(g, box(cx0, cx1, ry0, ry1, z1 - 1, z1 + 1.6, M.socket));
      addChild(g, box(cx0 + 1.2, cx1 - 1.2, ry0 + 1.2, ry1 - 1.2, z1 + 1.5, z1 + 1.75, M.usbBlack));
    }
  }
  addChild(
    g,
    screwSet(
      [
        [x0 - 0.3, 206, 12],
        [x0 - 0.3, 290, 12],
        [x0 - 0.3, 206, 118],
        [x0 - 0.3, 290, 118],
      ],
      M.steelBright,
      M.usbBlack,
      1.9,
      0.8,
      'x',
    ),
  );
  return { psu: g, psuFan: spin };
}

export function buildCaseFan(
  M: MaterialPalette,
  F: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number },
): { fan: GeoNode; fanRotor: GeoNode } {
  const g = createNode('caseFan');
  const { x0, x1, y0, y1, z0, z1 } = F;
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  addChild(
    g,
    plateIn(
      'yz',
      { outer: roundedRectPath(z0, y0, z1, y1, 7), holes: [circlePath(cz, cy, 56.5, 48)] },
      x1 - x0,
      M.plastic,
      x0,
    ),
  );
  const barPrim = createBoxGeometry({ width: 4, height: 38, depth: 5 }).primitives[0];
  if (!barPrim) throw new Error('Failed to build fan strut primitive');
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const q = new Quaternion().fromEuler(a, 0, 0);
    const m = new Matrix4().compose(
      new Vector3(-(x1 - 2), cy + Math.cos(a) * 38, cz + Math.sin(a) * 38),
      q,
      new Vector3(1, 1, 1),
    );
    addChild(g, meshNode(transformMeshPrimitive(barPrim, m), M.plastic, 'fanStrut'));
  }
  addChild(g, cyl(20, 5, M.plastic, x1 - 2.5, cy, cz, 'x', 32));
  addChild(g, labelPlane(30, 30, M.stickerFan, [1, 0, 0], [x1 + 0.08, cy, cz]));
  const blade = axialBladeGeometry({
    rIn: 19,
    rOut: 55.5,
    chordIn: 24,
    chordOut: 36,
    pitchIn: 0.55,
    pitchOut: 0.28,
    sweep: 0.4,
    thick: 1.4,
  });
  const { holder, spin } = makeRotorNode({
    hubR: 20,
    hubLen: 18,
    hubX: 0,
    blades: 7,
    bladeGeo: blade,
    mat: M.fanBlade,
    modelX: x0 + 10,
    modelY: cy,
    modelZ: cz,
  });
  addChild(g, holder);
  addChild(
    g,
    screwSet(
      [
        [x1 + 0.3, y0 + 7.5, z0 + 7.5],
        [x1 + 0.3, y1 - 7.5, z0 + 7.5],
        [x1 + 0.3, y0 + 7.5, z1 - 7.5],
        [x1 + 0.3, y1 - 7.5, z1 - 7.5],
      ],
      M.steelBright,
      M.usbBlack,
      2.2,
      0.9,
      'x',
    ),
  );
  return { fan: g, fanRotor: spin };
}

export function buildDriveCage(M: MaterialPalette): GeoNode {
  const g = createNode('driveCage');
  const { x0, x1, y0, y1, z0, z1 } = CAGE;
  addChild(g, box(x0, x1, y1 - 1.5, y1, z0, z1, M.frame));
  addChild(g, box(x0, x1, y0, y0 + 1.5, z0, z1, M.frame));
  addChild(g, box(x0, x1, y0, y1, z0, z0 + 1.5, M.frame));
  const holes = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 2; j++) {
      const hz = z0 + 12 + j * 70;
      const hy = y0 + 18 + i * 20;
      holes.push(rectPath(hz, hy, hz + 58, hy + 10));
    }
  }
  addChild(g, plateIn('yz', { outer: rectPath(z0, y0, z1, y1), holes }, 1.2, M.frame, x1 - 1.2));
  addChild(g, rbox(99, 125.1, 55, 156.6, 12, 159, 1.2, M.plastic, 2));
  addChild(g, box(98.5, 99.2, 56, 155.6, 13, 158, M.steelBright));
  addChild(g, labelPlane(92, 61, M.stickerHDD, [-1, 0, 0], [98.42, 106, 85]));
  addChild(g, box(103, 121, 100, 135, 159, 160.6, M.socket));
  addChild(g, box(87, 88, 58, 132, 10, 114, M.frame));
  addChild(g, rbox(88, 95, 60, 129.85, 12, 112, 0.8, M.plasticGloss, 2));
  addChild(g, labelPlane(60, 20, M.stickerSSD2, [-1, 0, 0], [87.92, 95, 62]));
  addChild(g, box(89, 94, 104, 118, 112, 113.4, M.socket));
  addChild(
    g,
    screwSet(
      [
        [x0 + 2, y1 + 0.3, z0 + 10],
        [x0 + 2, y1 + 0.3, z1 - 10],
        [x1 - 2, y1 + 0.3, z0 + 10],
        [x1 - 2, y1 + 0.3, z1 - 10],
      ],
      M.steelBright,
      M.usbBlack,
      1.9,
      0.8,
      'y',
    ),
  );
  return g;
}

export function buildCables(M: MaterialPalette): GeoNode {
  const g = createNode('cables');
  for (const route of CABLE_ROUTES) {
    const n = tube(route.pts, route.r, M.cable, 8);
    if (n.mesh) n.mesh.route = { id: route.id, links: route.links };
    addChild(g, n);
  }
  return g;
}

export function buildAntennas(M: MaterialPalette): GeoNode {
  const g = createNode('antennas');
  for (const y of [270, 186]) {
    const a = createNode('antenna');
    a.position = [-8, y, -6];
    addChild(a, cyl(4.4, 7, M.gold, 0, 0, 3.5, 'z', 6));
    addChild(a, rbox(-4.5, 4.5, -4.5, 4.5, -8, 0, 1.2, M.plastic, 2));
    const rod = createNode('rod');
    rod.rotation = [0.42, 0, 0];
    addChild(rod, cyl(5.2, 10, M.plasticGloss, 0, 0, -12, 'z', 16));
    addChild(rod, cyl(4.6, 150, M.plastic, 0, 0, -87, 'z', 16));
    addChild(a, rod);
    addChild(g, a);
  }
  return g;
}
