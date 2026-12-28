import { createSphereGeometry } from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import { buildMathGrid, evaluateMathOutputs } from './p4-compilers-model.ts';

const {
  document,
  navigator,
  performance,
  setTimeout,
  GPUBufferUsage,
  GPUTextureUsage,
  GPUMapMode,
} = globalThis;
const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

function buildSphereData() {
  const mesh = createSphereGeometry({ radius: 1, widthSegments: 96, heightSegments: 64 });
  const prim = mesh.primitives[0];
  if (!prim) throw Error('Missing sphere primitive');
  const vb = prim.vertices;
  const posAttr = vb.attributes.find((a) => a.semantic === 'POSITION');
  const normAttr = vb.attributes.find((a) => a.semantic === 'NORMAL');
  const uvAttr = vb.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  if (!posAttr || !normAttr || !uvAttr) throw Error('Missing sphere attributes');
  const stride = vb.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const nOff = normAttr.offsetBytes / 4;
  const uOff = uvAttr.offsetBytes / 4;
  const interleaved = new Float32Array(vb.vertexCount * 8);
  for (let i = 0; i < vb.vertexCount; i++) {
    const b = i * stride;
    interleaved[i * 8] = vb.data[b + pOff];
    interleaved[i * 8 + 1] = vb.data[b + pOff + 1];
    interleaved[i * 8 + 2] = vb.data[b + pOff + 2];
    interleaved[i * 8 + 3] = vb.data[b + nOff];
    interleaved[i * 8 + 4] = vb.data[b + nOff + 1];
    interleaved[i * 8 + 5] = vb.data[b + nOff + 2];
    interleaved[i * 8 + 6] = vb.data[b + uOff];
    interleaved[i * 8 + 7] = vb.data[b + uOff + 1];
  }
  const idx = prim.indices ? new Uint32Array(prim.indices.data) : null;
  if (!idx) throw Error('Missing sphere indices');
  return { vertices: interleaved, indices: idx };
}

function buildAlbedoTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = (x >> 3) & 1;
      const cy = (y >> 3) & 1;
      const warm = (cx ^ cy) === 0;
      const i = (y * size + x) * 4;
      data[i] = warm ? 218 : 165;
      data[i + 1] = warm ? 158 : 112;
      data[i + 2] = warm ? 68 : 48;
      data[i + 3] = 255;
    }
  }
  return { size, data };
}

// Build std140 UBO (60 floats = 240 bytes):
// mvp (16f), model (16f), normalMat (3 x vec4 = 12f), cameraPos (4f), lightDir (4f), lightColor (4f), material (4f)
function buildMaterialUbo(isWebGpu) {
  const eye = new Vector3(0, 0.3, 3.6);
  const target = new Vector3(0, 0, 0);
  const up = new Vector3(0, 1, 0);
  const view = new Matrix4().lookAt(eye, target, up);
  const proj = new Matrix4().perspective(0.58, 1.0, 0.1, 50.0);
  if (isWebGpu) {
    // Remap OpenGL [-1, 1] clip Z to WebGPU [0, 1] clip Z
    const d = proj.elements;
    d[2] = 0.5 * (d[2] + d[3]);
    d[6] = 0.5 * (d[6] + d[7]);
    d[10] = 0.5 * (d[10] + d[11]);
    d[14] = 0.5 * (d[14] + d[15]);
  }
  // Non-uniform scale to actively verify normalMat std140 16-byte column stride!
  const model = new Matrix4().makeScale(1.15, 0.85, 1.0);
  const mvp = new Matrix4().multiplyMatrices(proj, view).multiply(model);
  // Inverse-transpose of diag(1.15, 0.85, 1.0) is diag(1/1.15, 1/0.85, 1.0)
  const ubo = new Float32Array(60);
  ubo.set(mvp.elements, 0);
  ubo.set(model.elements, 16);
  // std140 mat3x3: 3 columns, each padded to 4 floats
  ubo[32] = 1 / 1.15;
  ubo[37] = 1 / 0.85;
  ubo[42] = 1.0;
  // cameraPos
  ubo[44] = eye.x;
  ubo[45] = eye.y;
  ubo[46] = eye.z;
  ubo[47] = 1.0;
  // lightDir (normalized)
  const lx = 0.55;
  const ly = 0.72;
  const lz = 0.42;
  const ll = Math.hypot(lx, ly, lz);
  ubo[48] = lx / ll;
  ubo[49] = ly / ll;
  ubo[50] = lz / ll;
  ubo[51] = 0.0;
  // lightColor (rgb, intensity)
  ubo[52] = 1.0;
  ubo[53] = 0.96;
  ubo[54] = 0.9;
  ubo[55] = 2.2;
  // material: metallic=0.65, roughness=0.22, exposure=1.0, ambient=0.08
  ubo[56] = 0.65;
  ubo[57] = 0.22;
  ubo[58] = 1.0;
  ubo[59] = 0.08;
  return ubo;
}

function compileGlProgram(gl, vsSrc, fsSrc) {
  const t0 = performance.now();
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(vs) || 'vs compile error';
    gl.deleteShader(vs);
    return { ok: false, stage: 'vertex', log, compileMs: performance.now() - t0 };
  }
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(fs) || 'fs compile error';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return { ok: false, stage: 'fragment', log, compileMs: performance.now() - t0 };
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'link error';
    gl.deleteProgram(prog);
    return { ok: false, stage: 'link', log, compileMs: performance.now() - t0 };
  }
  const compileMs = performance.now() - t0;
  // Inspect active uniform blocks and samplers
  const blockCount = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORM_BLOCKS);
  const uboBlocks = [];
  for (let i = 0; i < blockCount; i++) {
    const name = gl.getActiveUniformBlockName(prog, i);
    uboBlocks.push(name);
    gl.uniformBlockBinding(prog, i, 0);
  }
  const uniformCount = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  const samplers = [];
  gl.useProgram(prog);
  for (let i = 0; i < uniformCount; i++) {
    const info = gl.getActiveUniform(prog, i);
    if (info && info.type === gl.SAMPLER_2D) {
      samplers.push(info.name);
      const loc = gl.getUniformLocation(prog, info.name);
      if (loc) gl.uniform1i(loc, 0);
    }
  }
  return { ok: true, prog, compileMs, uboBlocks, samplers };
}

function comparePixels(a, b) {
  let maxDiff = 0;
  let sumSq = 0;
  let over1 = 0;
  const pixels = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    let pMax = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i + c] - b[i + c]);
      if (d > pMax) pMax = d;
      sumSq += d * d;
    }
    if (pMax > maxDiff) maxDiff = pMax;
    if (pMax > 1) over1++;
  }
  return {
    maxAbsDiff: maxDiff,
    rmse: Math.sqrt(sumSq / (pixels * 3)),
    over1Pct: (over1 / pixels) * 100,
  };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

async function runWebGL2(bundle, grid, sphere, albedoTex) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw Error('WebGL2 unavailable');
  if (!gl.getExtension('EXT_color_buffer_float')) throw Error('EXT_color_buffer_float unavailable');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const device = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
  if (!device || SOFTWARE_RE.test(device)) throw Error('Software WebGL2 rejected: ' + device);
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

  // 1. Negative sample: direct Slang GLSL must fail WebGL2 compilation
  const slangRawRes = compileGlProgram(
    gl,
    bundle.candidates.handwritten.math.glslVs,
    bundle.negative.slangRawGlslFs,
  );
  if (slangRawRes.ok) gl.deleteProgram(slangRawRes.prog);

  // 2. Workload A: Math core readback (RGBA32F)
  const inTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, inTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA32F,
    grid.width,
    grid.height,
    0,
    gl.RGBA,
    gl.FLOAT,
    grid.rgba,
  );

  const outTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, outTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, grid.width, grid.height);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outTex, 0);

  const mathResults = {};
  const mathRaw = {};
  const candNames = ['handwritten', 'wgsl-naga', 'slang-naga'];
  for (const name of candNames) {
    const c = bundle.candidates[name];
    const built = compileGlProgram(gl, c.math.glslVs, c.math.glslFs);
    if (!built.ok) throw Error(`WebGL2 math compile failed for ${name}: ${built.log}`);
    gl.useProgram(built.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, inTex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, grid.width, grid.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixels = new Float32Array(grid.width * grid.height * 4);
    gl.readPixels(0, 0, grid.width, grid.height, gl.RGBA, gl.FLOAT, pixels);
    const vals = new Float32Array(grid.width * grid.height);
    for (let i = 0; i < vals.length; i++) vals[i] = pixels[i * 4];
    mathRaw[name] = vals;
    mathResults[name] = {
      compileMs: built.compileMs,
      samplers: built.samplers,
      ...evaluateMathOutputs(vals, grid.expected),
    };
    gl.deleteProgram(built.prog);
  }
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(inTex);
  gl.deleteTexture(outTex);

  // 3. Workload B: PBR material (UBO + 2D texture + 128x96 sphere + interleaved GPU timer)
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, sphere.vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sphere.indices, gl.STATIC_DRAW);

  const uboBuf = gl.createBuffer();
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, uboBuf);
  gl.bufferData(gl.UNIFORM_BUFFER, buildMaterialUbo(false), gl.STATIC_DRAW);

  const baseTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, baseTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    albedoTex.size,
    albedoTex.size,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    albedoTex.data,
  );

  const pbrProgs = {};
  const pbrMeta = {};
  const pbrPixels = {};
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, 512, 512);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);

  for (const name of candNames) {
    const c = bundle.candidates[name];
    const built = compileGlProgram(gl, c.pbr.glslVs, c.pbr.glslFs);
    if (!built.ok) throw Error(`WebGL2 PBR compile failed for ${name}: ${built.log}`);
    pbrProgs[name] = built.prog;
    pbrMeta[name] = {
      compileMs: built.compileMs,
      uboBlocks: built.uboBlocks,
      samplers: built.samplers,
    };
    gl.clearColor(0.05, 0.06, 0.08, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(built.prog);
    gl.drawElements(gl.TRIANGLES, sphere.indices.length, gl.UNSIGNED_INT, 0);
    const px = new Uint8Array(512 * 512 * 4);
    gl.readPixels(0, 0, 512, 512, gl.RGBA, gl.UNSIGNED_BYTE, px);
    pbrPixels[name] = px;
  }

  // Interleaved GPU timer (5 rounds x 64 draws per candidate at 512x512, clearing depth per draw)
  const gpuSamples = Object.fromEntries(candNames.map((n) => [n, []]));
  if (timerExt) {
    gl.depthFunc(gl.LESS);
    const ROUNDS = 5;
    const DRAWS = 64;
    // Warmup
    for (const name of candNames) {
      gl.useProgram(pbrProgs[name]);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.drawElements(gl.TRIANGLES, sphere.indices.length, gl.UNSIGNED_INT, 0);
    }
    gl.finish();
    gl.getParameter(timerExt.GPU_DISJOINT_EXT);
    for (let r = 0; r < ROUNDS; r++) {
      for (const name of candNames) {
        gl.useProgram(pbrProgs[name]);
        const q = gl.createQuery();
        gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
        for (let d = 0; d < DRAWS; d++) {
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.drawElements(gl.TRIANGLES, sphere.indices.length, gl.UNSIGNED_INT, 0);
        }
        gl.endQuery(timerExt.TIME_ELAPSED_EXT);
        gl.flush();
        while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
          await new Promise((res) => setTimeout(res, 1));
        }
        const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        gl.deleteQuery(q);
        if (!disjoint && ns > 0) gpuSamples[name].push(ns / 1e6);
      }
    }
  }

  const pbrResults = {};
  for (const name of candNames) {
    const diff =
      name === 'handwritten'
        ? { maxAbsDiff: 0, rmse: 0, over1Pct: 0 }
        : comparePixels(pbrPixels[name], pbrPixels.handwritten);
    pbrResults[name] = {
      ...pbrMeta[name],
      vsHandwritten: diff,
      gpuMs64DrawsMedian: median(gpuSamples[name]),
      gpuSamplesMs: gpuSamples[name],
    };
    gl.deleteProgram(pbrProgs[name]);
  }

  gl.deleteTexture(baseTex);
  gl.deleteBuffer(uboBuf);
  gl.deleteBuffer(ibo);
  gl.deleteBuffer(vbo);
  gl.deleteVertexArray(vao);
  gl.getExtension('WEBGL_lose_context')?.loseContext();

  return {
    device,
    timerAvailable: Boolean(timerExt),
    negativeSlangRawGlsl: {
      ok: slangRawRes.ok,
      stage: slangRawRes.stage ?? null,
      log: slangRawRes.log ? slangRawRes.log.slice(0, 400) : null,
    },
    math: mathResults,
    mathRaw,
    pbr: pbrResults,
  };
}

async function runWebGPU(bundle, grid, sphere, albedoTex) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU adapter unavailable');
  const info = adapter.info;
  const deviceName = [info.vendor, info.architecture, info.device, info.description]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (!deviceName || info.isFallbackAdapter || SOFTWARE_RE.test(deviceName)) {
    throw Error('Software WebGPU rejected: ' + deviceName);
  }
  const hasTimestamp = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({
    requiredFeatures: hasTimestamp ? ['timestamp-query'] : [],
  });

  // 1. Workload A: Math core (rgba32float readback)
  const inTex = device.createTexture({
    size: [grid.width, grid.height],
    format: 'rgba32float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: inTex }, grid.rgba, { bytesPerRow: grid.width * 16 }, [
    grid.width,
    grid.height,
  ]);
  const outTex = device.createTexture({
    size: [grid.width, grid.height],
    format: 'rgba32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const bytesPerRow = Math.ceil((grid.width * 16) / 256) * 256;
  const readBuf = device.createBuffer({
    size: bytesPerRow * grid.height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });

  const mathResults = {};
  const mathRaw = {};
  const wgslCands = ['handwritten', 'slang'];
  for (const name of wgslCands) {
    const c = bundle.candidates[name];
    const t0 = performance.now();
    const vsMod = device.createShaderModule({ code: c.math.wgslVs });
    const fsMod = device.createShaderModule({ code: c.math.wgslFs });
    const pipe = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: vsMod, entryPoint: 'vs_main' },
      fragment: { module: fsMod, entryPoint: 'fs_main', targets: [{ format: 'rgba32float' }] },
      primitive: { topology: 'triangle-list' },
    });
    const compileMs = performance.now() - t0;
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: inTex.createView() }],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [
        { view: outTex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
      ],
    });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
    enc.copyTextureToBuffer({ texture: outTex }, { buffer: readBuf, bytesPerRow }, [
      grid.width,
      grid.height,
    ]);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(readBuf.getMappedRange());
    const vals = new Float32Array(grid.width * grid.height);
    for (let y = 0; y < grid.height; y++) {
      const row = new Float32Array(
        mapped.buffer,
        mapped.byteOffset + y * bytesPerRow,
        grid.width * 4,
      );
      for (let x = 0; x < grid.width; x++) vals[y * grid.width + x] = row[x * 4];
    }
    readBuf.unmap();
    mathRaw[name] = vals;
    mathResults[name] = {
      compileMs,
      ...evaluateMathOutputs(vals, grid.expected),
    };
  }
  inTex.destroy();
  outTex.destroy();
  readBuf.destroy();

  // 2. Workload B: PBR material (UBO + 2D texture + sampler + 96x64 sphere + timestamp-query)
  const vbo = device.createBuffer({
    size: sphere.vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vbo, 0, sphere.vertices);
  const ibo = device.createBuffer({
    size: sphere.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(ibo, 0, sphere.indices);
  const uboData = buildMaterialUbo(true);
  const uboBuf = device.createBuffer({
    size: uboData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(uboBuf, 0, uboData);

  const baseTex = device.createTexture({
    size: [albedoTex.size, albedoTex.size],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: baseTex },
    albedoTex.data,
    { bytesPerRow: albedoTex.size * 4 },
    [albedoTex.size, albedoTex.size],
  );
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });

  const colorTex = device.createTexture({
    size: [512, 512],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const depthTex = device.createTexture({
    size: [512, 512],
    format: 'depth24plus',
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
  });
  const pxReadBuf = device.createBuffer({
    size: 512 * 512 * 4,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });

  const pipes = {};
  const bgs = {};
  const compileTimes = {};
  const pbrPixels = {};
  for (const name of wgslCands) {
    const c = bundle.candidates[name];
    const t0 = performance.now();
    const vsMod = device.createShaderModule({ code: c.pbr.wgslVs });
    const fsMod = device.createShaderModule({ code: c.pbr.wgslFs });
    const pipe = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module: vsMod,
        entryPoint: 'vs_main',
        buffers: [
          {
            arrayStride: 32,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x2' },
            ],
          },
        ],
      },
      fragment: { module: fsMod, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm' }] },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
      primitive: { topology: 'triangle-list' },
    });
    compileTimes[name] = performance.now() - t0;
    pipes[name] = pipe;
    bgs[name] = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uboBuf } },
        { binding: 1, resource: baseTex.createView() },
        { binding: 2, resource: sampler },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: colorTex.createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0.05, 0.06, 0.08, 1],
        },
      ],
      depthStencilAttachment: {
        view: depthTex.createView(),
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
        depthClearValue: 1.0,
      },
    });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bgs[name]);
    pass.setVertexBuffer(0, vbo);
    pass.setIndexBuffer(ibo, 'uint32');
    pass.drawIndexed(sphere.indices.length);
    pass.end();
    enc.copyTextureToBuffer(
      { texture: colorTex },
      { buffer: pxReadBuf, bytesPerRow: 512 * 4 },
      [512, 512],
    );
    device.queue.submit([enc.finish()]);
    await pxReadBuf.mapAsync(GPUMapMode.READ);
    pbrPixels[name] = new Uint8Array(pxReadBuf.getMappedRange()).slice();
    pxReadBuf.unmap();
  }

  // Interleaved timestamp-query GPU timing (5 rounds x 64 passes with depth clear)
  const gpuSamples = Object.fromEntries(wgslCands.map((n) => [n, []]));
  if (hasTimestamp) {
    const DRAWS = 64;
    const qs = device.createQuerySet({ type: 'timestamp', count: 2 });
    const resolveBuf = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    const mapBuf = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    for (let r = 0; r < 5; r++) {
      for (const name of wgslCands) {
        const enc = device.createCommandEncoder();
        for (let d = 0; d < DRAWS; d++) {
          const passDesc = {
            colorAttachments: [
              {
                view: colorTex.createView(),
                loadOp: d === 0 ? 'clear' : 'load',
                storeOp: 'store',
                clearValue: [0.05, 0.06, 0.08, 1],
              },
            ],
            depthStencilAttachment: {
              view: depthTex.createView(),
              depthLoadOp: 'clear',
              depthStoreOp: 'store',
              depthClearValue: 1.0,
            },
          };
          if (d === 0 || d === DRAWS - 1) {
            passDesc.timestampWrites = {
              querySet: qs,
              ...(d === 0 ? { beginningOfPassWriteIndex: 0 } : {}),
              ...(d === DRAWS - 1 ? { endOfPassWriteIndex: 1 } : {}),
            };
          }
          const pass = enc.beginRenderPass(passDesc);
          pass.setPipeline(pipes[name]);
          pass.setBindGroup(0, bgs[name]);
          pass.setVertexBuffer(0, vbo);
          pass.setIndexBuffer(ibo, 'uint32');
          pass.drawIndexed(sphere.indices.length);
          pass.end();
        }
        enc.resolveQuerySet(qs, 0, 2, resolveBuf, 0);
        enc.copyBufferToBuffer(resolveBuf, 0, mapBuf, 0, 16);
        device.queue.submit([enc.finish()]);
        await device.queue.onSubmittedWorkDone();
        await mapBuf.mapAsync(GPUMapMode.READ);
        const ts = new BigUint64Array(mapBuf.getMappedRange().slice(0));
        mapBuf.unmap();
        if (ts[1] > ts[0]) gpuSamples[name].push(Number(ts[1] - ts[0]) / 1e6);
      }
    }
    qs.destroy();
    resolveBuf.destroy();
    mapBuf.destroy();
  }

  const pbrResults = {};
  for (const name of wgslCands) {
    const diff =
      name === 'handwritten'
        ? { maxAbsDiff: 0, rmse: 0, over1Pct: 0 }
        : comparePixels(pbrPixels[name], pbrPixels.handwritten);
    pbrResults[name] = {
      compileMs: compileTimes[name],
      vsHandwritten: diff,
      gpuMs64DrawsMedian: median(gpuSamples[name]),
      gpuSamplesMs: gpuSamples[name],
    };
  }

  vbo.destroy();
  ibo.destroy();
  uboBuf.destroy();
  baseTex.destroy();
  colorTex.destroy();
  depthTex.destroy();
  pxReadBuf.destroy();
  device.destroy();

  return {
    device: deviceName,
    timerAvailable: hasTimestamp,
    math: mathResults,
    mathRaw,
    pbr: pbrResults,
  };
}

function peerDiff(a, b) {
  let maxAbs = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > maxAbs) maxAbs = d;
  }
  return maxAbs;
}

export async function runP4BrowserEval(bundle) {
  const grid = buildMathGrid();
  const sphere = buildSphereData();
  const albedoTex = buildAlbedoTexture(64);
  const gl2 = await runWebGL2(bundle, grid, sphere, albedoTex);
  const gpu = await runWebGPU(bundle, grid, sphere, albedoTex);

  const crossPeer = {
    handwrittenGl2VsGpu: peerDiff(gl2.mathRaw.handwritten, gpu.mathRaw.handwritten),
    wgslNagaGl2VsNativeGpu: peerDiff(gl2.mathRaw['wgsl-naga'], gpu.mathRaw.handwritten),
    slangNagaGl2VsSlangGpu: peerDiff(gl2.mathRaw['slang-naga'], gpu.mathRaw.slang),
    slangGpuVsHandwrittenGpu: peerDiff(gpu.mathRaw.slang, gpu.mathRaw.handwritten),
  };

  delete gl2.mathRaw;
  delete gpu.mathRaw;
  return {
    webgl2: gl2,
    webgpu: gpu,
    crossPeer,
  };
}
