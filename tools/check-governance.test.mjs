import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import { AGENTS_MD_MAX_BYTES, inspectGovernance } from './check-governance.mjs';

const CANONICAL_SNIPPETS_DOC = [
  'Apache License',
  'Version 2.0, January 2004',
  'http://www.apache.org/licenses/',
  'wherever such third-party notices normally appear.',
  'implied, including, without limitation, any warranties or conditions',
  'risks associated with Your exercise of permissions under this License.',
  'negligent acts) or agreed to in writing, shall any Contributor be',
  'and charge a fee for, acceptance of support, warranty, indemnity,',
  'END OF TERMS AND CONDITIONS',
  'same "printed page" as the copyright notice',
  'Copyright [yyyy] [name of copyright owner]',
].join('\n');

const baseRequiredFiles = new Set([
  'NOTICE',
  'CONTRIBUTING.md',
  'docs/development/device-coverage-matrix.md',
  'docs/development/changelog-handoff.md',
  'docs/api/graphics-quickstart.md',
]);

test('accepts compliant governance snapshot', () => {
  const { errors } = inspectGovernance({
    agentsMdBytes: 6000,
    licenseBuf: Buffer.from(CANONICAL_SNIPPETS_DOC, 'utf8'),
    existingFiles: baseRequiredFiles,
    tasksJsonText: JSON.stringify({
      version: 1,
      tasks: [{ id: 'URE-0009', status: 'blocked', note: '责任人：维护者。解阻条件：补真机。' }],
    }),
    deviceMatrixText: '# Matrix',
  });
  assert.deepEqual(errors, []);
});

test('rejects oversized AGENTS.md, altered LICENSE, CRLF, and hardware-locked review tasks', () => {
  const oversized = inspectGovernance({
    agentsMdBytes: AGENTS_MD_MAX_BYTES + 1,
    licenseBuf: Buffer.from(CANONICAL_SNIPPETS_DOC, 'utf8'),
    existingFiles: baseRequiredFiles,
    tasksJsonText: JSON.stringify({ version: 1, tasks: [] }),
    deviceMatrixText: '# Matrix',
  });
  assert.ok(oversized.errors.some((e) => e.includes('Governance:AgentsSize')));

  const badLicense = inspectGovernance({
    agentsMdBytes: 5000,
    licenseBuf: Buffer.from(CANONICAL_SNIPPETS_DOC.replace('normally appear.', 'appear.'), 'utf8'),
    existingFiles: baseRequiredFiles,
    tasksJsonText: JSON.stringify({ version: 1, tasks: [] }),
    deviceMatrixText: '# Matrix',
  });
  assert.ok(badLicense.errors.some((e) => e.includes('Governance:LicenseText')));

  const crlfLicense = inspectGovernance({
    agentsMdBytes: 5000,
    licenseBuf: Buffer.from(CANONICAL_SNIPPETS_DOC.replace(/\n/g, '\r\n'), 'utf8'),
    existingFiles: baseRequiredFiles,
    tasksJsonText: JSON.stringify({ version: 1, tasks: [] }),
    deviceMatrixText: '# Matrix',
  });
  assert.ok(crlfLicense.errors.some((e) => e.includes('Governance:LicenseEncoding')));

  const locked = inspectGovernance({
    agentsMdBytes: 5000,
    licenseBuf: Buffer.from(CANONICAL_SNIPPETS_DOC, 'utf8'),
    existingFiles: baseRequiredFiles,
    tasksJsonText: JSON.stringify({
      version: 1,
      tasks: [{ id: 'URE-0099', status: 'review', note: '待跨厂商真机复核' }],
    }),
    deviceMatrixText: '# Matrix',
  });
  assert.ok(locked.errors.some((e) => e.includes('Governance:ReviewBacklog')));
});
