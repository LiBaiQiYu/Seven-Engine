# ADR-0122: AgX / Khronos PBR Neutral Tone Mapping, White-Balance RGB, Lift/Gamma/Gain Grading & Physical DOF

- **Status**: Accepted
- **Date**: 2026-12-23
- **Related**: `GAP-R06`, `ADR-0021`, `G009`

## Context

`PostProcessConfig` previously supported only `'none' | 'reinhard' | 'aces'` tone mapping, scalar `temperature`/`tint` white balance, scalar `contrast`/`saturation`, and purely artistic DOF (`dofFocusDistance`/`dofFocusRange`). Modern PBR inspection and photographic rendering (including `feather-bird` parity with reference color pipelines) require:

1. **Khronos PBR Neutral** (`'neutral'`) for faithful dielectric/albedo inspection with smooth highlight compression and hue preservation.
2. **AgX** (`'agx'`) for wide-gamut filmic highlight desaturation without ACES hue skew.
3. **Linear RGB white balance** (`whiteBalance`) and **Lift / Gamma / Gain** (`lift`, `gradeGamma`, `gain`) color grading.
4. **Physical thin-lens DOF controls** (`dofAperture` f-stop and `dofFocalLengthMm`).

## Decision

1. **Shared contract in `@ure/renderer-core/src/post-grade.ts`**:
   - Extended `ToneMappingMode` to `'none' | 'reinhard' | 'aces' | 'agx' | 'neutral'` with shared shader integer mapping `toneMappingModeToInt`.
   - Added CPU reference evaluators `evalToneMapNeutral` and `evalToneMapAgx` for black-box contract testing.
   - Added `resolvePhysicalDofParams(config)`: when `dofAperture` or `dofFocalLengthMm` is set, derives a thin-lens `focusRange` from the hyperfocal distance (full-frame CoC = `0.03 mm`), falling back to `dofFocusRange` otherwise.
2. **Backward-compatible `PostProcessConfig` defaults**:
   - `whiteBalance?: [r, g, b]` defaults to `[1, 1, 1]`
   - `lift?: [r, g, b]` defaults to `[0, 0, 0]`
   - `gradeGamma?: [r, g, b]` defaults to `[1, 1, 1]`
   - `gain?: [r, g, b]` defaults to `[1, 1, 1]`
   - `dofAperture?: number` and `dofFocalLengthMm?: number` are optional.
   - Existing `toneMapReinhard` and `toneMapAces` shader bodies are left untouched to preserve G009 contract extraction.
3. **Dual-backend parity**:
   - **WebGL2**: added `toneMapAgx` and `toneMapNeutral` to `shader-chunks.ts`, extended `POSTPROCESS_FRAGMENT_SHADER` and `uploadPostProcessUniforms` with `u_whiteBalance`, `u_lift`, `u_gradeGamma`, `u_gain`, and routed `gl-taa-pipeline.ts` + `gl-billboards.ts` through `resolvePhysicalDofParams`.
   - **WebGPU**: added `toneMapAgx` and `toneMapNeutral` to `wgsl-common.ts`, extended `WGSL_POST` `Settings` (`112` floats via `packPostGradeUniforms`), and routed `post-pass.ts` + `billboard-uniforms.ts` through `resolvePhysicalDofParams`.
   - All forward/overlay passes (`gl-decals`, `decal-pass`, `sky-pass`, `mesh-uniforms`, `water-uniforms`, `billboard-uniforms`) now share `toneMappingModeToInt`.

## Verification

- `packages/renderer-core/tests/post-grade.contract.test.ts`
- `pnpm check:graphics` (G009 extraction intact)
- Dual-backend build, typecheck, and renderer contract tests.
