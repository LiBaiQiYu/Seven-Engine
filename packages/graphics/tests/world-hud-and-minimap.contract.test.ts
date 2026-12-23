import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { Matrix4, Vector3, degToRad } from '@ure/math';
import {
  WorldHudController,
  drawMinimapToCanvas2D,
  drawWorldHudToCanvas2D,
  minimapToWorld,
  projectCameraFrustumFootprint,
  rasterizeMinimapFog,
  worldToMinimap,
  type HudCanvas2DContext,
} from '../src/advanced';

function createSpyCanvas2D(): { ctx: HudCanvas2DContext; calls: string[]; texts: string[] } {
  const calls: string[] = [];
  const texts: string[] = [];
  const ctx: HudCanvas2DContext = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    setTransform: () => {
      calls.push('setTransform');
    },
    clearRect: () => {
      calls.push('clearRect');
    },
    fillRect: () => {
      calls.push('fillRect');
    },
    strokeRect: () => {
      calls.push('strokeRect');
    },
    fillText: (text) => {
      texts.push(text);
    },
    strokeText: () => {},
    beginPath: () => {
      calls.push('beginPath');
    },
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    arc: () => {
      calls.push('arc');
    },
    fill: () => {
      calls.push('fill');
    },
    stroke: () => {
      calls.push('stroke');
    },
  };
  return { ctx, calls, texts };
}

function createCameraVp(): Matrix4 {
  const view = new Matrix4().lookAt(new Vector3(0, 14, 16), Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(50), 16 / 9, 0.1, 120);
  return new Matrix4().multiplyMatrices(proj, view);
}

describe('Headless World HUD & Minimap (ADR-0132)', () => {
  it('projects bars with fog culling, delayed damage trail, pooled floating text, and draws Canvas2D', () => {
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 2 },
      QUALITY_PRESETS.balanced,
    );
    const camVp = createCameraVp();
    const hud = new WorldHudController({ maxFloatingTexts: 4, trailDecayPerSec: 0.5 });

    const first = hud.projectBars(
      camVp,
      vp,
      [
        {
          id: 'hero',
          x: 0,
          y: 2,
          z: 0,
          value: 1000,
          maxValue: 1000,
          secondaryValue: 200,
          secondaryMaxValue: 400,
          segmentStep: 250,
          badge: '7',
        },
        {
          id: 'hidden-enemy',
          x: 2,
          y: 2,
          z: 0,
          value: 500,
          maxValue: 500,
          visible: false,
        },
        {
          id: 'behind-camera',
          x: 0,
          y: 14,
          z: 40,
          value: 100,
          maxValue: 100,
        },
      ],
      0.016,
    );
    expect(first).toHaveLength(1);
    expect(first[0]?.segmentCount).toBe(4);
    expect(first[0]?.secondaryRatio).toBeCloseTo(0.5);

    // Damage creates a delayed white trail that decays smoothly.
    const damaged = hud.projectBars(
      camVp,
      vp,
      [{ id: 'hero', x: 0, y: 2, z: 0, value: 400, maxValue: 1000 }],
      0.5,
    );
    expect(damaged[0]?.fillRatio).toBeCloseTo(0.4);
    expect(damaged[0]?.trailRatio).toBeCloseTo(0.75);

    // Fixed-capacity ring buffer overwrites oldest popup without unbounded growth.
    for (let i = 0; i < 6; i++) {
      hud.spawnFloatingText({ x: 0, y: 2, z: 0, text: `${i}`, critical: i === 5, lifetime: 0.5 });
    }
    expect(hud.activeFloatingCount).toBe(4);
    hud.update(0.2);
    const texts = hud.projectFloatingTexts(camVp, vp);
    expect(texts).toHaveLength(4);
    expect(texts.some((t) => t.critical && t.text === '5')).toBe(true);

    const spy = createSpyCanvas2D();
    drawWorldHudToCanvas2D(spy.ctx, vp, damaged, texts);
    expect(spy.calls).toContain('fillRect');
    expect(spy.texts).toContain('5');

    hud.update(1.0);
    expect(hud.activeFloatingCount).toBe(0);
  });

  it('bijects minimap coords, rasterizes fog, projects camera frustum, and draws markers', () => {
    const bounds = { minX: -50, maxX: 50, minZ: -40, maxZ: 40 };
    const px = worldToMinimap(bounds, 200, 160, 25, -20);
    expect(px).toEqual({ x: 150, y: 40 });
    const world = minimapToWorld(bounds, 200, 160, px.x, px.y);
    expect(world.x).toBeCloseTo(25);
    expect(world.y).toBeCloseTo(-20);

    const fog = { width: 2, height: 2, states: new Uint8Array([0, 1, 2, 1]) };
    const rgba = rasterizeMinimapFog(fog, new Uint8Array(16));
    expect(rgba[3]).toBeGreaterThan(rgba[7] ?? 0); // unexplored alpha > explored alpha
    expect(rgba[11]).toBe(0); // visible alpha == 0

    const foot = projectCameraFrustumFootprint(createCameraVp(), 0);
    expect(foot).toHaveLength(4);
    expect(foot.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);

    const spy = createSpyCanvas2D();
    drawMinimapToCanvas2D(spy.ctx, {
      bounds,
      width: 200,
      height: 160,
      backgroundColor: '#0b1220',
      borderColor: '#334155',
      frustumFootprint: foot,
      markers: [
        { x: 0, z: 0, color: '#22c55e', shape: 'circle' },
        { x: 10, z: 10, color: '#ef4444', shape: 'diamond', visible: false },
        { x: -10, z: 5, color: '#f59e0b', shape: 'square' },
      ],
    });
    expect(spy.calls).toContain('arc');
    expect(spy.calls).toContain('stroke');
    expect(spy.calls).toContain('strokeRect');
  });
});
