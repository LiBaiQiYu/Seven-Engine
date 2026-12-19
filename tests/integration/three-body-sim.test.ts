import { describe, expect, it } from 'vitest';
import {
  PLANET_INDEX,
  STAR_COUNT,
  THREE_BODY_PRESETS,
  ThreeBodySimulation,
  computeSphereOccultation,
} from '../../apps/examples/three-body/src/simulation';

describe('ThreeBodySimulation (Float64 4th-order Yoshida symplectic solver)', () => {
  it('centers all presets in an exact zero-momentum barycentric frame', () => {
    for (const preset of THREE_BODY_PRESETS) {
      const sim = new ThreeBodySimulation(preset.id);
      let comX = 0;
      let comY = 0;
      let comZ = 0;
      let momX = 0;
      let momY = 0;
      let momZ = 0;
      for (let i = 0; i < STAR_COUNT; i++) {
        const m = sim.masses[i] ?? 0;
        comX += m * (sim.pos[i * 3] ?? 0);
        comY += m * (sim.pos[i * 3 + 1] ?? 0);
        comZ += m * (sim.pos[i * 3 + 2] ?? 0);
        momX += m * (sim.vel[i * 3] ?? 0);
        momY += m * (sim.vel[i * 3 + 1] ?? 0);
        momZ += m * (sim.vel[i * 3 + 2] ?? 0);
      }
      expect(Math.hypot(comX, comY, comZ)).toBeLessThan(1e-11);
      expect(Math.hypot(momX, momY, momZ)).toBeLessThan(1e-11);
    }
  });

  it('conserves energy to < 1e-6 and returns cleanly after one Figure-8 choreography period', () => {
    const sim = new ThreeBodySimulation('figure-eight');
    const startPos = Float64Array.from(sim.pos.subarray(0, STAR_COUNT * 3));
    const G = sim.currentPreset.gravityG;
    const scale = 7.2;
    const period = 6.32591398 * Math.sqrt((scale * scale * scale) / G);

    const steps = 400;
    const dt = period / steps;
    for (let i = 0; i < steps; i++) {
      sim.step(dt);
    }

    const telemetry = sim.getTelemetry();
    expect(telemetry.relativeEnergyDrift).toBeLessThan(1e-6);

    let maxPosReturnError = 0;
    for (let k = 0; k < STAR_COUNT * 3; k++) {
      maxPosReturnError = Math.max(
        maxPosReturnError,
        Math.abs((sim.pos[k] ?? 0) - (startPos[k] ?? 0)),
      );
    }
    expect(maxPosReturnError).toBeLessThan(1e-3);
  });

  it('triggers Three-Suns-Aloft scorching era in trinary-scorch preset without NaNs', () => {
    const sim = new ThreeBodySimulation('trinary-scorch');
    let maxTempK = 0;
    let sawHotOrAloft = false;
    for (let i = 0; i < 600; i++) {
      sim.step(1 / 60);
      const t = sim.getTelemetry();
      expect(Number.isFinite(t.temperatureK)).toBe(true);
      expect(Number.isFinite(t.irradianceS0)).toBe(true);
      if (t.temperatureK > maxTempK) maxTempK = t.temperatureK;
      if (t.era === 'three-suns-aloft' || t.era === 'chaotic-hot' || t.era === 'tidal-danger') {
        sawHotOrAloft = true;
      }
    }
    expect(sawHotOrAloft).toBe(true);
    expect(maxTempK).toBeGreaterThan(420);
  });

  it('keeps chaotic-trisolaris numerically finite and bounded over 60 seconds', () => {
    const sim = new ThreeBodySimulation('chaotic-trisolaris');
    let minTemp = Infinity;
    let maxTemp = 0;
    for (let i = 0; i < 3600; i++) {
      sim.step(1 / 60);
      const t = sim.getTelemetry();
      if (t.temperatureK < minTemp) minTemp = t.temperatureK;
      if (t.temperatureK > maxTemp) maxTemp = t.temperatureK;
      for (let k = 0; k < sim.pos.length; k++) {
        expect(Number.isFinite(sim.pos[k] ?? NaN)).toBe(true);
        expect(Number.isFinite(sim.vel[k] ?? NaN)).toBe(true);
      }
    }
    const pr = Math.hypot(
      sim.pos[PLANET_INDEX * 3] ?? 0,
      sim.pos[PLANET_INDEX * 3 + 1] ?? 0,
      sim.pos[PLANET_INDEX * 3 + 2] ?? 0,
    );
    expect(pr).toBeLessThan(60);
    expect(maxTemp - minTemp).toBeGreaterThan(25);
  });

  it('computes analytic sphere occultation accurately for eclipses and unobstructed views', () => {
    const fullEclipse = computeSphereOccultation(0, 0, 0, 0, 0, 10, 0.5, 0, 0, 5, 0.6);
    expect(fullEclipse).toBeCloseTo(1.0, 5);

    const behind = computeSphereOccultation(0, 0, 0, 0, 0, 10, 0.5, 0, 0, 14, 1.0);
    expect(behind).toBe(0);

    // No eclipse: occluder is far off-axis
    const offAxis = computeSphereOccultation(0, 0, 0, 0, 0, 10, 0.5, 5, 0, 5, 0.6);
    expect(offAxis).toBe(0);
  });

  it('triggers Roche-limit tidal stress and disruption on triggerRocheDive()', () => {
    const sim = new ThreeBodySimulation('chaotic-trisolaris');
    sim.triggerRocheDive();
    let peakStress = 0;
    let peakDisruption = 0;
    let sawTidalEra = false;
    for (let i = 0; i < 300; i++) {
      sim.step(1 / 60);
      const t = sim.getTelemetry();
      if (t.tidalStress > peakStress) peakStress = t.tidalStress;
      if (t.disruptionLevel > peakDisruption) peakDisruption = t.disruptionLevel;
      if (t.era === 'tidal-danger') sawTidalEra = true;
    }
    expect(sawTidalEra).toBe(true);
    expect(peakStress).toBeGreaterThan(0.6);
    expect(peakDisruption).toBeGreaterThan(0.15);
  });

  it('demonstrates Butterfly Effect divergence between cloned ghost and perturbed simulation', () => {
    const perturbed = new ThreeBodySimulation('chaotic-trisolaris');
    const ghost = perturbed.clone();
    perturbed.perturbVelocity(0, 0.015);

    for (let i = 0; i < 600; i++) {
      perturbed.step(1 / 60);
      ghost.step(1 / 60);
    }

    const planetDrift = Math.hypot(
      (perturbed.pos[PLANET_INDEX * 3] ?? 0) - (ghost.pos[PLANET_INDEX * 3] ?? 0),
      (perturbed.pos[PLANET_INDEX * 3 + 1] ?? 0) - (ghost.pos[PLANET_INDEX * 3 + 1] ?? 0),
      (perturbed.pos[PLANET_INDEX * 3 + 2] ?? 0) - (ghost.pos[PLANET_INDEX * 3 + 2] ?? 0),
    );
    expect(planetDrift).toBeGreaterThan(0.5);
  });
});
