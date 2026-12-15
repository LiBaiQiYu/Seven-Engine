import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectPlan } from './engine-plan.mjs';

const item = (id, changes = {}) => ({
  id,
  title: 'Example',
  priority: 'P1',
  status: 'ready',
  dependsOn: [],
  scope: 'Core only',
  paths: ['packages/core'],
  acceptance: ['No cross-instance state'],
  checks: ['verify'],
  rollback: 'Restore prior module',
  ...changes,
});
const a = 'URE-0001',
  b = 'URE-0002',
  c = 'URE-0003';
const done = { status: 'done', note: 'Verified', evidence: 'docs/development/test-proof.md' };
const readFixture = (file) =>
  file === done.evidence ? '### URE-0001 · First\nResult A\n### URE-0002 · Second\nResult B' : null;
const inspect = (...tasks) =>
  inspectPlan({ version: 1, tasks }, { verify: 'no command should run' }, readFixture);

test('selects only eligible tasks and preserves order within a priority', () => {
  const report = inspect(item(a), item(c, { priority: 'P0' }), item(b, { priority: 'P0' }));
  assert.equal(report.next.id, c);
  assert.deepEqual(report.eligible, [c, b, a]);
  assert.equal(inspect().next, null);
});

test('waits for completion and never reassumes ownership', () => {
  for (const status of ['active', 'blocked', 'review']) {
    const parent = item(a, { ...done, status });
    const report = inspect(parent, item(b, { dependsOn: [a] }));
    assert.equal(report.next, null);
    assert.deepEqual(report.pending[1].waitingFor, [a]);
  }
  assert.equal(inspect(item(a, done), item(b, { dependsOn: [a] })).next.id, b);
  assert.throws(
    () => inspect(item(a), item(b, { ...done, dependsOn: [a] })),
    /unfinished dependency/,
  );
  assert.throws(
    () => inspect(item(a, { status: 'retired', note: 'obsolete' }), item(b, { dependsOn: [a] })),
    /retired task/,
  );
});

test('rejects inconsistent graphs and missing proof', () => {
  assert.throws(() => inspect(item(a), item(a)), /Duplicate ID/);
  assert.throws(() => inspect(item(a, { dependsOn: [b] })), /unknown dependency/);
  assert.throws(() => inspect(item(a, { dependsOn: [b] }), item(b, { dependsOn: [a] })), /cycle/);
  assert.throws(() => inspect(item(a, { status: 'blocked' })), /handoff note/);
  assert.throws(() => inspect(item(a, { ...done, evidence: 'docs/nonexistent.md' })), /evidence/);
});

test('an unrelated document or another task section cannot unlock dependent work', () => {
  const plan = {
    version: 1,
    tasks: [item(a, { ...done, evidence: 'docs/architecture/URE-PLAN-001.md' })],
  };
  assert.throws(() => inspectPlan(plan, { verify: '' }), /evidence section/);
  assert.throws(() => inspect(item(c, done)), /evidence section/);
  assert.throws(
    () => inspectPlan(plan, { verify: '' }, () => '~~~md\n### URE-0001 · Example\nText\n~~~'),
    /evidence section/,
  );
  assert.throws(
    () => inspectPlan(plan, { verify: '' }, () => '### URE-00010 · Other\nExample'),
    /evidence section/,
  );
  assert.throws(
    () =>
      inspectPlan(
        plan,
        { verify: '' },
        () => '### URE-0001 · Empty\n\n### URE-0002 · Other\nExample',
      ),
    /evidence section/,
  );
});

test('rejects schema drift and stale paths or scripts in open tasks', () => {
  assert.throws(() => inspectPlan({ version: 2, tasks: [] }, {}), /version/);
  assert.throws(() => inspect(item(a, { extra: true })), /unknown field/);
  assert.throws(() => inspect(item(a, { acceptance: [] })), /acceptance/);
  assert.throws(() => inspect(item(a, { paths: ['../README.md'] })), /invalid path/);
  assert.throws(() => inspect(item(a, { paths: ['packages/missing-package'] })), /invalid path/);
  assert.throws(
    () => inspect(item(a, { checks: ['verify', 'unknown'] })),
    /unknown package script/,
  );
  assert.throws(() => inspect(item(a, { checks: ['bench'] })), /missing verify/);
});
