import type { ViewportMetrics } from '@ure/core';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { createDefaultEnvironment, type IRenderBackend } from '@ure/renderer-core';

const markers = [
  [-0.76, 0.71, 0.15, 0.91, 0.78],
  [0.76, 0.71, 1, 0.62, 0.23],
  [-0.76, -0.71, 0.67, 0.44, 1],
  [0.76, -0.71, 1, 0.18, 0.18],
] as const;
const background = { r: 0.035, g: 0.06, b: 0.1, a: 1 };

export function drawScene(
  backend: IRenderBackend,
  viewport: ViewportMetrics,
  wire: boolean,
  depthTest: boolean,
) {
  const { physicalWidth: w, physicalHeight: h } = viewport;
  const aspect = w / h;
  const near = 1,
    far = 9;
  const vp = new Matrix4().orthographic(-aspect, aspect, -1, 1, near, far, backend.clipDepth);
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix: vp,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: new Vector3(),
    near,
    far,
  };
  const environment = createDefaultEnvironment();
  const data: number[] = [];
  function submit() {
    backend.drawDebugLines({
      camera,
      environment,
      applyOutputEncoding: false,
      batch: { vertices: new Float32Array(data), vertexCount: data.length / 7, depthTest },
    });
    data.length = 0;
  }
  backend.resize(w, h);
  backend.beginFrame(viewport, {
    clearColor: true,
    clearDepth: true,
    color: background,
    depth: 0.5,
  });
  for (const [x, y, r, g, b] of markers) {
    const z = x > 0 && y < 0 ? -7 : -2;
    for (let i = -Math.ceil(h * 0.035); i <= Math.ceil(h * 0.035); i++) {
      const row = y + (i * 2) / h;
      data.push(x * aspect - 0.07, row, z, r, g, b, 1, x * aspect + 0.07, row, z, r, g, b, 1);
    }
  }
  submit();
  if (wire) {
    // Project an isometric wire cage. The raised corner identifies the upper face.
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      for (const side of [-1, 1]) {
        const x = side * 0.58 * t,
          y = 0.63 - 0.28 * t;
        data.push(
          x,
          y,
          -3,
          0.25,
          0.84,
          0.98,
          1,
          x - side * 0.58,
          y - 0.28,
          -3,
          0.25,
          0.84,
          0.98,
          1,
        );
        data.push(
          x,
          0.07 + 0.28 * t,
          -3,
          0.28,
          0.53,
          0.94,
          1,
          x,
          -0.62 + 0.28 * t,
          -3,
          0.28,
          0.53,
          0.94,
          1,
        );
        data.push(
          0,
          0.07 - 0.69 * t,
          -3,
          0.28,
          0.53,
          0.94,
          1,
          side * 0.58,
          0.35 - 0.69 * t,
          -3,
          0.28,
          0.53,
          0.94,
          1,
        );
      }
    }
    submit();
  }
  backend.endFrame();
}

export function checkMarkers(ctx: CanvasRenderingContext2D, depth: boolean, wire: boolean) {
  const { width, height } = ctx.canvas;
  // Allow line rasterization to differ by a pixel across graphics APIs.
  const center = ctx.getImageData(Math.floor(width / 2) - 3, Math.floor(height / 2) - 3, 7, 7).data;
  const hasWire = center.some((channel, index) => index % 4 === 2 && channel > 180);
  if (hasWire !== wire) throw new Error(wire ? '中心线框缺失' : '关闭线框后仍有残留');
  for (const [x, y, r, g, b] of markers) {
    const px = Math.floor(((x + 1) * width) / 2),
      py = Math.floor(((1 - y) * height) / 2);
    const actual = ctx.getImageData(px, py, 1, 1).data;
    const expected =
      depth && x > 0 && y < 0 ? [background.r, background.g, background.b] : [r, g, b];
    if (expected.some((v, i) => Math.abs(v * 255 - (actual[i] ?? 0)) > 10)) {
      throw new Error(
        `像素 (${px}, ${py}) 预期 RGB ${expected.map((v) => Math.round(v * 255))}，实际 ${actual.slice(0, 3)}`,
      );
    }
  }
}
