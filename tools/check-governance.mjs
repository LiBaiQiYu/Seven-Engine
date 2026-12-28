import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const AGENTS_MD_MAX_BYTES = 10240;

const REQUIRED_APACHE_SNIPPETS = [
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
];

const REQUIRED_FILES = [
  'NOTICE',
  'CONTRIBUTING.md',
  'docs/development/device-coverage-matrix.md',
  'docs/development/changelog-handoff.md',
  'docs/api/graphics-quickstart.md',
];

/** Pure governance check validator for unit testing and CLI use. */
export function inspectGovernance({
  agentsMdBytes,
  licenseBuf,
  existingFiles,
  tasksJsonText,
  deviceMatrixText,
}) {
  const errors = [];

  if (agentsMdBytes > AGENTS_MD_MAX_BYTES) {
    errors.push(
      `[Governance:AgentsSize] AGENTS.md is ${agentsMdBytes} bytes (limit <= ${AGENTS_MD_MAX_BYTES} bytes). Move handoffs to docs/development/changelog-handoff.md.`,
    );
  }

  if (
    licenseBuf.length >= 3 &&
    licenseBuf[0] === 0xef &&
    licenseBuf[1] === 0xbb &&
    licenseBuf[2] === 0xbf
  ) {
    errors.push('[Governance:LicenseEncoding] LICENSE must not contain a UTF-8 BOM.');
  }
  if (licenseBuf.includes(13)) {
    errors.push('[Governance:LicenseEncoding] LICENSE must use LF line endings (no CRLF).');
  }
  const licenseText = licenseBuf.toString('utf8');
  for (const snippet of REQUIRED_APACHE_SNIPPETS) {
    if (!licenseText.includes(snippet)) {
      errors.push(
        `[Governance:LicenseText] LICENSE missing canonical Apache-2.0 text: "${snippet}"`,
      );
    }
  }

  for (const rel of REQUIRED_FILES) {
    if (!existingFiles.has(rel)) {
      errors.push(`[Governance:MissingFile] Required governance file missing or empty: ${rel}`);
    }
  }

  if (typeof deviceMatrixText !== 'string' || !deviceMatrixText.trim()) {
    errors.push('[Governance:DeviceMatrix] docs/development/device-coverage-matrix.md is empty.');
  }

  try {
    const plan = JSON.parse(tasksJsonText);
    if (!Array.isArray(plan?.tasks)) {
      errors.push('[Governance:Tasks] engine-tasks.json missing tasks array.');
    } else {
      const hardwareLocked = plan.tasks.filter(
        (t) => t.status === 'review' && /跨厂商|移动设备|真机/.test(t.note ?? ''),
      );
      if (hardwareLocked.length > 0) {
        errors.push(
          `[Governance:ReviewBacklog] ${hardwareLocked.length} task(s) remain locked in review for hardware coverage: ${hardwareLocked.map((t) => t.id).join(', ')}. Move coverage to device-coverage-matrix.md.`,
        );
      }
      const blockedWithoutOwner = plan.tasks.filter(
        (t) => t.status === 'blocked' && !/解阻条件|责任人/.test(t.note ?? ''),
      );
      if (blockedWithoutOwner.length > 0) {
        errors.push(
          `[Governance:BlockedMetadata] Blocked task(s) missing unblock criteria/owner: ${blockedWithoutOwner.map((t) => t.id).join(', ')}`,
        );
      }
    }
  } catch (err) {
    errors.push(`[Governance:Tasks] Invalid engine-tasks.json: ${err.message}`);
  }

  return { errors };
}

function runCli() {
  const agentsPath = path.join(rootDir, 'AGENTS.md');
  const licensePath = path.join(rootDir, 'LICENSE');
  const tasksPath = path.join(rootDir, 'docs', 'development', 'engine-tasks.json');
  const matrixPath = path.join(rootDir, 'docs', 'development', 'device-coverage-matrix.md');

  const existingFiles = new Set();
  for (const rel of REQUIRED_FILES) {
    const full = path.join(rootDir, rel);
    if (fs.existsSync(full) && fs.statSync(full).size > 0) existingFiles.add(rel);
  }

  const { errors } = inspectGovernance({
    agentsMdBytes: fs.existsSync(agentsPath)
      ? fs.statSync(agentsPath).size
      : Number.MAX_SAFE_INTEGER,
    licenseBuf: fs.existsSync(licensePath) ? fs.readFileSync(licensePath) : Buffer.alloc(0),
    existingFiles,
    tasksJsonText: fs.existsSync(tasksPath) ? fs.readFileSync(tasksPath, 'utf8') : '',
    deviceMatrixText: fs.existsSync(matrixPath) ? fs.readFileSync(matrixPath, 'utf8') : '',
  });

  if (errors.length > 0) {
    for (const err of errors) console.error(err);
    process.exitCode = 1;
    return;
  }

  const agentsSize = fs.statSync(agentsPath).size;
  console.log(
    `Governance check passed (AGENTS.md ${agentsSize}/${AGENTS_MD_MAX_BYTES} bytes, LICENSE Apache-2.0 canonical).`,
  );
}

if (
  process.argv[1] &&
  path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1])) === ''
) {
  runCli();
}
