import { OrthographicCamera, PerspectiveCamera } from '@ure/camera';
import type { ViewportMetrics } from '@ure/core';
import { createBoxGeometry, createSpriteQuadGeometry } from '@ure/geometry';
import { Matrix4, Ray, Vector3 } from '@ure/math';
import { type ForwardRenderer, Material } from '@ure/renderer-core';

export type Dimension = '2d' | 'layers' | 'mesh';

// Two small procedural prints. The artwork is sampled by the sprite material.
function printTexture(renderer: ForwardRenderer, cool: boolean) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      const radius = Math.hypot(u - (cool ? 0.65 : 0.35), v - 0.67);
      const ridge = 0.26 + 0.11 * Math.sin(6 * u + Number(cool)) + 0.07 * Math.sin(13 * u);
      const light = radius < 0.135 || (radius < 0.23 && radius > 0.22) || (v < 0.15 && y % 6 === 2);
      const shade = v < ridge ? 0.28 : 0.55 + 0.44 * v;
      const i = (y * size + x) * 4;
      data[i] = light ? 255 : (cool ? 10 : 255) * shade;
      data[i + 1] = light ? 222 : (cool ? 126 : 56) * shade;
      data[i + 2] = light ? 160 : (cool ? 255 : 28) * shade;
      data[i + 3] = 255;
    }
  }
  return renderer.uploadTexture({ id: cool ? 'night' : 'day', width: size, height: size, data });
}

export function createDimensionScene(renderer: ForwardRenderer, mode: Dimension) {
  const mesh = mode === 'mesh',
    layers = mode === 'layers';
  const camera = mesh
    ? new PerspectiveCamera({
        position: new Vector3(3, 2.6, 7),
        fovY: 0.76,
        fovFitMode: 'horizontal-min',
        referenceAspect: 1,
      })
    : new OrthographicCamera({ orthoSize: 3, fitMode: 'contain' });
  camera.setClipDepth(renderer.backend.clipDepth);
  renderer.environment.shadows.enabled = false;
  renderer.environment.sky.enabled = false;
  const geometry = mesh
    ? createBoxGeometry({ width: 1.9, height: 1.9, depth: 1.9 })
    : createSpriteQuadGeometry({ width: layers ? 3 : 2.4, height: 3.2 });
  const handle = renderer.uploadMesh(geometry);
  const objects = [false, true].map((cool) => {
    const id = cool ? 'blue' : 'red';
    const material = new Material({
      id,
      shadingModel: mesh ? 'pbr' : 'unlit',
      roughness: 0.58,
      baseColorTexture: mesh ? null : printTexture(renderer, cool),
    });
    return {
      id,
      mesh: handle,
      material,
      worldMatrix: new Matrix4(),
      worldBounds: geometry.bounds.clone(),
    };
  });
  const ray = new Ray();
  let reversed = false;
  function position() {
    for (const object of objects) {
      const sign = object.id === 'red' ? -1 : 1;
      const z = layers ? sign * (reversed ? -0.7 : 0.7) : 0;
      object.worldMatrix.makeTranslation(
        sign * (layers ? 0.94 : 1.35),
        layers ? sign * 0.54 : 0,
        z,
      );
      object.worldBounds.copy(geometry.bounds).transformByMatrix4(object.worldMatrix);
    }
  }
  function select(id: string) {
    for (const o of objects) {
      const brightness = id && o.id !== id ? 0.28 : 1;
      const color = o.material.baseColor;
      if (!mesh) color.set(brightness, brightness, brightness);
      else if (o.id === 'blue') color.set(0.025 * brightness, 0.23 * brightness, brightness);
      else color.set(brightness, 0.07 * brightness, 0.035 * brightness);
    }
  }
  position();
  select('');
  return {
    refreshHandles() {
      const restored = renderer.getMeshHandle(geometry.id);
      if (!restored) throw Error('Missing restored mesh');
      for (const object of objects) {
        object.mesh = restored;
        const texture = object.material.baseColorTexture;
        if (texture)
          object.material.baseColorTexture = renderer.getTextureHandle(texture.id) ?? null;
      }
    },
    draw(vp: ViewportMetrics) {
      camera.applyViewport(vp);
      const stats = renderer.renderFrame(camera.getViewSnapshot(), vp, objects);
      return stats.drawCalls;
    },
    pick(x: number, y: number, vp: ViewportMetrics) {
      camera.applyViewport(vp).screenToRay(x, y, vp, ray);
      let nearest = Infinity,
        id = '';
      for (const object of objects) {
        // Axis-aligned boxes and opaque XY quads have exact bounds for these rays.
        const distance = ray.intersectAABB(object.worldBounds);
        if (distance !== null && distance < nearest) {
          nearest = distance;
          id = object.id;
        }
      }
      select(id);
      return id;
    },
    swap() {
      reversed = !reversed;
      position();
      select('');
    },
  };
}
