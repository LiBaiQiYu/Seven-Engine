# ADR-0114：空间音频总线、多普勒效应、空气吸收/背向遮蔽与自定义程序化 PCM 生成器

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**：[ADR-0010](./0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)、[ADR-0027](./0027-navigation-world-hud-and-web-audio-backend.md)

## 背景

在为 `apps/examples/feather-bird` 接入零外部资源空间声景时，现有 `@ure/audio` 存在以下不足：

1. 缺乏多总线混音（`sfx` / `ambient` / `voice` / `ui`），无法独立控制林风环境底噪、鸟鸣与动作音效的音量平衡。
2. 空间声学仅支持反距离衰减与左右声像，缺少 **距离空气高频吸收**、**听者后半球头影遮蔽**（低通截止频率随角度/距离动态衰减）及 **相对速度多普勒频移**。
3. 无法直接注册自定义单声道/立体声程序化 PCM 生成器或原始 PCM 缓冲，也缺乏自动管理的 `playOneShot`（含首发瞬时空间化、并发上限与 `onended` 生命周期回写）。
4. `WebAudioBackend` 缺少 `BiquadFilterNode` 低通路由与声源自然结束监听（`setVoiceEndedListener`），且未在 `IAudioBackend` 契约上暴露 `unlock()`。

## 决策

1. **契约扩展（`packages/audio/src/contracts.ts`）**：向后兼容地扩展 `AudioBusId`、`AudioClipGenerator`、`AudioOneShotOptions`，在 `AudioVoiceParams` 增加可选 `lowpassHz` / `bus`，在 `IAudioBackend` 增加可选 `unlock` / `setVoiceEndedListener` / `registerProceduralGenerator` / `registerPcmClip`，在 `IAudioSource` / `IAudioSystem` 暴露速度、总线、多普勒、空气吸收、低通截止与 `playOneShot`。
2. **纯零分配声学求解（`packages/audio/src/spatial.ts`）**：抽离 `computeSpatialAcoustic`，默认 `airAbsorption = 0`、`dopplerFactor = 0` 时与既有衰减/声像行为完全一致；开启后叠加后半球头影与距离低通衰减及径向相对速度多普勒频移。
3. **声源生命周期与 `playOneShot`（`packages/audio/src/audio-system.ts`）**：
   - `AudioListener` 新增 `velocity` 与 `speedOfSound`（默认 `343`，可按场景比例尺覆写）。
   - `playOneShot` 在调用 `startVoice` 前即时完成空间计算（消除首帧未衰减爆音），上限 `MAX_ONE_SHOTS = 24` 并自动淘汰最旧一次性声源。
   - 后端自然结束通过 `setVoiceEndedListener` 回写 `source.markEnded()` 并回收一次性声源跟踪。
4. **`WebAudioBackend` 低通与多声道扩展（`packages/audio/src/web-audio-backend.ts`）**：
   - 每声部可选插入 `BiquadFilterNode`（`lowpass`，`Q = 0.707`），平滑跟随 `lowpassHz` 调制。
   - 支持单声道与双声道立体声 `registerProceduralGenerator` 与 `registerPcmClip`，并保持零 DOM 依赖与可注入 `createContext` 测试能力。

## 影响与验证

- `packages/audio` 依赖保持 `[@ure/math, @ure/core]`，所有源文件 `<= 450` 行。
- `packages/audio/tests/audio.test.ts` 与 `packages/audio/tests/web-audio-backend.test.ts` 覆盖总线音量、头影/空气吸收低通、多普勒频移、立体声生成器、`playOneShot` 即时空间化/自然回收/并发上限，并兼容既有 `phase9-nav-audio-tactical.test.ts`。
- 首个消费方为 `apps/examples/feather-bird`（零外部音频素材程序化蜂鸟 + 云雾森林立体声空间声景）。
