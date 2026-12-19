import {
  type GeoNode,
  addChild,
  box,
  circlePath,
  createNode,
  cyl,
  finStack,
  labelPlane,
  makeRotorNode,
  placeAudioJack,
  placeHdmi,
  placeRj45,
  placeSma,
  placeUsbA,
  placeUsbC,
  plateIn,
  radialBladeGeometry,
  rbox,
  rectPath,
  roundedRectPath,
  screwSet,
} from '../geo';
import type { MaterialPalette } from '../materials';

export const BP_Y = 159;
export const CE_X = 46.2;
export const GPU_X = 73.2;

export function buildBackplane(M: MaterialPalette): GeoNode {
  const g = createNode('backplane');
  const y = BP_Y;
  addChild(g, box(18, 82, y, y + 1.6, 6, 330, M.pcb));

  addChild(g, box(43.6, 50.4, y + 1.6, y + 9.6, 78, 282, M.socket));
  addChild(g, box(46.3, 47.7, y + 4.0, y + 9.8, 80, 280, M.usbBlack));
  addChild(g, box(45.2, 48.8, y + 1.6, y + 2.4, 79, 281, M.gold));

  addChild(g, box(69.6, 76.4, y - 8.4, y, 14, 103, M.socket));
  addChild(g, box(73.3, 74.7, y - 8.6, y - 2.0, 16, 101, M.usbBlack));
  addChild(g, box(69.6, 76.4, y - 8.4, y - 1.0, 103, 109, M.plasticGloss));

  addChild(g, box(54, 68, y + 1.6, y + 13, 244, 262, M.socket));
  addChild(g, box(52, 62, y + 1.6, y + 8, 300, 312, M.socket));
  addChild(g, box(70, 78, y + 1.6, y + 6, 186, 196, M.socket));
  addChild(g, box(70, 78, y + 1.6, y + 6, 206, 216, M.socket));
  addChild(g, box(74, 80, y - 5, y, 140, 152, M.socket));
  addChild(g, box(74, 80, y - 5, y, 158, 170, M.socket));

  const ic = (x0: number, x1: number, z0: number, z1: number, top = true, h = 1.4) =>
    addChild(g, box(x0, x1, top ? y + 1.6 : y - h, top ? y + 1.6 + h : y, z0, z1, M.ic));
  ic(58, 68, 96, 108);
  ic(22, 34, 118, 130);
  ic(24, 30, 250, 262);
  ic(56, 64, 180, 188);
  ic(30, 44, 150, 165, false, 1.6);
  ic(46, 58, 250, 262, false, 1.4);
  ic(24, 32, 40, 52, false, 1.4);
  for (let i = 0; i < 6; i++) {
    addChild(
      g,
      cyl(2.6, 6, M.aluDark, 60 + (i % 3) * 5.5, y + 4.6, 230 + Math.floor(i / 3) * 6, 'y', 14),
    );
  }
  addChild(
    g,
    screwSet(
      [
        [22, y + 2.2, 12],
        [78, y + 2.2, 12],
        [22, y + 2.2, 324],
        [78, y + 2.2, 324],
        [22, y + 2.2, 168],
        [78, y + 2.2, 168],
      ],
      M.steelBright,
      M.usbBlack,
      1.9,
      0.9,
      'y',
    ),
  );
  return g;
}

export function buildComputeElement(M: MaterialPalette): {
  ceBoard: GeoNode;
  ceCooler: GeoNode;
  ceFan: GeoNode;
} {
  const board = createNode('ceBoard');
  const cooler = createNode('ceCooler');
  const X = CE_X;

  addChild(board, box(X, X + 1.6, 168, 288, 10, 312, M.pcb));
  addChild(board, box(X + 0.15, X + 1.45, 162, 168.2, 80, 280, M.gold));

  addChild(board, box(X - 4, X, 208, 253, 178, 223, M.socket));
  addChild(board, box(X - 6.2, X - 4, 212, 249, 182, 219, M.steelBright));
  for (const [y0, y1, z0, z1] of [
    [204, 208, 174, 227],
    [253, 257, 174, 227],
    [208, 253, 174, 178],
    [208, 253, 223, 227],
  ] as const) {
    addChild(board, box(X - 3.2, X, y0, y1, z0, z1, M.steelBright));
  }
  addChild(board, labelPlane(30, 30, M.stickerCPU, [-1, 0, 0], [X - 6.28, 230.5, 200.5]));

  for (const z0 of [62, 76]) {
    addChild(board, box(X - 6, X, 200, 270, z0, z0 + 8, M.socket));
    addChild(board, box(X - 30, X - 1, 202, 268, z0 + 1.6, z0 + 4.6, M.pcbGreen));
    addChild(board, labelPlane(58, 24, M.stickerRAM, [0, 0, -1], [X - 16, 235, z0 + 1.52], true));
  }

  addChild(board, box(X - 3.2, X, 176, 182, 90, 112, M.socket));
  addChild(board, box(X - 4.8, X - 2.8, 178, 258, 91, 111, M.pcbGreen));
  addChild(board, labelPlane(74, 18, M.stickerSSD, [-1, 0, 0], [X - 4.88, 218, 101], true));

  for (const y0 of [181, 211]) {
    addChild(board, box(X + 1.6, X + 5, y0, y0 + 22, 118, 124, M.socket));
    addChild(board, box(X + 3.2, X + 5.2, y0 + 1, y0 + 21, 120, 200, M.pcbGreen));
    addChild(board, labelPlane(74, 18, M.stickerSSD, [1, 0, 0], [X + 5.28, y0 + 11, 160]));
  }

  addChild(board, box(X + 1.6, X + 4, 248, 272, 22, 52, M.pcbGreen));
  addChild(board, box(X + 4, X + 5.2, 250, 270, 24, 50, M.steelBright));

  addChild(board, rbox(X - 16, X, 172, 196, 56, 86, 1.2, M.aluDark, 2));
  for (let i = 0; i < 8; i++)
    addChild(board, box(X - 5.4, X, 262, 282, 150 + i * 10, 158 + i * 10, M.ic));
  for (let i = 0; i < 5; i++)
    addChild(board, cyl(2.4, 5.5, M.aluDark, X - 2.8, 258 + i * 0.1, 232 + i * 7, 'x', 12));

  addChild(board, box(1.8, 46.3, 170, 286, 1.2, 3, M.alu));
  const A = (x: number, y: number) =>
    addChild(board, placeUsbA(M.chrome, M.usbBlue, M.usbBlack, x, y, 1.15, '-z'));
  const C = (x: number, y: number) =>
    addChild(board, placeUsbC(M.chrome, M.gold, M.usbBlack, x, y, 1.15, '-z'));
  const R = (x: number, y: number) =>
    addChild(board, placeRj45(M.chrome, M.usbBlack, M.gold, x, y, 1.15, '-z'));
  const S = (x: number, y: number) =>
    addChild(board, placeSma(M.gold, M.usbBlack, x, y, 1.15, '-z'));
  S(8, 270);
  A(26, 270);
  A(39.5, 270);
  R(12, 248);
  A(27, 248);
  C(40, 248);
  R(12, 226);
  A(27, 226);
  C(40, 226);
  A(26, 204);
  A(39.5, 204);
  S(8, 186);
  addChild(board, placeHdmi(M.chrome, M.usbBlack, M.usbBlack, 27, 186, 1.15, '-z'));
  addChild(board, placeAudioJack(M.audioBlue, M.usbBlack, 8, 176, 1.15, '-z'));
  addChild(board, placeAudioJack(M.audioGreen, M.usbBlack, 19, 176, 1.15, '-z'));
  addChild(board, placeAudioJack(M.audioPink, M.usbBlack, 30, 176, 1.15, '-z'));

  addChild(board, rbox(6, 50, 168, 288, 3, 56, 2.5, M.plastic, 3));
  addChild(board, labelPlane(44, 44, M.markCover, [-1, 0, 0], [5.92, 252, 30]));

  /* ---- cooler ---- */
  addChild(
    cooler,
    finStack({
      x0: 8,
      x1: 44,
      y0: 174,
      y1: 270,
      z0: 246,
      z1: 310,
      normal: 'z',
      thick: 0.5,
      pitch: 2.0,
      mat: M.finDark,
    }),
  );
  addChild(cooler, box(7, 45, 270, 284, 244, 312, M.aluDark));
  addChild(
    cooler,
    plateIn(
      'yz',
      { outer: rectPath(244, 170, 312, 284), holes: [rectPath(250, 176, 306, 266)] },
      1.0,
      M.aluDark,
      7,
    ),
  );
  const BZ = 196;
  const BY = 232;
  addChild(
    cooler,
    plateIn(
      'yz',
      {
        outer: roundedRectPath(BZ - 48, BY - 48, BZ + 48, BY + 48, 8),
        holes: [circlePath(BZ, BY, 35, 48)],
      },
      28,
      M.aluDark,
      8,
    ),
  );
  addChild(cooler, box(9, 35, 268, 284, BZ, 246, M.aluDark));
  addChild(cooler, box(36, 40, 210, 254, 180, 224, M.copper));
  for (const y of [218, 228, 238, 248])
    addChild(cooler, cyl(2.0, 84, M.copper, 38, y, 266, 'z', 12));
  addChild(cooler, cyl(34.5, 2, M.plastic, 31, BY, BZ, 'x', 40));

  const blade = radialBladeGeometry({ rIn: 16, rOut: 34, z0: 12, z1: 30, curve: -0.9, thick: 0.9 });
  const { holder, spin } = makeRotorNode({
    hubR: 16,
    hubLen: 20,
    hubX: 20,
    blades: 28,
    bladeGeo: blade,
    mat: M.fanBlade,
    modelX: 0,
    modelY: BY,
    modelZ: BZ,
  });
  addChild(cooler, holder);
  addChild(
    cooler,
    screwSet(
      [
        [6.6, 173, 247],
        [6.6, 173, 309],
        [6.6, 277, 247],
        [6.6, 277, 309],
      ],
      M.steelBright,
      M.usbBlack,
      2.0,
      0.9,
      'x',
    ),
  );

  return { ceBoard: board, ceCooler: cooler, ceFan: spin };
}
