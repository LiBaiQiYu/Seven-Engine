# Contributing to Seven-Engine (URE)

Thank you for your interest in contributing to **Seven-Engine (Universal Realtime Engine)**!

## 1. Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10.0.0`
- A modern browser with WebGL2 (or WebGPU for dual-backend visual checks)

## 2. 5-Minute Local Setup

```bash
git clone https://github.com/LiBaiQiYu/Seven-Engine.git
cd Seven-Engine
pnpm install --frozen-lockfile
pnpm verify
```

Start the flagship showcase or playground:

```bash
pnpm playground        # Comprehensive engine playground
pnpm seven-world:dev   # Seven World V1 (MOBA flagship app)
```

## 3. Repository Rules & Architecture Invariants

Read [`AGENTS.md`](./AGENTS.md) and [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md) before submitting a PR:

- **Math & Determinism**: Right-handed Y-Up, column-major `Float32Array`, zero global singletons, deterministic headless logic (`Clock`, `SeededRandom`, `ManualFrameDriver`).
- **TypeScript Strict Mode**: No `any`, no unjustified casts, no `@ts-ignore`, no skipped failing tests.
- **Strict Dependency DAG**: No circular deps and no cross-package deep imports (import from `@ure/*` package root only).
- **Upstream Customs Discipline ([ADR-0140](./docs/adr/0140-governance-convergence-and-tier0.md))**: Game/example-specific structs must **never** be placed directly in `@ure/renderer-core` or other core packages. Generalize into reusable primitives with contract tests and an ADR first.
- **App Tiers**: Every workspace app is registered in [`docs/development/app-tiers.json`](./docs/development/app-tiers.json) (`flagship` / `showcase` / `lab` / `archived` / `portal`).

## 4. ADR Lifecycle & Task Queue

- Changes to core module boundaries, public APIs, storage layouts, or backend semantics require a new `docs/adr/NNNN-slug.md` with one canonical header line in the top 10 lines:
  ```markdown
  - **Status:** Proposed | Accepted | Deprecated | Superseded by ADR-XXXX
  ```
- Regenerate the index after adding or updating an ADR:
  ```bash
  node tools/check-adrs.mjs --write-index
  ```
- Track cross-turn engineering tasks in [`docs/development/engine-tasks.json`](./docs/development/engine-tasks.json). Hardware verification across GPU vendors and mobile devices is tracked separately in [`docs/development/device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md).

## 5. Required Verification Before PR

```bash
pnpm verify        # Architecture, graphics contracts, typecheck, lint, format, tests
pnpm check:plan    # Task queue, ADR headers/index, app tiers, governance checks
pnpm check:compat  # Architecture negative tests & 0.1 consumer compatibility
```

For rendering or performance changes, include browser/backend details (WebGPU vs WebGL2, GPU model, browser version) in your PR description.

## 6. License

By contributing to Seven-Engine, you agree that your contributions will be licensed under the [Apache License, Version 2.0](./LICENSE).
