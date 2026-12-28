import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultAdrDir = path.join(rootDir, 'docs', 'adr');
const defaultIndexFile = path.join(defaultAdrDir, 'INDEX.md');

const ADR_FILE_RE = /^(\d{4})-[a-z0-9-]+\.md$/;
const STATUS_LINE_RE = /^- \*\*Status:\*\* (Proposed|Accepted|Deprecated|Superseded by ADR-\d{4})$/;
const LEGACY_STATUS_RE =
  /^[-*]?\s*\*{0,2}(Status|状态)\*{0,2}\s*[:：]\s*\S|^[-*]\s*\*{0,2}(Status|状态)\*{0,2}\s+/i;
const IGNORED_FILES = new Set(['0000-template.md', 'INDEX.md']);

function extractTitle(content, id) {
  const heading = content.split(/\r?\n/).find((line) => /^#\s+/.test(line));
  if (!heading) return id;
  return heading
    .replace(/^#\s+/, '')
    .replace(/^ADR-\d{4}\s*[:：·—–-]?\s*/i, '')
    .trim();
}

/** Validate ADR lifecycle headers and supersession references. */
export function inspectAdrs(entries) {
  const errors = [];
  const records = [];
  const ids = new Map();

  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (IGNORED_FILES.has(entry.name)) continue;
    const match = entry.name.match(ADR_FILE_RE);
    if (!match) {
      errors.push(`[ADR:Name] ${entry.name} does not match NNNN-slug.md`);
      continue;
    }
    const id = `ADR-${match[1]}`;
    if (ids.has(id)) {
      errors.push(`[ADR:Duplicate] Duplicate ADR number ${id}: ${ids.get(id)} and ${entry.name}`);
      continue;
    }
    ids.set(id, entry.name);

    const lines = entry.content.split(/\r?\n/).slice(0, 10);
    const statusLines = [];
    for (const line of lines) {
      if (STATUS_LINE_RE.test(line)) statusLines.push(line);
      else if (LEGACY_STATUS_RE.test(line) && !line.startsWith('#')) {
        errors.push(`[ADR:StatusFormat] ${entry.name} has non-canonical status line: "${line}"`);
      }
    }

    if (statusLines.length !== 1) {
      errors.push(
        `[ADR:StatusCount] ${entry.name} must contain exactly 1 canonical Status line in top 10 lines (found ${statusLines.length})`,
      );
      continue;
    }

    const status = statusLines[0].match(STATUS_LINE_RE)[1];
    records.push({
      id,
      num: match[1],
      file: entry.name,
      status,
      title: extractTitle(entry.content, id),
    });
  }

  for (const record of records) {
    const sup = record.status.match(/^Superseded by (ADR-\d{4})$/);
    if (!sup) continue;
    const target = sup[1];
    if (target === record.id) {
      errors.push(`[ADR:SelfSupersede] ${record.file} cannot supersede itself`);
    } else if (!ids.has(target)) {
      errors.push(`[ADR:DanglingSupersede] ${record.file} references missing ${target}`);
    }
  }

  return { records, errors };
}

/** Render deterministic Markdown index table from validated ADR records. */
export function renderAdrIndex(records) {
  const counts = {
    Accepted: 0,
    Proposed: 0,
    Deprecated: 0,
    Superseded: 0,
  };
  for (const r of records) {
    if (r.status.startsWith('Superseded by ')) counts.Superseded += 1;
    else if (r.status in counts) counts[r.status] += 1;
  }

  const rows = records.map((r) => `| [${r.id}](./${r.file}) | \`${r.status}\` | ${r.title} |`);
  return [
    '# ADR 索引',
    '',
    '> 本文件由 `node tools/check-adrs.mjs --write-index` 自动生成，勿手改。状态规范见 [ADR-0140](./0140-governance-convergence-and-tier0.md)。',
    '',
    `- 总计：**${records.length}** 篇编号 ADR`,
    `- Accepted：**${counts.Accepted}** · Proposed：**${counts.Proposed}** · Deprecated：**${counts.Deprecated}** · Superseded：**${counts.Superseded}**`,
    '',
    '| 编号 | 状态 | 标题 |',
    '| :--- | :--- | :--- |',
    ...rows,
    '',
  ].join('\n');
}

function normalizeEol(text) {
  return text.replace(/\r\n/g, '\n');
}

function runCli() {
  const mode = process.argv[2] ?? '--check';
  if (!['--check', '--write-index'].includes(mode) || process.argv.length > 3) {
    console.error('Usage: node tools/check-adrs.mjs [--check|--write-index]');
    process.exitCode = 1;
    return;
  }

  const entries = fs
    .readdirSync(defaultAdrDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.md'))
    .map((d) => ({
      name: d.name,
      content: fs.readFileSync(path.join(defaultAdrDir, d.name), 'utf8'),
    }));

  const { records, errors } = inspectAdrs(entries);
  if (errors.length > 0) {
    for (const err of errors) console.error(err);
    process.exitCode = 1;
    return;
  }

  const expected = renderAdrIndex(records);
  if (mode === '--write-index') {
    fs.writeFileSync(defaultIndexFile, expected, 'utf8');
    console.log(`Wrote docs/adr/INDEX.md (${records.length} ADRs).`);
    return;
  }

  if (!fs.existsSync(defaultIndexFile)) {
    console.error(
      '[ADR:IndexMissing] Missing docs/adr/INDEX.md. Run node tools/check-adrs.mjs --write-index',
    );
    process.exitCode = 1;
    return;
  }

  const actual = fs.readFileSync(defaultIndexFile, 'utf8');
  if (normalizeEol(actual) !== normalizeEol(expected)) {
    console.error(
      '[ADR:IndexDrift] docs/adr/INDEX.md is out of date. Run node tools/check-adrs.mjs --write-index',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`ADR check passed (${records.length} ADRs, INDEX.md in sync).`);
}

if (
  process.argv[1] &&
  path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1])) === ''
) {
  runCli();
}
