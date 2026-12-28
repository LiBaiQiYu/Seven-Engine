import { VK_FORMAT_BC7_UNORM_BLOCK, buildKtx2Container, parseKtx2 } from '@ure/assets';
import { PerspectiveCamera } from '@ure/camera';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import {
  type CapabilityProfile,
  CoreMaterial,
  type SelectionLedger,
  compressedTextureByteLength,
  createCoreGraphicsSession,
  encodeSolidBc7Block,
  selectCompressedTextureFormat,
} from '@ure/renderer-core';
import { probeWebGL2CompressedFormats, webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import { webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';

const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;
const TEX_SIZE = 64;
const CANVAS_W = 256;
const CANVAS_H = 256;

// Even RGB values + even alpha (254) so BC7 Mode 6 (pBit=0) reconstructs exact 8-bit values!
const COLOR_A: readonly [number, number, number, number] = [216, 152, 64, 254];
const COLOR_B: readonly [number, number, number, number] = [64, 136, 208, 254];

function buildCheckerboardTextures(): { rgba8: Uint8Array; bc7: Uint8Array; ktx2Bytes: number } {
  const rgba8 = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bc7 = new Uint8Array(compressedTextureByteLength('bc7', TEX_SIZE, TEX_SIZE));
  const blocks = TEX_SIZE / 4;

  for (let by = 0; by < blocks; by++) {
    for (let bx = 0; bx < blocks; bx++) {
      const useA = ((bx >> 1) ^ (by >> 1)) === 0;
      const [r, g, b, a] = useA ? COLOR_A : COLOR_B;
      encodeSolidBc7Block(r, g, b, a, bc7, (by * blocks + bx) * 16);
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const idx = ((by * 4 + py) * TEX_SIZE + (bx * 4 + px)) * 4;
          rgba8[idx] = r;
          rgba8[idx + 1] = g;
          rgba8[idx + 2] = b;
          rgba8[idx + 3] = a;
        }
      }
    }
  }

  // Round-trip BC7 payload through @ure/assets KTX2 container parser
  const containerBuf = buildKtx2Container(TEX_SIZE, TEX_SIZE, bc7, {
    vkFormat: VK_FORMAT_BC7_UNORM_BLOCK,
  });
  const parsed = parseKtx2(containerBuf, 'p10-checker.ktx2');
  const parsedLevel0 = parsed.levels[0]?.data;
  if (!parsedLevel0 || parsedLevel0.byteLength !== bc7.byteLength) {
    throw new Error('KTX2 BC7 round-trip failed');
  }
  return { rgba8, bc7: new Uint8Array(parsedLevel0), ktx2Bytes: containerBuf.byteLength };
}

function compareImages(
  a: Uint8Array,
  b: Uint8Array,
): {
  activePixels: number;
  maxDiff: number;
  mae: number;
  exceed10Pct: number;
} {
  let maxDiff = 0;
  let sumAbs = 0;
  let exceed10 = 0;
  const pixels = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    let pMax = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs((a[i + c] ?? 0) - (b[i + c] ?? 0));
      if (d > pMax) pMax = d;
      sumAbs += d;
    }
    if (pMax > maxDiff) maxDiff = pMax;
    if (pMax > 10) exceed10++;
  }
  return {
    activePixels: pixels,
    maxDiff,
    mae: sumAbs / (pixels * 3),
    exceed10Pct: (exceed10 / pixels) * 100,
  };
}

async function renderTexturedCube(
  backend: 'webgl2' | 'webgpu',
  texFormat: 'rgba8' | 'bc7',
  texData: Uint8Array,
): Promise<{ pixels: Uint8Array; validationErrors: string[] }> {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const validationErrors: string[] = [];

  const session = await createCoreGraphicsSession({
    backends: [
      backend === 'webgpu'
        ? webgpuCoreBackendCandidate({
            canvas,
            onValidationError: (msg) => validationErrors.push(msg),
          })
        : webgl2CoreBackendCandidate({
            canvas,
            contextAttributes: {
              alpha: false,
              antialias: false,
              depth: true,
              preserveDrawingBuffer: true,
            },
          }),
    ],
    viewport: { logicalWidth: CANVAS_W, logicalHeight: CANVAS_H, devicePixelRatio: 1 },
    quality: 'quality',
  });

  try {
    const cam = new PerspectiveCamera(0.58, CANVAS_W / CANVAS_H, 0.1, 50);
    cam.setClipDepth(session.clipDepth);
    cam.position.set(1.6, 1.2, 2.2);
    cam.lookAt(new Vector3(0, 0, 0));
    cam.updateMatrices();

    Object.assign(session.environment.sun.direction, { x: 0.49, y: 0.78, z: 0.39 });
    session.environment.sun.intensity = 2.2;
    session.environment.ambient.intensity = 0.25;

    const mesh = session.uploadMesh(createBoxGeometry({ width: 1.2, height: 1.2, depth: 1.2 }));
    const tex = session.uploadTexture({
      id: `p10-${backend}-${texFormat}`,
      width: TEX_SIZE,
      height: TEX_SIZE,
      format: texFormat,
      minFilter: 'nearest',
      magFilter: 'nearest',
      wrapS: 'repeat',
      wrapT: 'repeat',
      generateMipmaps: false,
      data: texData,
    });
    const mat = new CoreMaterial({
      id: `p10-mat-${texFormat}`,
      shadingModel: 'pbr',
      baseColorMap: tex,
      metallic: 0.15,
      roughness: 0.45,
      receiveShadow: false,
    });

    session.render({
      camera: cam.getViewSnapshot(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });

    // Capture canvas via 2D snapshot for uniform backend-agnostic pixel readback
    const snap = document.createElement('canvas');
    snap.width = CANVAS_W;
    snap.height = CANVAS_H;
    const ctx2d = snap.getContext('2d');
    if (!ctx2d) throw new Error('2D context unavailable');
    ctx2d.drawImage(canvas, 0, 0);
    const img = ctx2d.getImageData(0, 0, CANVAS_W, CANVAS_H);
    return { pixels: new Uint8Array(img.data), validationErrors };
  } finally {
    session.dispose();
  }
}

export interface P10HardwareReport {
  schemaVersion: 1;
  timestamp: string;
  texture: {
    width: number;
    height: number;
    rgba8Bytes: number;
    bc7Bytes: number;
    ktx2Bytes: number;
    vramCompressionRatio: number;
  };
  devices: {
    webgl2: CapabilityProfile;
    webgpu: CapabilityProfile;
  };
  validationErrors: {
    webgpuRgba8: string[];
    webgpuBc7: string[];
  };
  ledgers: {
    webgpu: SelectionLedger;
    webgl2: SelectionLedger;
    uncompressedFallback: SelectionLedger;
  };
  parity: {
    webgl2Bc7VsRgba8: ReturnType<typeof compareImages>;
    webgpuBc7VsRgba8: ReturnType<typeof compareImages>;
    webgpuBc7VsWebgl2Bc7: ReturnType<typeof compareImages>;
  };
}

export async function runP10HardwareProbe(): Promise<P10HardwareReport> {
  // 1. Probe real WebGL2 & WebGPU compressed texture capabilities
  const glCanvas = document.createElement('canvas');
  const gl = glCanvas.getContext('webgl2');
  if (!gl) throw new Error('WebGL2 unavailable');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const glDevice = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  const glComp = probeWebGL2CompressedFormats(gl);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (!glDevice || SOFTWARE_RE.test(glDevice))
    throw new Error(`Software WebGL2 rejected: ${glDevice}`);

  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('WebGPU adapter unavailable');
  const info = adapter.info;
  const gpuDevice = [info.vendor, info.architecture, info.device, info.description]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (!gpuDevice || info.isFallbackAdapter || SOFTWARE_RE.test(gpuDevice)) {
    throw new Error(`Software WebGPU rejected: ${gpuDevice}`);
  }
  const gpuComp = [
    'texture-compression-bc',
    'texture-compression-astc',
    'texture-compression-etc2',
  ].filter((f) => adapter.features.has(f));

  const gl2Profile: CapabilityProfile = {
    backend: 'webgl2',
    device: glDevice,
    features: ['webgl2', ...glComp],
  };
  const gpuProfile: CapabilityProfile = {
    backend: 'webgpu',
    device: gpuDevice,
    features: ['webgpu', ...gpuComp],
  };
  const fallbackProfile: CapabilityProfile = {
    backend: 'webgl2',
    device: 'uncompressed-fallback-profile',
    features: ['webgl2'],
  };

  const gpuSel = selectCompressedTextureFormat(gpuProfile);
  const gl2Sel = selectCompressedTextureFormat(gl2Profile);
  const fallbackSel = selectCompressedTextureFormat(fallbackProfile);

  // 2. Build KTX2 BC7 + RGBA8 reference textures and render on both real backends
  const { rgba8, bc7, ktx2Bytes } = buildCheckerboardTextures();
  const glRgba = await renderTexturedCube('webgl2', 'rgba8', rgba8);
  const glBc7 = await renderTexturedCube('webgl2', 'bc7', bc7);
  const gpuRgba = await renderTexturedCube('webgpu', 'rgba8', rgba8);
  const gpuBc7 = await renderTexturedCube('webgpu', 'bc7', bc7);

  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    texture: {
      width: TEX_SIZE,
      height: TEX_SIZE,
      rgba8Bytes: rgba8.byteLength,
      bc7Bytes: bc7.byteLength,
      ktx2Bytes,
      vramCompressionRatio: rgba8.byteLength / bc7.byteLength,
    },
    devices: { webgl2: gl2Profile, webgpu: gpuProfile },
    validationErrors: {
      webgpuRgba8: gpuRgba.validationErrors,
      webgpuBc7: gpuBc7.validationErrors,
    },
    ledgers: {
      webgpu: gpuSel.ledger,
      webgl2: gl2Sel.ledger,
      uncompressedFallback: fallbackSel.ledger,
    },
    parity: {
      webgl2Bc7VsRgba8: compareImages(glBc7.pixels, glRgba.pixels),
      webgpuBc7VsRgba8: compareImages(gpuBc7.pixels, gpuRgba.pixels),
      webgpuBc7VsWebgl2Bc7: compareImages(gpuBc7.pixels, glBc7.pixels),
    },
  };
}
