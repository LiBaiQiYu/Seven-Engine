import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import {
  DEBUG_LINE_VERTEX_FLOATS,
  DEBUG_TOKEN,
  DebugDrawBuffer,
  DebugModule,
  FrameProfiler,
  auditSceneSnapshot,
} from '@ure/debug';
import { AABB, Matrix4, Quaternion, Vector3, degToRad } from '@ure/math';

describe('@ure/debug DebugDrawBuffer', () => {
  it('packs lines, AABBs, OBBs, spheres, rays, crosses, axes, and frustums cleanly with auto growth', () => {
    const buf = new DebugDrawBuffer(4); // intentionally tiny to test growth
    buf.drawLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3 }, { r: 1, g: 0, b: 0, a: 1 });
    expect(buf.lineCount).toBe(1);
    expect(buf.vertexCount).toBe(2);

    const slice = buf.getVertexSlice();
    expect(slice.length).toBe(2 * DEBUG_LINE_VERTEX_FLOATS);
    expect(slice[3]).toBe(1); // r
    expect(slice[7]).toBe(1); // b.x
    expect(slice[8]).toBe(2); // b.y
    expect(slice[9]).toBe(3); // b.z

    buf.drawAABB(new AABB({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 }));
    expect(buf.lineCount).toBe(1 + 12);

    buf.drawOrientedBox(
      new Vector3(0, 1, 0),
      new Vector3(0.5, 0.5, 0.5),
      new Quaternion().fromAxisAngle(Vector3.UP, degToRad(45)),
    );
    expect(buf.lineCount).toBe(1 + 12 + 12);

    buf.drawSphere(new Vector3(0, 0, 0), 1.5, undefined, 8);
    expect(buf.lineCount).toBe(1 + 12 + 12 + 24); // 3 great circles * 8 segments

    buf.drawRay({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, 10);
    buf.drawCross({ x: 1, y: 0, z: 0 }, 0.25);
    buf.drawAxes({ x: 0, y: 0, z: 0 }, 1.0);
    expect(buf.lineCount).toBe(1 + 12 + 12 + 24 + 1 + 3 + 3);

    const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 50);
    const view = new Matrix4().lookAt(new Vector3(0, 2, 5), Vector3.ZERO, Vector3.UP);
    const invVp = new Matrix4().multiplyMatrices(proj, view);
    expect(invVp.invert()).toBe(true);
    const linesBefore = buf.lineCount;
    buf.drawFrustum(invVp);
    expect(buf.lineCount - linesBefore).toBe(12);

    buf.clear();
    expect(buf.vertexCount).toBe(0);
    expect(buf.getVertexSlice().length).toBe(0);
  });
});

describe('@ure/debug FrameProfiler', () => {
  it('computes accurate avg, P95, max, FPS, GPU memory, and oldest-to-newest sparkline history across wraparound', () => {
    const profiler = new FrameProfiler(10);
    expect(profiler.getSummary().sampleCount).toBe(0);

    // Push 14 samples (wraps past capacity 10); last 10 values are [5..14] ms (with 14 as spike)
    for (let i = 1; i <= 14; i++) {
      profiler.record({
        frameTimeMs: i,
        cpuUpdateMs: 1.5,
        physicsMs: 0.4,
        renderSubmitMs: 0.8,
        drawCalls: 20 + i,
        triangles: 1000 * i,
        geometryMemoryBytes: 64_000,
        textureMemoryBytes: 256_000,
      });
    }

    const summary = profiler.getSummary();
    expect(summary.sampleCount).toBe(10);
    expect(summary.avgFrameMs).toBeCloseTo(9.5, 4);
    expect(summary.maxFrameMs).toBeCloseTo(14, 4);
    expect(summary.p95FrameMs).toBeCloseTo(14, 4);
    expect(summary.fps).toBeCloseTo(1000 / 9.5, 2);
    expect(summary.avgCpuUpdateMs).toBeCloseTo(1.5, 4);
    expect(summary.avgPhysicsMs).toBeCloseTo(0.4, 4);
    expect(summary.avgRenderSubmitMs).toBeCloseTo(0.8, 4);
    expect(summary.lastDrawCalls).toBe(34);
    expect(summary.lastTriangles).toBe(14_000);
    expect(summary.totalGpuMemoryBytes).toBe(320_000);

    const history = new Float32Array(10);
    const copied = profiler.copyFrameTimeHistory(history);
    expect(copied).toBe(10);
    expect(Array.from(history)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  });

  it('tracks GPU timings, RT switches, FBO copies, rolling per-pass EMA breakdowns, and formats reports (ADR-0019)', () => {
    const profiler = new FrameProfiler(16);
    for (let i = 0; i < 4; i++) {
      profiler.record({
        frameTimeMs: 12,
        renderSubmitMs: 1.4,
        gpuFrameTimeMs: 3.2,
        drawCalls: 28,
        triangles: 9200,
        renderTargetSwitches: 7,
        framebufferCopies: 2,
        activeRenderTargets: 5,
        geometryMemoryBytes: 512_000,
        textureMemoryBytes: 2_048_000,
        passTimings: [
          {
            name: 'opaque',
            executed: true,
            cpuTimeMs: 0.6,
            gpuTimeMs: 1.8,
            drawCalls: 20,
            triangles: 8000,
          },
          {
            name: 'postprocess',
            executed: true,
            cpuTimeMs: 0.4,
            gpuTimeMs: 1.4,
            drawCalls: 1,
            triangles: 2,
          },
        ],
      });
    }

    const summary = profiler.getSummary();
    expect(summary.avgGpuFrameMs).toBeCloseTo(3.2, 4);
    expect(summary.lastRenderTargetSwitches).toBe(7);
    expect(summary.lastFramebufferCopies).toBe(2);
    expect(summary.lastActiveRenderTargets).toBe(5);
    expect(summary.passSummaries).toHaveLength(2);
    expect(summary.passSummaries[0]?.avgGpuMs).toBeCloseTo(1.8, 4);

    const report = profiler.formatReport();
    expect(report).toContain('GPU 3.20ms');
    expect(report).toContain('RT Switches 7');
    expect(report).toContain('[opaque]');
    expect(report).toContain('[postprocess]');
  });
});

describe('@ure/debug auditSceneSnapshot & DebugModule', () => {
  it('passes valid scenes and flags duplicate IDs, NaN transforms, inverted AABBs, and budget violations', () => {
    const okReport = auditSceneSnapshot(
      [
        {
          id: 'n1',
          name: 'Hero',
          worldMatrix: new Matrix4().makeTranslation(0, 1, 0),
          worldBounds: new AABB({ x: -1, y: 0, z: -1 }, { x: 1, y: 2, z: 1 }),
        },
        {
          id: 'n2',
          name: 'EmptyGroup',
          worldMatrix: new Matrix4(),
          worldBounds: new AABB(), // canonical empty AABB is valid
        },
      ],
      { drawCalls: 12, triangles: 5000, totalGpuMemoryBytes: 4 * 1024 * 1024 },
    );
    expect(okReport.passed).toBe(true);
    expect(okReport.errorCount).toBe(0);
    expect(okReport.warningCount).toBe(0);

    const nanMat = new Matrix4();
    nanMat.elements[12] = Number.NaN;
    const badReport = auditSceneSnapshot(
      [
        { id: 'dup', name: 'A', worldMatrix: new Matrix4() },
        {
          id: 'dup',
          name: 'B',
          worldMatrix: nanMat,
          worldBounds: new AABB({ x: 5, y: 0, z: 0 }, { x: 1, y: 2, z: 2 }),
        },
      ],
      { drawCalls: 300, triangles: 500_000, totalGpuMemoryBytes: 256 * 1024 * 1024 },
    );
    expect(badReport.passed).toBe(false);
    expect(badReport.errorCount).toBe(3); // DUPLICATE_NODE_ID + NON_FINITE_TRANSFORM + INVERTED_BOUNDS
    expect(badReport.warningCount).toBe(3); // 3 budget warnings
  });

  it('integrates DebugModule cleanly into Engine via DEBUG_TOKEN', async () => {
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine.registerModule(new DebugModule());
    await engine.initialize();

    const debug = engine.resolve(DEBUG_TOKEN);
    debug.draw.drawCross({ x: 0, y: 0, z: 0 });
    expect(debug.draw.lineCount).toBe(3);

    engine.dispose();
    expect(debug.draw.lineCount).toBe(0);
  });
});
