import {
  D,
  type GeoNode,
  H,
  type Shape2D,
  T,
  W,
  addChild,
  box,
  circlePath,
  clipPoly,
  createNode,
  cyl,
  labelPlane,
  meshSheet,
  plateIn,
  polyArea,
  rbox,
  rectPath,
  ring,
  roundedRectPath,
  screwSet,
  placeAudioJack,
  placeUsbA,
  placeUsbC,
} from '../geo';
import type { MaterialPalette } from '../materials';

const FRONT_Z = 333;
const PANEL_Z0 = 1.4;
const TOP_Z1 = 332.6;

const IO_COVER = { x0: 7.4, x1: 121.6, z0: 312.6, z1: 330.2 };
const IO_Z = 321.4;
const IO_PORTS = { power: 27.5, usbc: 45.5, usb1: 64, usb2: 82.5, audio: 99.5 };
const TOP_LATTICE = { x0: 6, x1: W - 6, z0: 33, z1: 310, pz: 56.6, px: 70, az: 18, ax: 22.3 };

function latticeShape(): Shape2D {
  const y0 = T;
  const y1 = H - T;
  const z0 = T;
  const z1 = FRONT_Z;
  const border = 16;
  const outer = rectPath(z0, y0, z1, y1);
  const holes: Shape2D['holes'] = [];
  const cz = (z0 + z1) / 2;
  const cy = (y0 + y1) / 2;
  const c = 70;
  const a = 29.5;
  for (let m = -6; m <= 6; m++) {
    for (let n = -6; n <= 6; n++) {
      if (((m + n) & 1) !== 0) continue;
      const uz = cz + (m * c) / 2;
      const vy = cy + (n * c) / 2;
      const diamond = [
        [uz - a, vy] as const,
        [uz, vy - a] as const,
        [uz + a, vy] as const,
        [uz, vy + a] as const,
      ];
      const clipped = clipPoly(diamond, z0 + border, y0 + border, z1 - border, y1 - border);
      if (clipped.length >= 3 && polyArea(clipped) > 40) holes.push(clipped);
    }
  }
  return { outer, holes };
}

function buildSidePanel(M: MaterialPalette, side: 'A' | 'B'): GeoNode {
  const g = createNode(`side${side}`);
  const x0 = side === 'A' ? 0 : W - T;
  addChild(g, plateIn('yz', latticeShape(), T, M.lattice, x0, { bevel: 0.25 }));
  const zLen = FRONT_Z - T;
  const yLen = H - 2 * T;
  addChild(
    g,
    meshSheet(
      zLen,
      yLen,
      M.meshSheetMaterial(zLen, yLen),
      side === 'A' ? T + 0.35 : W - T - 0.35,
      H / 2,
      T + zLen / 2,
      0,
      Math.PI / 2,
    ),
  );
  const sx = side === 'A' ? T + 0.6 : W - T - 0.6;
  addChild(
    g,
    screwSet(
      [
        [sx, 12, 12],
        [sx, H - 12, 12],
        [sx, 12, FRONT_Z - 12],
        [sx, H - 12, FRONT_Z - 12],
      ],
      M.steelBright,
      M.usbBlack,
      2.2,
      1.0,
      'x',
    ),
  );
  return g;
}

function topShape(): Shape2D {
  const L = TOP_LATTICE;
  const outer = rectPath(0, PANEL_Z0, W, TOP_Z1);
  const holes: Shape2D['holes'] = [];
  const cx = (L.x0 + L.x1) / 2;
  const cz = (L.z0 + L.z1) / 2;
  for (let m = -8; m <= 8; m++) {
    for (let n = -3; n <= 3; n++) {
      if (((m + n) & 1) !== 0) continue;
      const vx = cx + (n * L.px) / 2;
      const uz = cz + (m * L.pz) / 2;
      const diamond = [
        [vx - L.ax, uz] as const,
        [vx, uz - L.az] as const,
        [vx + L.ax, uz] as const,
        [vx, uz + L.az] as const,
      ];
      const clipped = clipPoly(diamond, L.x0, L.z0, L.x1, L.z1);
      if (clipped.length >= 3 && polyArea(clipped) > 40) holes.push(clipped);
    }
  }
  holes.push(
    roundedRectPath(
      IO_COVER.x0 - 0.3,
      IO_COVER.z0 - 0.3,
      IO_COVER.x1 + 0.3,
      IO_COVER.z1 + 0.3,
      2.6,
    ),
  );
  return { outer, holes };
}

function buildTopPanel(M: MaterialPalette): GeoNode {
  const g = createNode('top');
  const y0 = H - T;
  addChild(g, plateIn('xz', topShape(), T, M.lattice, y0, { bevel: 0.25 }));
  const L = TOP_LATTICE;
  const w = L.x1 - L.x0;
  const d = L.z1 - L.z0;
  addChild(
    g,
    meshSheet(
      w,
      d,
      M.meshSheetMaterial(w, d),
      (L.x0 + L.x1) / 2,
      y0 - 0.35,
      (L.z0 + L.z1) / 2,
      -Math.PI / 2,
      0,
    ),
  );
  addChild(g, cyl(4.2, 6, M.steelBright, W / 2, H - 9, -3, 'z', 20));
  addChild(g, cyl(5.2, 2.2, M.steelBright, W / 2, H - 9, -5.4, 'z', 12));
  return g;
}

function buildBottomPanel(M: MaterialPalette): GeoNode {
  const g = createNode('bottom');
  const s: Shape2D = {
    outer: rectPath(0, PANEL_Z0, W, TOP_Z1),
    holes: [rectPath(11, 11, W - 11, TOP_Z1 - 11)],
  };
  addChild(g, plateIn('xz', s, T, M.chassis, 0, { bevel: 0.2 }));
  const w = W - 20;
  const d = TOP_Z1 - 22;
  addChild(
    g,
    meshSheet(w, d, M.meshSheetMaterial(w, d), W / 2, T + 0.35, 11 + d / 2, -Math.PI / 2, 0),
  );
  for (const [fx, fz] of [
    [14, 14],
    [W - 28, 14],
    [14, TOP_Z1 - 28],
    [W - 28, TOP_Z1 - 28],
  ] as const) {
    addChild(g, rbox(fx, fx + 14, -2.2, 0, fz, fz + 14, 1.2, M.rubber, 2));
  }
  return g;
}

function rearShape(): Shape2D {
  const outer = rectPath(0, 0, W, H);
  const holes: Shape2D['holes'] = [
    roundedRectPath(1.8, 170, 46.3, 286, 2),
    roundedRectPath(63.5, 198, 127.2, 298, 2),
    rectPath(20.5, 31, 38, 151),
    rectPath(39, 31, 56.5, 151),
    rectPath(57.5, 31, 75, 151),
  ];
  for (let i = 0; i < 14; i++) {
    const y = 42 + i * 7.7;
    holes.push(rectPath(4, y, 9.6, y + 3.2));
    holes.push(rectPath(11.2, y, 16.8, y + 3.2));
  }
  holes.push(circlePath(W / 2, H - 9, 4.4));
  holes.push(circlePath(78, 161, 3.2));
  return { outer, holes };
}

function buildRearPanel(M: MaterialPalette): GeoNode {
  const g = createNode('rear');
  addChild(g, plateIn('xy', rearShape(), T, M.chassis, 0));
  addChild(g, box(1.2, W - 1.2, 158.4, 168, T, T + 1.6, M.frame));
  addChild(g, box(46.3, 63.5, 168, 298, T, T + 1.4, M.frame));
  addChild(g, labelPlane(46, 92, M.stickerIntel, [0, 0, -1], [102.5, 96, -0.06]));
  addChild(
    g,
    screwSet(
      [
        [8, 160, -0.3],
        [121, 160, -0.3],
        [55, 300, -0.3],
        [55, 178, -0.3],
        [8, 20, -0.3],
        [121, 20, -0.3],
      ],
      M.steelBright,
      M.usbBlack,
      2.0,
      0.9,
      'z',
    ),
  );
  return g;
}

function buildFrontPanel(M: MaterialPalette): GeoNode {
  const g = createNode('front');
  const outer = [
    [3, 0] as const,
    [W - 3, 0] as const,
    [W, 3] as const,
    [W, H - 3] as const,
    [W - 3, H] as const,
    [3, H] as const,
    [0, H - 3] as const,
    [0, 3] as const,
  ];
  addChild(
    g,
    plateIn('xy', { outer, holes: [] }, D - FRONT_Z, M.frontPanel, FRONT_Z, { bevel: 0.7 }),
  );
  addChild(g, labelPlane(19, 17, M.stickerCore, [0, 0, 1], [14, 306.5, D + 0.06]));
  return g;
}

function buildFrontIO(M: MaterialPalette): GeoNode {
  const g = createNode('frontIO');
  const yTop = H - T;
  const yf = H - 0.4;
  const cover: Shape2D = {
    outer: roundedRectPath(IO_COVER.x0, IO_COVER.z0, IO_COVER.x1, IO_COVER.z1, 2.3),
    holes: [
      circlePath(IO_PORTS.power, IO_Z, 5.35),
      roundedRectPath(IO_PORTS.usbc - 4.75, IO_Z - 1.85, IO_PORTS.usbc + 4.75, IO_Z + 1.85, 1.6),
      rectPath(IO_PORTS.usb1 - 6.95, IO_Z - 3.3, IO_PORTS.usb1 + 6.95, IO_Z + 3.3),
      rectPath(IO_PORTS.usb2 - 6.95, IO_Z - 3.3, IO_PORTS.usb2 + 6.95, IO_Z + 3.3),
      circlePath(IO_PORTS.audio, IO_Z, 3.55),
    ],
  };
  addChild(g, plateIn('xz', cover, T, M.chassis, yTop, { bevel: 0.2 }));
  addChild(g, placeAudioJack(M.chrome, M.usbBlack, IO_PORTS.audio, yf, IO_Z, '+y'));
  addChild(g, placeUsbA(M.chrome, M.usbBlack, M.usbBlack, IO_PORTS.usb1, yf, IO_Z, '+y'));
  addChild(g, placeUsbA(M.chrome, M.usbBlack, M.usbBlack, IO_PORTS.usb2, yf, IO_Z, '+y'));
  addChild(g, placeUsbC(M.chrome, M.gold, M.usbBlack, IO_PORTS.usbc, yf, IO_Z, '+y'));
  addChild(g, cyl(5.2, 2.4, M.plasticGloss, IO_PORTS.power, H - 1.6, IO_Z, 'y', 28));
  addChild(g, ring(4.1, 5.2, 0.3, M.ledWhite, IO_PORTS.power, H - 0.35, IO_Z, 'y', 28));
  addChild(
    g,
    box(
      IO_PORTS.power - 5.5,
      IO_PORTS.power + 5.5,
      306.4,
      315.2,
      IO_Z - 5.5,
      IO_Z + 5.5,
      M.plastic,
    ),
  );
  addChild(
    g,
    box(IO_PORTS.audio - 3, IO_PORTS.audio + 3, 306.4, 315.4, IO_Z - 3, IO_Z + 3, M.plastic),
  );
  addChild(
    g,
    box(IO_PORTS.usbc - 4.4, IO_PORTS.usbc + 4.4, 306.4, 309.6, IO_Z - 1.6, IO_Z + 1.6, M.plastic),
  );
  addChild(g, box(17, 112, 304.8, 306.4, 313, 328, M.pcbGreen));
  return g;
}

function buildFrame(M: MaterialPalette): GeoNode {
  const g = createNode('frame');
  const border = (y0: number, y1: number, io: boolean): GeoNode => {
    const outer = rectPath(T, T, W - T, FRONT_Z);
    const hole = io
      ? [
          [15, 15] as const,
          [W - 15, 15] as const,
          [W - 15, 314] as const,
          [112, 314] as const,
          [112, 331] as const,
          [17, 331] as const,
          [17, 314] as const,
          [15, 314] as const,
        ]
      : rectPath(15, 15, W - 15, FRONT_Z - 15);
    return plateIn('xz', { outer, holes: [hole] }, y1 - y0, M.frame, y0);
  };
  addChild(g, border(T, T + 2.4, false));
  addChild(g, border(H - T - 2.4, H - T, true));
  for (const [x, z] of [
    [T, FRONT_Z - 14],
    [W - T - 14, FRONT_Z - 14],
  ] as const) {
    addChild(g, box(x, x + 14, T + 2.4, H - T - 2.4, z, z + 14, M.frame));
  }
  addChild(
    g,
    plateIn(
      'xy',
      {
        outer: rectPath(T, T + 2.4, W - T, H - T - 2.4),
        holes: [rectPath(15, 15, W - 15, H - 15)],
      },
      2.2,
      M.frame,
      FRONT_Z - 3.4,
    ),
  );
  addChild(g, box(16, 18, 152.4, 159, T, FRONT_Z - 3.4, M.frame));
  addChild(g, box(82, 84, 152.4, 159, T, FRONT_Z - 3.4, M.frame));
  addChild(
    g,
    plateIn(
      'yz',
      {
        outer: rectPath(168, 45, 296, 305),
        holes: [circlePath(232, 239, 57), circlePath(232, 111, 57)],
      },
      1.4,
      M.frame,
      98.6,
    ),
  );
  addChild(g, box(63.5, W - T, 195.6, 197, T, 128, M.frame));
  addChild(g, box(63.5, 65, 197, 298, T, T + 1.6, M.frame));
  const screws: [number, number, number][] = [];
  for (const y of [40, 160, 280]) for (const z of [30, 170, 310]) screws.push([T + 0.4, y, z]);
  addChild(g, screwSet(screws, M.steelBright, M.usbBlack, 1.8, 0.8, 'x'));
  return g;
}

export function buildChassis(M: MaterialPalette): Record<string, GeoNode> {
  return {
    frame: buildFrame(M),
    sideA: buildSidePanel(M, 'A'),
    sideB: buildSidePanel(M, 'B'),
    top: buildTopPanel(M),
    bottom: buildBottomPanel(M),
    rear: buildRearPanel(M),
    front: buildFrontPanel(M),
    frontIO: buildFrontIO(M),
  };
}
