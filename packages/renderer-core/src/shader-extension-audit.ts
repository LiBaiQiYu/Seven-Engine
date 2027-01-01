import {
  SHADER_EXT_VEC4_COUNT,
  type MaterialShaderExtension,
  type ShaderLanguageChunks,
} from './shader-extension';

/** Canonical vertex/shadow hook variables shared across GLSL ES 3.00 and WGSL (ADR-0112 / ADR-0137). */
export const SHADER_EXT_VERTEX_VARS = [
  'extLocalPos',
  'extLocalNormal',
  'extWorldPos',
  'extUv',
  'extModel',
] as const;

/** Canonical fragment hook variables shared across GLSL ES 3.00 and WGSL (ADR-0112 / ADR-0143). */
export const SHADER_EXT_FRAGMENT_VARS = [
  'extWorldPos',
  'extViewDir',
  'extUv',
  'extLocalY',
  'extAlbedo',
  'extAlpha',
  'extRoughness',
  'extMetallic',
  'extEmissive',
  'extNormal',
] as const;

/** Canonical optical refraction fragment hook variables shared across GLSL ES 3.00 and WGSL (ADR-0149). */
export const SHADER_EXT_REFRACTION_FRAGMENT_VARS = [
  ...SHADER_EXT_FRAGMENT_VARS,
  'extVertexColor',
  'extTransmission',
  'extThickness',
  'extSceneDepth',
  'extFragDepth',
  'extScreenUv',
] as const;

const FRAGMENT_ONLY_VARS = [
  'extAlbedo',
  'extAlpha',
  'extRoughness',
  'extMetallic',
  'extEmissive',
  'extNormal',
  'extViewDir',
  'extLocalY',
  'extVertexColor',
  'extTransmission',
  'extThickness',
  'extSceneDepth',
  'extFragDepth',
  'extScreenUv',
] as const;

const VERTEX_ONLY_VARS = ['extLocalPos', 'extLocalNormal', 'extModel'] as const;

export type ShaderExtensionIssueSeverity = 'error' | 'warning';

export type ShaderExtensionIssueCode =
  | 'EMPTY_EXTENSION'
  | 'STAGE_PARITY_MISMATCH'
  | 'UNIFORM_SLOT_OUT_OF_RANGE'
  | 'UNIFORM_SLOT_PARITY_MISMATCH'
  | 'STAGE_VARIABLE_MISUSE';

export interface ShaderExtensionAuditIssue {
  readonly severity: ShaderExtensionIssueSeverity;
  readonly code: ShaderExtensionIssueCode;
  readonly message: string;
}

export interface ShaderExtensionAuditResult {
  readonly ok: boolean;
  readonly errors: readonly ShaderExtensionAuditIssue[];
  readonly warnings: readonly ShaderExtensionAuditIssue[];
  readonly glslVertexSlots: readonly number[];
  readonly wgslVertexSlots: readonly number[];
  readonly glslFragmentSlots: readonly number[];
  readonly wgslFragmentSlots: readonly number[];
}

function stripComments(src: string | undefined): string {
  if (!src) return '';
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function hasText(src: string | undefined): boolean {
  return Boolean(src && src.trim().length > 0);
}

function hasAnyChunk(chunks: ShaderLanguageChunks | undefined): boolean {
  return Boolean(
    chunks &&
    (hasText(chunks.vertexHeader) ||
      hasText(chunks.vertexTransform) ||
      hasText(chunks.fragmentHeader) ||
      hasText(chunks.fragmentSurface)),
  );
}

function extractUniformSlots(
  sources: readonly string[],
  label: string,
  errors: ShaderExtensionAuditIssue[],
): number[] {
  const slots = new Set<number>();
  const re = /\bu_ext\s*\[\s*(-?\d+)\s*\]/g;
  for (const src of sources) {
    for (const match of src.matchAll(re)) {
      const idx = Number(match[1]);
      if (!Number.isInteger(idx) || idx < 0 || idx >= SHADER_EXT_VEC4_COUNT) {
        errors.push({
          severity: 'error',
          code: 'UNIFORM_SLOT_OUT_OF_RANGE',
          message: `${label} references out-of-range u_ext[${match[1]}] (valid 0..${SHADER_EXT_VEC4_COUNT - 1}).`,
        });
      } else {
        slots.add(idx);
      }
    }
  }
  return [...slots].sort((a, b) => a - b);
}

function slotsEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function checkStageVars(
  code: string,
  forbidden: readonly string[],
  stageLabel: string,
  errors: ShaderExtensionAuditIssue[],
): void {
  if (!code) return;
  for (const name of forbidden) {
    if (new RegExp(`\\b${name}\\b`).test(code)) {
      errors.push({
        severity: 'error',
        code: 'STAGE_VARIABLE_MISUSE',
        message: `${stageLabel} references unavailable hook variable "${name}".`,
      });
    }
  }
}

/**
 * Statically audit a `MaterialShaderExtension` for GLSL/WGSL stage symmetry,
 * `u_ext[0..7]` slot bounds & parity, and cross-stage hook variable misuse (ADR-0143).
 */
export function auditShaderExtension(ext: MaterialShaderExtension): ShaderExtensionAuditResult {
  const errors: ShaderExtensionAuditIssue[] = [];
  const warnings: ShaderExtensionAuditIssue[] = [];
  const g = ext.glsl;
  const w = ext.wgsl;

  if (!hasAnyChunk(g) && !hasAnyChunk(w)) {
    errors.push({
      severity: 'error',
      code: 'EMPTY_EXTENSION',
      message: `Extension "${ext.id}" defines neither GLSL nor WGSL shader chunks.`,
    });
  }

  const gVs = hasText(g?.vertexTransform);
  const wVs = hasText(w?.vertexTransform);
  if (gVs !== wVs) {
    errors.push({
      severity: 'error',
      code: 'STAGE_PARITY_MISMATCH',
      message: `Extension "${ext.id}" vertexTransform mismatch (glsl=${gVs}, wgsl=${wVs}).`,
    });
  }

  const gFs = hasText(g?.fragmentSurface);
  const wFs = hasText(w?.fragmentSurface);
  if (gFs !== wFs) {
    errors.push({
      severity: 'error',
      code: 'STAGE_PARITY_MISMATCH',
      message: `Extension "${ext.id}" fragmentSurface mismatch (glsl=${gFs}, wgsl=${wFs}).`,
    });
  }

  const gVsHdr = hasText(g?.vertexHeader);
  const wVsHdr = hasText(w?.vertexHeader);
  if (gVsHdr !== wVsHdr) {
    warnings.push({
      severity: 'warning',
      code: 'STAGE_PARITY_MISMATCH',
      message: `Extension "${ext.id}" vertexHeader presence differs (glsl=${gVsHdr}, wgsl=${wVsHdr}).`,
    });
  }

  const gFsHdr = hasText(g?.fragmentHeader);
  const wFsHdr = hasText(w?.fragmentHeader);
  if (gFsHdr !== wFsHdr) {
    warnings.push({
      severity: 'warning',
      code: 'STAGE_PARITY_MISMATCH',
      message: `Extension "${ext.id}" fragmentHeader presence differs (glsl=${gFsHdr}, wgsl=${wFsHdr}).`,
    });
  }

  const gVsHdrCode = stripComments(g?.vertexHeader);
  const gVsCode = stripComments(g?.vertexTransform);
  const wVsHdrCode = stripComments(w?.vertexHeader);
  const wVsCode = stripComments(w?.vertexTransform);
  const gFsHdrCode = stripComments(g?.fragmentHeader);
  const gFsCode = stripComments(g?.fragmentSurface);
  const wFsHdrCode = stripComments(w?.fragmentHeader);
  const wFsCode = stripComments(w?.fragmentSurface);

  const glslVertexSlots = extractUniformSlots(
    [gVsHdrCode, gVsCode],
    `${ext.id} (glsl vertex)`,
    errors,
  );
  const wgslVertexSlots = extractUniformSlots(
    [wVsHdrCode, wVsCode],
    `${ext.id} (wgsl vertex)`,
    errors,
  );
  const glslFragmentSlots = extractUniformSlots(
    [gFsHdrCode, gFsCode],
    `${ext.id} (glsl fragment)`,
    errors,
  );
  const wgslFragmentSlots = extractUniformSlots(
    [wFsHdrCode, wFsCode],
    `${ext.id} (wgsl fragment)`,
    errors,
  );

  if (gVs && wVs && !slotsEqual(glslVertexSlots, wgslVertexSlots)) {
    errors.push({
      severity: 'error',
      code: 'UNIFORM_SLOT_PARITY_MISMATCH',
      message: `Extension "${ext.id}" vertex u_ext slots differ (glsl=[${glslVertexSlots.join(',')}], wgsl=[${wgslVertexSlots.join(',')}]).`,
    });
  }
  if (gFs && wFs && !slotsEqual(glslFragmentSlots, wgslFragmentSlots)) {
    errors.push({
      severity: 'error',
      code: 'UNIFORM_SLOT_PARITY_MISMATCH',
      message: `Extension "${ext.id}" fragment u_ext slots differ (glsl=[${glslFragmentSlots.join(',')}], wgsl=[${wgslFragmentSlots.join(',')}]).`,
    });
  }

  checkStageVars(gVsCode, FRAGMENT_ONLY_VARS, `${ext.id} (glsl vertexTransform)`, errors);
  checkStageVars(wVsCode, FRAGMENT_ONLY_VARS, `${ext.id} (wgsl vertexTransform)`, errors);
  checkStageVars(gFsCode, VERTEX_ONLY_VARS, `${ext.id} (glsl fragmentSurface)`, errors);
  checkStageVars(wFsCode, VERTEX_ONLY_VARS, `${ext.id} (wgsl fragmentSurface)`, errors);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    glslVertexSlots,
    wgslVertexSlots,
    glslFragmentSlots,
    wgslFragmentSlots,
  };
}

/** Throw an `Error` summarizing all parity violations when `auditShaderExtension(ext)` fails. */
export function assertShaderExtensionParity(ext: MaterialShaderExtension): void {
  const result = auditShaderExtension(ext);
  if (!result.ok) {
    const details = result.errors.map((e) => `[${e.code}] ${e.message}`).join('; ');
    throw new Error(`Shader extension parity check failed for "${ext.id}": ${details}`);
  }
}
