import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  createDefaultEnvironment,
  invertMat4ToArray,
  resolveMotionBlurSamples,
  resolveMotionBlurStrength,
  type RenderCameraView,
} from '../src';
import { FrameCameraShadowPrep } from '../src/frame-camera-prep';

function cameraAt(z: number, x: number = 0): RenderCameraView {
  const position = new Vector3(x, 1, z);
  const viewMatrix = new Matrix4().lookAt(position, new Vector3(x * 0.4, 0, 0), Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.1,
    far: 100,
  };
}

const vp = computeViewportMetrics(
  { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 1 },
  QUALITY_PRESETS.balanced,
);

describe('Camera motion blur configuration & matrix inversion (ADR-0129)', () => {
  it('clamps shutter strength and sample count deterministically', () => {
    const config = createDefaultEnvironment().postProcess;
    expect(resolveMotionBlurStrength(config)).toBe(0);
    config.motionBlur = 0.5;
    expect(resolveMotionBlurStrength(config)).toBe(0.5);
    config.motionBlur = 2;
    expect(resolveMotionBlurStrength(config)).toBe(1);
    config.motionBlur = -3;
    expect(resolveMotionBlurStrength(config)).toBe(0);
    config.motionBlur = Number.NaN;
    expect(resolveMotionBlurStrength(config)).toBe(0);
    expect(resolveMotionBlurSamples(undefined)).toBe(8);
    expect(resolveMotionBlurSamples(1)).toBe(2);
    expect(resolveMotionBlurSamples(64)).toBe(16);
    expect(resolveMotionBlurSamples(9.9)).toBe(9);
  });

  it('inverts general column-major matrices into a Float32Array and rejects singular input', () => {
    const rotation = new Matrix4().lookAt(
      new Vector3(1, 2, 3),
      new Vector3(0, 2, 3),
      new Vector3(0, 1, 0),
    );
    const src = new Matrix4()
      .makeTranslation(3, -4, 2)
      .multiply(rotation)
      .multiply(new Matrix4().perspective(degToRad(55), 1.5, 0.25, 180));
    const inv = new Float32Array(16);
    expect(invertMat4ToArray(src.elements, inv)).toBe(true);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          sum += (src.elements[k * 4 + r] ?? 0) * (inv[c * 4 + k] ?? 0);
        }
        expect(sum).toBeCloseTo(r === c ? 1 : 0, 4);
      }
    }
    const out = new Float32Array(16).fill(7);
    expect(invertMat4ToArray(new Float32Array(16), out)).toBe(false);
    expect(out[0]).toBe(7);
  });

  it('tracks previous unjittered camera view-projection and resets first-frame state', () => {
    const prep = new FrameCameraShadowPrep();
    const env = createDefaultEnvironment();
    env.taa.enabled = true;
    const cam0 = cameraAt(8, 0);
    const cam1 = cameraAt(6, 0.4);
    const first = prep.resolveMainCamera(cam0, vp, env, true);
    expect(first.hasPreviousCamera).toBe(false);
    expect(first.previousViewProjectionMatrix).toBeUndefined();
    expect(first.frameIndex).toBe(0);
    const prev0 = new Matrix4();
    const second = prep.resolveMainCamera(cam1, vp, env, true);
    expect(second.hasPreviousCamera).toBe(true);
    expect(second.previousViewProjectionMatrix).toBeDefined();
    if (second.previousViewProjectionMatrix) {
      prev0.copy(second.previousViewProjectionMatrix);
    }
    expect(Array.from(prev0.elements)).toEqual(Array.from(cam0.viewProjectionMatrix.elements));
    expect(second.frameIndex).toBe(1);
    // The jittered current camera differs from the unjittered matrix stored for next frame.
    expect(second.mainCamera.viewProjectionMatrix.elements[0]).not.toBe(
      cam1.viewProjectionMatrix.elements[0],
    );
    const third = prep.resolveMainCamera(cameraAt(5, 0.6), vp, env, true);
    expect(third.previousViewProjectionMatrix?.elements[12]).toBe(
      cam1.viewProjectionMatrix.elements[12],
    );
    expect(third.previousViewProjectionMatrix?.elements[14]).toBe(
      cam1.viewProjectionMatrix.elements[14],
    );
  });

  it('passes previous camera history to post-process when only motion blur is enabled', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.taa.enabled = false;
    renderer.environment.postProcess.enabled = true;
    renderer.environment.postProcess.motionBlur = 0.65;
    renderer.environment.postProcess.motionBlurSamples = 10;
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'mb.box' }));
    const mat = new Material({ id: 'mb.mat', shadingModel: 'pbr' });
    const items = [{ mesh: box, material: mat, worldMatrix: new Matrix4() }];

    renderer.renderFrame(cameraAt(8), vp, items);
    expect(backend.lastPostProcessTaa).not.toBeNull();
    expect(backend.lastPostProcessTaa?.hasPreviousCamera).toBe(false);
    expect(backend.lastPostProcessTaa?.previousViewProjectionMatrix).toBeUndefined();

    renderer.renderFrame(cameraAt(7, 0.25), vp, items);
    expect(backend.lastPostProcessTaa?.hasPreviousCamera).toBe(true);
    expect(backend.lastPostProcessTaa?.previousViewProjectionMatrix?.elements[12]).toBe(
      cameraAt(8).viewProjectionMatrix.elements[12],
    );
    renderer.renderFrame(cameraAt(6, 0.5), vp, items);
    expect(backend.lastPostProcessTaa?.previousViewProjectionMatrix?.elements[12]).toBe(
      cameraAt(7, 0.25).viewProjectionMatrix.elements[12],
    );
    renderer.dispose();
  });
});
