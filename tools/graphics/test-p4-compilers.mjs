import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, URL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { runBrowserCheck } from '../browser-check.mjs';
import {
  HANDWRITTEN_MATH_GLSL_FS,
  HANDWRITTEN_MATH_GLSL_VS,
  HANDWRITTEN_PBR_GLSL_FS,
  HANDWRITTEN_PBR_GLSL_VS,
  P4_SCHEMA_VERSION,
} from './p4-compilers-model.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SHADER_DIR = join(ROOT, 'tools', 'graphics', 'p4-shaders');
const DEFAULT_SLANG =
  process.env.URE_SLANGC ||
  'C:\\Users\\62507\\.gemini\\antigravity\\brain\\f88254ca-e3c6-4e7d-b8d8-a291113242b6\\scratch\\slang\\bin\\slangc.exe';
const DEFAULT_NAGA = process.env.URE_NAGA || 'naga';

function byteStats(str) {
  const buf = Buffer.from(str, 'utf8');
  return { rawBytes: buf.length, gzipBytes: gzipSync(buf, { level: 9 }).length };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

function runCmd(bin, args) {
  const t0 = performance.now();
  const res = spawnSync(bin, args, { encoding: 'utf8' });
  const ms = performance.now() - t0;
  return {
    exitCode: typeof res.status === 'number' ? res.status : 1,
    ms,
    stdout: String(res.stdout ?? '').trim(),
    stderr: String(res.stderr ?? res.error?.message ?? '').trim(),
  };
}

function timeTranspile(bin, args, runs = 5) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const res = runCmd(bin, args);
    if (res.exitCode !== 0) {
      throw new Error(`Command failed (${bin} ${args.join(' ')}): ${res.stderr}`);
    }
    times.push(res.ms);
  }
  return median(times);
}

function sanitizeDiagnostic(text) {
  return String(text ?? '')
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '<path>')
    .replace(/\/(?:Users|home)\/[^\s'"]+/g, '<path>')
    .slice(0, 300);
}

function compileAll() {
  const work = mkdtempSync(join(tmpdir(), 'ure-p4-'));
  const mathWgsl = readFileSync(join(SHADER_DIR, 'p4-math-core.wgsl'), 'utf8');
  const pbrWgsl = readFileSync(join(SHADER_DIR, 'p4-pbr-material.wgsl'), 'utf8');
  const mathSlang = join(SHADER_DIR, 'p4-math-core.slang');
  const pbrSlang = join(SHADER_DIR, 'p4-pbr-material.slang');
  const compWgsl = join(SHADER_DIR, 'p4-unsupported-compute.wgsl');
  const compSlang = join(SHADER_DIR, 'p4-unsupported-compute.slang');

  const nagaVer = runCmd(DEFAULT_NAGA, ['--version']).stdout || 'unknown';
  const slangVRes = runCmd(DEFAULT_SLANG, ['-v']);
  const slangVer = (slangVRes.stderr || slangVRes.stdout || 'unknown').split(/\r?\n/)[0].trim();

  // 1. Naga: WGSL -> GLSL ES 3.00 (compact + keep-coordinate-space)
  const nagaMathVsPath = join(work, 'naga-math.vert');
  const nagaMathFsPath = join(work, 'naga-math.frag');
  const nagaPbrVsPath = join(work, 'naga-pbr.vert');
  const nagaPbrFsPath = join(work, 'naga-pbr.frag');
  const nagaPbrUncompVsPath = join(work, 'naga-pbr-uncomp.vert');

  const nagaMathVsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'vs_main',
    '--shader-stage',
    'vert',
    join(SHADER_DIR, 'p4-math-core.wgsl'),
    nagaMathVsPath,
  ]);
  const nagaMathFsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'fs_main',
    '--shader-stage',
    'frag',
    join(SHADER_DIR, 'p4-math-core.wgsl'),
    nagaMathFsPath,
  ]);
  const nagaPbrVsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'vs_main',
    '--shader-stage',
    'vert',
    join(SHADER_DIR, 'p4-pbr-material.wgsl'),
    nagaPbrVsPath,
  ]);
  const nagaPbrFsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'fs_main',
    '--shader-stage',
    'frag',
    join(SHADER_DIR, 'p4-pbr-material.wgsl'),
    nagaPbrFsPath,
  ]);
  runCmd(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--keep-coordinate-space',
    '--entry-point',
    'vs_main',
    '--shader-stage',
    'vert',
    join(SHADER_DIR, 'p4-pbr-material.wgsl'),
    nagaPbrUncompVsPath,
  ]);

  // 2. Slang -> WGSL (column-major)
  const slangMathVsWgsl = join(work, 'slang-math-vs.wgsl');
  const slangMathFsWgsl = join(work, 'slang-math-fs.wgsl');
  const slangPbrVsWgsl = join(work, 'slang-pbr-vs.wgsl');
  const slangPbrFsWgsl = join(work, 'slang-pbr-fs.wgsl');
  const slangRawGlslFs = join(work, 'slang-pbr-raw.frag');

  const slangMathVsMs = timeTranspile(DEFAULT_SLANG, [
    mathSlang,
    '-matrix-layout-column-major',
    '-target',
    'wgsl',
    '-entry',
    'vs_main',
    '-stage',
    'vertex',
    '-o',
    slangMathVsWgsl,
  ]);
  const slangMathFsMs = timeTranspile(DEFAULT_SLANG, [
    mathSlang,
    '-matrix-layout-column-major',
    '-target',
    'wgsl',
    '-entry',
    'fs_main',
    '-stage',
    'fragment',
    '-o',
    slangMathFsWgsl,
  ]);
  const slangPbrVsMs = timeTranspile(DEFAULT_SLANG, [
    pbrSlang,
    '-matrix-layout-column-major',
    '-target',
    'wgsl',
    '-entry',
    'vs_main',
    '-stage',
    'vertex',
    '-o',
    slangPbrVsWgsl,
  ]);
  const slangPbrFsMs = timeTranspile(DEFAULT_SLANG, [
    pbrSlang,
    '-matrix-layout-column-major',
    '-target',
    'wgsl',
    '-entry',
    'fs_main',
    '-stage',
    'fragment',
    '-o',
    slangPbrFsWgsl,
  ]);

  // 3. Two-stage Slang -> WGSL -> Naga -> GLSL ES 3.00
  const slangNagaMathVs = join(work, 'slang-naga-math.vert');
  const slangNagaMathFs = join(work, 'slang-naga-math.frag');
  const slangNagaPbrVs = join(work, 'slang-naga-pbr.vert');
  const slangNagaPbrFs = join(work, 'slang-naga-pbr.frag');

  const snMathVsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'vs_main',
    '--shader-stage',
    'vert',
    slangMathVsWgsl,
    slangNagaMathVs,
  ]);
  const snMathFsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'fs_main',
    '--shader-stage',
    'frag',
    slangMathFsWgsl,
    slangNagaMathFs,
  ]);
  const snPbrVsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'vs_main',
    '--shader-stage',
    'vert',
    slangPbrVsWgsl,
    slangNagaPbrVs,
  ]);
  const snPbrFsMs = timeTranspile(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--compact',
    '--keep-coordinate-space',
    '--entry-point',
    'fs_main',
    '--shader-stage',
    'frag',
    slangPbrFsWgsl,
    slangNagaPbrFs,
  ]);

  // 4. Negative samples (preserved failure diagnostics!)
  const nagaComputeEs300 = runCmd(DEFAULT_NAGA, [
    '--profile',
    'es300',
    '--entry-point',
    'cs_main',
    '--shader-stage',
    'comp',
    compWgsl,
    join(work, 'naga-comp.comp'),
  ]);
  const slangGlslEs300 = runCmd(DEFAULT_SLANG, [
    pbrSlang,
    '-target',
    'glsl',
    '-profile',
    'glsl_300_es',
    '-entry',
    'fs_main',
    '-stage',
    'fragment',
    '-o',
    join(work, 'slang-es300.frag'),
  ]);
  const slangComputeEs300 = runCmd(DEFAULT_SLANG, [
    compSlang,
    '-target',
    'glsl',
    '-profile',
    'glsl_300_es',
    '-entry',
    'cs_main',
    '-stage',
    'compute',
    '-o',
    join(work, 'slang-comp-es300.comp'),
  ]);
  runCmd(DEFAULT_SLANG, [
    pbrSlang,
    '-target',
    'glsl',
    '-entry',
    'fs_main',
    '-stage',
    'fragment',
    '-o',
    slangRawGlslFs,
  ]);

  const read = (p) => readFileSync(p, 'utf8');
  const bundle = {
    toolchains: {
      nagaVersion: nagaVer,
      slangVersion: slangVer,
      slangBinBytes: statSync(DEFAULT_SLANG).size,
    },
    transpileMs: {
      'wgsl-naga': {
        mathVs: nagaMathVsMs,
        mathFs: nagaMathFsMs,
        pbrVs: nagaPbrVsMs,
        pbrFs: nagaPbrFsMs,
        pbrTotal: nagaPbrVsMs + nagaPbrFsMs,
      },
      slangWgsl: {
        mathVs: slangMathVsMs,
        mathFs: slangMathFsMs,
        pbrVs: slangPbrVsMs,
        pbrFs: slangPbrFsMs,
        pbrTotal: slangPbrVsMs + slangPbrFsMs,
      },
      'slang-naga': {
        mathVs: slangMathVsMs + snMathVsMs,
        mathFs: slangMathFsMs + snMathFsMs,
        pbrVs: slangPbrVsMs + snPbrVsMs,
        pbrFs: slangPbrFsMs + snPbrFsMs,
        pbrTotal: slangPbrVsMs + slangPbrFsMs + snPbrVsMs + snPbrFsMs,
      },
    },
    candidates: {
      handwritten: {
        math: {
          glslVs: HANDWRITTEN_MATH_GLSL_VS,
          glslFs: HANDWRITTEN_MATH_GLSL_FS,
          wgslVs: mathWgsl,
          wgslFs: mathWgsl,
        },
        pbr: {
          glslVs: HANDWRITTEN_PBR_GLSL_VS,
          glslFs: HANDWRITTEN_PBR_GLSL_FS,
          wgslVs: pbrWgsl,
          wgslFs: pbrWgsl,
        },
      },
      'wgsl-naga': {
        math: {
          glslVs: read(nagaMathVsPath),
          glslFs: read(nagaMathFsPath),
          wgslVs: mathWgsl,
          wgslFs: mathWgsl,
        },
        pbr: {
          glslVs: read(nagaPbrVsPath),
          glslFs: read(nagaPbrFsPath),
          glslVsUncompactedBytes: byteStats(read(nagaPbrUncompVsPath)).rawBytes,
          wgslVs: pbrWgsl,
          wgslFs: pbrWgsl,
        },
      },
      slang: {
        math: {
          wgslVs: read(slangMathVsWgsl),
          wgslFs: read(slangMathFsWgsl),
        },
        pbr: {
          wgslVs: read(slangPbrVsWgsl),
          wgslFs: read(slangPbrFsWgsl),
        },
      },
      'slang-naga': {
        math: {
          glslVs: read(slangNagaMathVs),
          glslFs: read(slangNagaMathFs),
        },
        pbr: {
          glslVs: read(slangNagaPbrVs),
          glslFs: read(slangNagaPbrFs),
        },
      },
    },
    negative: {
      nagaComputeEs300: {
        exitCode: nagaComputeEs300.exitCode,
        diagnostic: sanitizeDiagnostic(nagaComputeEs300.stderr),
      },
      slangGlslEs300: {
        exitCode: slangGlslEs300.exitCode,
        diagnostic: sanitizeDiagnostic(slangGlslEs300.stderr),
      },
      slangComputeEs300: {
        exitCode: slangComputeEs300.exitCode,
        diagnostic: sanitizeDiagnostic(slangComputeEs300.stderr),
      },
      slangRawGlslFs: read(slangRawGlslFs),
    },
  };

  const sizes = {
    handwritten: {
      pbrGlslCombined: byteStats(HANDWRITTEN_PBR_GLSL_VS + '\n' + HANDWRITTEN_PBR_GLSL_FS),
      pbrWgsl: byteStats(pbrWgsl),
      pbrDualTotal: byteStats(
        HANDWRITTEN_PBR_GLSL_VS + '\n' + HANDWRITTEN_PBR_GLSL_FS + '\n' + pbrWgsl,
      ),
    },
    'wgsl-naga': {
      pbrGlslCombined: byteStats(
        bundle.candidates['wgsl-naga'].pbr.glslVs +
          '\n' +
          bundle.candidates['wgsl-naga'].pbr.glslFs,
      ),
      pbrGlslVsUncompactedBytes: bundle.candidates['wgsl-naga'].pbr.glslVsUncompactedBytes,
      pbrGlslVsCompactedBytes: byteStats(bundle.candidates['wgsl-naga'].pbr.glslVs).rawBytes,
      pbrWgsl: byteStats(pbrWgsl),
      pbrDualTotal: byteStats(
        bundle.candidates['wgsl-naga'].pbr.glslVs +
          '\n' +
          bundle.candidates['wgsl-naga'].pbr.glslFs +
          '\n' +
          pbrWgsl,
      ),
    },
    'slang-naga': {
      pbrGlslCombined: byteStats(
        bundle.candidates['slang-naga'].pbr.glslVs +
          '\n' +
          bundle.candidates['slang-naga'].pbr.glslFs,
      ),
      pbrWgslCombined: byteStats(
        bundle.candidates.slang.pbr.wgslVs + '\n' + bundle.candidates.slang.pbr.wgslFs,
      ),
      pbrDualTotal: byteStats(
        bundle.candidates['slang-naga'].pbr.glslVs +
          '\n' +
          bundle.candidates['slang-naga'].pbr.glslFs +
          '\n' +
          bundle.candidates.slang.pbr.wgslVs +
          '\n' +
          bundle.candidates.slang.pbr.wgslFs,
      ),
    },
  };

  return { bundle, sizes };
}

export function checkP4Report(report) {
  assert.equal(report.schemaVersion, P4_SCHEMA_VERSION);
  assert.ok(report.browser?.webgl2?.device && report.browser?.webgpu?.device);
  assert.equal(
    report.browser.webgl2.negativeSlangRawGlsl.ok,
    false,
    'Slang raw GLSL must fail on WebGL2',
  );
  assert.ok(
    report.negative.nagaComputeEs300.exitCode !== 0,
    'Naga must reject compute shader for ES 3.00',
  );
  assert.ok(
    report.negative.slangGlslEs300.exitCode !== 0,
    'Slang must reject unknown glsl_300_es profile',
  );

  for (const name of ['handwritten', 'wgsl-naga', 'slang-naga']) {
    const m = report.browser.webgl2.math[name];
    assert.ok(m, `missing webgl2 math ${name}`);
    assert.equal(m.nonFinite, 0, `webgl2 ${name} produced non-finite`);
    assert.ok(
      m.worstRel < 5e-4,
      `webgl2 ${name} worstRel too high: ${m.worstRel} modes=${JSON.stringify(m.modes.filter((x) => x.maxRel >= 5e-4))}`,
    );
    const p = report.browser.webgl2.pbr[name];
    assert.ok(
      p.vsHandwritten.maxAbsDiff <= 2,
      `webgl2 ${name} PBR diff too high: ${p.vsHandwritten.maxAbsDiff}`,
    );
  }
  for (const name of ['handwritten', 'slang']) {
    const m = report.browser.webgpu.math[name];
    assert.ok(m, `missing webgpu math ${name}`);
    assert.equal(m.nonFinite, 0, `webgpu ${name} produced non-finite`);
    assert.ok(m.worstRel < 5e-4, `webgpu ${name} worstRel too high: ${m.worstRel}`);
    const p = report.browser.webgpu.pbr[name];
    assert.ok(
      p.vsHandwritten.maxAbsDiff <= 2,
      `webgpu ${name} PBR diff too high: ${p.vsHandwritten.maxAbsDiff}`,
    );
  }
  for (const [k, v] of Object.entries(report.browser.crossPeer)) {
    assert.ok(Number.isFinite(v) && v < 1e-4, `crossPeer ${k} too high: ${v}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const replayIdx = args.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = args[replayIdx + 1];
    if (!file) throw new Error('Missing --replay path');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP4Report(report);
    console.log('P4 replay OK:', {
      webgl2: report.browser.webgl2.device,
      webgpu: report.browser.webgpu.device,
      crossPeer: report.browser.crossPeer,
    });
    return;
  }

  const outIdx = args.indexOf('--out');
  const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
  const distDir = join(ROOT, 'dist', 'graphics');
  mkdirSync(distDir, { recursive: true });

  const { bundle, sizes } = compileAll();
  const bundlePath = join(distDir, 'p4-compiled-bundle.json');
  writeFileSync(bundlePath, JSON.stringify(bundle), 'utf8');

  let browser = null;
  await runBrowserCheck(
    new URL('../../apps/playground/package.json', import.meta.url),
    'tests/p4-compilers.html',
    'P4 · Shader Compiler Evaluation',
    90000,
    '1440,900',
    {
      onResult(raw) {
        browser = JSON.parse(raw);
      },
    },
  );
  if (!browser) throw new Error('Missing browser result payload');

  const report = {
    schemaVersion: P4_SCHEMA_VERSION,
    timestamp: new Date().toISOString(),
    toolchains: bundle.toolchains,
    transpileMs: bundle.transpileMs,
    sizes,
    negative: {
      nagaComputeEs300: bundle.negative.nagaComputeEs300,
      slangGlslEs300: bundle.negative.slangGlslEs300,
      slangComputeEs300: bundle.negative.slangComputeEs300,
    },
    browser,
  };

  checkP4Report(report);
  const dest = outPath || join(distDir, `P4-compilers-${Date.now()}.json`);
  writeFileSync(dest, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('P4 evaluation passed! Saved to:', dest);
  console.log(
    JSON.stringify(
      {
        toolchains: report.toolchains,
        transpileMs: report.transpileMs,
        sizes: report.sizes,
        crossPeer: report.browser.crossPeer,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
