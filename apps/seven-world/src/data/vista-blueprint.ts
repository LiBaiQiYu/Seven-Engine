/** Pure-data declarative vista & parallax depth blueprint (visual-only, zero sim coupling). */

export interface VistaSpireDef {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly baseY: number;
  readonly topY: number;
  readonly radiusBottom: number;
  readonly radiusTop: number;
  readonly sides: number;
  readonly yaw: number;
  readonly layer: 'mid' | 'far';
}

export interface VistaSpanDef {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly zStart: number;
  readonly zEnd: number;
  readonly width: number;
  readonly thickness: number;
}

export interface VistaMistLayerDef {
  readonly id: string;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeZ: number;
  readonly colorHex: number;
  readonly alpha: number;
}

export interface VistaSkyDef {
  readonly zenithHex: number;
  readonly horizonHex: number;
  readonly groundHex: number;
  readonly intensity: number;
}

export interface VistaBlueprint {
  readonly id: string;
  readonly cameraNear: number;
  readonly cameraFar: number;
  readonly sky: VistaSkyDef;
  readonly pierDepth: number;
  readonly spires: readonly VistaSpireDef[];
  readonly deepSpans: readonly VistaSpanDef[];
  readonly mistLayers: readonly VistaMistLayerDef[];
}

const MID_SPIRES: readonly VistaSpireDef[] = [
  // North chasm walls & basalt pillars (-Z)
  { id: 'mid_n_w4', x: -205, z: -86, baseY: -110, topY: 16, radiusBottom: 26, radiusTop: 10, sides: 6, yaw: 0.4, layer: 'mid' },
  { id: 'mid_n_w3', x: -162, z: -64, baseY: -110, topY: 22, radiusBottom: 22, radiusTop: 8, sides: 5, yaw: 1.1, layer: 'mid' },
  { id: 'mid_n_w2', x: -112, z: -76, baseY: -110, topY: 4, radiusBottom: 20, radiusTop: 7, sides: 6, yaw: 0.8, layer: 'mid' },
  { id: 'mid_n_w1', x: -64, z: -62, baseY: -110, topY: -10, radiusBottom: 17, radiusTop: 6, sides: 5, yaw: 2.1, layer: 'mid' },
  { id: 'mid_n_c1', x: -18, z: -88, baseY: -110, topY: 12, radiusBottom: 24, radiusTop: 9, sides: 6, yaw: 0.3, layer: 'mid' },
  { id: 'mid_n_c2', x: 26, z: -96, baseY: -110, topY: 18, radiusBottom: 26, radiusTop: 10, sides: 5, yaw: 1.7, layer: 'mid' },
  { id: 'mid_n_e1', x: 70, z: -64, baseY: -110, topY: -8, radiusBottom: 18, radiusTop: 6, sides: 6, yaw: 2.5, layer: 'mid' },
  { id: 'mid_n_e2', x: 118, z: -78, baseY: -110, topY: 6, radiusBottom: 21, radiusTop: 8, sides: 5, yaw: 0.6, layer: 'mid' },
  { id: 'mid_n_e3', x: 168, z: -68, baseY: -110, topY: 20, radiusBottom: 23, radiusTop: 9, sides: 6, yaw: 1.9, layer: 'mid' },
  { id: 'mid_n_e4', x: 212, z: -92, baseY: -110, topY: 14, radiusBottom: 25, radiusTop: 10, sides: 5, yaw: 0.9, layer: 'mid' },
  // Outer north ridge line
  { id: 'mid_n_r1', x: -138, z: -124, baseY: -110, topY: 24, radiusBottom: 32, radiusTop: 13, sides: 6, yaw: 0.2, layer: 'mid' },
  { id: 'mid_n_r2', x: -52, z: -128, baseY: -110, topY: 10, radiusBottom: 30, radiusTop: 12, sides: 5, yaw: 1.3, layer: 'mid' },
  { id: 'mid_n_r3', x: 54, z: -132, baseY: -110, topY: 15, radiusBottom: 34, radiusTop: 14, sides: 6, yaw: 2.2, layer: 'mid' },
  { id: 'mid_n_r4', x: 142, z: -122, baseY: -110, topY: 22, radiusBottom: 31, radiusTop: 12, sides: 5, yaw: 0.7, layer: 'mid' },

  // South chasm monoliths (+Z) kept lower so near camera never feels crowded
  { id: 'mid_s_w4', x: -208, z: 88, baseY: -110, topY: 12, radiusBottom: 25, radiusTop: 10, sides: 6, yaw: 1.4, layer: 'mid' },
  { id: 'mid_s_w3', x: -164, z: 68, baseY: -110, topY: 6, radiusBottom: 21, radiusTop: 8, sides: 5, yaw: 0.5, layer: 'mid' },
  { id: 'mid_s_w2', x: -116, z: 82, baseY: -110, topY: -12, radiusBottom: 19, radiusTop: 7, sides: 6, yaw: 2.0, layer: 'mid' },
  { id: 'mid_s_w1', x: -62, z: 66, baseY: -110, topY: -14, radiusBottom: 16, radiusTop: 6, sides: 5, yaw: 1.2, layer: 'mid' },
  { id: 'mid_s_c1', x: -14, z: 94, baseY: -110, topY: -6, radiusBottom: 23, radiusTop: 9, sides: 6, yaw: 0.9, layer: 'mid' },
  { id: 'mid_s_c2', x: 30, z: 90, baseY: -110, topY: -9, radiusBottom: 22, radiusTop: 8, sides: 5, yaw: 2.3, layer: 'mid' },
  { id: 'mid_s_e1', x: 74, z: 64, baseY: -110, topY: -13, radiusBottom: 17, radiusTop: 6, sides: 6, yaw: 0.4, layer: 'mid' },
  { id: 'mid_s_e2', x: 122, z: 84, baseY: -110, topY: -8, radiusBottom: 20, radiusTop: 8, sides: 5, yaw: 1.6, layer: 'mid' },
  { id: 'mid_s_e3', x: 166, z: 70, baseY: -110, topY: 10, radiusBottom: 22, radiusTop: 9, sides: 6, yaw: 2.7, layer: 'mid' },
  { id: 'mid_s_e4', x: 210, z: 90, baseY: -110, topY: 15, radiusBottom: 26, radiusTop: 10, sides: 5, yaw: 0.1, layer: 'mid' },
  // Outer south ridge line
  { id: 'mid_s_r1', x: -136, z: 128, baseY: -110, topY: 14, radiusBottom: 32, radiusTop: 13, sides: 6, yaw: 1.8, layer: 'mid' },
  { id: 'mid_s_r2', x: -46, z: 132, baseY: -110, topY: 4, radiusBottom: 29, radiusTop: 11, sides: 5, yaw: 0.6, layer: 'mid' },
  { id: 'mid_s_r3', x: 52, z: 126, baseY: -110, topY: 7, radiusBottom: 30, radiusTop: 12, sides: 6, yaw: 2.4, layer: 'mid' },
  { id: 'mid_s_r4', x: 144, z: 130, baseY: -110, topY: 16, radiusBottom: 33, radiusTop: 13, sides: 5, yaw: 1.0, layer: 'mid' },

  // End-cap sentinel spires framing beyond both fortresses (|x| >= 165)
  { id: 'mid_cap_w1', x: -178, z: -26, baseY: -110, topY: 18, radiusBottom: 20, radiusTop: 8, sides: 6, yaw: 0.5, layer: 'mid' },
  { id: 'mid_cap_w2', x: -196, z: 18, baseY: -110, topY: 11, radiusBottom: 24, radiusTop: 9, sides: 5, yaw: 1.9, layer: 'mid' },
  { id: 'mid_cap_e1', x: 180, z: -22, baseY: -110, topY: 20, radiusBottom: 21, radiusTop: 8, sides: 6, yaw: 1.2, layer: 'mid' },
  { id: 'mid_cap_e2', x: 198, z: 24, baseY: -110, topY: 12, radiusBottom: 25, radiusTop: 10, sides: 5, yaw: 2.6, layer: 'mid' },
];

const FAR_PEAKS: readonly VistaSpireDef[] = [
  // Grand horizon amphitheater surrounding the arena (220 - 520 m)
  { id: 'far_01', x: -340, z: -240, baseY: -160, topY: 92, radiusBottom: 96, radiusTop: 18, sides: 6, yaw: 0.3, layer: 'far' },
  { id: 'far_02', x: -200, z: -310, baseY: -160, topY: 112, radiusBottom: 110, radiusTop: 22, sides: 7, yaw: 1.1, layer: 'far' },
  { id: 'far_03', x: -45, z: -360, baseY: -160, topY: 78, radiusBottom: 120, radiusTop: 28, sides: 6, yaw: 2.0, layer: 'far' },
  { id: 'far_04', x: 135, z: -320, baseY: -160, topY: 108, radiusBottom: 115, radiusTop: 20, sides: 7, yaw: 0.7, layer: 'far' },
  { id: 'far_05', x: 310, z: -260, baseY: -160, topY: 88, radiusBottom: 100, radiusTop: 18, sides: 6, yaw: 1.8, layer: 'far' },
  { id: 'far_06', x: 430, z: -110, baseY: -160, topY: 98, radiusBottom: 108, radiusTop: 22, sides: 6, yaw: 0.5, layer: 'far' },
  { id: 'far_07', x: 450, z: 95, baseY: -160, topY: 68, radiusBottom: 102, radiusTop: 24, sides: 7, yaw: 2.4, layer: 'far' },
  { id: 'far_08', x: 330, z: 270, baseY: -160, topY: 56, radiusBottom: 96, radiusTop: 20, sides: 6, yaw: 1.3, layer: 'far' },
  { id: 'far_09', x: 155, z: 340, baseY: -160, topY: 44, radiusBottom: 112, radiusTop: 26, sides: 7, yaw: 0.2, layer: 'far' },
  { id: 'far_10', x: -30, z: 375, baseY: -160, topY: 36, radiusBottom: 118, radiusTop: 30, sides: 6, yaw: 1.9, layer: 'far' },
  { id: 'far_11', x: -215, z: 330, baseY: -160, topY: 52, radiusBottom: 108, radiusTop: 24, sides: 7, yaw: 2.7, layer: 'far' },
  { id: 'far_12', x: -355, z: 235, baseY: -160, topY: 74, radiusBottom: 98, radiusTop: 20, sides: 6, yaw: 0.9, layer: 'far' },
  { id: 'far_13', x: -445, z: 70, baseY: -160, topY: 84, radiusBottom: 105, radiusTop: 22, sides: 6, yaw: 1.5, layer: 'far' },
  { id: 'far_14', x: -435, z: -105, baseY: -160, topY: 104, radiusBottom: 114, radiusTop: 20, sides: 7, yaw: 2.2, layer: 'far' },
  // Distant titan spires for dramatic diagonal parallax in LoL -45° view
  { id: 'far_titan_ne', x: 295, z: -195, baseY: -160, topY: 115, radiusBottom: 56, radiusTop: 14, sides: 6, yaw: 0.6, layer: 'far' },
  { id: 'far_titan_nw', x: -290, z: -190, baseY: -160, topY: 110, radiusBottom: 52, radiusTop: 12, sides: 5, yaw: 1.4, layer: 'far' },
];

export const ARENA_V1_VISTA: VistaBlueprint = {
  id: 'arena-v1-abyss-vista',
  cameraNear: 0.8,
  cameraFar: 1600,
  sky: {
    zenithHex: 0x0b1628,
    horizonHex: 0x1e334d,
    groundHex: 0x070d17,
    intensity: 0.95,
  },
  pierDepth: 68,
  spires: [...MID_SPIRES, ...FAR_PEAKS],
  deepSpans: [
    { id: 'span_w2', x: -95, y: -34, zStart: -115, zEnd: 115, width: 3.4, thickness: 2.6 },
    { id: 'span_w1', x: -45, y: -42, zStart: -115, zEnd: 115, width: 2.8, thickness: 2.2 },
    { id: 'span_c', x: 0, y: -28, zStart: -115, zEnd: 115, width: 4.2, thickness: 3.0 },
    { id: 'span_e1', x: 45, y: -46, zStart: -115, zEnd: 115, width: 2.8, thickness: 2.2 },
    { id: 'span_e2', x: 95, y: -32, zStart: -115, zEnd: 115, width: 3.4, thickness: 2.6 },
  ],
  mistLayers: [
    { id: 'mist_deep', y: -78, sizeX: 1300, sizeZ: 1000, colorHex: 0x08101c, alpha: 0.84 },
    { id: 'mist_mid', y: -44, sizeX: 760, sizeZ: 560, colorHex: 0x0e1929, alpha: 0.52 },
    { id: 'mist_upper', y: -18, sizeX: 460, sizeZ: 320, colorHex: 0x162436, alpha: 0.34 },
  ],
};
