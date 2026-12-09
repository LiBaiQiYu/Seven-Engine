# `@ure/audio`

Universal Realtime Engine 通用空间音频模块（URE-TD-001 §16，ADR-0010）。

## 职责与边界

- **核心能力**：`AudioListener`、`AudioSource`（Play / Pause / Stop / Volume / Loop / Pitch / 3D 距离衰减与立体声 Panning）、可插拔 `IAudioBackend` 契约（内置无头 `MockAudioBackend`）、`AudioSystem` 与 `AudioModule`（`AUDIO_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math` 与 `@ure/core`，零 Renderer / Scene / DOM 耦合。
