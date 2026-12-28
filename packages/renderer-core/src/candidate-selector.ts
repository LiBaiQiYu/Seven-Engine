/**
 * P8 (ADR-0093): Deterministic capability-gated candidate batch selection,
 * last-known-good (LKG) rollback, and offline replay verification.
 *
 * Pure data + functions, zero DOM/GPU dependencies, 100% tree-shakeable.
 */

export const SELECTION_LEDGER_SCHEMA_VERSION = 1 as const;

export type SelectionBackendKind = 'webgpu' | 'webgl2' | 'cpu';

export interface CapabilityProfile {
  readonly backend: SelectionBackendKind;
  readonly device: string;
  readonly features: readonly string[];
  readonly limits?: Readonly<Record<string, number>> | undefined;
}

export interface CandidateSpec {
  readonly id: string;
  readonly revision: string;
  readonly requiredCapabilities: readonly string[];
  readonly isLastKnownGood?: boolean | undefined;
  readonly description?: string | undefined;
}

export interface CandidateMeasurement {
  readonly candidateId: string;
  readonly revision: string;
  readonly runtimeError?: string | undefined;
  readonly nonFiniteCount: number;
  /** Primary normalized error metric checked against `policy.maxPrimaryError`. */
  readonly primaryError: number;
  /** Additional named error metrics checked against `policy.maxNamedErrors`. */
  readonly namedErrors?: Readonly<Record<string, number>> | undefined;
  /** Measured wall or GPU execution cost in milliseconds (lower is better). */
  readonly costMs: number;
  /** Optional tie-breaking quality score (lower is better, defaults to `primaryError`). */
  readonly score?: number | undefined;
}

export interface CandidateBudgetPolicy {
  readonly maxPrimaryError: number;
  readonly maxNamedErrors?: Readonly<Record<string, number>> | undefined;
  readonly maxCostMs?: number | undefined;
  readonly allowNonFinite?: boolean | undefined;
}

export type CandidateEvalStatus =
  'passed' | 'rejected-capability' | 'failed-runtime' | 'failed-correctness' | 'failed-budget';

export interface CandidateEvaluation {
  readonly candidateId: string;
  readonly revision: string;
  readonly isLastKnownGood: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly missingCapabilities: readonly string[];
  readonly status: CandidateEvalStatus;
  readonly reason: string;
  readonly nonFiniteCount: number;
  readonly primaryError: number;
  readonly namedErrors: Readonly<Record<string, number>>;
  readonly costMs: number;
  readonly score: number;
}

export interface SelectionLedger {
  readonly schemaVersion: typeof SELECTION_LEDGER_SCHEMA_VERSION;
  readonly algorithm: string;
  readonly contractVersion: string;
  readonly seed: number;
  readonly profile: CapabilityProfile;
  readonly policy: CandidateBudgetPolicy;
  readonly lastKnownGoodId: string;
  readonly evaluations: readonly CandidateEvaluation[];
  readonly selectedId: string | null;
  readonly selectedRevision: string | null;
  readonly rolledBack: boolean;
  readonly rolledBackFrom: readonly string[];
  readonly decisionReason: string;
}

export interface SelectCandidateInput {
  readonly algorithm: string;
  readonly contractVersion: string;
  readonly seed: number;
  readonly profile: CapabilityProfile;
  readonly policy: CandidateBudgetPolicy;
  readonly candidates: readonly CandidateSpec[];
  readonly measurements: readonly CandidateMeasurement[];
}

export function findMissingCapabilities(
  required: readonly string[],
  available: readonly string[],
): string[] {
  const set = new Set(available);
  return required.filter((cap) => !set.has(cap));
}

function makeEval(
  spec: CandidateSpec,
  status: CandidateEvalStatus,
  reason: string,
  missingCapabilities: readonly string[],
  m?: CandidateMeasurement,
): CandidateEvaluation {
  return {
    candidateId: spec.id,
    revision: spec.revision,
    isLastKnownGood: Boolean(spec.isLastKnownGood),
    requiredCapabilities: [...spec.requiredCapabilities],
    missingCapabilities,
    status,
    reason,
    nonFiniteCount: m?.nonFiniteCount ?? 0,
    primaryError: m?.primaryError ?? Number.POSITIVE_INFINITY,
    namedErrors: { ...(m?.namedErrors ?? {}) },
    costMs: m?.costMs ?? Number.POSITIVE_INFINITY,
    score: m ? (m.score ?? m.primaryError) : Number.POSITIVE_INFINITY,
  };
}

function evaluateOne(
  spec: CandidateSpec,
  m: CandidateMeasurement | undefined,
  profile: CapabilityProfile,
  policy: CandidateBudgetPolicy,
): CandidateEvaluation {
  const missing = findMissingCapabilities(spec.requiredCapabilities, profile.features);
  if (missing.length > 0) {
    return makeEval(
      spec,
      'rejected-capability',
      `missing required capabilities: ${missing.join(', ')}`,
      missing,
    );
  }
  if (!m) {
    return makeEval(spec, 'failed-runtime', 'missing measurement for eligible candidate', []);
  }
  if (m.revision !== spec.revision) {
    return makeEval(
      spec,
      'failed-runtime',
      `revision mismatch: spec=${spec.revision} measurement=${m.revision}`,
      [],
      m,
    );
  }
  if (m.runtimeError) {
    return makeEval(spec, 'failed-runtime', `runtime error: ${m.runtimeError}`, [], m);
  }
  if (!policy.allowNonFinite && m.nonFiniteCount > 0) {
    return makeEval(
      spec,
      'failed-correctness',
      `non-finite outputs detected (${m.nonFiniteCount})`,
      [],
      m,
    );
  }
  if (!Number.isFinite(m.primaryError) || m.primaryError > policy.maxPrimaryError) {
    return makeEval(
      spec,
      'failed-correctness',
      `primaryError ${m.primaryError} exceeds limit ${policy.maxPrimaryError}`,
      [],
      m,
    );
  }
  if (policy.maxNamedErrors) {
    const named = m.namedErrors ?? {};
    for (const [metric, limit] of Object.entries(policy.maxNamedErrors)) {
      const val = named[metric];
      if (val === undefined || !Number.isFinite(val) || val > limit) {
        return makeEval(
          spec,
          'failed-correctness',
          `named error '${metric}' (${String(val)}) exceeds limit ${limit}`,
          [],
          m,
        );
      }
    }
  }
  if (!Number.isFinite(m.costMs) || m.costMs < 0) {
    return makeEval(spec, 'failed-budget', `invalid costMs: ${m.costMs}`, [], m);
  }
  if (policy.maxCostMs !== undefined && m.costMs > policy.maxCostMs) {
    return makeEval(
      spec,
      'failed-budget',
      `costMs ${m.costMs} exceeds budget ${policy.maxCostMs}`,
      [],
      m,
    );
  }
  return makeEval(spec, 'passed', 'passed capability, correctness, and budget gates', [], m);
}

function comparePassing(a: CandidateEvaluation, b: CandidateEvaluation): number {
  if (a.costMs !== b.costMs) return a.costMs - b.costMs;
  if (a.score !== b.score) return a.score - b.score;
  return a.candidateId.localeCompare(b.candidateId);
}

/**
 * Evaluate a fixed batch of candidates against device capabilities and error/cost budgets,
 * deterministically selecting the fastest passing candidate or rolling back to LKG.
 */
export function selectBestCandidate(input: SelectCandidateInput): SelectionLedger {
  if (input.candidates.length === 0) {
    throw new Error('selectBestCandidate requires at least one candidate');
  }
  const lkgSpecs = input.candidates.filter((c) => c.isLastKnownGood);
  if (lkgSpecs.length !== 1 || !lkgSpecs[0]) {
    throw new Error(
      `selectBestCandidate requires exactly one lastKnownGood candidate, got ${lkgSpecs.length}`,
    );
  }
  const lkgSpec = lkgSpecs[0];

  const seenIds = new Set<string>();
  for (const c of input.candidates) {
    if (seenIds.has(c.id)) throw new Error(`duplicate candidate id: ${c.id}`);
    seenIds.add(c.id);
  }

  const byId = new Map(input.measurements.map((m) => [m.candidateId, m]));
  const evaluations = input.candidates.map((spec) =>
    evaluateOne(spec, byId.get(spec.id), input.profile, input.policy),
  );
  const passed = evaluations.filter((e) => e.status === 'passed').sort(comparePassing);
  const failedNonLkg = evaluations
    .filter(
      (e) => !e.isLastKnownGood && e.status !== 'passed' && e.status !== 'rejected-capability',
    )
    .map((e) => e.candidateId);
  const lkgEval = evaluations.find((e) => e.isLastKnownGood);

  if (passed.length === 0 || !passed[0]) {
    return {
      schemaVersion: SELECTION_LEDGER_SCHEMA_VERSION,
      algorithm: input.algorithm,
      contractVersion: input.contractVersion,
      seed: input.seed,
      profile: input.profile,
      policy: input.policy,
      lastKnownGoodId: lkgSpec.id,
      evaluations,
      selectedId: null,
      selectedRevision: null,
      rolledBack: false,
      rolledBackFrom: failedNonLkg,
      decisionReason: 'no candidate (including lastKnownGood) passed capability and budget gates',
    };
  }

  const winner = passed[0];
  const rolledBack = winner.isLastKnownGood && failedNonLkg.length > 0;
  const decisionReason = rolledBack
    ? `rolled back to lastKnownGood '${winner.candidateId}' after candidate failure(s): ${failedNonLkg.join(', ')}`
    : winner.isLastKnownGood
      ? `selected lastKnownGood '${winner.candidateId}' (no faster eligible candidate)`
      : `selected '${winner.candidateId}' (${winner.costMs.toFixed(3)} ms vs LKG ${lkgEval?.costMs.toFixed(3) ?? 'n/a'} ms)`;

  return {
    schemaVersion: SELECTION_LEDGER_SCHEMA_VERSION,
    algorithm: input.algorithm,
    contractVersion: input.contractVersion,
    seed: input.seed,
    profile: input.profile,
    policy: input.policy,
    lastKnownGoodId: lkgSpec.id,
    evaluations,
    selectedId: winner.candidateId,
    selectedRevision: winner.revision,
    rolledBack,
    rolledBackFrom: rolledBack ? failedNonLkg : [],
    decisionReason,
  };
}

/**
 * Deterministically replay an archived `SelectionLedger` offline and assert that
 * all capability gates, correctness/budget outcomes, selected winner, and rollback
 * flags match the policy without tampering.
 */
export function replaySelectionLedger(
  ledger: SelectionLedger,
  expectedPolicy?: CandidateBudgetPolicy,
): { ok: true; replayed: SelectionLedger } {
  if (ledger.schemaVersion !== SELECTION_LEDGER_SCHEMA_VERSION) {
    throw new Error(`Unsupported SelectionLedger schemaVersion: ${String(ledger.schemaVersion)}`);
  }
  if (!Number.isFinite(ledger.seed)) {
    throw new Error('SelectionLedger seed must be finite');
  }
  if (!ledger.profile.device || !ledger.profile.backend) {
    throw new Error('SelectionLedger missing device/backend profile');
  }

  const policy = expectedPolicy ?? ledger.policy;
  if (expectedPolicy) {
    if (ledger.policy.maxPrimaryError > expectedPolicy.maxPrimaryError) {
      throw new Error(
        `Relaxed maxPrimaryError in ledger: ${ledger.policy.maxPrimaryError} > ${expectedPolicy.maxPrimaryError}`,
      );
    }
    if (
      expectedPolicy.maxCostMs !== undefined &&
      (ledger.policy.maxCostMs === undefined || ledger.policy.maxCostMs > expectedPolicy.maxCostMs)
    ) {
      throw new Error('Relaxed maxCostMs in ledger');
    }
  }

  const candidates: CandidateSpec[] = ledger.evaluations.map((e) => ({
    id: e.candidateId,
    revision: e.revision,
    requiredCapabilities: e.requiredCapabilities,
    isLastKnownGood: e.isLastKnownGood,
  }));
  const measurements: CandidateMeasurement[] = ledger.evaluations
    .filter((e) => e.status !== 'rejected-capability')
    .map((e) => ({
      candidateId: e.candidateId,
      revision: e.revision,
      runtimeError: e.status === 'failed-runtime' ? e.reason : undefined,
      nonFiniteCount: e.nonFiniteCount,
      primaryError: e.primaryError,
      namedErrors: e.namedErrors,
      costMs: e.costMs,
      score: e.score,
    }));

  const replayed = selectBestCandidate({
    algorithm: ledger.algorithm,
    contractVersion: ledger.contractVersion,
    seed: ledger.seed,
    profile: ledger.profile,
    policy,
    candidates,
    measurements,
  });

  if (replayed.selectedId !== ledger.selectedId) {
    throw new Error(
      `Replay selectedId mismatch: archived=${String(ledger.selectedId)} replayed=${String(replayed.selectedId)}`,
    );
  }
  if (replayed.rolledBack !== ledger.rolledBack) {
    throw new Error(
      `Replay rolledBack mismatch: archived=${String(ledger.rolledBack)} replayed=${String(replayed.rolledBack)}`,
    );
  }
  for (let i = 0; i < ledger.evaluations.length; i++) {
    const a = ledger.evaluations[i];
    const b = replayed.evaluations[i];
    if (!a || !b || a.status !== b.status) {
      throw new Error(
        `Replay status mismatch for ${a?.candidateId ?? i}: archived=${a?.status} replayed=${b?.status}`,
      );
    }
  }

  return { ok: true, replayed };
}
