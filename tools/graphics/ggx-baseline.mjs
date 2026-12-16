// Seven Graphics 第一项数学基准 · node ggx-baseline.mjs [--json]
// 只计算各向同性 GGX 法线分布 D。输入 r 为感知粗糙度，x 为 N·H，均已限制到合法区间。
// 对照提交 cff6d56 的源码公式，未运行 GPU，也不动态读取仓库。后续应把真实 GPU 读回作为独立一列。
// packages/renderer-webgl2/src/shader-chunks.ts:185
// packages/renderer-webgpu/src/wgsl-pbr.ts:98
import assert from 'node:assert/strict';

const samples = 8192;
const roughnesses = [0.04, 0.042, 0.1, 0.2, 0.25, 0.274, 0.275, 0.29, 0.31, 0.5, 1];
const f = Math.fround;

// 双精度标准参考，alpha=r²。
function standard(r, x) {
  const b = r ** 4;
  return b / (Math.PI * (1 + (b - 1) * x * x) ** 2);
}

// 现有双后端的共同截峰策略，用双精度隔离模型偏差。
function current(r, x) {
  const b = Math.max(r ** 4, 1e-4);
  const d = 1 + (b - 1) * x * x;
  return b / Math.max(Math.PI * d * d, 1e-4);
}

// 候选式逐运算舍入至 f32。真实 GPU 的 FMA、精度和输入插值可能不同。
function candidate(r, x) {
  const alpha = f(r * r);
  const b = f(alpha * alpha);
  const d = f(f(f(1 - x) * f(1 + x)) + f(f(b * x) * x));
  return f(b / f(f(f(Math.PI) * d) * d));
}

// 变量代换 u=x² 后，沿分母下限的分段点精确积分，避免漏掉狭窄峰值。
function currentIntegral(r) {
  const b = Math.max(r ** 4, 1e-4);
  const cut = Math.sqrt(1e-4 / Math.PI);
  return b >= cut ? 1 : (b / (1 - b)) * (2 / cut - 1 - b / (cut * cut));
}

const rows = roughnesses.map((r) => {
  let maxRelativeError = 0;
  let sum = 0;
  function probe(x) {
    const value = candidate(f(r), f(x));
    assert.ok(Number.isFinite(value) && value >= 0);
    const target = standard(f(r), f(x));
    maxRelativeError = Math.max(maxRelativeError, Math.abs(value / target - 1));
    return value;
  }
  probe(0);
  probe(1);
  // 按标准 GGX 投影密度的反函数选点，高光附近自动加密。
  for (let i = 0; i < samples; i++) {
    const u = (i + 0.5) / samples;
    const x = Math.sqrt(u / (u + (1 - u) * r ** 4));
    assert.ok(x >= 0 && x <= 1);
    sum += probe(x) / standard(r, x);
  }
  const candidateIntegral = sum / samples;
  // 暂定限值只适用于本脚本的 CPU 数值实验，不直接用作 GPU 验收阈值。
  assert.ok(maxRelativeError < 1e-5 && Math.abs(candidateIntegral - 1) < 1e-3);
  return {
    r,
    standardPeak: standard(r, 1),
    currentPeak: current(r, 1),
    candidatePeak: probe(1),
    currentIntegral: currentIntegral(r),
    candidateIntegral,
    maxRelativeError,
  };
});
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ source: 'cff6d56', mode: 'CPU', samples, rows }, null, 2));
} else {
  console.log('GGX 法线分布 · CPU 公式对照 · 归一化目标为 1');
  console.table(
    rows.map((row) => ({
      粗糙度: row.r,
      标准峰值: row.standardPeak.toFixed(3),
      现有峰值: row.currentPeak.toFixed(3),
      现有积分: row.currentIntegral.toFixed(6),
      候选积分: row.candidateIntegral.toFixed(6),
      同输入最大相对误差: row.maxRelativeError.toExponential(2),
    })),
  );
}
