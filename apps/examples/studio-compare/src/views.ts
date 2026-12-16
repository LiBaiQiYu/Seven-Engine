import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Engine, LogLevel, type ViewportInput } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import { Matrix4, Vector3 } from '@ure/math';
import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { RendererModule, RENDERER_TOKEN, Material } from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';
import { targetY, fov, sky, ground, sun, pose, type Parts, type Settings } from './radio';

const rgb = (c: T.Color) => ({ r: c.r, g: c.g, b: c.b, a: 1 });
export async function setup(
  canvas: HTMLCanvasElement,
  reference: HTMLCanvasElement,
  parts: Parts,
  initialViewport: ViewportInput,
) {
  const engine = new Engine({
    config: { logLevel: LogLevel.Warn, qualityTier: 'quality', initialViewport },
  });
  engine
    .registerModule(
      new WebGL2BackendModule({
        canvas,
        contextAttributes: { alpha: false, antialias: false, depth: true },
      }),
    )
    .registerModule(new RendererModule());
  await engine.initialize();
  const renderer = engine.resolve(RENDERER_TOKEN),
    env = renderer.environment;
  const camera = new PerspectiveCamera({ fovY: (fov * Math.PI) / 180, near: 0.1, far: 100 });
  const aim = new Vector3(0, targetY, 0);
  env.sky.enabled = false;
  Object.assign(env.postProcess, {
    enabled: true,
    toneMapping: 'none',
    exposure: 1,
    contrast: 1,
    saturation: 1,
    vignette: 0,
    bloomEnabled: false,
    fxaaEnabled: false,
  });
  env.gtao.enabled = env.ssr.enabled = env.taa.enabled = env.volumetricFog.enabled = false;
  Object.assign(env.shadows, {
    technique: 'single-map',
    resolution: 2048,
    near: 0.1,
    far: 18,
    orthoExtent: 4,
    normalBias: 0.004,
    bias: 0.00028,
    pcfEnabled: true,
    contactShadowsEnabled: false,
  });
  env.shadows.target.set(0, 1, 0);
  Object.assign(env.sun.color, rgb(sun));
  env.sun.castShadow = true;
  Object.assign(env.ambient.skyColor, rgb(sky));
  Object.assign(env.ambient.groundColor, rgb(ground));
  const gl = new T.WebGLRenderer({ canvas: reference, alpha: false, antialias: false });
  gl.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(fov, 1, 0.1, 100);
  const direct = new T.DirectionalLight(sun),
    hemi = new T.HemisphereLight(sky, ground);
  direct.target.position.set(0, 1, 0);
  direct.castShadow = true;
  direct.shadow.mapSize.set(2048, 2048);
  Object.assign(direct.shadow.camera, {
    left: -4,
    right: 4,
    top: 4,
    bottom: -4,
    near: 0.1,
    far: 18,
  });
  direct.shadow.camera.updateProjectionMatrix();
  direct.shadow.normalBias = 0.004;
  direct.shadow.bias = -0.00028;
  scene.add(direct, direct.target, hemi);
  const items = parts.map(({ geometry: g, name: id, color, metal, rough }) => {
    const vertices = createInterleavedVertexBuffer(
      g.getAttribute('position').array,
      g.getAttribute('normal').array,
      g.getAttribute('uv').array,
    );
    const indices = Uint32Array.from({ length: vertices.vertexCount }, (_, i) => i);
    const mesh = renderer.uploadMesh(
      new Mesh(id, id, [new MeshPrimitive({ id, vertices, indices })]),
    );
    const material = new Material({
      id,
      shadingModel: 'pbr',
      baseColor: rgb(color),
      metallic: metal,
      roughness: rough,
      castShadow: id !== 'floor',
      receiveShadow: true,
    });
    const twin = new T.MeshStandardMaterial({ color, metalness: metal, roughness: rough });
    // Keep the hemisphere as the sole source of indirect diffuse on both sides.
    const maps = T.ShaderChunk.lights_fragment_maps;
    const diffuse = 'iblIrradiance += getIBLIrradiance( geometryNormal );';
    if (!maps.includes(diffuse)) throw Error('Check Three.js IBL shader after upgrade');
    twin.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_maps>',
        maps.replace(diffuse, ''),
      );
    };
    const object = new T.Mesh(g, twin);
    object.receiveShadow = true;
    object.castShadow = id !== 'floor';
    scene.add(object);
    return { mesh, material, twin, worldMatrix: new Matrix4() };
  });
  const shell = items.find((i) => i.material.id === 'shell');
  if (!shell) throw Error('Missing shell');
  const body = shell;
  let studio: T.WebGLRenderTarget | undefined;
  function resize(v: ViewportInput) {
    engine.resizeViewport(v);
    const vp = engine.getViewport();
    camera.applyViewport(vp);
    cam.aspect = vp.physicalWidth / vp.physicalHeight;
    cam.updateProjectionMatrix();
    gl.setSize(vp.physicalWidth, vp.physicalHeight, false);
    return vp;
  }
  function render(s: Settings, reflections: boolean, mode: string) {
    const { eye, light } = pose(s, cam.aspect);
    camera.position.set(...eye);
    camera.lookAt(aim);
    cam.position.set(...eye);
    cam.lookAt(0, targetY, 0);
    Object.assign(env.sun.direction, direct.position.set(...light).normalize());
    direct.position
      .set(...light)
      .normalize()
      .multiplyScalar(9)
      .add(direct.target.position);
    direct.intensity = env.sun.intensity = s.power;
    env.ambient.intensity = s.fill;
    hemi.intensity = Math.PI * s.fill;
    direct.castShadow = gl.shadowMap.enabled = env.shadows.enabled = s.shadow;
    body.twin.roughness = body.material.roughness = s.rough;
    env.ambient.iblIntensity = reflections ? 0.65 : 0;
    if (reflections && !studio) {
      const pmrem = new T.PMREMGenerator(gl),
        room = new RoomEnvironment();
      studio = pmrem.fromScene(room, 0.04);
      room.dispose();
      pmrem.dispose();
    }
    scene.environment = reflections && studio ? studio.texture : null;
    scene.environmentIntensity = 0.65;
    if (mode !== 'three')
      renderer.renderFrame(camera.getViewSnapshot(), engine.getViewport(), items);
    if (mode !== 'seven') gl.render(scene, cam);
  }
  return {
    resize,
    render,
    dispose() {
      for (const p of parts) p.geometry.dispose();
      for (const i of items) i.twin.dispose();
      direct.shadow.dispose();
      studio?.dispose();
      gl.dispose();
      engine.dispose();
    },
  };
}
