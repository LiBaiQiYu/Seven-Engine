/**
 * Headless deterministic Float64 Three-Body gravitational simulator, analytic star occultation,
 * planetary radiative equilibrium thermodynamics, Roche-limit tidal stress, and Era classifier.
 *
 * Uses a 4th-order Yoshida symplectic integrator with distance-adaptive substepping so periodic
 * choreographies (Chenciner-Montgomery Figure-8) conserve energy to < 1e-6 while chaotic close
 * encounters remain numerically stable without NaNs or runaway ejections.
 */

export type ThreeBodyPresetId =
  'chaotic-trisolaris' | 'figure-eight' | 'trinary-scorch' | 'lagrange-dance';

export type TrisolaranEra =
  | 'stable'
  | 'chaotic'
  | 'chaotic-cold'
  | 'flying-stars'
  | 'chaotic-hot'
  | 'three-suns-aloft'
  | 'tidal-danger'
  | 'engulfed';

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type SpectralKind = 'blue-giant' | 'gold-sun' | 'red-dwarf';

export interface StarDescriptor {
  readonly name: string;
  readonly spectralClass: string;
  readonly spectralKind: SpectralKind;
  readonly mass: number;
  readonly radius: number;
  readonly luminosity: number;
  readonly coreColor: RgbColor;
  readonly rimColor: RgbColor;
  readonly glowColor: RgbColor;
  readonly trailColor: RgbColor;
  readonly spinSpeed: number;
}

export interface InitialBodyState {
  readonly pos: readonly [number, number, number];
  readonly vel: readonly [number, number, number];
}

export interface ThreeBodyPreset {
  readonly id: ThreeBodyPresetId;
  readonly label: string;
  readonly subtitle: string;
  readonly gravityG: number;
  readonly softening: number;
  readonly fluxScale: number;
  readonly stars: readonly [StarDescriptor, StarDescriptor, StarDescriptor];
  readonly starStates: readonly [InitialBodyState, InitialBodyState, InitialBodyState];
  readonly planetState: InitialBodyState;
  readonly defaultCameraDistance: number;
}

export interface PlanetTelemetry {
  readonly temperatureK: number;
  readonly equilibriumTempK: number;
  readonly irradianceS0: number;
  readonly minStarDistance: number;
  readonly nearestStarIndex: number;
  readonly visibleBrightSuns: number;
  readonly eclipsedStarMask: number;
  readonly tidalStress: number;
  readonly disruptionLevel: number;
  /** Peak star-star proximity factor `[0..1]` driving magnetic reconnection flare surges. */
  readonly reconnectionEnergy: number;
  readonly era: TrisolaranEra;
  readonly eraLabel: string;
  readonly eraDetail: string;
  readonly engulfedStarIndex: number;
  readonly civilizationNumber: number;
  readonly stableDurationSec: number;
  readonly simYears: number;
  readonly relativeEnergyDrift: number;
}

export const STAR_COUNT = 3;
export const PLANET_INDEX = 3;
export const BODY_COUNT = 4;

const CBRT_2 = Math.cbrt(2);
const YOSHIDA_W1 = 1 / (2 - CBRT_2);
const YOSHIDA_W0 = -CBRT_2 / (2 - CBRT_2);
const YOSHIDA_C: readonly [number, number, number, number] = [
  YOSHIDA_W1 * 0.5,
  (YOSHIDA_W0 + YOSHIDA_W1) * 0.5,
  (YOSHIDA_W0 + YOSHIDA_W1) * 0.5,
  YOSHIDA_W1 * 0.5,
];
const YOSHIDA_D: readonly [number, number, number] = [YOSHIDA_W1, YOSHIDA_W0, YOSHIDA_W1];

// Curated museum-grade astrophysical blackbody spectral palette
const SPECTRAL_BLUE_GIANT: StarDescriptor = {
  name: '天枢 · 蓝白巨星',
  spectralClass: 'B2 V',
  spectralKind: 'blue-giant',
  mass: 1.18,
  radius: 0.72,
  luminosity: 1.48,
  coreColor: { r: 0.86, g: 0.96, b: 1.48 },
  rimColor: { r: 0.36, g: 0.72, b: 1.55 },
  glowColor: { r: 0.42, g: 0.74, b: 1.45 },
  trailColor: { r: 0.44, g: 0.78, b: 1.38 },
  spinSpeed: 0.22,
};

const SPECTRAL_GOLD_SUN: StarDescriptor = {
  name: '玉衡 · 金黄主序星',
  spectralClass: 'G2 V',
  spectralKind: 'gold-sun',
  mass: 1.0,
  radius: 0.66,
  luminosity: 1.0,
  coreColor: { r: 1.45, g: 1.12, b: 0.58 },
  rimColor: { r: 1.5, g: 0.78, b: 0.2 },
  glowColor: { r: 1.38, g: 0.82, b: 0.28 },
  trailColor: { r: 1.32, g: 0.92, b: 0.42 },
  spinSpeed: 0.16,
};

const SPECTRAL_RED_DWARF: StarDescriptor = {
  name: '摇光 · 炽红矮星',
  spectralClass: 'M1 V',
  spectralKind: 'red-dwarf',
  mass: 0.82,
  radius: 0.56,
  luminosity: 0.64,
  coreColor: { r: 1.46, g: 0.48, b: 0.22 },
  rimColor: { r: 1.52, g: 0.28, b: 0.12 },
  glowColor: { r: 1.34, g: 0.3, b: 0.14 },
  trailColor: { r: 1.34, g: 0.4, b: 0.28 },
  spinSpeed: 0.28,
};

const FIG8_G = 28.0;
const FIG8_SCALE = 7.2;
const FIG8_VEL_SCALE = Math.sqrt(FIG8_G / FIG8_SCALE);

// Grand novel-scale chaotic three-body system (~1.45x wider space with lively Keplerian tempo)
const DEFAULT_PRESET: ThreeBodyPreset = {
  id: 'chaotic-trisolaris',
  label: '混沌乱纪元',
  subtitle: '宏大三维三星系统 · 纯引力弹弓与纪元交替',
  gravityG: 42.0,
  softening: 0.36,
  fluxScale: 52.0,
  stars: [SPECTRAL_BLUE_GIANT, SPECTRAL_GOLD_SUN, SPECTRAL_RED_DWARF],
  starStates: [
    { pos: [-8.4, 1.95, -1.75], vel: [0.337, -0.475, 1.393] },
    { pos: [7.83, -1.38, 2.61], vel: [-0.253, 0.549, -1.562] },
    { pos: [0.8, -0.58, -8.12], vel: [-0.159, -0.053, 0.084] },
  ],
  planetState: { pos: [11.6, -0.52, 2.85], vel: [-0.305, 1.983, -3.711] },
  defaultCameraDistance: 34,
};

export const THREE_BODY_PRESETS: readonly ThreeBodyPreset[] = [
  DEFAULT_PRESET,
  {
    id: 'figure-eight',
    label: '8 字恒纪元',
    subtitle: 'Chenciner–Montgomery 精确周期编舞解',
    gravityG: FIG8_G,
    softening: 0.0,
    fluxScale: 44.0,
    stars: [
      { ...SPECTRAL_BLUE_GIANT, mass: 1.0, radius: 0.74 },
      { ...SPECTRAL_GOLD_SUN, mass: 1.0, radius: 0.74 },
      { ...SPECTRAL_RED_DWARF, mass: 1.0, radius: 0.74 },
    ],
    starStates: [
      {
        pos: [-0.97000436 * FIG8_SCALE, 0.24308753 * FIG8_SCALE, 0],
        vel: [0.466203685 * FIG8_VEL_SCALE, 0.43236573 * FIG8_VEL_SCALE, 0],
      },
      {
        pos: [0.97000436 * FIG8_SCALE, -0.24308753 * FIG8_SCALE, 0],
        vel: [0.466203685 * FIG8_VEL_SCALE, 0.43236573 * FIG8_VEL_SCALE, 0],
      },
      {
        pos: [0, 0, 0],
        vel: [-0.93240737 * FIG8_VEL_SCALE, -0.86473146 * FIG8_VEL_SCALE, 0],
      },
    ],
    planetState: { pos: [0, 4.5, 11.4], vel: [2.62, 0, 0] },
    defaultCameraDistance: 23,
  },
  {
    id: 'trinary-scorch',
    label: '三日凌空',
    subtitle: '三颗恒星近距汇聚 · 极速升温与弹射',
    gravityG: 26.0,
    softening: 0.58,
    fluxScale: 72.0,
    stars: [SPECTRAL_BLUE_GIANT, SPECTRAL_GOLD_SUN, SPECTRAL_RED_DWARF],
    starStates: [
      { pos: [-8.1, 1.25, -3.35], vel: [0.55, -0.18, 1.16] },
      { pos: [7.85, -1.05, -3.08], vel: [-0.46, 0.21, -1.2] },
      { pos: [0.22, -0.28, 8.26], vel: [-0.8, 0.07, -0.38] },
    ],
    planetState: { pos: [0.55, 2.0, 0.4], vel: [0.92, -0.09, 0.38] },
    defaultCameraDistance: 31,
  },
  {
    id: 'lagrange-dance',
    label: '三颗飞星',
    subtitle: '远日长夜 · 极寒脱水',
    gravityG: 24.0,
    softening: 0.38,
    fluxScale: 42.0,
    stars: [
      { ...SPECTRAL_BLUE_GIANT, mass: 1.02, radius: 0.7 },
      { ...SPECTRAL_GOLD_SUN, mass: 1.0, radius: 0.66 },
      { ...SPECTRAL_RED_DWARF, mass: 0.98, radius: 0.6 },
    ],
    starStates: [
      { pos: [8.4, 0.2, 0.0], vel: [0.0, 0.15, 1.32] },
      { pos: [-4.2, -0.1, 7.275], vel: [-1.14, -0.1, -0.66] },
      { pos: [-4.2, -0.1, -7.275], vel: [1.14, -0.05, -0.66] },
    ],
    planetState: { pos: [42.0, 7.2, 26.0], vel: [-0.95, -0.14, 0.6] },
    defaultCameraDistance: 54,
  },
];

export function getThreeBodyPreset(id: ThreeBodyPresetId): ThreeBodyPreset {
  return THREE_BODY_PRESETS.find((p) => p.id === id) ?? DEFAULT_PRESET;
}

export function computeSphereOccultation(
  obsX: number,
  obsY: number,
  obsZ: number,
  srcX: number,
  srcY: number,
  srcZ: number,
  srcRadius: number,
  occX: number,
  occY: number,
  occZ: number,
  occRadius: number,
): number {
  const rx = srcX - obsX;
  const ry = srcY - obsY;
  const rz = srcZ - obsZ;
  const distSrc = Math.hypot(rx, ry, rz);
  if (distSrc < 1e-6) return 0;

  const ox = occX - obsX;
  const oy = occY - obsY;
  const oz = occZ - obsZ;
  const distOcc = Math.hypot(ox, oy, oz);
  if (distOcc < 1e-6 || distOcc >= distSrc) return 0;

  const invSrc = 1 / distSrc;
  const invOcc = 1 / distOcc;
  const cosTheta = Math.max(-1, Math.min(1, (rx * ox + ry * oy + rz * oz) * invSrc * invOcc));
  const sepAngle = Math.acos(cosTheta);

  const angSrc = Math.asin(Math.min(0.999, srcRadius * invSrc));
  const angOcc = Math.asin(Math.min(0.999, occRadius * invOcc));

  if (sepAngle >= angSrc + angOcc) return 0;
  if (sepAngle + angSrc <= angOcc) return 1;
  const overlap = (angSrc + angOcc - sepAngle) / Math.max(1e-5, 2 * angSrc);
  return Math.max(0, Math.min(1, overlap));
}

export class ThreeBodySimulation {
  readonly pos = new Float64Array(BODY_COUNT * 3);
  readonly vel = new Float64Array(BODY_COUNT * 3);
  readonly acc = new Float64Array(BODY_COUNT * 3);
  readonly planetForces = new Float64Array(STAR_COUNT * 3);
  readonly starOccultation = new Float64Array(STAR_COUNT);
  readonly masses = new Float64Array(STAR_COUNT);
  readonly radii = new Float64Array(STAR_COUNT);
  readonly luminosities = new Float64Array(STAR_COUNT);

  private preset: ThreeBodyPreset = DEFAULT_PRESET;
  private initialEnergy = 0;
  private currentEnergy = 0;
  private simTime = 0;
  private planetTempK = 288;
  private equilibriumTempK = 288;
  private irradianceS0 = 1.0;
  private stableDurationSec = 0;
  private lastFlux = 1.0;
  private fluxRate = 0;
  private tidalStress = 0;
  private disruptionLevel = 0;
  private reconnectionEnergy = 0;
  private engulfedStarIndex = -1;
  private civilizationNumber = 192;
  private era: TrisolaranEra = 'stable';

  constructor(presetId: ThreeBodyPresetId = 'chaotic-trisolaris') {
    this.loadPreset(presetId);
  }

  get currentPreset(): ThreeBodyPreset {
    return this.preset;
  }

  get time(): number {
    return this.simTime;
  }

  clone(): ThreeBodySimulation {
    const copy = new ThreeBodySimulation(this.preset.id);
    copy.pos.set(this.pos);
    copy.vel.set(this.vel);
    copy.acc.set(this.acc);
    copy.planetForces.set(this.planetForces);
    copy.starOccultation.set(this.starOccultation);
    copy.masses.set(this.masses);
    copy.radii.set(this.radii);
    copy.luminosities.set(this.luminosities);
    copy.initialEnergy = this.initialEnergy;
    copy.currentEnergy = this.currentEnergy;
    copy.simTime = this.simTime;
    copy.planetTempK = this.planetTempK;
    copy.equilibriumTempK = this.equilibriumTempK;
    copy.irradianceS0 = this.irradianceS0;
    copy.stableDurationSec = this.stableDurationSec;
    copy.lastFlux = this.lastFlux;
    copy.fluxRate = this.fluxRate;
    copy.tidalStress = this.tidalStress;
    copy.disruptionLevel = this.disruptionLevel;
    copy.reconnectionEnergy = this.reconnectionEnergy;
    copy.engulfedStarIndex = this.engulfedStarIndex;
    copy.civilizationNumber = this.civilizationNumber;
    copy.era = this.era;
    return copy;
  }

  setStarMass(starIdx: number, newMass: number): void {
    if (starIdx < 0 || starIdx >= STAR_COUNT || !Number.isFinite(newMass)) return;
    const base = this.preset.stars[starIdx];
    const clamped = Math.max(0.35, Math.min(2.4, newMass));
    this.masses[starIdx] = clamped;
    if (base) {
      const ratio = clamped / Math.max(0.1, base.mass);
      this.radii[starIdx] = base.radius * Math.pow(ratio, 0.25);
      this.luminosities[starIdx] = base.luminosity * Math.pow(ratio, 0.65);
    }
    this.computeAccelerations();
    this.initialEnergy = this.computeThreeStarEnergy();
    this.currentEnergy = this.initialEnergy;
  }

  perturbVelocity(bodyIdx: number, relativeFraction = 0.015): void {
    if (bodyIdx < 0 || bodyIdx >= BODY_COUNT) return;
    const o = bodyIdx * 3;
    const vx = this.vel[o] ?? 0;
    const vy = this.vel[o + 1] ?? 0;
    const vz = this.vel[o + 2] ?? 0;
    const speed = Math.max(0.8, Math.hypot(vx, vy, vz));
    const kick = speed * relativeFraction;
    this.vel[o] = vx + kick * 0.78;
    this.vel[o + 1] = vy + kick * 0.42;
    this.vel[o + 2] = vz - kick * 0.46;
    this.computeAccelerations();
    this.initialEnergy = this.computeThreeStarEnergy();
    this.currentEnergy = this.initialEnergy;
  }

  triggerRocheDive(): number {
    const pi = PLANET_INDEX * 3;
    const px = this.pos[pi] ?? 0;
    const py = this.pos[pi + 1] ?? 0;
    const pz = this.pos[pi + 2] ?? 0;
    let nearest = 0;
    let minD = Infinity;
    for (let i = 0; i < STAR_COUNT; i++) {
      const d = Math.hypot(
        (this.pos[i * 3] ?? 0) - px,
        (this.pos[i * 3 + 1] ?? 0) - py,
        (this.pos[i * 3 + 2] ?? 0) - pz,
      );
      if (d < minD) {
        minD = d;
        nearest = i;
      }
    }
    const oi = nearest * 3;
    const sx = this.pos[oi] ?? 0;
    const sy = this.pos[oi + 1] ?? 0;
    const sz = this.pos[oi + 2] ?? 0;
    const svx = this.vel[oi] ?? 0;
    const svy = this.vel[oi + 1] ?? 0;
    const svz = this.vel[oi + 2] ?? 0;

    const rx = px - sx;
    const ry = py - sy;
    const rz = pz - sz;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    const nx = rx / rLen;
    const ny = ry / rLen;
    const nz = rz / rLen;
    const starRad = this.radii[nearest] ?? 0.75;
    const startDist = starRad * 3.1;
    this.pos[pi] = sx + nx * startDist;
    this.pos[pi + 1] = sy + ny * startDist;
    this.pos[pi + 2] = sz + nz * startDist;

    let tx = -nz;
    let ty = 0.25;
    let tz = nx;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    const vCirc = Math.sqrt((this.preset.gravityG * (this.masses[nearest] ?? 1)) / startDist);
    this.vel[pi] = svx + tx * vCirc * 0.56 - nx * vCirc * 0.34;
    this.vel[pi + 1] = svy + ty * vCirc * 0.56 - ny * vCirc * 0.34;
    this.vel[pi + 2] = svz + tz * vCirc * 0.56 - nz * vCirc * 0.34;
    this.computeAccelerations();
    return nearest;
  }

  getRocheLimit(starIdx: number): number {
    const r = this.radii[starIdx] ?? 0.75;
    const m = this.masses[starIdx] ?? 1.0;
    return r * 2.35 * Math.cbrt(Math.max(0.3, m));
  }

  loadPreset(presetId: ThreeBodyPresetId): void {
    const p = getThreeBodyPreset(presetId);
    this.preset = p;

    let totalMass = 0;
    let comX = 0;
    let comY = 0;
    let comZ = 0;
    let momX = 0;
    let momY = 0;
    let momZ = 0;

    for (let i = 0; i < STAR_COUNT; i++) {
      const star = p.stars[i];
      const st = p.starStates[i];
      if (!star || !st) continue;
      this.masses[i] = star.mass;
      this.radii[i] = star.radius;
      this.luminosities[i] = star.luminosity;
      this.pos[i * 3] = st.pos[0];
      this.pos[i * 3 + 1] = st.pos[1];
      this.pos[i * 3 + 2] = st.pos[2];
      this.vel[i * 3] = st.vel[0];
      this.vel[i * 3 + 1] = st.vel[1];
      this.vel[i * 3 + 2] = st.vel[2];

      totalMass += star.mass;
      comX += star.mass * st.pos[0];
      comY += star.mass * st.pos[1];
      comZ += star.mass * st.pos[2];
      momX += star.mass * st.vel[0];
      momY += star.mass * st.vel[1];
      momZ += star.mass * st.vel[2];
    }

    comX /= totalMass;
    comY /= totalMass;
    comZ /= totalMass;
    momX /= totalMass;
    momY /= totalMass;
    momZ /= totalMass;

    for (let i = 0; i < STAR_COUNT; i++) {
      const o = i * 3;
      this.pos[o] = (this.pos[o] ?? 0) - comX;
      this.pos[o + 1] = (this.pos[o + 1] ?? 0) - comY;
      this.pos[o + 2] = (this.pos[o + 2] ?? 0) - comZ;
      this.vel[o] = (this.vel[o] ?? 0) - momX;
      this.vel[o + 1] = (this.vel[o + 1] ?? 0) - momY;
      this.vel[o + 2] = (this.vel[o + 2] ?? 0) - momZ;
    }

    const pi = PLANET_INDEX * 3;
    this.pos[pi] = p.planetState.pos[0] - comX;
    this.pos[pi + 1] = p.planetState.pos[1] - comY;
    this.pos[pi + 2] = p.planetState.pos[2] - comZ;
    this.vel[pi] = p.planetState.vel[0] - momX;
    this.vel[pi + 1] = p.planetState.vel[1] - momY;
    this.vel[pi + 2] = p.planetState.vel[2] - momZ;

    this.simTime = 0;
    this.stableDurationSec = 0;
    this.tidalStress = 0;
    this.disruptionLevel = 0;
    this.reconnectionEnergy = 0;
    this.engulfedStarIndex = -1;
    this.computeAccelerations();
    this.initialEnergy = this.computeThreeStarEnergy();
    this.currentEnergy = this.initialEnergy;

    this.evaluateThermodynamics(0);
    this.planetTempK = this.equilibriumTempK;
    this.lastFlux = this.irradianceS0;
    this.fluxRate = 0;
  }

  /**
   * Re-seed Trisolaris into a fresh high-angular-momentum orbit after stellar engulfment
   * ("文明轮回重启").
   */
  reincarnatePlanet(): number {
    this.civilizationNumber += 1;
    this.engulfedStarIndex = -1;
    this.tidalStress = 0;
    this.disruptionLevel = 0;
    const pi = PLANET_INDEX * 3;
    const ang = (this.civilizationNumber * 1.6180339) % (Math.PI * 2);
    const orbitR = 13.5;
    this.pos[pi] = Math.cos(ang) * orbitR;
    this.pos[pi + 1] = Math.sin(ang * 2) * 1.4;
    this.pos[pi + 2] = Math.sin(ang) * orbitR;
    const totalStarM = (this.masses[0] ?? 1) + (this.masses[1] ?? 1) + (this.masses[2] ?? 1);
    const vOrb = Math.sqrt((this.preset.gravityG * totalStarM) / orbitR) * 0.88;
    this.vel[pi] = -Math.sin(ang) * vOrb;
    this.vel[pi + 1] = 0.22;
    this.vel[pi + 2] = Math.cos(ang) * vOrb;
    this.computeAccelerations();
    this.evaluateThermodynamics(0);
    this.planetTempK = this.equilibriumTempK;
    return this.civilizationNumber;
  }

  step(dt: number): void {
    if (dt <= 0 || !Number.isFinite(dt)) return;
    const minDist = this.computeMinPairwiseDistance();
    const baseSubstep = this.preset.softening === 0 ? 0.004 : 0.006;
    const closeFactor = minDist < 3.0 ? Math.max(0.2, minDist / 3.0) : 1.0;
    const maxH = baseSubstep * closeFactor;
    const substeps = Math.max(1, Math.min(240, Math.ceil(dt / maxH)));
    const h = dt / substeps;

    for (let s = 0; s < substeps; s++) {
      this.yoshidaStep(h);
    }

    this.clampRunawayPlanet();
    this.simTime += dt;
    this.currentEnergy = this.computeThreeStarEnergy();
    this.evaluateThermodynamics(dt);
  }

  getTelemetry(): PlanetTelemetry {
    const px = this.pos[PLANET_INDEX * 3] ?? 0;
    const py = this.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = this.pos[PLANET_INDEX * 3 + 2] ?? 0;
    let minStarDist = Infinity;
    let nearest = 0;
    let brightSuns = 0;
    let mask = 0;

    for (let i = 0; i < STAR_COUNT; i++) {
      const dx = (this.pos[i * 3] ?? 0) - px;
      const dy = (this.pos[i * 3 + 1] ?? 0) - py;
      const dz = (this.pos[i * 3 + 2] ?? 0) - pz;
      const d = Math.hypot(dx, dy, dz);
      if (d < minStarDist) {
        minStarDist = d;
        nearest = i;
      }
      const occ = this.starOccultation[i] ?? 0;
      if (occ > 0.25) mask |= 1 << i;
      const lum = this.luminosities[i] ?? 1;
      const starFlux = (lum * (1 - 0.85 * occ) * this.preset.fluxScale) / (d * d);
      if (starFlux > 0.42) brightSuns++;
    }

    const drift =
      Math.abs(this.initialEnergy) > 1e-9
        ? Math.abs(this.currentEnergy - this.initialEnergy) / Math.abs(this.initialEnergy)
        : 0;

    const meta = describeEra(this.era, this.civilizationNumber);
    return {
      temperatureK: this.planetTempK,
      equilibriumTempK: this.equilibriumTempK,
      irradianceS0: this.irradianceS0,
      minStarDistance: minStarDist,
      nearestStarIndex: nearest,
      visibleBrightSuns: brightSuns,
      eclipsedStarMask: mask,
      tidalStress: this.tidalStress,
      disruptionLevel: this.disruptionLevel,
      reconnectionEnergy: this.reconnectionEnergy,
      era: this.era,
      eraLabel: meta.label,
      eraDetail: meta.detail,
      engulfedStarIndex: this.engulfedStarIndex,
      civilizationNumber: this.civilizationNumber,
      stableDurationSec: this.stableDurationSec,
      simYears: this.simTime * 0.12,
      relativeEnergyDrift: drift,
    };
  }

  computeThreeStarEnergy(): number {
    const G = this.preset.gravityG;
    const eps2 = this.preset.softening * this.preset.softening;
    let kinetic = 0;
    let potential = 0;
    for (let i = 0; i < STAR_COUNT; i++) {
      const vx = this.vel[i * 3] ?? 0;
      const vy = this.vel[i * 3 + 1] ?? 0;
      const vz = this.vel[i * 3 + 2] ?? 0;
      const mi = this.masses[i] ?? 1;
      kinetic += 0.5 * mi * (vx * vx + vy * vy + vz * vz);
      for (let j = i + 1; j < STAR_COUNT; j++) {
        const dx = (this.pos[j * 3] ?? 0) - (this.pos[i * 3] ?? 0);
        const dy = (this.pos[j * 3 + 1] ?? 0) - (this.pos[i * 3 + 1] ?? 0);
        const dz = (this.pos[j * 3 + 2] ?? 0) - (this.pos[i * 3 + 2] ?? 0);
        const r = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
        potential -= (G * mi * (this.masses[j] ?? 1)) / r;
      }
    }
    return kinetic + potential;
  }

  private yoshidaStep(h: number): void {
    const len = BODY_COUNT * 3;
    for (let stage = 0; stage < 3; stage++) {
      const ch = (YOSHIDA_C[stage] ?? 0) * h;
      for (let k = 0; k < len; k++) {
        this.pos[k] = (this.pos[k] ?? 0) + (this.vel[k] ?? 0) * ch;
      }
      this.computeAccelerations();
      const dh = (YOSHIDA_D[stage] ?? 0) * h;
      for (let k = 0; k < len; k++) {
        this.vel[k] = (this.vel[k] ?? 0) + (this.acc[k] ?? 0) * dh;
      }
    }
    const c3h = YOSHIDA_C[3] * h;
    for (let k = 0; k < len; k++) {
      this.pos[k] = (this.pos[k] ?? 0) + (this.vel[k] ?? 0) * c3h;
    }
  }

  private computeAccelerations(): void {
    const G = this.preset.gravityG;
    const eps2 = this.preset.softening * this.preset.softening;
    this.acc.fill(0);

    for (let i = 0; i < STAR_COUNT; i++) {
      const oi = i * 3;
      const xi = this.pos[oi] ?? 0;
      const yi = this.pos[oi + 1] ?? 0;
      const zi = this.pos[oi + 2] ?? 0;
      const mi = this.masses[i] ?? 1;
      for (let j = i + 1; j < STAR_COUNT; j++) {
        const oj = j * 3;
        const dx = (this.pos[oj] ?? 0) - xi;
        const dy = (this.pos[oj + 1] ?? 0) - yi;
        const dz = (this.pos[oj + 2] ?? 0) - zi;
        const dist2 = dx * dx + dy * dy + dz * dz + eps2;
        const gInv3 = G / (dist2 * Math.sqrt(dist2));
        const mj = this.masses[j] ?? 1;

        this.acc[oi] = (this.acc[oi] ?? 0) + dx * gInv3 * mj;
        this.acc[oi + 1] = (this.acc[oi + 1] ?? 0) + dy * gInv3 * mj;
        this.acc[oi + 2] = (this.acc[oi + 2] ?? 0) + dz * gInv3 * mj;
        this.acc[oj] = (this.acc[oj] ?? 0) - dx * gInv3 * mi;
        this.acc[oj + 1] = (this.acc[oj + 1] ?? 0) - dy * gInv3 * mi;
        this.acc[oj + 2] = (this.acc[oj + 2] ?? 0) - dz * gInv3 * mi;
      }
    }

    const pi = PLANET_INDEX * 3;
    const px = this.pos[pi] ?? 0;
    const py = this.pos[pi + 1] ?? 0;
    const pz = this.pos[pi + 2] ?? 0;
    const planetEps2 = Math.max(eps2, 0.55 * 0.55);

    for (let i = 0; i < STAR_COUNT; i++) {
      const oi = i * 3;
      const dx = (this.pos[oi] ?? 0) - px;
      const dy = (this.pos[oi + 1] ?? 0) - py;
      const dz = (this.pos[oi + 2] ?? 0) - pz;
      const dist2 = dx * dx + dy * dy + dz * dz + planetEps2;
      const factor = (G * (this.masses[i] ?? 1)) / (dist2 * Math.sqrt(dist2));
      const fx = dx * factor;
      const fy = dy * factor;
      const fz = dz * factor;

      this.planetForces[oi] = fx;
      this.planetForces[oi + 1] = fy;
      this.planetForces[oi + 2] = fz;
      this.acc[pi] = (this.acc[pi] ?? 0) + fx;
      this.acc[pi + 1] = (this.acc[pi + 1] ?? 0) + fy;
      this.acc[pi + 2] = (this.acc[pi + 2] ?? 0) + fz;
    }
  }

  private computeMinPairwiseDistance(): number {
    let minD2 = Infinity;
    for (let i = 0; i < BODY_COUNT; i++) {
      const oi = i * 3;
      const xi = this.pos[oi] ?? 0;
      const yi = this.pos[oi + 1] ?? 0;
      const zi = this.pos[oi + 2] ?? 0;
      for (let j = i + 1; j < BODY_COUNT; j++) {
        const oj = j * 3;
        const dx = (this.pos[oj] ?? 0) - xi;
        const dy = (this.pos[oj + 1] ?? 0) - yi;
        const dz = (this.pos[oj + 2] ?? 0) - zi;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < minD2) minD2 = d2;
      }
    }
    return Math.sqrt(minD2);
  }

  private clampRunawayPlanet(): void {
    const pi = PLANET_INDEX * 3;
    const px = this.pos[pi] ?? 0;
    const py = this.pos[pi + 1] ?? 0;
    const pz = this.pos[pi + 2] ?? 0;
    const r = Math.hypot(px, py, pz);
    if (r > 56) {
      const vx = this.vel[pi] ?? 0;
      const vy = this.vel[pi + 1] ?? 0;
      const vz = this.vel[pi + 2] ?? 0;
      const vDotR = (vx * px + vy * py + vz * pz) / r;
      if (vDotR > 0) {
        const invR = 1 / r;
        this.vel[pi] = vx - px * invR * vDotR * 1.15;
        this.vel[pi + 1] = vy - py * invR * vDotR * 1.15;
        this.vel[pi + 2] = vz - pz * invR * vDotR * 1.15;
      }
    }
  }

  private evaluateThermodynamics(dt: number): void {
    const px = this.pos[PLANET_INDEX * 3] ?? 0;
    const py = this.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = this.pos[PLANET_INDEX * 3 + 2] ?? 0;

    // Star-star close-encounter magnetic reconnection proxy
    let minStarSep = Infinity;
    for (let i = 0; i < STAR_COUNT; i++) {
      for (let j = i + 1; j < STAR_COUNT; j++) {
        const d = Math.hypot(
          (this.pos[j * 3] ?? 0) - (this.pos[i * 3] ?? 0),
          (this.pos[j * 3 + 1] ?? 0) - (this.pos[i * 3 + 1] ?? 0),
          (this.pos[j * 3 + 2] ?? 0) - (this.pos[i * 3 + 2] ?? 0),
        );
        if (d < minStarSep) minStarSep = d;
      }
    }
    this.reconnectionEnergy = Math.max(0, Math.min(1, (5.5 - minStarSep) / 3.5));

    for (let i = 0; i < STAR_COUNT; i++) {
      let maxOcc = 0;
      const oi = i * 3;
      for (let j = 0; j < STAR_COUNT; j++) {
        if (i === j) continue;
        const oj = j * 3;
        const occ = computeSphereOccultation(
          px,
          py,
          pz,
          this.pos[oi] ?? 0,
          this.pos[oi + 1] ?? 0,
          this.pos[oi + 2] ?? 0,
          this.radii[i] ?? 0.7,
          this.pos[oj] ?? 0,
          this.pos[oj + 1] ?? 0,
          this.pos[oj + 2] ?? 0,
          this.radii[j] ?? 0.7,
        );
        if (occ > maxOcc) maxOcc = occ;
      }
      this.starOccultation[i] = maxOcc;
    }

    let totalFlux = 0;
    let brightSuns = 0;
    let maxTidalRatio = 0;
    let minStarDist = Infinity;

    for (let i = 0; i < STAR_COUNT; i++) {
      const oi = i * 3;
      const dx = (this.pos[oi] ?? 0) - px;
      const dy = (this.pos[oi + 1] ?? 0) - py;
      const dz = (this.pos[oi + 2] ?? 0) - pz;
      const rad = this.radii[i] ?? 0.7;
      const rawD = Math.hypot(dx, dy, dz);
      if (this.engulfedStarIndex < 0 && this.preset.softening > 0 && rawD < rad * 0.92) {
        this.engulfedStarIndex = i;
      }
      const d = Math.max(rad * 1.05, rawD);
      if (d < minStarDist) minStarDist = d;
      const roche = this.getRocheLimit(i);
      const tidalRatio = roche / d;
      if (tidalRatio > maxTidalRatio) maxTidalRatio = tidalRatio;

      const effectiveLum =
        (this.luminosities[i] ?? 1) * (1 - 0.85 * (this.starOccultation[i] ?? 0));
      const flux = (effectiveLum * this.preset.fluxScale) / (d * d);
      totalFlux += flux;
      if (flux > 0.42) brightSuns++;
    }

    const rawStress = Math.max(0, Math.min(1, (maxTidalRatio - 0.68) / 0.58));
    this.tidalStress = rawStress;
    if (dt > 0) {
      if (rawStress > 0.48) {
        this.disruptionLevel = Math.min(1, this.disruptionLevel + dt * (rawStress - 0.42) * 0.75);
      } else {
        this.disruptionLevel = Math.max(0, this.disruptionLevel - dt * 0.08);
      }
    }

    this.irradianceS0 = totalFlux;
    this.equilibriumTempK = Math.max(
      28,
      Math.min(2600, 288 * Math.pow(Math.max(0.0002, totalFlux), 0.25)),
    );

    if (dt > 0) {
      const alpha = 1 - Math.exp(-dt / 1.4);
      this.planetTempK += (this.equilibriumTempK - this.planetTempK) * alpha;
      const rawRate = Math.abs(totalFlux - this.lastFlux) / dt;
      this.fluxRate = this.fluxRate * 0.85 + rawRate * 0.15;
      this.lastFlux = totalFlux;
    }

    const habitable = this.planetTempK >= 252 && this.planetTempK <= 332 && this.fluxRate < 1.1;
    if (habitable && dt > 0) {
      this.stableDurationSec += dt;
    } else if (!habitable) {
      this.stableDurationSec = Math.max(0, this.stableDurationSec - dt * 2.5);
    }

    if (this.engulfedStarIndex >= 0) {
      this.era = 'engulfed';
    } else if (this.tidalStress >= 0.55) {
      this.era = 'tidal-danger';
    } else if (brightSuns >= 3 || (brightSuns >= 2 && this.planetTempK > 410)) {
      this.era = 'three-suns-aloft';
    } else if (this.planetTempK > 348) {
      this.era = 'chaotic-hot';
    } else if (minStarDist > 24 && this.planetTempK < 215) {
      this.era = 'flying-stars';
    } else if (this.planetTempK < 235) {
      this.era = 'chaotic-cold';
    } else if (this.stableDurationSec >= 1.2 || (this.simTime < 1.5 && habitable)) {
      this.era = 'stable';
    } else {
      this.era = 'chaotic';
    }
  }
}

function describeEra(era: TrisolaranEra, civNum: number): { label: string; detail: string } {
  switch (era) {
    case 'engulfed':
      return {
        label: `第 ${civNum} 号文明 · 坠日终结`,
        detail: '行星坠入恒星火海，即将开启下一轮回',
      };
    case 'stable':
      return { label: '恒纪元 · 浸泡复苏', detail: '辐射通量稳定，文明处于宜居窗口' };
    case 'flying-stars':
      return { label: '三颗飞星 · 长夜脱水', detail: '三星远遁成星点，长夜冰封大气，文明脱水休眠' };
    case 'chaotic-cold':
      return { label: '乱纪元 · 极寒脱水', detail: '恒星远离，地表急剧降温封冻' };
    case 'chaotic-hot':
      return { label: '乱纪元 · 烈焰灼烧', detail: '恒星近距掠过，海洋沸腾蒸发' };
    case 'three-suns-aloft':
      return { label: '三日凌空 · 文明焚毁', detail: '多颗恒星同时逼近，辐射峰值爆表' };
    case 'tidal-danger':
      return { label: '大撕裂预警 · 洛希极限', detail: '行星逼近恒星潮汐瓦解边界' };
    default:
      return { label: '乱纪元 · 轨道紊乱', detail: '引力扰动加剧，昼夜与温差失控' };
  }
}
