/**
 * Decoupled Rest-State Morphology Profile Schema & Enigma Living Singularity V9 Profile.
 *
 * Designed directly from all 4 panels of the canonical Living Singularity concept sheet:
 * - Upper chest black hole cradled by slender obsidian collar + curling flame crown crest
 * - Two asymmetric 3D breaking-wave arms with hollow armpit space & branching claw forks
 * - Sharply pinched helical waist pouring down into a ground-contact waterfall trunk
 * - Asymmetric ground waves including the iconic right rolling C-hook barrel wave curling inward
 */

export type MorphologyZoneKind =
  'core-body' | 'upper-crest' | 'wave-arm' | 'waist-waterfall' | 'ground-wave';

export interface MorphologySegmentSpec {
  readonly zone: MorphologyZoneKind;
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly rA: number;
  readonly rB: number;
  readonly fx: number;
  readonly fy: number;
  readonly fz: number;
  readonly breathAmp: number;
  readonly breathFreq: number;
  readonly phase: number;
  /** When true, `ay`/`by` are measured upward from `groundY` rather than relative to `coreY`. */
  readonly groundAnchored?: boolean;
}

export interface MorphologyRibbonSpec {
  readonly zone: MorphologyZoneKind;
  readonly p0x: number;
  readonly p0y: number;
  readonly p0z: number;
  readonly p1x: number;
  readonly p1y: number;
  readonly p1z: number;
  readonly p2x: number;
  readonly p2y: number;
  readonly p2z: number;
  readonly p3x: number;
  readonly p3y: number;
  readonly p3z: number;
  readonly baseRadius: number;
  readonly tipRadius: number;
  /** `0..1`: broad ribbon cross-section on wave sheets, sleeker blade on spray wisps/claws. */
  readonly ribbonFlattening: number;
  readonly sheetWidthScale: number;
  readonly sheetThinScale: number;
  readonly crestBias: number;
  readonly curlDirX: number;
  readonly curlDirY: number;
  readonly curlDirZ: number;
  readonly chordSegLen: number;
  readonly swayAmp: number;
  readonly swayFreq: number;
  readonly phase: number;
  /** Optional parent chain index (`< own index`) for hierarchical branching claw forks. */
  readonly parentRibbonIdx?: number;
  /** Parent node index along parent chain where the branching fork anchors. */
  readonly parentNodeIdx?: number;
  /** When true, `p0y..p3y` are measured upward from `groundY` so waves hug the floor. */
  readonly groundHug?: boolean;
}

export interface MorphologyProfile {
  readonly id: string;
  readonly smoothMinBeta: number;
  readonly targetAspectRange: readonly [number, number];
  readonly coreWidthRatioRange: readonly [number, number];
  readonly tierOffsetsY: readonly number[];
  readonly tierBuoyancyGain: number;
  readonly tierBuoyancyCap: number;
  readonly sdfRestoreAccel: number;
  readonly sdfDampOutward: number;
  readonly interiorFlowGain: number;
  readonly gravityRadialRelief: number;
  readonly gravityVerticalRelief: number;
  readonly gravityReliefRadius: number;
  readonly gravitySwirlRestScale: number;
  readonly episodeJitterScale: number;
  readonly segments: readonly MorphologySegmentSpec[];
  readonly ribbons: readonly MorphologyRibbonSpec[];
}

/**
 * Enigma Living Singularity V9:
 * - Total height `groundY + 0.05` -> `coreY + 1.32` (~3.40 m), arm span ~2.30 m -> `H/W ≈ 1.48 : 1`
 * - Slender central collar cradling outside `0.36 m` cavity (`Core ≈ 36–43%` of span)
 * - Sharply pinched helical waist pouring all the way to ground into asymmetric breaking waves
 * - 8 hierarchical wave chains (root chains 0..5 + branching claw forks 6 & 7)
 */
export const ENIGMA_LIVING_SINGULARITY_PROFILE: MorphologyProfile = {
  id: 'enigma-living-singularity-v9',
  smoothMinBeta: 10.0,
  targetAspectRange: [1.35, 1.85],
  coreWidthRatioRange: [0.32, 0.46],
  tierOffsetsY: [0.36, 0.14, -0.1, -0.3, -1.16, -1.58, -1.98],
  tierBuoyancyGain: 5.1,
  tierBuoyancyCap: 5.9,
  sdfRestoreAccel: 22.0,
  sdfDampOutward: 2.2,
  interiorFlowGain: 2.5,
  gravityRadialRelief: 0.84,
  gravityVerticalRelief: 0.92,
  gravityReliefRadius: 3.25,
  gravitySwirlRestScale: 0.56,
  episodeJitterScale: 0.14,
  segments: [
    // Zone 1: Solid continuous central black hole collar (4 segments cradling outside 0.36 m cavity)
    {
      zone: 'core-body',
      ax: -0.44,
      ay: 0.1,
      az: 0.04,
      bx: -0.1,
      by: 0.38,
      bz: -0.04,
      rA: 0.24,
      rB: 0.21,
      fx: 0.46,
      fy: 0.64,
      fz: -0.26,
      breathAmp: 0.03,
      breathFreq: 0.48,
      phase: 0.0,
    },
    {
      zone: 'core-body',
      ax: 0.1,
      ay: 0.38,
      az: 0.04,
      bx: 0.44,
      by: 0.06,
      bz: -0.04,
      rA: 0.21,
      rB: 0.24,
      fx: 0.5,
      fy: -0.56,
      fz: -0.25,
      breathAmp: 0.03,
      breathFreq: 0.53,
      phase: 0.8,
    },
    {
      zone: 'core-body',
      ax: -0.42,
      ay: -0.04,
      az: 0.04,
      bx: -0.08,
      by: -0.32,
      bz: -0.04,
      rA: 0.23,
      rB: 0.22,
      fx: 0.42,
      fy: -0.62,
      fz: -0.22,
      breathAmp: 0.035,
      breathFreq: 0.45,
      phase: 1.6,
    },
    {
      zone: 'core-body',
      ax: 0.41,
      ay: -0.06,
      az: -0.04,
      bx: 0.08,
      by: -0.32,
      bz: 0.04,
      rA: 0.23,
      rB: 0.22,
      fx: -0.44,
      fy: -0.58,
      fz: 0.26,
      breathAmp: 0.035,
      breathFreq: 0.57,
      phase: 2.3,
    },

    // Zone 2: Sleek flame-like curling crown crest hooking left (~0.96 m above core, top-right inset)
    {
      zone: 'upper-crest',
      ax: 0.05,
      ay: 0.28,
      az: -0.04,
      bx: 0.14,
      by: 0.68,
      bz: -0.08,
      rA: 0.135,
      rB: 0.09,
      fx: 0.2,
      fy: 0.88,
      fz: -0.16,
      breathAmp: 0.045,
      breathFreq: 0.62,
      phase: 3.1,
    },
    {
      zone: 'upper-crest',
      ax: 0.14,
      ay: 0.68,
      az: -0.08,
      bx: -0.28,
      by: 0.96,
      bz: 0.02,
      rA: 0.09,
      rB: 0.05,
      fx: -0.78,
      fy: 0.42,
      fz: 0.2,
      breathAmp: 0.06,
      breathFreq: 0.76,
      phase: 3.9,
    },

    // Zone 3: Continuous shoulder root arches bridging solidly into wave arms
    {
      zone: 'wave-arm',
      ax: -0.38,
      ay: 0.16,
      az: 0.04,
      bx: -0.78,
      by: -0.04,
      bz: 0.1,
      rA: 0.2,
      rB: 0.15,
      fx: -0.78,
      fy: -0.34,
      fz: 0.26,
      breathAmp: 0.04,
      breathFreq: 0.64,
      phase: 0.9,
    },
    {
      zone: 'wave-arm',
      ax: 0.36,
      ay: 0.0,
      az: -0.05,
      bx: 0.72,
      by: -0.22,
      bz: -0.1,
      rA: 0.19,
      rB: 0.14,
      fx: 0.76,
      fy: -0.38,
      fz: -0.22,
      breathAmp: 0.04,
      breathFreq: 0.68,
      phase: 2.1,
    },

    // Zone 4: Sharply pinched helical waist pouring into an unbroken waterfall trunk reaching groundY
    {
      zone: 'waist-waterfall',
      ax: 0.01,
      ay: -0.26,
      az: 0.01,
      bx: -0.04,
      by: -0.68,
      bz: 0.03,
      rA: 0.155,
      rB: 0.125,
      fx: -0.32,
      fy: -0.84,
      fz: 0.24,
      breathAmp: 0.025,
      breathFreq: 0.44,
      phase: 3.2,
    },
    {
      zone: 'waist-waterfall',
      ax: -0.04,
      ay: -0.68,
      az: 0.03,
      bx: 0.08,
      by: -1.12,
      bz: -0.04,
      rA: 0.125,
      rB: 0.19,
      fx: 0.4,
      fy: -0.86,
      fz: -0.24,
      breathAmp: 0.035,
      breathFreq: 0.5,
      phase: 4.0,
    },
    {
      zone: 'waist-waterfall',
      ax: 0.08,
      ay: -1.12,
      az: -0.04,
      bx: -0.04,
      by: -1.62,
      bz: 0.04,
      rA: 0.19,
      rB: 0.24,
      fx: -0.34,
      fy: -0.88,
      fz: 0.22,
      breathAmp: 0.04,
      breathFreq: 0.55,
      phase: 4.8,
    },
    {
      zone: 'waist-waterfall',
      ax: -0.02,
      ay: 0.65,
      az: 0.03,
      bx: 0.04,
      by: 0.08,
      bz: 0.02,
      rA: 0.24,
      rB: 0.29,
      fx: 0.24,
      fy: -0.86,
      fz: -0.18,
      breathAmp: 0.04,
      breathFreq: 0.49,
      phase: 5.3,
      groundAnchored: true,
    },

    // Zone 5: Thick-rooted ground surge waves + iconic right barrel C-hook curl (bottom-right inset)
    {
      zone: 'ground-wave',
      ax: -0.06,
      ay: 0.14,
      az: 0.05,
      bx: -0.74,
      by: 0.14,
      bz: 0.12,
      rA: 0.22,
      rB: 0.145,
      fx: -0.86,
      fy: 0.18,
      fz: 0.22,
      breathAmp: 0.04,
      breathFreq: 0.63,
      phase: 1.4,
      groundAnchored: true,
    },
    {
      zone: 'ground-wave',
      ax: -0.74,
      ay: 0.14,
      az: 0.12,
      bx: -0.96,
      by: 0.4,
      bz: -0.02,
      rA: 0.145,
      rB: 0.11,
      fx: -0.36,
      fy: 0.78,
      fz: -0.32,
      breathAmp: 0.05,
      breathFreq: 0.77,
      phase: 2.5,
      groundAnchored: true,
    },
    {
      zone: 'ground-wave',
      ax: 0.08,
      ay: 0.14,
      az: 0.03,
      bx: 0.76,
      by: 0.14,
      bz: 0.12,
      rA: 0.23,
      rB: 0.15,
      fx: 0.88,
      fy: 0.22,
      fz: 0.2,
      breathAmp: 0.04,
      breathFreq: 0.59,
      phase: 3.4,
      groundAnchored: true,
    },
    {
      zone: 'ground-wave',
      ax: 0.76,
      ay: 0.14,
      az: 0.12,
      bx: 0.82,
      by: 0.62,
      bz: 0.2,
      rA: 0.15,
      rB: 0.115,
      fx: -0.52,
      fy: 0.76,
      fz: 0.18,
      breathAmp: 0.055,
      breathFreq: 0.72,
      phase: 4.3,
      groundAnchored: true,
    },
  ],
  ribbons: [
    // 0: Left broad breaking-wave arm (high shoulder arch curving down & hooking inward)
    {
      zone: 'wave-arm',
      p0x: -0.38,
      p0y: 0.18,
      p0z: 0.04,
      p1x: -1.04,
      p1y: 0.12,
      p1z: 0.12,
      p2x: -1.18,
      p2y: -0.44,
      p2z: 0.22,
      p3x: -0.78,
      p3y: -0.78,
      p3z: 0.16,
      baseRadius: 0.25,
      tipRadius: 0.115,
      ribbonFlattening: 0.72,
      sheetWidthScale: 1.48,
      sheetThinScale: 0.74,
      crestBias: 0.75,
      curlDirX: 0.0,
      curlDirY: 0.18,
      curlDirZ: 0.98,
      chordSegLen: 0.145,
      swayAmp: 0.075,
      swayFreq: 0.68,
      phase: 0.0,
    },
    // 1: Right sleek rolling-wave arm (lower asymmetric origin, arched blade sweeping out-down; middle-right inset)
    {
      zone: 'wave-arm',
      p0x: 0.36,
      p0y: 0.02,
      p0z: -0.06,
      p1x: 0.96,
      p1y: -0.14,
      p1z: -0.14,
      p2x: 1.16,
      p2y: -0.58,
      p2z: 0.06,
      p3x: 0.88,
      p3y: -1.06,
      p3z: 0.18,
      baseRadius: 0.24,
      tipRadius: 0.11,
      ribbonFlattening: 0.74,
      sheetWidthScale: 1.52,
      sheetThinScale: 0.72,
      crestBias: 0.78,
      curlDirX: 0.0,
      curlDirY: -0.15,
      curlDirZ: 0.98,
      chordSegLen: 0.152,
      swayAmp: 0.08,
      swayFreq: 0.78,
      phase: 1.15,
    },
    // 2: Right breaking barrel wave C-hook hugging groundY & curling upward and back inward (bottom-right inset)
    {
      zone: 'ground-wave',
      p0x: 0.1,
      p0y: 0.24,
      p0z: 0.04,
      p1x: 0.84,
      p1y: 0.12,
      p1z: 0.14,
      p2x: 1.12,
      p2y: 0.66,
      p2z: 0.24,
      p3x: 0.54,
      p3y: 0.74,
      p3z: 0.14,
      baseRadius: 0.27,
      tipRadius: 0.115,
      ribbonFlattening: 0.76,
      sheetWidthScale: 1.55,
      sheetThinScale: 0.76,
      crestBias: 0.82,
      curlDirX: 0.0,
      curlDirY: 0.2,
      curlDirZ: 0.98,
      chordSegLen: 0.165,
      swayAmp: 0.065,
      swayFreq: 0.62,
      phase: 2.2,
      groundHug: true,
    },
    // 3: Left ground sweeping surge wave hugging groundY with curled splash crest
    {
      zone: 'ground-wave',
      p0x: -0.1,
      p0y: 0.24,
      p0z: 0.06,
      p1x: -0.68,
      p1y: 0.12,
      p1z: 0.18,
      p2x: -1.04,
      p2y: 0.24,
      p2z: 0.08,
      p3x: -0.9,
      p3y: 0.52,
      p3z: -0.06,
      baseRadius: 0.26,
      tipRadius: 0.11,
      ribbonFlattening: 0.75,
      sheetWidthScale: 1.5,
      sheetThinScale: 0.76,
      crestBias: 0.78,
      curlDirX: 0.0,
      curlDirY: 0.28,
      curlDirZ: 0.96,
      chordSegLen: 0.142,
      swayAmp: 0.06,
      swayFreq: 0.7,
      phase: 3.3,
      groundHug: true,
    },
    // 4: Sleek flame-like curling crown wave crest over black hole (top-right inset)
    {
      zone: 'upper-crest',
      p0x: 0.06,
      p0y: 0.3,
      p0z: -0.04,
      p1x: 0.18,
      p1y: 0.62,
      p1z: -0.08,
      p2x: -0.02,
      p2y: 0.9,
      p2z: -0.04,
      p3x: -0.34,
      p3y: 0.96,
      p3z: 0.02,
      baseRadius: 0.165,
      tipRadius: 0.072,
      ribbonFlattening: 0.7,
      sheetWidthScale: 1.25,
      sheetThinScale: 0.68,
      crestBias: 0.9,
      curlDirX: 0.12,
      curlDirY: 0.08,
      curlDirZ: 0.99,
      chordSegLen: 0.095,
      swayAmp: 0.055,
      swayFreq: 0.66,
      phase: 4.1,
    },
    // 5: Delicate upper-left windswept liquid spray filament
    {
      zone: 'upper-crest',
      p0x: -0.28,
      p0y: 0.32,
      p0z: -0.04,
      p1x: -0.72,
      p1y: 0.56,
      p1z: -0.14,
      p2x: -1.1,
      p2y: 0.58,
      p2z: -0.08,
      p3x: -1.16,
      p3y: 0.34,
      p3z: 0.06,
      baseRadius: 0.16,
      tipRadius: 0.088,
      ribbonFlattening: 0.58,
      sheetWidthScale: 1.25,
      sheetThinScale: 0.76,
      crestBias: 0.82,
      curlDirX: 0.0,
      curlDirY: 0.35,
      curlDirZ: 0.94,
      chordSegLen: 0.112,
      swayAmp: 0.075,
      swayFreq: 0.84,
      phase: 4.9,
    },
    // 6: Left arm branching claw-wisp fork (anchored to Chain 0 node 6)
    {
      zone: 'wave-arm',
      p0x: -1.07,
      p0y: -0.28,
      p0z: 0.19,
      p1x: -1.18,
      p1y: -0.48,
      p1z: 0.22,
      p2x: -1.08,
      p2y: -0.74,
      p2z: 0.18,
      p3x: -0.86,
      p3y: -0.92,
      p3z: 0.1,
      baseRadius: 0.155,
      tipRadius: 0.088,
      ribbonFlattening: 0.58,
      sheetWidthScale: 1.22,
      sheetThinScale: 0.78,
      crestBias: 0.88,
      curlDirX: 0.0,
      curlDirY: 0.2,
      curlDirZ: 0.98,
      chordSegLen: 0.084,
      swayAmp: 0.06,
      swayFreq: 0.88,
      phase: 5.4,
      parentRibbonIdx: 0,
      parentNodeIdx: 6,
    },
    // 7: Right arm multi-prong claw fork (anchored to Chain 1 node 6; middle-right inset)
    {
      zone: 'wave-arm',
      p0x: 1.04,
      p0y: -0.45,
      p0z: 0.01,
      p1x: 1.0,
      p1y: -0.7,
      p1z: 0.1,
      p2x: 0.78,
      p2y: -0.92,
      p2z: 0.14,
      p3x: 0.62,
      p3y: -0.8,
      p3z: 0.18,
      baseRadius: 0.15,
      tipRadius: 0.085,
      ribbonFlattening: 0.6,
      sheetWidthScale: 1.22,
      sheetThinScale: 0.76,
      crestBias: 0.88,
      curlDirX: 0.0,
      curlDirY: -0.15,
      curlDirZ: 0.98,
      chordSegLen: 0.078,
      swayAmp: 0.062,
      swayFreq: 0.94,
      phase: 6.0,
      parentRibbonIdx: 1,
      parentNodeIdx: 6,
    },
  ],
};
