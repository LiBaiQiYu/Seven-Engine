import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createSphereGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { ForwardRenderer, Material } from '@ure/renderer-core';
import { WebGL2Backend } from '@ure/renderer-webgl2';
import { openWebGpuSession } from '@ure/renderer-webgpu';

const motion = new globalThis.URLSearchParams(globalThis.location.search).has('motion');
const steps = [0.04, 0.1, 0.2, 0.25, 0.31, 0.5];
function canvas(w, h) {
  const c = globalThis.document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

async function sweep(gpu, size, distance) {
  const half = motion ? 16 : 10;
  const offset = (size - 21) / 2;
  const c = canvas(size, size);
  const errors = [];
  const session = gpu ? await openWebGpuSession(c, (e) => errors.push(e)) : null;
  const backend =
    session?.backend ??
    new WebGL2Backend({
      canvas: c,
      contextAttributes: { alpha: false, antialias: false, depth: true },
    });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  try {
    const vp = computeViewportMetrics(
      { logicalWidth: size, logicalHeight: size, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    backend.resize(size, size);
    const eye = new Vector3(0, 0, distance);
    const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
    const proj = new Matrix4().perspective(0.58, 1, 0.1, 30, backend.clipDepth);
    const matrix = new Matrix4().multiplyMatrices(proj, view);
    const camera = {
      viewMatrix: view,
      projectionMatrix: proj,
      viewProjectionMatrix: matrix,
      frustum: new Frustum().setFromViewProjection(matrix),
      worldPosition: eye,
      near: 0.1,
      far: 30,
    };
    const env = renderer.environment;
    env.sky.enabled =
      env.shadows.enabled =
      env.taa.enabled =
      env.ssr.enabled =
      env.gtao.enabled =
      env.volumetricFog.enabled =
        false;
    Object.assign(env.postProcess, {
      enabled: true,
      bloomEnabled: false,
      fxaaEnabled: false,
      dofEnabled: false,
      toneMapping: 'reinhard',
      exposure: 1,
      vignette: 0,
      ...(motion ? { contrast: 1, saturation: 1 } : {}),
    });
    env.sun.intensity = motion ? 0.06 : 2;
    env.ambient.intensity = motion ? 0 : 0.18;
    env.ambient.iblIntensity = 0;
    const material = new Material({
      id: 'ggx-test',
      shadingModel: 'pbr',
      metallic: motion ? 1 : 0.35,
      baseColor: { r: 0.52, g: 0.21, b: 0.06, a: 1 },
    });
    const mesh = renderer.uploadMesh(
      createSphereGeometry({ radius: 1, widthSegments: 128, heightSegments: 96 }),
    );
    const items = [{ mesh, material, worldMatrix: new Matrix4() }];
    const strip = canvas(steps.length * size, size);
    const dest = strip.getContext('2d');
    const rows = [];
    for (const [i, r] of steps.entries()) {
      material.roughness = r;
      const peaks = [],
        sums = [],
        times = [];
      for (let k = -half; k <= half; k++) {
        const angle = k * (motion ? 0.01 : 0.004);
        Object.assign(env.sun.direction, {
          x: Math.sin(angle),
          y: motion ? 0.47 * Math.sin(angle) : 0,
          z: Math.cos(angle),
        });
        const start = globalThis.performance.now();
        const draw = () => {
          renderer.renderFrame(camera, vp, items);
          dest.drawImage(c, i * size, 0);
        };
        if (session) await session.validate(draw);
        else draw();
        if (errors.length) throw Error(errors.join(' '));
        const pixels = dest.getImageData(i * size + offset, offset, 21, 21).data;
        times.push(globalThis.performance.now() - start);
        let peak = 0,
          sum = 0;
        for (let j = 0; j < pixels.length; j += 4) {
          // Keep the motion sample inside the smallest sphere at 81px, distance 10.
          const x = ((j / 4) % 21) - 10;
          const y = Math.floor(j / 84) - 10;
          if (motion && x * x + y * y > 100) continue;
          peak = Math.max(peak, pixels[j + 1]);
          sum += pixels[j + 1];
        }
        sums.push(sum);
        peaks.push(peak);
      }
      if (Math.max(...peaks) === 0) throw Error('Empty sphere ' + [gpu, size, distance, r]);
      rows.push({
        r,
        peaks,
        sums,
        maxStep: Math.max(...peaks.slice(1).map((p, j) => Math.abs(p - peaks[j]))),
        medianMs: times.sort((a, b) => a - b)[half],
      });
    }
    return {
      backend: gpu ? 'WebGPU' : 'WebGL2',
      size,
      distance,
      adapter: session?.adapter,
      rows,
      image: strip.toDataURL(),
    };
  } finally {
    renderer.dispose();
    if (session) session.dispose();
    else backend.dispose();
  }
}

export async function capture() {
  const results = [];
  for (const [size, distance] of motion
    ? [
        [81, 4],
        [81, 10],
        [161, 4],
        [161, 10],
      ]
    : [[161, 4]]) {
    for (const gpu of [false, true]) results.push(await sweep(gpu, size, distance));
  }
  if (!motion) return results;
  const { checkTransition } = await import('./specular-transition.mjs');
  return { runs: results, transition: await checkTransition() };
}
