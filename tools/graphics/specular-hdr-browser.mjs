import { createSphereGeometry } from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import {
  FRAME_HALF,
  HDR_CASES,
  ROUGHNESS_LEVELS,
  compareFrameToReference,
  compareSequences,
  frameState,
  renderReferenceFrame,
  summarizeSequence,
} from './specular-hdr-reference.mjs';

const FOV_Y = 0.58;
const NEAR = 0.1;
const FAR = 60;
const BASE_COLOR = [0.52, 0.21, 0.06];
const SUN_COLOR = [1.0, 0.96, 0.9];
const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

function extractBlock(source, startPattern, label) {
  const match = startPattern.exec(source);
  if (!match) throw Error('Missing production block: ' + label);
  const start = match.index;
  let depth = 0;
  let opened = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') {
      depth++;
      opened = true;
    } else if (ch === '}') {
      depth--;
      if (opened && depth === 0) return source.slice(start, i + 1);
    }
  }
  throw Error('Unterminated production block: ' + label);
}

function extractProductionGlsl() {
  const piLine = PBR_FRAGMENT_SHADER.match(/const float PI\s*=\s*[^;]+;/);
  if (!piLine) throw Error('Missing GLSL PI constant');
  return [
    piLine[0],
    extractBlock(PBR_FRAGMENT_SHADER, /float specularAlphaFloor\(/, 'glsl specularAlphaFloor'),
    extractBlock(
      PBR_FRAGMENT_SHADER,
      /float filterDirectRoughness\(/,
      'glsl filterDirectRoughness',
    ),
    extractBlock(PBR_FRAGMENT_SHADER, /float distributionGGX\(/, 'glsl distributionGGX'),
    extractBlock(PBR_FRAGMENT_SHADER, /float visibilitySmithGGX\(/, 'glsl visibilitySmithGGX'),
    extractBlock(PBR_FRAGMENT_SHADER, /vec3 fresnelSchlick\(/, 'glsl fresnelSchlick'),
    extractBlock(PBR_FRAGMENT_SHADER, /vec3 evaluateDirectPbr\(/, 'glsl evaluateDirectPbr'),
  ].join('\n');
}

function extractProductionWgsl() {
  return [
    extractBlock(WGSL_PBR_SHADER, /fn visibilitySmithGGX\(/, 'wgsl visibilitySmithGGX'),
    extractBlock(WGSL_PBR_SHADER, /fn distributionGGX\(/, 'wgsl distributionGGX'),
    extractBlock(WGSL_PBR_SHADER, /fn fresnelSchlick\(/, 'wgsl fresnelSchlick'),
    extractBlock(WGSL_PBR_SHADER, /fn brdf\(/, 'wgsl brdf'),
    extractBlock(WGSL_PBR_SHADER, /fn specularAlphaFloor\(/, 'wgsl specularAlphaFloor'),
    extractBlock(WGSL_PBR_SHADER, /fn filterDirectRoughness\(/, 'wgsl filterDirectRoughness'),
  ].join('\n');
}

function buildSphereMeshData() {
  const mesh = createSphereGeometry({ radius: 1, widthSegments: 128, heightSegments: 96 });
  const prim = mesh.primitives[0];
  if (!prim) throw Error('Missing sphere primitive');
  const vbuf = prim.vertices;
  const posAttr = vbuf.attributes.find((a) => a.semantic === 'POSITION');
  const normAttr = vbuf.attributes.find((a) => a.semantic === 'NORMAL');
  if (!posAttr || !normAttr) throw Error('Missing sphere vertex attributes');
  const strideF = vbuf.strideBytes / 4;
  const posOff = posAttr.offsetBytes / 4;
  const normOff = normAttr.offsetBytes / 4;
  const interleaved = new Float32Array(vbuf.vertexCount * 6);
  for (let i = 0; i < vbuf.vertexCount; i++) {
    const base = i * strideF;
    interleaved[i * 6] = vbuf.data[base + posOff];
    interleaved[i * 6 + 1] = vbuf.data[base + posOff + 1];
    interleaved[i * 6 + 2] = vbuf.data[base + posOff + 2];
    interleaved[i * 6 + 3] = vbuf.data[base + normOff];
    interleaved[i * 6 + 4] = vbuf.data[base + normOff + 1];
    interleaved[i * 6 + 5] = vbuf.data[base + normOff + 2];
  }
  const indices =
    prim.indices instanceof Uint32Array ? prim.indices : new Uint32Array(prim.indices ?? []);
  return { interleaved, indices };
}

function makeCameraMatrices(distance, clipDepth) {
  const eye = new Vector3(0, 0, distance);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(FOV_Y, 1, NEAR, FAR, clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return { eye, vp };
}

function variantFloorGlsl(mode) {
  if (mode === 'filtered') return 'float alphaFloor = specularAlphaFloor(geomN);';
  if (mode === 'unfiltered') return 'float alphaFloor = 0.0;';
  if (mode === 'var1x') {
    return 'vec3 dx = dFdx(geomN); vec3 dy = dFdy(geomN); float alphaFloor = sqrt(min((dot(dx, dx) + dot(dy, dy)) / 12.0, 0.01));';
  }
  if (mode === 'var05x') {
    return 'vec3 dx = dFdx(geomN); vec3 dy = dFdy(geomN); float alphaFloor = sqrt(min((dot(dx, dx) + dot(dy, dy)) / 24.0, 0.01));';
  }
  throw Error('Unknown mode ' + mode);
}

function variantFloorWgsl(mode) {
  if (mode === 'filtered') return 'let alphaFloor = specularAlphaFloor(geomN);';
  if (mode === 'unfiltered') return 'let alphaFloor = 0.0;';
  if (mode === 'var1x') {
    return 'let dx = dpdx(geomN); let dy = dpdy(geomN); let alphaFloor = sqrt(min((dot(dx, dx) + dot(dy, dy)) / 12.0, 0.01));';
  }
  if (mode === 'var05x') {
    return 'let dx = dpdx(geomN); let dy = dpdy(geomN); let alphaFloor = sqrt(min((dot(dx, dx) + dot(dy, dy)) / 24.0, 0.01));';
  }
  throw Error('Unknown mode ' + mode);
}

function createWebGL2Probe(mesh) {
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: true,
    preserveDrawingBuffer: false,
  });
  if (!gl) throw Error('WebGL2 unavailable');
  const floatExt = gl.getExtension('EXT_color_buffer_float');
  if (!floatExt) throw Error('EXT_color_buffer_float unavailable');
  const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
  const device = debugExt ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) : 'unknown';
  if (!device || SOFTWARE_RE.test(device)) throw Error('WebGL2 software device: ' + device);
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

  const prodChunk = extractProductionGlsl();
  const vsSource = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
uniform mat4 u_vp;
uniform vec3 u_center;
out vec3 v_worldPos;
out vec3 v_worldNormal;
void main() {
  vec3 wp = a_position + u_center;
  v_worldPos = wp;
  v_worldNormal = a_normal;
  gl_Position = u_vp * vec4(wp, 1.0);
}`;

  function compileProgram(mode) {
    const useFilter = mode !== 'unfiltered';
    const fsSource = `#version 300 es
precision highp float;
in vec3 v_worldPos;
in vec3 v_worldNormal;
uniform vec3 u_cameraPos;
uniform vec3 u_sunDir;
uniform vec3 u_sunRadiance;
uniform vec3 u_baseColor;
uniform float u_roughness;
layout(location = 0) out vec4 outColor;
${prodChunk}
void main() {
  vec3 geomN = normalize(v_worldNormal);
  if (!gl_FrontFacing) geomN = -geomN;
  ${useFilter ? variantFloorGlsl(mode) : ''}
  float directRough = ${useFilter ? 'filterDirectRoughness(u_roughness, alphaFloor)' : 'u_roughness'};
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 L = normalize(u_sunDir);
  vec3 Lo = evaluateDirectPbr(geomN, V, L, u_sunRadiance, u_baseColor, 1.0, directRough, u_baseColor);
  outColor = vec4(Lo, 1.0);
}`;
    const prog = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vsSource],
      [gl.FRAGMENT_SHADER, fsSource],
    ]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw Error('GLSL compile failed: ' + log);
      }
      gl.attachShader(prog, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw Error('GLSL link failed: ' + gl.getProgramInfoLog(prog));
    }
    return {
      prog,
      uVp: gl.getUniformLocation(prog, 'u_vp'),
      uCenter: gl.getUniformLocation(prog, 'u_center'),
      uCam: gl.getUniformLocation(prog, 'u_cameraPos'),
      uSunDir: gl.getUniformLocation(prog, 'u_sunDir'),
      uSunRad: gl.getUniformLocation(prog, 'u_sunRadiance'),
      uBase: gl.getUniformLocation(prog, 'u_baseColor'),
      uRough: gl.getUniformLocation(prog, 'u_roughness'),
    };
  }

  const programs = {
    filtered: compileProgram('filtered'),
    unfiltered: compileProgram('unfiltered'),
    var1x: compileProgram('var1x'),
    var05x: compileProgram('var05x'),
  };

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.interleaved, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  const targets = new Map();
  function getTarget(size) {
    let t = targets.get(size);
    if (t) return t;
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const color = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, size, size);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, size, size);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw Error('WebGL2 RGBA32F framebuffer incomplete');
    }
    t = { fbo, color, depth, rgba: new Float32Array(size * size * 4) };
    targets.set(size, t);
    return t;
  }

  function renderFrame(mode, config, roughness, k) {
    const p = programs[mode];
    const target = getTarget(config.size);
    const { eye, vp } = makeCameraMatrices(config.distance, 'minus-one-to-one');
    const state = frameState(config, k);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, config.size, config.size);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(p.prog);
    gl.uniformMatrix4fv(p.uVp, false, vp.elements);
    gl.uniform3f(p.uCenter, state.center[0], state.center[1], state.center[2]);
    gl.uniform3f(p.uCam, eye.x, eye.y, eye.z);
    gl.uniform3f(p.uSunDir, state.sunDir[0], state.sunDir[1], state.sunDir[2]);
    gl.uniform3f(
      p.uSunRad,
      SUN_COLOR[0] * config.intensity,
      SUN_COLOR[1] * config.intensity,
      SUN_COLOR[2] * config.intensity,
    );
    gl.uniform3f(p.uBase, BASE_COLOR[0], BASE_COLOR[1], BASE_COLOR[2]);
    gl.uniform1f(p.uRough, roughness);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
    gl.readPixels(0, 0, config.size, config.size, gl.RGBA, gl.FLOAT, target.rgba);
    const err = gl.getError();
    if (err) throw Error('WebGL2 error ' + err);
    // Flip bottom-up WebGL2 rows to top-down Float64 RGB.
    const out = new Float64Array(config.size * config.size * 3);
    const size = config.size;
    for (let y = 0; y < size; y++) {
      const srcRow = (size - 1 - y) * size * 4;
      const dstRow = y * size * 3;
      for (let x = 0; x < size; x++) {
        out[dstRow + x * 3] = target.rgba[srcRow + x * 4];
        out[dstRow + x * 3 + 1] = target.rgba[srcRow + x * 4 + 1];
        out[dstRow + x * 3 + 2] = target.rgba[srcRow + x * 4 + 2];
      }
    }
    return out;
  }

  async function benchmarkCost() {
    const size = 512;
    const drawsPerSample = 24;
    const rounds = 7;
    const target = getTarget(size);
    const { eye, vp } = makeCameraMatrices(1.45, 'minus-one-to-one');
    const runDraws = (mode) => {
      const p = programs[mode];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, size, size);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.uVp, false, vp.elements);
      gl.uniform3f(p.uCenter, 0, 0, 0);
      gl.uniform3f(p.uCam, eye.x, eye.y, eye.z);
      gl.uniform3f(p.uSunDir, 0.1, 0.05, 0.9937);
      gl.uniform3f(p.uSunRad, SUN_COLOR[0] * 0.5, SUN_COLOR[1] * 0.5, SUN_COLOR[2] * 0.5);
      gl.uniform3f(p.uBase, BASE_COLOR[0], BASE_COLOR[1], BASE_COLOR[2]);
      gl.uniform1f(p.uRough, 0.04);
      gl.bindVertexArray(vao);
      for (let i = 0; i < drawsPerSample; i++) {
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
      }
    };
    const measureOne = async (mode) => {
      let query = null;
      if (timerExt) {
        query = gl.createQuery();
        gl.beginQuery(timerExt.TIME_ELAPSED_EXT, query);
      }
      const t0 = globalThis.performance.now();
      runDraws(mode);
      if (timerExt && query) gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      gl.finish();
      const wallMs = globalThis.performance.now() - t0;
      let gpuMs = null;
      if (timerExt && query) {
        for (let spin = 0; spin < 200; spin++) {
          if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
          await new Promise((r) => globalThis.setTimeout(r, 1));
        }
        const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
        if (!disjoint && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          gpuMs = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        }
        gl.deleteQuery(query);
      }
      return { wallMs, gpuMs };
    };
    // Warmup both programs.
    await measureOne('unfiltered');
    await measureOne('filtered');
    const samples = { unfiltered: [], filtered: [] };
    for (let r = 0; r < rounds; r++) {
      const order = r % 2 === 0 ? ['unfiltered', 'filtered'] : ['filtered', 'unfiltered'];
      for (const m of order) samples[m].push(await measureOne(m));
    }
    return summarizeBench('webgl2', device, Boolean(timerExt), size, drawsPerSample, samples);
  }

  return {
    backend: 'webgl2',
    device,
    format: 'RGBA32F',
    renderFrame,
    benchmarkCost,
    dispose() {
      for (const t of targets.values()) {
        gl.deleteTexture(t.color);
        gl.deleteRenderbuffer(t.depth);
        gl.deleteFramebuffer(t.fbo);
      }
      for (const p of Object.values(programs)) gl.deleteProgram(p.prog);
      gl.deleteBuffer(vbo);
      gl.deleteBuffer(ibo);
      gl.deleteVertexArray(vao);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

async function createWebGPUProbe(mesh) {
  const { navigator, GPUBufferUsage, GPUTextureUsage, GPUMapMode, GPUQueryType } = globalThis;
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU adapter unavailable');
  const info = adapter.info;
  const deviceName =
    [info?.vendor, info?.architecture, info?.device, info?.description].filter(Boolean).join(' ') ||
    'unknown';
  const fallback = info?.isFallbackAdapter ?? adapter.isFallbackAdapter;
  if (fallback || SOFTWARE_RE.test(deviceName)) {
    throw Error('WebGPU software/fallback device: ' + deviceName);
  }
  const hasTimestamp = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({
    requiredFeatures: hasTimestamp ? ['timestamp-query'] : [],
  });
  const prodChunk = extractProductionWgsl();

  function buildPipeline(mode) {
    const useFilter = mode !== 'unfiltered';
    const code = `
struct ProbeU {
  vp: mat4x4f,
  center: vec4f,
  camera: vec4f,
  sunDir: vec4f,
  sunRad: vec4f,
  base: vec4f,
}
@group(0) @binding(0) var<uniform> pu: ProbeU;
struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
}
@vertex fn vs(@location(0) pos: vec3f, @location(1) norm: vec3f) -> VOut {
  let wp = pos + pu.center.xyz;
  return VOut(pu.vp * vec4f(wp, 1.0), wp, norm);
}
${prodChunk}
@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let geomN = select(-normalize(in.normal), normalize(in.normal), front);
  ${useFilter ? variantFloorWgsl(mode) : ''}
  let directRough = ${useFilter ? 'filterDirectRoughness(pu.base.w, alphaFloor)' : 'pu.base.w'};
  let v = normalize(pu.camera.xyz - in.world);
  let l = normalize(pu.sunDir.xyz);
  let lo = brdf(geomN, v, l, pu.base.xyz, 1.0, directRough, pu.sunRad.xyz, pu.base.xyz);
  return vec4f(lo, 1.0);
}`;
    const module = device.createShaderModule({ code });
    return device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 24,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba32float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
  }

  const pipelines = {
    filtered: buildPipeline('filtered'),
    unfiltered: buildPipeline('unfiltered'),
    var1x: buildPipeline('var1x'),
    var05x: buildPipeline('var05x'),
  };

  const vb = device.createBuffer({
    size: mesh.interleaved.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vb, 0, mesh.interleaved);
  const ib = device.createBuffer({
    size: mesh.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(ib, 0, mesh.indices);
  const ub = device.createBuffer({
    size: 36 * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const bindGroups = Object.fromEntries(
    Object.entries(pipelines).map(([k, pipe]) => [
      k,
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: ub } }],
      }),
    ]),
  );

  const targets = new Map();
  function getTarget(size) {
    let t = targets.get(size);
    if (t) return t;
    const bytesPerRow = Math.ceil((size * 16) / 256) * 256;
    const color = device.createTexture({
      size: [size, size],
      format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const depth = device.createTexture({
      size: [size, size],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const readback = device.createBuffer({
      size: bytesPerRow * size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    t = {
      color,
      colorView: color.createView(),
      depth,
      depthView: depth.createView(),
      readback,
      bytesPerRow,
    };
    targets.set(size, t);
    return t;
  }

  const uniformData = new Float32Array(36);

  async function renderRaw(mode, size, distance, intensity, roughness, state) {
    const target = getTarget(size);
    const { eye, vp } = makeCameraMatrices(distance, 'zero-to-one');
    uniformData.set(vp.elements, 0);
    uniformData.set([state.center[0], state.center[1], state.center[2], 0], 16);
    uniformData.set([eye.x, eye.y, eye.z, 0], 20);
    uniformData.set([state.sunDir[0], state.sunDir[1], state.sunDir[2], 0], 24);
    uniformData.set(
      [SUN_COLOR[0] * intensity, SUN_COLOR[1] * intensity, SUN_COLOR[2] * intensity, 0],
      28,
    );
    uniformData.set([BASE_COLOR[0], BASE_COLOR[1], BASE_COLOR[2], roughness], 32);
    device.queue.writeBuffer(ub, 0, uniformData);

    device.pushErrorScope('validation');
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: target.colorView,
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: target.depthView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setPipeline(pipelines[mode]);
    pass.setBindGroup(0, bindGroups[mode]);
    pass.setVertexBuffer(0, vb);
    pass.setIndexBuffer(ib, 'uint32');
    pass.drawIndexed(mesh.indices.length);
    pass.end();
    encoder.copyTextureToBuffer(
      { texture: target.color },
      { buffer: target.readback, bytesPerRow: target.bytesPerRow },
      [size, size],
    );
    device.queue.submit([encoder.finish()]);
    const err = await device.popErrorScope();
    if (err) throw Error('WebGPU error: ' + err.message);

    await target.readback.mapAsync(GPUMapMode.READ);
    const raw = new Float32Array(target.readback.getMappedRange().slice(0));
    target.readback.unmap();
    const floatsPerRow = target.bytesPerRow / 4;
    const out = new Float64Array(size * size * 3);
    for (let y = 0; y < size; y++) {
      const srcRow = y * floatsPerRow;
      const dstRow = y * size * 3;
      for (let x = 0; x < size; x++) {
        out[dstRow + x * 3] = raw[srcRow + x * 4];
        out[dstRow + x * 3 + 1] = raw[srcRow + x * 4 + 1];
        out[dstRow + x * 3 + 2] = raw[srcRow + x * 4 + 2];
      }
    }
    return out;
  }

  async function renderFrame(mode, config, roughness, k) {
    return renderRaw(
      mode,
      config.size,
      config.distance,
      config.intensity,
      roughness,
      frameState(config, k),
    );
  }

  // Empirical GPU SSAA cross-check: render the exact triangulated mesh at scaleX resolution
  // with unfiltered production shader and box-average in Float64 linear space.
  async function renderGpuSsaa(config, roughness, k, scale = 16) {
    const hiSize = config.size * scale;
    const hi = await renderRaw(
      'unfiltered',
      hiSize,
      config.distance,
      config.intensity,
      roughness,
      frameState(config, k),
    );
    const size = config.size;
    const out = new Float64Array(size * size * 3);
    const inv = 1 / (scale * scale);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let sy = 0; sy < scale; sy++) {
          const row = ((py * scale + sy) * hiSize + px * scale) * 3;
          for (let sx = 0; sx < scale; sx++) {
            r += hi[row + sx * 3];
            g += hi[row + sx * 3 + 1];
            b += hi[row + sx * 3 + 2];
          }
        }
        const dst = (py * size + px) * 3;
        out[dst] = r * inv;
        out[dst + 1] = g * inv;
        out[dst + 2] = b * inv;
      }
    }
    return out;
  }

  async function benchmarkCost() {
    const size = 512;
    const drawsPerSample = 24;
    const rounds = 7;
    const target = getTarget(size);
    const { eye, vp } = makeCameraMatrices(1.45, 'zero-to-one');
    uniformData.set(vp.elements, 0);
    uniformData.set([0, 0, 0, 0], 16);
    uniformData.set([eye.x, eye.y, eye.z, 0], 20);
    uniformData.set([0.1, 0.05, 0.9937, 0], 24);
    uniformData.set([SUN_COLOR[0] * 0.5, SUN_COLOR[1] * 0.5, SUN_COLOR[2] * 0.5, 0], 28);
    uniformData.set([BASE_COLOR[0], BASE_COLOR[1], BASE_COLOR[2], 0.04], 32);
    device.queue.writeBuffer(ub, 0, uniformData);

    const querySet = hasTimestamp
      ? device.createQuerySet({ type: GPUQueryType?.TIMESTAMP ?? 'timestamp', count: 2 })
      : null;
    const resolveBuf = hasTimestamp
      ? device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
        })
      : null;
    const readBuf = hasTimestamp
      ? device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      : null;

    const measureOne = async (mode) => {
      const t0 = globalThis.performance.now();
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < drawsPerSample; i++) {
        const passDesc = {
          colorAttachments: [
            {
              view: target.colorView,
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
          depthStencilAttachment: {
            view: target.depthView,
            depthClearValue: 1,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
          },
        };
        if (hasTimestamp && querySet && (i === 0 || i === drawsPerSample - 1)) {
          passDesc.timestampWrites = {
            querySet,
            ...(i === 0 ? { beginningOfPassWriteIndex: 0 } : {}),
            ...(i === drawsPerSample - 1 ? { endOfPassWriteIndex: 1 } : {}),
          };
        }
        const pass = encoder.beginRenderPass(passDesc);
        pass.setPipeline(pipelines[mode]);
        pass.setBindGroup(0, bindGroups[mode]);
        pass.setVertexBuffer(0, vb);
        pass.setIndexBuffer(ib, 'uint32');
        pass.drawIndexed(mesh.indices.length);
        pass.end();
      }
      if (hasTimestamp && querySet && resolveBuf && readBuf) {
        encoder.resolveQuerySet(querySet, 0, 2, resolveBuf, 0);
        encoder.copyBufferToBuffer(resolveBuf, 0, readBuf, 0, 16);
      }
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      const wallMs = globalThis.performance.now() - t0;
      let gpuMs = null;
      if (hasTimestamp && readBuf) {
        await readBuf.mapAsync(GPUMapMode.READ);
        const ts = new BigUint64Array(readBuf.getMappedRange().slice(0));
        readBuf.unmap();
        if (ts[1] >= ts[0]) gpuMs = Number(ts[1] - ts[0]) / 1e6;
      }
      return { wallMs, gpuMs };
    };

    try {
      await measureOne('unfiltered');
      await measureOne('filtered');
      const samples = { unfiltered: [], filtered: [] };
      for (let r = 0; r < rounds; r++) {
        const order = r % 2 === 0 ? ['unfiltered', 'filtered'] : ['filtered', 'unfiltered'];
        for (const m of order) samples[m].push(await measureOne(m));
      }
      return summarizeBench('webgpu', deviceName, hasTimestamp, size, drawsPerSample, samples);
    } finally {
      querySet?.destroy();
      resolveBuf?.destroy();
      readBuf?.destroy();
    }
  }

  return {
    backend: 'webgpu',
    device: deviceName,
    format: 'rgba32float',
    renderFrame,
    renderGpuSsaa,
    benchmarkCost,
    dispose() {
      for (const t of targets.values()) {
        t.color.destroy();
        t.depth.destroy();
        t.readback.destroy();
      }
      vb.destroy();
      ib.destroy();
      ub.destroy();
      device.destroy();
    },
  };
}

function summarizeBench(backend, device, hardwareTimer, size, drawsPerSample, samples) {
  const stats = (arr) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = sorted[Math.floor(sorted.length / 2)];
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    return { medianMs: mid, p95Ms: p95, minMs: sorted[0], maxMs: sorted[sorted.length - 1] };
  };
  const wallUnf = stats(samples.unfiltered.map((s) => s.wallMs));
  const wallFil = stats(samples.filtered.map((s) => s.wallMs));
  const gpuUnfVals = samples.unfiltered.map((s) => s.gpuMs).filter((v) => v !== null);
  const gpuFilVals = samples.filtered.map((s) => s.gpuMs).filter((v) => v !== null);
  const gpuUnf = gpuUnfVals.length ? stats(gpuUnfVals) : null;
  const gpuFil = gpuFilVals.length ? stats(gpuFilVals) : null;
  return {
    backend,
    device,
    hardwareTimer,
    size,
    drawsPerSample,
    rounds: samples.filtered.length,
    wall: {
      unfiltered: wallUnf,
      filtered: wallFil,
      deltaMs: wallFil.medianMs - wallUnf.medianMs,
      deltaPct:
        wallUnf.medianMs > 0 ? ((wallFil.medianMs - wallUnf.medianMs) / wallUnf.medianMs) * 100 : 0,
    },
    gpu:
      gpuUnf && gpuFil
        ? {
            unfiltered: gpuUnf,
            filtered: gpuFil,
            deltaMs: gpuFil.medianMs - gpuUnf.medianMs,
            deltaPct:
              gpuUnf.medianMs > 0
                ? ((gpuFil.medianMs - gpuUnf.medianMs) / gpuUnf.medianMs) * 100
                : 0,
          }
        : null,
  };
}

export async function capture() {
  const mesh = buildSphereMeshData();
  const glProbe = createWebGL2Probe(mesh);
  const gpuProbe = await createWebGPUProbe(mesh);
  try {
    // 1. Cross-validate independent Float64 analytical supersampled reference against
    //    real GPU 16x16 unfiltered SSAA of the 128x96 sphere mesh on mid-81 (k = 0).
    const crossCfg = HDR_CASES.find((c) => c.id === 'mid-81');
    const ssaaValidation = [];
    for (const r of [0.2, 0.5]) {
      const cpuRef = renderReferenceFrame(crossCfg, r, 0, { baseGrid: 8, maxGrid: 256 });
      const gpuSsaa = await gpuProbe.renderGpuSsaa(crossCfg, r, 0, 16);
      const diff = compareFrameToReference(gpuSsaa, cpuRef, crossCfg.size);
      ssaaValidation.push({
        caseId: crossCfg.id,
        roughness: r,
        scale: 16,
        ...diff,
      });
    }

    // 2. Evaluate all cases and roughness levels across Reference, Unfiltered, Filtered, and
    //    coefficient sensitivity variants (var1x = 1x pixel variance, var05x = 0.5x variance).
    const cases = [];
    for (const cfg of HDR_CASES) {
      const rows = [];
      for (const r of ROUGHNESS_LEVELS) {
        const refFrames = [];
        const glUnf = [];
        const glFil = [];
        const gpuUnf = [];
        const gpuFil = [];
        const gpuVar1x = [];
        const gpuVar05x = [];
        for (let k = -FRAME_HALF; k <= FRAME_HALF; k++) {
          refFrames.push(renderReferenceFrame(cfg, r, k, { baseGrid: 8, maxGrid: 256 }));
          glUnf.push(glProbe.renderFrame('unfiltered', cfg, r, k));
          glFil.push(glProbe.renderFrame('filtered', cfg, r, k));
          gpuUnf.push(await gpuProbe.renderFrame('unfiltered', cfg, r, k));
          gpuFil.push(await gpuProbe.renderFrame('filtered', cfg, r, k));
          if (r <= 0.2) {
            gpuVar1x.push(await gpuProbe.renderFrame('var1x', cfg, r, k));
            gpuVar05x.push(await gpuProbe.renderFrame('var05x', cfg, r, k));
          }
        }
        const entry = {
          roughness: r,
          reference: summarizeSequence(refFrames, null, cfg.size),
          webgl2: {
            unfiltered: summarizeSequence(glUnf, refFrames, cfg.size),
            filtered: summarizeSequence(glFil, refFrames, cfg.size),
          },
          webgpu: {
            unfiltered: summarizeSequence(gpuUnf, refFrames, cfg.size),
            filtered: summarizeSequence(gpuFil, refFrames, cfg.size),
          },
          backendDiff: {
            unfiltered: compareSequences(glUnf, gpuUnf, cfg.size),
            filtered: compareSequences(glFil, gpuFil, cfg.size),
          },
        };
        if (r <= 0.2) {
          entry.sensitivity = {
            var1x: summarizeSequence(gpuVar1x, refFrames, cfg.size),
            var05x: summarizeSequence(gpuVar05x, refFrames, cfg.size),
          };
        }
        rows.push(entry);
      }
      cases.push({ config: cfg, rows });
    }

    // 3. Interleaved A/B GPU cost benchmark on both backends.
    const gpuCost = {
      webgl2: await glProbe.benchmarkCost(),
      webgpu: await gpuProbe.benchmarkCost(),
    };

    return {
      schemaVersion: 1,
      browser: globalThis.navigator.userAgent,
      backends: {
        webgl2: { device: glProbe.device, format: glProbe.format },
        webgpu: { device: gpuProbe.device, format: gpuProbe.format },
      },
      ssaaValidation,
      cases,
      gpuCost,
    };
  } finally {
    glProbe.dispose();
    gpuProbe.dispose();
  }
}
