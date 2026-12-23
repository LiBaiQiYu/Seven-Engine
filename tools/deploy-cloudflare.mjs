#!/usr/bin/env node
/**
 * 一键构建并发布 URE 演示站到 Cloudflare Pages。
 *
 * 每个 demo 都是独立的 Pages 项目（`ure-<slug>`），宣传页是 `ure-engine`。
 * 需要先在本机完成 `wrangler login`（或提供 CLOUDFLARE_API_TOKEN）。
 *
 *   pnpm deploy:all           # 构建 + 发布全部
 *   pnpm deploy:all --only=elevation-arena,site
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @type {{ slug: string; filter: string; dir: string; project?: string }[]} */
const TARGETS = [
  { slug: 'playground', filter: '@ure/playground', dir: 'apps/playground/dist' },
  {
    slug: 'elevation-arena',
    filter: '@ure/example-elevation-arena',
    dir: 'apps/examples/elevation-arena/dist',
  },
  {
    slug: 'fluid-ocean',
    filter: '@ure/example-fluid-ocean',
    dir: 'apps/examples/fluid-ocean/dist',
  },
  {
    slug: 'ssr-showcase',
    filter: '@ure/example-ssr-showcase',
    dir: 'apps/examples/ssr-showcase/dist',
  },
  {
    slug: 'atmosphere-showcase',
    filter: '@ure/example-atmosphere-showcase',
    dir: 'apps/examples/atmosphere-showcase/dist',
  },
  {
    slug: 'gi-taa-showcase',
    filter: '@ure/example-gi-taa-showcase',
    dir: 'apps/examples/gi-taa-showcase/dist',
  },
  {
    slug: 'vfx-showcase',
    filter: '@ure/example-vfx-showcase',
    dir: 'apps/examples/vfx-showcase/dist',
  },
  {
    slug: 'three-body',
    filter: '@ure/example-three-body',
    dir: 'apps/examples/three-body/dist',
  },
  {
    slug: 'nature-showcase',
    filter: '@ure/example-nature-showcase',
    dir: 'apps/examples/nature-showcase/dist',
  },
  {
    slug: 'nuc13-explorer',
    filter: '@ure/example-nuc13-explorer',
    dir: 'apps/examples/nuc13-explorer/dist',
  },
  {
    slug: 'feather-bird',
    filter: '@ure/example-feather-bird',
    dir: 'apps/examples/feather-bird/dist',
  },
  { slug: 'seven-world', filter: '@seven-world/game', dir: 'apps/the-seven-world/dist' },
  { slug: 'site', filter: null, dir: 'site', project: 'ure-engine' },
];

const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').filter(Boolean)) : null;
const targets = only ? TARGETS.filter((t) => only.has(t.slug)) : TARGETS;

function run(command, args, label) {
  process.stdout.write(`\n▸ ${label}\n`);
  const result = spawnSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(`${label} 失败 (exit ${result.status ?? 'null'})`);
  }
}

let failed = 0;
for (const target of targets) {
  const project = target.project ?? `ure-${target.slug}`;
  try {
    if (target.filter) {
      run('pnpm', ['--filter', target.filter, 'build'], `构建 ${target.slug}`);
    }
    run(
      'npx',
      [
        '-y',
        'wrangler@4',
        'pages',
        'deploy',
        target.dir,
        '--project-name',
        project,
        '--branch',
        'main',
        '--commit-dirty=true',
      ],
      `发布 ${project}`,
    );
    process.stdout.write(`✓ ${project} → https://${project}.pages.dev\n`);
  } catch (error) {
    failed += 1;
    process.stderr.write(
      `✗ ${project}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
}

process.stdout.write(
  failed === 0 ? '\n全部完成。\n' : `\n${failed} 个目标失败，请检查上面的输出。\n`,
);
process.exit(failed === 0 ? 0 : 1);
