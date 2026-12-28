# Changelog

All notable changes to **Seven-Engine (URE)** and **`@ure/graphics`** are documented here.

> **Alpha Pre-release Notice**: `0.1.0-alpha.1` is an early alpha release. Public APIs, exports, and shader extension hooks may undergo breaking changes before `0.2.0` / `1.0.0`. Hardware support outside verified baselines is explicitly unverified — see [`docs/development/device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md).

## [0.1.0-alpha.1] - 2026-12-28

### Added

- Self-contained single-package npm distribution for **`@seven-engine/graphics@0.1.0-alpha.1`** (monorepo internal packages remain `@ure/*` `private: true`, [ADR-0141](./docs/adr/0141-graphics-alpha-single-package-distribution.md)):
  - Zero runtime dependencies and zero `workspace:*` references in the packed manifest.
  - 6 native Node/browser ESM subpath exports (`.`, `./webgl2`, `./webgpu`, `./ibl`, `./textures`, `./advanced`) with shared runtime chunks so class identities (`Vector3`, `Material`) remain consistent across subpaths while keeping WebGL2 and WebGPU bundles isolated.
  - 5 zero-build single-file CDN bundles under `./cdn/*` (`seven-graphics.min.js`, `seven-graphics-webgl2.min.js`, `seven-graphics-webgpu.min.js`, `seven-graphics-ibl.min.js`, `seven-graphics-textures.min.js`).
  - Self-contained `.d.ts` declaration closure verified with `tsc --strict --skipLibCheck false` under both `NodeNext` and `Bundler` module resolution.
- Clean-room consumer verification (`pnpm check:graphics-pack`) wired into CI.
- Governance baseline ([ADR-0140](./docs/adr/0140-governance-convergence-and-tier0.md)): canonical ADR status headers (`docs/adr/INDEX.md`), decoupled device coverage matrix, 17-target app tier CI matrix, slim `AGENTS.md`, verbatim Apache-2.0 `LICENSE` + `NOTICE`, `CONTRIBUTING.md`, Issue templates, and 5-minute quickstart.

### Fixed

- Attenuated `sampleWeatheredWood` seam height discontinuity (`uBorder`: `33.75 → 3.22`) and aligned WebGL2 terrain POM LOD fade contract assertion with WebGPU.

### Support Matrix Snapshot

See full ledger in [`docs/development/device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md):

- **Verified**: Windows / NVIDIA (`RTX 4080`, `RTX 5060`) on WebGL2 & WebGPU; partial Windows / Intel iGPU coverage on P0–P3 contracts.
- **Unverified (Hardware Pending)**: AMD GPU (browser-selected), macOS / Apple Silicon (Metal), Android (mid/high-tier, ASTC/ETC2), iOS Safari.
