import type { GpuCanvasContextLike, GpuDeviceLike } from './gpu-types';

export interface BrowserDeviceLike extends GpuDeviceLike {
  pushErrorScope(filter: 'validation'): void;
  popErrorScope(): Promise<{ message: string } | null>;
  addEventListener(
    type: 'uncapturederror',
    listener: (event: { error: { message: string } }) => void,
  ): void;
}

interface BrowserAdapterLike {
  readonly isFallbackAdapter?: boolean;
  features?: { has(name: string): boolean };
  requestDevice(options?: { requiredFeatures: string[] }): Promise<BrowserDeviceLike>;
  info?: {
    description?: string;
    vendor?: string;
    architecture?: string;
    device?: string;
    isFallbackAdapter?: boolean;
  };
}

const SOFTWARE_ADAPTER_RE = /software|swiftshader|llvmpipe|warp|fallback/i;

/** Format a human-readable WebGPU adapter label without masking software fallbacks. */
export function formatWebGpuAdapterName(adapter: BrowserAdapterLike, fallback: string): string {
  const info = adapter.info;
  const base =
    info?.description?.trim() ||
    [info?.vendor, info?.architecture || info?.device]
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part))
      .join(' ') ||
    fallback;
  const isFallback = Boolean(adapter.isFallbackAdapter || info?.isFallbackAdapter);
  if (isFallback && !SOFTWARE_ADAPTER_RE.test(base)) {
    return `${base} (software fallback)`;
  }
  return base;
}

interface BrowserGpuLike {
  requestAdapter(): Promise<BrowserAdapterLike | null>;
  getPreferredCanvasFormat(): string;
}

export interface WebGpuAbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
}

function isGpu(value: unknown): value is BrowserGpuLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'requestAdapter' in value &&
    typeof value.requestAdapter === 'function' &&
    'getPreferredCanvasFormat' in value &&
    typeof value.getPreferredCanvasFormat === 'function'
  );
}

function isContext(value: unknown): value is GpuCanvasContextLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'configure' in value &&
    typeof value.configure === 'function' &&
    'getCurrentTexture' in value &&
    typeof value.getCurrentTexture === 'function'
  );
}

function checkAborted(signal?: WebGpuAbortSignalLike): void {
  if (!signal?.aborted) return;
  throw signal.reason ?? new Error('WebGPU 初始化已取消');
}

export interface BrowserWebGpuDeviceHandle {
  readonly context: GpuCanvasContextLike;
  readonly presentationFormat: string;
  readonly device: BrowserDeviceLike;
  readonly adapter: string;
  acquireReplacement(): Promise<{ device: BrowserDeviceLike; adapter: string }>;
  commitReplacement(nextDevice: BrowserDeviceLike, nextAdapter: string): void;
  validate(draw: () => void): Promise<void>;
  dispose(): void;
}

/**
 * Shared browser WebGPU device & canvas context lifecycle with untainted fallback probing
 * and zero dependency on full `WebGPUBackend` (ADR-0091).
 */
export async function openWebGpuDevice(
  canvas: { getContext(kind: 'webgpu'): unknown },
  report: (message: string) => void,
  timing = false,
  signal?: WebGpuAbortSignalLike,
): Promise<BrowserWebGpuDeviceHandle> {
  checkAborted(signal);
  const nav: unknown = Reflect.get(globalThis, 'navigator');
  if (!nav || typeof nav !== 'object' || !('gpu' in nav) || !isGpu(nav.gpu)) {
    throw new Error('当前浏览器未提供 WebGPU');
  }
  const gpu = nav.gpu;
  const adapter = await gpu.requestAdapter();
  checkAborted(signal);
  if (!adapter) throw new Error('没有可用的 WebGPU 适配器');

  const presentationFormat = gpu.getPreferredCanvasFormat();
  const request = (source: BrowserAdapterLike) => {
    const features: string[] = [];
    if (timing && source.features?.has('timestamp-query')) features.push('timestamp-query');
    for (const f of [
      'texture-compression-bc',
      'texture-compression-astc',
      'texture-compression-etc2',
    ]) {
      if (source.features?.has(f)) features.push(f);
    }
    return features.length > 0
      ? source.requestDevice({ requiredFeatures: features })
      : source.requestDevice();
  };

  let device = await request(adapter);
  if (signal?.aborted) {
    device.destroy();
    checkAborted(signal);
  }

  const context = canvas.getContext('webgpu');
  if (!isContext(context)) {
    device.destroy();
    throw new Error('无法创建 WebGPU 画布');
  }

  let adapterName = formatWebGpuAdapterName(adapter, presentationFormat);
  let closed = false;
  const watch = (current: BrowserDeviceLike) => {
    current.addEventListener('uncapturederror', (event) => {
      if (!closed && current === device) report(event.error.message);
    });
  };
  watch(device);

  return {
    context,
    presentationFormat,
    get device() {
      return device;
    },
    get adapter() {
      return adapterName;
    },
    async acquireReplacement() {
      const next = await gpu.requestAdapter();
      if (!next) throw new Error('没有可用的 WebGPU 适配器');
      const replacement = await request(next);
      watch(replacement);
      return {
        device: replacement,
        adapter: formatWebGpuAdapterName(next, presentationFormat),
      };
    },
    commitReplacement(nextDevice: BrowserDeviceLike, nextAdapter: string) {
      const prev = device;
      device = nextDevice;
      adapterName = nextAdapter;
      prev.destroy();
    },
    async validate(draw: () => void) {
      const current = device;
      current.pushErrorScope('validation');
      try {
        draw();
      } finally {
        const error = await current.popErrorScope();
        if (error) report(error.message);
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      device.destroy();
    },
  };
}
