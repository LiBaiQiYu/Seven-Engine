import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const priorities = ['P0', 'P1', 'P2'];
const states = ['ready', 'active', 'blocked', 'review', 'done', 'retired'];
const fields = new Set([
  'id',
  'title',
  'priority',
  'status',
  'dependsOn',
  'scope',
  'paths',
  'acceptance',
  'checks',
  'rollback',
  'note',
  'evidence',
]);

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
function isRepoPath(value) {
  return (
    hasText(value) &&
    !value.includes('\0') &&
    !/[\\:]/.test(value) &&
    value.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

function readEvidenceFile(file) {
  const path = resolve(root, file);
  return statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, 'utf8') : null;
}

// The runbook uses one level-three heading per task. Ignore fenced examples.
function hasEvidenceSection(markdown, id) {
  let fence = '';
  let inside = false;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line.trim()) fence = '';
    } else if (marker) {
      fence = marker;
    } else if (/^#{1,3}\s/.test(line)) {
      inside = line.startsWith('### ' + id + ' · ') && hasText(line.slice(line.indexOf('·') + 1));
    } else if (inside && hasText(line)) return true;
  }
  return false;
}

function validateTask(task, scripts, readEvidence) {
  const id = task?.id;
  requireValue(hasText(id) && /^URE-\d{4,}$/.test(id), 'Expected an ID such as URE-0001');
  for (const key of Object.keys(task)) requireValue(fields.has(key), id + ' unknown field ' + key);
  for (const key of ['title', 'scope', 'rollback']) {
    requireValue(hasText(task[key]), id + ' missing ' + key);
  }
  requireValue(priorities.includes(task.priority), id + ' invalid priority');
  requireValue(states.includes(task.status), id + ' invalid status');
  for (const key of ['dependsOn', 'paths', 'acceptance', 'checks']) {
    const items = task[key];
    requireValue(
      Array.isArray(items) &&
        items.every(hasText) &&
        (key === 'dependsOn' || items.length > 0) &&
        new Set(items).size === items.length,
      id + ' invalid or duplicate entries in ' + key,
    );
  }
  const closed = task.status === 'done' || task.status === 'retired';
  if (task.status !== 'ready' || 'note' in task) {
    requireValue(hasText(task.note), id + ' needs a handoff note');
  }
  if (['review', 'done'].includes(task.status) || 'evidence' in task) {
    const file = task.evidence;
    requireValue(
      isRepoPath(file) && file.startsWith('docs/') && file.endsWith('.md'),
      id + ' needs an evidence document',
    );
    const markdown = readEvidence(file);
    requireValue(hasText(markdown), id + ' missing evidence document ' + file);
    requireValue(hasEvidenceSection(markdown, id), id + ' missing evidence section in ' + file);
  }
  requireValue(task.checks.includes('verify'), id + ' missing verify');
  for (const path of task.paths) {
    requireValue(
      isRepoPath(path) && (closed || existsSync(resolve(root, path))),
      id + ' invalid path ' + path,
    );
  }
  // Keep old records readable when an implementation or command has since been removed.
  if (!closed)
    for (const key of task.checks) {
      requireValue(Object.hasOwn(scripts, key), id + ' unknown package script ' + key);
    }
}

/** Read-only scheduling based on repository metadata. Never execute task content. */
export function inspectPlan(plan, scripts, readEvidence = readEvidenceFile) {
  requireValue(
    plan?.version === 1 && Array.isArray(plan.tasks),
    'Expected plan version 1 and tasks',
  );
  const tasks = new Map();
  for (const task of plan.tasks) {
    validateTask(task, scripts, readEvidence);
    requireValue(!tasks.has(task.id), 'Duplicate ID ' + task.id);
    tasks.set(task.id, task);
  }

  const visiting = new Set(),
    visited = new Set();
  function visit(task) {
    if (visited.has(task.id)) return;
    requireValue(!visiting.has(task.id), 'Dependency cycle at ' + task.id);
    visiting.add(task.id);
    for (const id of task.dependsOn) {
      const parent = tasks.get(id);
      requireValue(parent, task.id + ' unknown dependency ' + id);
      visit(parent);
      if (task.status !== 'retired') {
        requireValue(parent.status !== 'retired', task.id + ' depends on retired task ' + id);
        if (!['ready', 'blocked'].includes(task.status)) {
          requireValue(parent.status === 'done', task.id + ' unfinished dependency ' + id);
        }
      }
    }
    visiting.delete(task.id);
    visited.add(task.id);
  }
  for (const task of tasks.values()) visit(task);

  const pending = [],
    eligible = [];
  for (const task of tasks.values()) {
    if (task.status === 'done' || task.status === 'retired') continue;
    const waitingFor = task.dependsOn.filter((id) => tasks.get(id).status !== 'done');
    if (task.status === 'ready' && waitingFor.length === 0) eligible.push(task);
    else pending.push({ id: task.id, status: task.status, note: task.note, waitingFor });
  }
  // Stable sort preserves the maintainer's ordering within a priority.
  eligible.sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority));
  return {
    version: plan.version,
    next: eligible[0] ?? null,
    eligible: eligible.map((t) => t.id),
    pending,
  };
}

if (process.argv[1] && relative(fileURLToPath(import.meta.url), resolve(process.argv[1])) === '') {
  try {
    const mode = process.argv[2] ?? '--check';
    requireValue(
      ['--check', '--next'].includes(mode) && process.argv.length <= 3,
      'Usage: node tools/engine-plan.mjs [--check|--next]',
    );
    const load = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    const plan = load('docs/development/engine-tasks.json');
    const report = inspectPlan(plan, load('package.json').scripts);
    if (mode === '--next') console.log(JSON.stringify(report, null, 2));
    else console.log('Plan valid. Tasks', plan.tasks.length, 'Eligible', report.eligible.length);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
