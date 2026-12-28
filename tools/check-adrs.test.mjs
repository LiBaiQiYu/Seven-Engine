import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectAdrs, renderAdrIndex } from './check-adrs.mjs';

test('accepts all four canonical ADR lifecycle statuses and renders deterministic index', () => {
  const entries = [
    { name: '0000-template.md', content: '# Template\n' },
    { name: '0001-alpha.md', content: '# ADR-0001: Alpha\n\n- **Status:** Accepted\n' },
    { name: '0002-beta.md', content: '# ADR-0002: Beta\n\n- **Status:** Proposed\n' },
    { name: '0003-gamma.md', content: '# ADR-0003: Gamma\n\n- **Status:** Deprecated\n' },
    {
      name: '0004-delta.md',
      content: '# ADR-0004: Delta\n\n- **Status:** Superseded by ADR-0001\n',
    },
  ];
  const { records, errors } = inspectAdrs(entries);
  assert.deepEqual(errors, []);
  assert.equal(records.length, 4);
  const index = renderAdrIndex(records);
  assert.match(index, /Accepted：\*\*1\*\*/);
  assert.match(index, /Proposed：\*\*1\*\*/);
  assert.match(index, /Deprecated：\*\*1\*\*/);
  assert.match(index, /Superseded：\*\*1\*\*/);
  assert.match(index, /Superseded by ADR-0001/);
});

test('rejects missing, non-canonical, duplicate, dangling, and self-superseding ADRs', () => {
  const missing = inspectAdrs([{ name: '0001-missing.md', content: '# ADR-0001: Missing\n' }]);
  assert.ok(missing.errors.some((e) => e.includes('ADR:StatusCount')));

  const nonCanonical = inspectAdrs([
    { name: '0001-cn.md', content: '# ADR-0001: CN\n\n- **状态**: 已采纳\n' },
  ]);
  assert.ok(nonCanonical.errors.some((e) => e.includes('ADR:StatusFormat')));

  const dup = inspectAdrs([
    { name: '0001-a.md', content: '# ADR-0001: A\n\n- **Status:** Accepted\n' },
    { name: '0001-b.md', content: '# ADR-0001: B\n\n- **Status:** Accepted\n' },
  ]);
  assert.ok(dup.errors.some((e) => e.includes('ADR:Duplicate')));

  const dangling = inspectAdrs([
    { name: '0001-a.md', content: '# ADR-0001: A\n\n- **Status:** Superseded by ADR-9999\n' },
  ]);
  assert.ok(dangling.errors.some((e) => e.includes('ADR:DanglingSupersede')));

  const selfRef = inspectAdrs([
    { name: '0001-a.md', content: '# ADR-0001: A\n\n- **Status:** Superseded by ADR-0001\n' },
  ]);
  assert.ok(selfRef.errors.some((e) => e.includes('ADR:SelfSupersede')));
});
