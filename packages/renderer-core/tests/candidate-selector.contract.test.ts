import { describe, expect, it } from 'vitest';
import {
  type CapabilityProfile,
  type CandidateBudgetPolicy,
  type CandidateSpec,
  replaySelectionLedger,
  selectBestCandidate,
} from '../src/candidate-selector';

const WEBGPU_PROFILE: CapabilityProfile = {
  backend: 'webgpu',
  device: 'nvidia lovelace',
  features: ['webgpu', 'compute-shader', 'timestamp-query'],
};

const WEBGL2_PROFILE: CapabilityProfile = {
  backend: 'webgl2',
  device: 'ANGLE NVIDIA RTX 4080',
  features: ['webgl2'],
};

const POLICY: CandidateBudgetPolicy = {
  maxPrimaryError: 0.02,
  maxNamedErrors: { whiteFurnaceError: 0.01 },
  maxCostMs: 2000,
};

const CANDIDATES: readonly CandidateSpec[] = [
  {
    id: 'cpu-ibl-baker-v1',
    revision: 'p7-lkg',
    requiredCapabilities: [],
    isLastKnownGood: true,
  },
  {
    id: 'webgpu-compute-ibl-v1',
    revision: 'p8-compute',
    requiredCapabilities: ['webgpu', 'compute-shader'],
  },
  {
    id: 'webgpu-compute-ibl-fast-bad-v1',
    revision: 'p8-bad',
    requiredCapabilities: ['webgpu', 'compute-shader'],
  },
  {
    id: 'webgpu-subgroup-ibl-v1',
    revision: 'p8-subgroups',
    requiredCapabilities: ['webgpu', 'compute-shader', 'subgroups'],
  },
];

describe('candidate-selector contract (P8 / ADR-0093)', () => {
  it('selects fastest passing candidate, rejects fast-but-wrong and missing-capability candidates, and replays deterministically', () => {
    const ledger = selectBestCandidate({
      algorithm: 'hdr-ibl-ggx-prefilter',
      contractVersion: 'P8-v1',
      seed: 20261217,
      profile: WEBGPU_PROFILE,
      policy: POLICY,
      candidates: CANDIDATES,
      measurements: [
        {
          candidateId: 'cpu-ibl-baker-v1',
          revision: 'p7-lkg',
          nonFiniteCount: 0,
          primaryError: 0,
          namedErrors: { whiteFurnaceError: 0 },
          costMs: 180,
        },
        {
          candidateId: 'webgpu-compute-ibl-v1',
          revision: 'p8-compute',
          nonFiniteCount: 0,
          primaryError: 0.002,
          namedErrors: { whiteFurnaceError: 0.001 },
          costMs: 1.4,
        },
        {
          candidateId: 'webgpu-compute-ibl-fast-bad-v1',
          revision: 'p8-bad',
          nonFiniteCount: 0,
          primaryError: 0.19,
          namedErrors: { whiteFurnaceError: 0.08 },
          costMs: 0.2,
        },
      ],
    });

    expect(ledger.selectedId).toBe('webgpu-compute-ibl-v1');
    expect(ledger.rolledBack).toBe(false);
    expect(
      ledger.evaluations.find((e) => e.candidateId === 'webgpu-compute-ibl-fast-bad-v1')?.status,
    ).toBe('failed-correctness');
    expect(ledger.evaluations.find((e) => e.candidateId === 'webgpu-subgroup-ibl-v1')?.status).toBe(
      'rejected-capability',
    );

    const replay = replaySelectionLedger(ledger, POLICY);
    expect(replay.ok).toBe(true);
    expect(replay.replayed.selectedId).toBe('webgpu-compute-ibl-v1');
  });

  it('rejects WebGPU compute candidates on WebGL2 and cleanly selects LKG without crashing', () => {
    const ledger = selectBestCandidate({
      algorithm: 'hdr-ibl-ggx-prefilter',
      contractVersion: 'P8-v1',
      seed: 20261217,
      profile: WEBGL2_PROFILE,
      policy: POLICY,
      candidates: CANDIDATES,
      measurements: [
        {
          candidateId: 'cpu-ibl-baker-v1',
          revision: 'p7-lkg',
          nonFiniteCount: 0,
          primaryError: 0,
          namedErrors: { whiteFurnaceError: 0 },
          costMs: 180,
        },
      ],
    });

    expect(ledger.selectedId).toBe('cpu-ibl-baker-v1');
    expect(ledger.rolledBack).toBe(false);
    expect(ledger.evaluations.filter((e) => e.status === 'rejected-capability')).toHaveLength(3);
    expect(replaySelectionLedger(ledger, POLICY).ok).toBe(true);
  });

  it('automatically rolls back to lastKnownGood when new candidates fail correctness or runtime', () => {
    const ledger = selectBestCandidate({
      algorithm: 'hdr-ibl-ggx-prefilter',
      contractVersion: 'P8-v1',
      seed: 20261217,
      profile: WEBGPU_PROFILE,
      policy: POLICY,
      candidates: CANDIDATES.slice(0, 3),
      measurements: [
        {
          candidateId: 'cpu-ibl-baker-v1',
          revision: 'p7-lkg',
          nonFiniteCount: 0,
          primaryError: 0,
          namedErrors: { whiteFurnaceError: 0 },
          costMs: 180,
        },
        {
          candidateId: 'webgpu-compute-ibl-v1',
          revision: 'p8-compute',
          runtimeError: 'GPUValidationError: workgroup storage exceeded',
          nonFiniteCount: 0,
          primaryError: Number.POSITIVE_INFINITY,
          namedErrors: { whiteFurnaceError: Number.POSITIVE_INFINITY },
          costMs: Number.POSITIVE_INFINITY,
        },
        {
          candidateId: 'webgpu-compute-ibl-fast-bad-v1',
          revision: 'p8-bad',
          nonFiniteCount: 12,
          primaryError: 0.001,
          namedErrors: { whiteFurnaceError: 0.001 },
          costMs: 0.2,
        },
      ],
    });

    expect(ledger.selectedId).toBe('cpu-ibl-baker-v1');
    expect(ledger.rolledBack).toBe(true);
    expect(ledger.rolledBackFrom).toEqual([
      'webgpu-compute-ibl-v1',
      'webgpu-compute-ibl-fast-bad-v1',
    ]);
    expect(replaySelectionLedger(ledger, POLICY).ok).toBe(true);
  });

  it('rejects tampered ledgers and relaxed policies during offline replay', () => {
    const ledger = selectBestCandidate({
      algorithm: 'hdr-ibl-ggx-prefilter',
      contractVersion: 'P8-v1',
      seed: 20261217,
      profile: WEBGPU_PROFILE,
      policy: POLICY,
      candidates: CANDIDATES.slice(0, 2),
      measurements: [
        {
          candidateId: 'cpu-ibl-baker-v1',
          revision: 'p7-lkg',
          nonFiniteCount: 0,
          primaryError: 0,
          namedErrors: { whiteFurnaceError: 0 },
          costMs: 180,
        },
        {
          candidateId: 'webgpu-compute-ibl-v1',
          revision: 'p8-compute',
          nonFiniteCount: 0,
          primaryError: 0.05,
          namedErrors: { whiteFurnaceError: 0.001 },
          costMs: 1.4,
        },
      ],
    });

    expect(ledger.selectedId).toBe('cpu-ibl-baker-v1');
    expect(ledger.rolledBack).toBe(true);

    const tampered = { ...ledger, selectedId: 'webgpu-compute-ibl-v1' };
    expect(() => replaySelectionLedger(tampered, POLICY)).toThrow(/selectedId mismatch/);

    const relaxed = { ...ledger, policy: { ...POLICY, maxPrimaryError: 0.5 } };
    expect(() => replaySelectionLedger(relaxed, POLICY)).toThrow(/Relaxed maxPrimaryError/);
  });
});
