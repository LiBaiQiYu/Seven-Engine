const width = 256;

function webgl2(data, height, { snippet, expression }) {
  const gl = globalThis.document.createElement('canvas').getContext('webgl2');
  if (!gl) throw Error('WebGL2 unavailable');
  const program = gl.createProgram();
  const framebuffer = gl.createFramebuffer();
  const input = gl.createTexture(),
    output = gl.createTexture();
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
    if (ok) gl.attachShader(program, shader);
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    if (!ok) throw Error(log);
  }
  try {
    attach(
      gl.VERTEX_SHADER,
      `#version 300 es
    void main(){gl_Position=vec4(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0,0,1);}`,
    );
    attach(
      gl.FRAGMENT_SHADER,
      `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2D samples;
    layout(location=0) out uvec4 result;
    ${snippet}
    void main(){
      vec2 p=texelFetch(samples,ivec2(gl_FragCoord.xy),0).rg;
      uint bits=floatBitsToUint(${expression});
      result=(uvec4(bits)>>uvec4(0,8,16,24))&uvec4(255u);
    }`,
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindTexture(gl.TEXTURE_2D, output);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, width, height);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('RGBA8UI unsupported');
    gl.bindTexture(gl.TEXTURE_2D, input);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, width, height, 0, gl.RG, gl.FLOAT, data);
    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const bytes = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, bytes);
    const error = gl.getError();
    if (error || gl.isContextLost()) throw Error('WebGL2 readback error ' + error);
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const device = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    return {
      actual: 'webgl2',
      device,
      precision: 'highp ' + precision.precision + ' mantissa bits',
      format: 'RGBA8UI',
      readback: 'float32-bits',
      snippet,
      buffer: bytes.buffer,
    };
  } finally {
    gl.deleteTexture(input);
    gl.deleteTexture(output);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

async function webgpu(data, height, { snippet, expression }) {
  const { navigator, GPUBufferUsage, GPUTextureUsage, GPUMapMode } = globalThis;
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU adapter unavailable');
  const info = adapter.info;
  const device = await adapter.requestDevice();
  const size = width * height * 4;
  try {
    device.pushErrorScope('validation');
    const input = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(input, 0, data);
    const texture = device.createTexture({
      size: [width, height],
      format: 'r32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const output = device.createBuffer({
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const module = device.createShaderModule({
      code: `
    @group(0) @binding(0) var<storage,read> inputs:array<vec2f>;
    ${snippet}
    @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
      return vec4f(select(-1.,3.,i==1u),select(-1.,3.,i==2u),0.,1.);
    }
    @fragment fn fs(@builtin(position) pos:vec4f)->@location(0) f32{
      let p=inputs[u32(pos.y)*${width}u+u32(pos.x)];
      return ${expression};
    }`,
    });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'r32float' }] },
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: input } }],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: texture.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
    encoder.copyTextureToBuffer({ texture }, { buffer: output, bytesPerRow: width * 4 }, [
      width,
      height,
    ]);
    device.queue.submit([encoder.finish()]);
    const error = await device.popErrorScope();
    if (error) throw Error(error.message);
    await output.mapAsync(GPUMapMode.READ);
    const buffer = output.getMappedRange().slice(0);
    output.unmap();
    return {
      actual: 'webgpu',
      device:
        [info?.vendor, info?.architecture, info?.device, info?.description]
          .filter(Boolean)
          .join(' ') || 'unknown',
      fallback: info?.isFallbackAdapter ?? adapter.isFallbackAdapter,
      precision: 'f32',
      format: 'r32float',
      readback: 'float32',
      snippet,
      buffer,
    };
  } finally {
    device.destroy();
  }
}

export async function readFragments(pairs, quantity, shaders) {
  const n = pairs.length / 2,
    height = Math.ceil(n / width);
  const data = new Float32Array(width * height * 2);
  data.set(pairs);
  const results = [];
  for (const [requested, run] of Object.entries({ webgl2, webgpu })) {
    try {
      const { buffer, ...meta } = await run(data, height, shaders[requested]());
      const view = new DataView(buffer);
      const bits = Array.from({ length: n }, (_, i) => view.getUint32(i * 4, true));
      results.push({ requested, ...meta, source: 'production', quantity, bits });
    } catch (e) {
      results.push({ requested, error: String(e) });
    }
  }
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', pairs);
  const inputSha256 = Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
  return { probeVersion: 1, inputSha256, browser: globalThis.navigator.userAgent, results };
}
