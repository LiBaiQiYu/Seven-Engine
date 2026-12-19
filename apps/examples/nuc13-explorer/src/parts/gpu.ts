import {
  type GeoNode,
  addChild,
  axialBladeGeometry,
  box,
  circlePath,
  createNode,
  cyl,
  finStack,
  labelPlane,
  makeRotorNode,
  placeDpPort,
  placeHdmi,
  plateIn,
  rbox,
  rectPath,
  ring,
  screwSet,
} from '../geo';
import type { MaterialPalette } from '../materials';
import { GPU_X } from './board';

export const GPU_FANS_Z = [60.5, 160.5, 260.5] as const;

export function buildGPU(M: MaterialPalette): {
  gpuBoard: GeoNode;
  gpuCooler: GeoNode;
  gpuFans: GeoNode[];
} {
  const board = createNode('gpuBoard');
  const cooler = createNode('gpuCooler');
  const X = GPU_X;
  const fans: GeoNode[] = [];

  const bsHoles = [];
  const portY = [40, 62, 84, 106];
  for (const y of portY) bsHoles.push(rectPath(21.5, y - 3.1, 38.5, y + 3.1));
  for (const x0 of [40.5, 58.5]) {
    for (let i = 0; i < 14; i++) {
      for (let j = 0; j < 2; j++) {
        const hx = x0 + j * 8;
        const hy = 36 + i * 8;
        bsHoles.push(rectPath(hx, hy, hx + 6, hy + 4));
      }
    }
  }
  addChild(
    board,
    plateIn('xy', { outer: rectPath(20.5, 28, 75, 153), holes: bsHoles }, 2.2, M.steelBright, 1.2),
  );
  addChild(board, box(20.5, 38, 153, 158, 1.2, 3.4, M.steelBright));
  portY.forEach((y, i) => {
    addChild(
      board,
      i < 3
        ? placeDpPort(M.chrome, M.usbBlack, M.usbBlack, 30, y, 1.15, '-z')
        : placeHdmi(M.chrome, M.usbBlack, M.usbBlack, 30, y, 1.15, '-z'),
    );
  });

  addChild(board, box(X, X + 1.6, 30, 151, 8, 316, M.pcb));
  addChild(board, box(X + 0.15, X + 1.45, 151, 158, 14, 103, M.gold));
  addChild(board, rbox(X + 1.8, X + 4, 30, 151, 6, 317, 1.0, M.aluDark, 2));
  addChild(
    board,
    screwSet(
      [
        [X + 4.2, 40, 20],
        [X + 4.2, 140, 20],
        [X + 4.2, 40, 300],
        [X + 4.2, 140, 300],
        [X + 4.2, 90, 160],
      ],
      M.steelBright,
      M.usbBlack,
      1.9,
      0.9,
      'x',
    ),
  );
  addChild(board, box(X - 1.2, X, 70, 110, 110, 150, M.pcbGreen));
  addChild(board, box(X - 3.2, X - 1.2, 76, 104, 116, 144, M.steelBright));
  for (let i = 0; i < 4; i++) {
    addChild(board, box(X - 1.4, X, 60, 72, 112 + i * 11, 122 + i * 11, M.ic));
    addChild(board, box(X - 1.4, X, 108, 120, 112 + i * 11, 122 + i * 11, M.ic));
  }
  for (let i = 0; i < 10; i++)
    addChild(board, box(X - 5, X, 38, 48, 60 + i * 16, 70 + i * 16, M.ic));
  for (const z0 of [92, 114, 136]) {
    addChild(board, box(69, 73, 30, 40, z0, z0 + 20, M.socket));
    addChild(board, box(69.6, 72.4, 29.85, 30.1, z0 + 1.6, z0 + 18.4, M.usbBlack));
  }

  /* ---- cooler ---- */
  addChild(
    cooler,
    plateIn(
      'yz',
      { outer: rectPath(4, 32, 317, 148), holes: GPU_FANS_Z.map((zc) => circlePath(zc, 90, 46)) },
      8,
      M.plastic,
      22,
      { bevel: 0.8 },
    ),
  );
  addChild(cooler, box(21.2, 22.2, 141, 148, 4, 317, M.aluDark));
  addChild(cooler, box(21.2, 22.2, 32, 39, 4, 317, M.aluDark));
  for (const z of [108, 208]) addChild(cooler, box(21.2, 22.2, 39, 141, z, z + 6, M.aluDark));
  addChild(cooler, labelPlane(62, 11.6, M.stickerGPU, [-1, 0, 0], [21.05, 46, 158]));

  const blade = axialBladeGeometry({
    rIn: 14,
    rOut: 43.5,
    chordIn: 14,
    chordOut: 24,
    pitchIn: 0.6,
    pitchOut: 0.3,
    sweep: 0.3,
    thick: 1.3,
  });
  for (const zc of GPU_FANS_Z) {
    addChild(cooler, ring(44.5, 47.5, 3, M.aluDark, 24, 90, zc, 'x', 40));
    const { holder, spin } = makeRotorNode({
      hubR: 14,
      hubLen: 6,
      hubX: 0,
      blades: 9,
      bladeGeo: blade,
      mat: M.fanBlade,
      modelX: 0,
      modelY: 90,
      modelZ: zc,
      spinZ: 26,
    });
    addChild(cooler, holder);
    addChild(cooler, cyl(11, 0.4, M.aluDark, 22.8, 90, zc, 'x', 28));
    fans.push(spin);
  }
  addChild(
    cooler,
    finStack({
      x0: 32,
      x1: 68,
      y0: 34,
      y1: 146,
      z0: 10,
      z1: 312,
      normal: 'z',
      thick: 0.4,
      pitch: 2.4,
      mat: M.finAlu,
    }),
  );
  addChild(cooler, box(68, 72, 60, 120, 60, 200, M.copper));
  for (const y of [70, 90, 110]) addChild(cooler, cyl(3, 280, M.copper, 65, y, 160, 'z', 12));

  return { gpuBoard: board, gpuCooler: cooler, gpuFans: fans };
}
