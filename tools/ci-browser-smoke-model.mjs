const ENV_LIMITATION_PATTERNS = [
  /Set CHROME_PATH to a Chrome or Edge executable/i,
  /Missing shared libraries|error while loading shared libraries/i,
  /No usable sandbox|SUID sandbox|Failed to launch the browser|Operation not permitted/i,
  /Missing X server|cannot open display|OzonePlatform/i,
  /Software WebGPU adapter unavailable|未提供 WebGPU|没有可用的 WebGPU 适配器/i,
  /ENOENT.*(chrome|chromium|msedge)/i,
];

/** Classify a smoke failure as an environment limitation vs a real rendering/code regression. */
export function classifySmokeError(error) {
  const message = String(error?.message ?? error ?? '');
  if (ENV_LIMITATION_PATTERNS.some((re) => re.test(message))) {
    return 'env-limitation';
  }
  return 'regression';
}

/** Validate the structured JSON output produced by the Playground parity subset runner. */
export function evaluatePlaygroundSmoke(payload, { expectWebGpu = true } = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Playground smoke payload missing');
  }
  if (!Array.isArray(payload.steps) || payload.steps.length === 0) {
    throw new Error('Playground smoke reported zero steps');
  }
  if (Array.isArray(payload.consoleErrors) && payload.consoleErrors.length > 0) {
    throw new Error(`Playground console errors: ${payload.consoleErrors.join(' | ')}`);
  }

  let maxMaterialDelta = 0;
  let worstExceed10Pct = 0;
  let worstStep = '';

  for (const step of payload.steps) {
    if (!step || step.state !== 'pass') {
      throw new Error(
        `Playground step failed: ${step?.label ?? 'unknown'} (${step?.detail ?? ''})`,
      );
    }
    if (step.meshChecked) {
      if ((step.sampleCount ?? 0) !== 54) {
        throw new Error(
          `Playground step ${step.label} expected 54 probe values, got ${step.sampleCount}`,
        );
      }
      if (step.checkLiveness && (step.changedPixels ?? 0) < 10) {
        throw new Error(
          `Playground toggle had no visible effect at ${step.label} (changedPixels=${step.changedPixels ?? 0})`,
        );
      }
      if (expectWebGpu) {
        if ((step.panelCount ?? 0) !== 2) {
          throw new Error(
            `Playground expected 2 backend panels at ${step.label}, got ${step.panelCount}`,
          );
        }
        const delta = Number(step.maxMaterialDelta ?? Infinity);
        const pct = Number(step.exceed10Pct ?? Infinity);
        if (!Number.isFinite(delta) || delta > 10) {
          throw new Error(`Playground material RGB delta ${delta} > 10 at ${step.label}`);
        }
        if (!Number.isFinite(pct) || pct > 0.5) {
          throw new Error(`Playground pixel mismatch ${pct.toFixed(4)}% > 0.5% at ${step.label}`);
        }
        if (delta > maxMaterialDelta) maxMaterialDelta = delta;
        if (pct > worstExceed10Pct) {
          worstExceed10Pct = pct;
          worstStep = step.label;
        }
      }
    }
  }

  return {
    mode: expectWebGpu ? 'both' : 'gl',
    stepCount: payload.steps.length,
    maxMaterialDelta,
    worstExceed10Pct,
    worstStep,
    panels: payload.panels ?? [],
    steps: payload.steps,
  };
}

/** Build a schema-versioned CI software smoke report that never spoofs real GPU coverage. */
export function buildSmokeReport({
  p11,
  playground,
  chromeVersion = null,
  platform = process.platform,
  requireWebGpu = false,
}) {
  const statuses = [p11?.status ?? 'env-limitation', playground?.status ?? 'env-limitation'];
  let failureClassification = 'none';
  if (statuses.includes('regression')) failureClassification = 'regression';
  else if (statuses.includes('env-limitation')) failureClassification = 'env-limitation';

  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    executionEnvironment: 'software-swiftshader',
    hardwareGpuVerified: false,
    requireWebGpu,
    platform,
    chromeVersion,
    disclaimer:
      '本报告仅代表无头 Chromium SwiftShader 软件渲染冒烟结果，不构成真机 GPU / 跨厂商兼容性验证；硬件覆盖见 docs/development/device-coverage-matrix.md。',
    failureClassification,
    checks: {
      p11,
      playground,
    },
  };
}

function statusBadge(status) {
  if (status === 'pass') return 'PASS';
  if (status === 'env-limitation') return 'ENV-LIMITATION';
  return 'REGRESSION';
}

/** Render a concise GitHub Step Summary Markdown report for SwiftShader CI runs. */
export function formatSmokeSummaryMarkdown(report) {
  const lines = [
    '## SwiftShader 无头浏览器图形冒烟报告（URE-0041）',
    '',
    `> **执行环境**：\`${report.executionEnvironment}\` · **真机 GPU 已验证**：\`${report.hardwareGpuVerified}\` · **总体状态**：\`${statusBadge(report.failureClassification === 'none' ? 'pass' : report.failureClassification)}\``,
    `> ${report.disclaimer}`,
    '',
    `- **平台 / 浏览器**：\`${report.platform}\` / \`${report.chromeVersion ?? 'unavailable'}\``,
    `- **时间**：\`${report.timestamp}\``,
    '',
    '| 检查项 | 状态 | 关键指标 | 说明 |',
    '| ------ | ---- | -------- | ---- |',
  ];

  const p11 = report.checks?.p11;
  if (p11) {
    const metrics =
      p11.status === 'pass' && p11.result
        ? [
            `GL2=${p11.result.hardware?.devices?.webgl2 ?? 'n/a'}`,
            `GPU=${p11.result.hardware?.devices?.webgpu ?? 'unavailable'}`,
            p11.result.hardware?.parity?.webgpuVsWebgl2
              ? `maxDiff=${p11.result.hardware.parity.webgpuVsWebgl2.maxDiff}, >10=${p11.result.hardware.parity.webgpuVsWebgl2.exceed10Pct.toFixed(4)}%`
              : `fallback=${p11.result.hardware?.autoBackend ?? 'n/a'}`,
            `dual=${p11.result.bundles?.dual?.gzipBytes ?? 0}B gz`,
          ].join(' · ')
        : '—';
    const note =
      p11.error ??
      (p11.result?.hardware?.webgpuUnavailableReason || '双后端 P11 纯 JS SDK 冒烟通过');
    lines.push(
      `| @ure/graphics P11 SDK | \`${statusBadge(p11.status)}\` | ${metrics} | ${note.replaceAll('\n', ' ').slice(0, 220)} |`,
    );
  }

  const pg = report.checks?.playground;
  if (pg) {
    const metrics =
      pg.status === 'pass' && pg.result
        ? `mode=${pg.result.mode} · steps=${pg.result.stepCount} · maxDelta=${pg.result.maxMaterialDelta} · worst>10=${pg.result.worstExceed10Pct.toFixed(4)}%${pg.result.worstStep ? ` (${pg.result.worstStep})` : ''}`
        : '—';
    const note = pg.error ?? '核心引擎 3D/CSM/地形/后处理/线框子集通过';
    lines.push(
      `| Playground Parity 子集 | \`${statusBadge(pg.status)}\` | ${metrics} | ${note.replaceAll('\n', ' ').slice(0, 220)} |`,
    );
  }

  if (pg?.result?.steps?.length) {
    lines.push(
      '',
      '### Playground 子集明细',
      '',
      '| 步骤 | 状态 | 像素变化 | 最大材质差 | 超 10/255 占比 |',
      '| ---- | ---- | -------: | ---------: | -------------: |',
    );
    for (const s of pg.result.steps) {
      lines.push(
        `| \`${s.label}\` | \`${s.state}\` | ${s.changedPixels ?? '—'} | ${s.maxMaterialDelta ?? '—'} | ${typeof s.exceed10Pct === 'number' ? `${s.exceed10Pct.toFixed(4)}%` : '—'} |`,
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}
