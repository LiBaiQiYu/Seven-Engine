import './lab.css';
import {
  LAB_PRESETS,
  createLabParams,
  getLabPreset,
  type EncodingKind,
  type SampleId,
} from './lab-core';
import {
  createLabController,
  type DiffPairKey,
  type EngineKey,
  type LabFrameReport,
} from './lab-views';

function el<E extends HTMLElement = HTMLElement>(selector: string): E {
  const node = document.querySelector<E>(selector);
  if (!node) throw new Error('Missing element: ' + selector);
  return node;
}

const PAIR_LABELS: Record<DiffPairKey, string> = {
  'gl2-gpu': 'Seven WebGL2 vs Seven WebGPU',
  'gl2-cpu': 'Seven WebGL2 vs CPU Ref',
  'gpu-cpu': 'Seven WebGPU vs CPU Ref',
  'three-cpu': 'Three.js vs CPU Ref',
  'gl2-three': 'Seven WebGL2 vs Three.js',
};

async function runHeadlessCapture(
  controller: Awaited<ReturnType<typeof createLabController>>,
): Promise<void> {
  const size = 256;
  controller.resize(size, size);
  const samples = [];
  for (const preset of LAB_PRESETS) {
    const params = createLabParams(preset.id);
    const report = await controller.render(params, {
      sppGrid: 4,
      diffPair: 'gl2-three',
      diffGain: 10,
    });
    const strip = controller.exportStripDataUrl();
    samples.push({
      id: preset.id,
      title: preset.title,
      width: report.width,
      height: report.height,
      toneMapping: preset.toneMapping,
      cpuEncoding: params.cpuEncoding,
      metrics: report.metrics,
      threeVsCpuSrgb: report.threeVsCpuSrgb,
      strip,
    });
  }
  const payload = {
    schemaVersion: 1,
    browser: navigator.userAgent,
    backends: controller.meta,
    samples,
  };
  el('#status').textContent = `Capture finished (${samples.length} samples).`;
  await fetch('/__result/pass', { method: 'POST', body: JSON.stringify(payload) });
}

function updateMetricsTable(report: LabFrameReport): void {
  const tbody = el<HTMLTableSectionElement>('#metrics-body');
  tbody.innerHTML = '';
  const pairs: DiffPairKey[] = ['gl2-gpu', 'gl2-cpu', 'gpu-cpu', 'three-cpu', 'gl2-three'];
  for (const key of pairs) {
    const m = report.metrics[key];
    const tr = document.createElement('tr');
    tr.innerHTML = m
      ? `<td>${PAIR_LABELS[key]}</td>` +
        `<td>${m.mae.toFixed(2)}</td>` +
        `<td>${m.rmse.toFixed(2)}</td>` +
        `<td>${m.maxDiff}</td>` +
        `<td>${m.exceed10Pct.toFixed(3)}%</td>` +
        `<td>${m.psnrDb.toFixed(2)} dB</td>`
      : `<td>${PAIR_LABELS[key]}</td><td colspan="5">Unavailable</td>`;
    tbody.append(tr);
  }
  if (report.threeVsCpuSrgb) {
    const m = report.threeVsCpuSrgb;
    const tr = document.createElement('tr');
    tr.className = 'note-row';
    tr.innerHTML =
      `<td>Three.js vs CPU (piecewise sRGB)</td>` +
      `<td>${m.mae.toFixed(2)}</td>` +
      `<td>${m.rmse.toFixed(2)}</td>` +
      `<td>${m.maxDiff}</td>` +
      `<td>${m.exceed10Pct.toFixed(3)}%</td>` +
      `<td>${m.psnrDb.toFixed(2)} dB</td>`;
    tbody.append(tr);
  }
}

async function start(): Promise<void> {
  const canvases = {
    cpu: el<HTMLCanvasElement>('#cv-cpu'),
    three: el<HTMLCanvasElement>('#cv-three'),
    webgl2: el<HTMLCanvasElement>('#cv-webgl2'),
    webgpu: el<HTMLCanvasElement>('#cv-webgpu'),
    diff: el<HTMLCanvasElement>('#cv-diff'),
  };
  const controller = await createLabController(canvases);

  el('#meta-cpu').textContent = controller.meta.cpu.device;
  el('#meta-three').textContent = 'Three.js r180 · ' + controller.meta.three.device;
  el('#meta-webgl2').textContent = controller.meta.webgl2.device;
  el('#meta-webgpu').textContent = controller.meta.webgpu.available
    ? controller.meta.webgpu.device
    : 'WebGPU 不可用（无静默回退）: ' + (controller.meta.webgpu.error ?? '');

  if (new URLSearchParams(location.search).has('capture')) {
    try {
      await runHeadlessCapture(controller);
    } finally {
      controller.dispose();
    }
    return;
  }

  let params = createLabParams('pbr-sphere-metallic');
  let diffPair: DiffPairKey = 'gl2-gpu';
  let diffGain = 10;
  let rendering = false;
  let queued = false;

  const sampleNav = el('#sample-tabs');
  const sampleButtons = new Map<SampleId, HTMLButtonElement>();
  for (const preset of LAB_PRESETS) {
    const btn = document.createElement('button');
    btn.textContent = preset.title;
    btn.setAttribute('aria-pressed', String(preset.id === params.sampleId));
    btn.onclick = () => {
      params = createLabParams(preset.id);
      syncControls();
      void scheduleRender();
    };
    sampleButtons.set(preset.id, btn);
    sampleNav.append(btn);
  }

  const pairSelect = el<HTMLSelectElement>('#diff-pair');
  const gainSelect = el<HTMLSelectElement>('#diff-gain');
  const encodingSelect = el<HTMLSelectElement>('#cpu-encoding');
  const roughInput = el<HTMLInputElement>('#roughness');
  const roughOut = el<HTMLOutputElement>('#roughness-out');
  const lightAzInput = el<HTMLInputElement>('#light-az');
  const lightAzOut = el<HTMLOutputElement>('#light-az-out');
  const sunInput = el<HTMLInputElement>('#sun-intensity');
  const sunOut = el<HTMLOutputElement>('#sun-intensity-out');

  function syncControls(): void {
    const preset = getLabPreset(params.sampleId);
    for (const [id, btn] of sampleButtons) {
      btn.setAttribute('aria-pressed', String(id === params.sampleId));
    }
    el('#sample-desc').textContent = preset.subtitle;
    roughInput.value = String(params.roughness);
    roughOut.textContent = params.roughness.toFixed(2);
    roughInput.disabled = !(
      preset.spheres.length === 1 && preset.spheres[0]?.shadingModel === 'pbr'
    );
    lightAzInput.value = String(params.lightAzimuth);
    lightAzOut.textContent = params.lightAzimuth + '°';
    sunInput.value = String(params.sunIntensity);
    sunOut.textContent = params.sunIntensity.toFixed(2);
    encodingSelect.value = params.cpuEncoding;
    pairSelect.value = diffPair;
    gainSelect.value = String(diffGain);
  }

  async function scheduleRender(): Promise<void> {
    if (rendering) {
      queued = true;
      return;
    }
    rendering = true;
    try {
      const report = await controller.render(params, { sppGrid: 2, diffPair, diffGain });
      updateMetricsTable(report);
      el('#res-info').textContent = `${report.width} × ${report.height} (DPR 1 · 4× CPU SSAA)`;
      el('#status').textContent = '';
    } finally {
      rendering = false;
      if (queued) {
        queued = false;
        void scheduleRender();
      }
    }
  }

  pairSelect.onchange = () => {
    diffPair = pairSelect.value as DiffPairKey;
    controller.renderDiffView(diffPair, diffGain);
  };
  gainSelect.onchange = () => {
    diffGain = Number(gainSelect.value);
    controller.renderDiffView(diffPair, diffGain);
  };
  encodingSelect.onchange = () => {
    params.cpuEncoding = encodingSelect.value as EncodingKind;
    void scheduleRender();
  };
  roughInput.oninput = () => {
    params.roughness = roughInput.valueAsNumber;
    roughOut.textContent = params.roughness.toFixed(2);
    void scheduleRender();
  };
  lightAzInput.oninput = () => {
    params.lightAzimuth = lightAzInput.valueAsNumber;
    lightAzOut.textContent = params.lightAzimuth + '°';
    void scheduleRender();
  };
  sunInput.oninput = () => {
    params.sunIntensity = sunInput.valueAsNumber;
    sunOut.textContent = params.sunIntensity.toFixed(2);
    void scheduleRender();
  };
  el<HTMLButtonElement>('#reset-btn').onclick = () => {
    params = createLabParams(params.sampleId);
    syncControls();
    void scheduleRender();
  };

  // Synchronized orbit, zoom, and live pixel inspector across all 5 viewports.
  const inspector = el('#pixel-inspector');
  const allCanvases = Object.values(canvases);
  for (const cv of allCanvases) {
    let lastX = 0;
    let lastY = 0;
    cv.onpointerdown = (e) => {
      cv.setPointerCapture(e.pointerId);
      lastX = e.clientX;
      lastY = e.clientY;
    };
    cv.onpointermove = (e) => {
      if (cv.hasPointerCapture(e.pointerId)) {
        params.yaw -= (e.clientX - lastX) * 0.45;
        params.elevation = Math.max(
          -75,
          Math.min(75, params.elevation + (e.clientY - lastY) * 0.4),
        );
        lastX = e.clientX;
        lastY = e.clientY;
        void scheduleRender();
      }
      const report = controller.getLastReport();
      if (!report) return;
      const rect = cv.getBoundingClientRect();
      const px = Math.min(
        report.width - 1,
        Math.max(0, Math.floor(((e.clientX - rect.left) / Math.max(rect.width, 1)) * report.width)),
      );
      const py = Math.min(
        report.height - 1,
        Math.max(
          0,
          Math.floor(((e.clientY - rect.top) / Math.max(rect.height, 1)) * report.height),
        ),
      );
      const idx = (py * report.width + px) * 4;
      const fmt = (key: EngineKey) => {
        const buf = report.buffers[key];
        return buf ? `(${buf[idx]}, ${buf[idx + 1]}, ${buf[idx + 2]})` : 'N/A';
      };
      inspector.textContent =
        `像素 (${px}, ${py}) · CPU ${fmt('cpu')} · Three ${fmt('three')} · ` +
        `WebGL2 ${fmt('webgl2')} · WebGPU ${fmt('webgpu')}`;
    };
    cv.onwheel = (e) => {
      e.preventDefault();
      params.zoom = Math.max(0.5, Math.min(2.5, params.zoom * Math.exp(-e.deltaY * 0.001)));
      void scheduleRender();
    };
  }

  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) controller.dispose();
  });

  controller.resize(256, 256);
  syncControls();
  await scheduleRender();
}

void start().catch(async (error) => {
  const msg = String(error instanceof Error ? (error.stack ?? error.message) : error);
  el('#status').textContent = msg;
  console.error(error);
  if (new URLSearchParams(location.search).has('capture')) {
    await fetch('/__result/fail', { method: 'POST', body: msg });
  }
});
