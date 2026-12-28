import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectAppTiers } from './check-app-tiers.mjs';

const baseTargets = [
  {
    id: 'sw',
    path: 'apps/seven-world',
    packageName: '@seven-world/v1',
    tier: 'flagship',
    ciPolicy: 'required',
  },
  {
    id: 'lab',
    path: 'apps/examples/lab',
    packageName: '@ure/lab',
    tier: 'lab',
    ciPolicy: 'advisory',
  },
  {
    id: 'site',
    path: 'site',
    packageName: null,
    tier: 'portal',
    ciPolicy: 'static-check',
  },
];

const discovered = [
  { path: 'apps/seven-world', name: '@seven-world/v1' },
  { path: 'apps/examples/lab', name: '@ure/lab' },
];

const allExist = () => true;

test('accepts consistent app tiers manifest', () => {
  const { errors, counts } = inspectAppTiers(
    { version: 1, targets: baseTargets },
    discovered,
    allExist,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(counts, { flagship: 1, showcase: 0, lab: 1, archived: 0, portal: 1 });
});

test('rejects unregistered app, package mismatch, missing path, and invalid tier', () => {
  const unregistered = inspectAppTiers(
    { version: 1, targets: baseTargets },
    [...discovered, { path: 'apps/examples/new', name: '@ure/new' }],
    allExist,
  );
  assert.ok(unregistered.errors.some((e) => e.includes('AppTiers:Unregistered')));

  const mismatch = inspectAppTiers(
    { version: 1, targets: baseTargets },
    [{ path: 'apps/seven-world', name: '@seven-world/wrong' }, discovered[1]],
    allExist,
  );
  assert.ok(mismatch.errors.some((e) => e.includes('AppTiers:NameMismatch')));

  const missingPath = inspectAppTiers(
    { version: 1, targets: baseTargets },
    discovered,
    (p) => p !== 'site/index.html',
  );
  assert.ok(missingPath.errors.some((e) => e.includes('AppTiers:PortalEntry')));

  const badTier = inspectAppTiers(
    {
      version: 1,
      targets: [{ ...baseTargets[0], tier: 'unknown' }, baseTargets[1], baseTargets[2]],
    },
    discovered,
    allExist,
  );
  assert.ok(badTier.errors.some((e) => e.includes('AppTiers:Tier')));
});
