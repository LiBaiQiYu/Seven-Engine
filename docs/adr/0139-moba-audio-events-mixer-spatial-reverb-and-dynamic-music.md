# ADR-0139：MOBA 级游戏音频事件、7 总线混音、优先级声部池、空间混响与动态音乐

- **Status:** Accepted
- **Date:** 2026-12-27
- **关联**：[ADR-0010](./0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)、[ADR-0027](./0027-navigation-world-hud-and-web-audio-backend.md)、[ADR-0114](./0114-spatial-audio-buses-doppler-and-procedural-generators.md)

## 背景

在为 Seven World 构建商业 MOBA 级音频体验前，对现有 `@ure/audio` 与 `apps/seven-world/src/app/sound-fx.ts` 进行了全面审计，发现以下结构性不足：

1. `@ure/audio` 仅包含 4 条标量总线（`sfx`/`ambient`/`voice`/`ui`），缺少独立 `music`/`combat` 总线、真实 Web Audio 分组节点、主总线动态压缩与战斗期自动闪避（Ducking）。
2. 缺乏 `AudioEvent` 注册与随机变体调度层、优先级（P0–P4）抢占/合并/距离裁剪策略、声部 DSP 节点池化以及集中式资源缓存（URL 回退加载、引用计数与 LRU 回收）。
3. 空间声学缺少针对俯视/斜俯视 MOBA 的垂向距离加权、柔和水平声像、平滑衰减曲线（`moba-hybrid` / `smoothstep`）、声源方向锥、基于地形/建筑的低成本遮挡近似（含战斗可辨识度下限保护）与共享 `ConvolverNode` 混响区域。
4. 缺少面向音乐状态切换与多轨分层的 `DynamicMusicEngine` 及运行时调试快照接口。
5. `apps/seven-world` 绕过 `@ure/audio` 直接维护独立 `AudioContext`，且使用未考虑 `-45°` 摄像机旋转的世界 `+X` 声像计算，导致左右定位存在 45° 偏差。

## 决策

1. **严格向后兼容的契约升级（`packages/audio/src/contracts.ts`）**：
   - 将 `AudioBusId` 扩展为 7 总线（`master`/`music`/`sfx`/`combat`/`ui`/`ambient`/`voice`）。
   - 新增 `AudioPriority`（0–4）、`AudioSpatialMode`（`stereo`/`equalpower`/`hrtf`）、`AudioDistanceCurve`、`AudioReverbPreset`、`AudioEventDef`、`AudioReverbZone`、`AudioOcclusionQuery`、`MusicTrackConfig`、`AudioDebugSnapshot`。
   - `IAudioBackend` / `IAudioSystem` / `IAudioSource` 新增方法全部为可选或向后兼容扩展，不破坏既有调用方与测试。
2. **职责拆分（所有 `packages/audio/src/*.ts` ≤ 350 行，依赖保持 `[@ure/math, @ure/core]`）**：
   - `spatial.ts`：保留默认 `inverse` 与原始点积行为；新增 `STANDARD_ATTENUATION_PROFILES`、`moba-hybrid`/`smoothstep` 衰减曲线、垂向距离权重、`panSoftness`、方向锥、遮挡（含战斗可辨识度保护）、`computeMobaListenerPose` 与 `evaluateReverbZones`。
   - `mixer.ts`：7 总线音量/静音与战斗能量闪避（fast attack / slow release）。
   - `event-registry.ts`：语义事件注册、确定性不连续重复变体选择与音量/音高抖动。
   - `voice-manager.ts`：全局上限、单事件/分组上限、重复事件时间+空间合并、远距裁剪与严格优先级抢占（P0 永不被低优先级淘汰）。
   - `resource-manager.ts`：Clip 状态机、有序格式回退 URL 预加载、并发去重、引用计数与 LRU 淘汰。
   - `music-engine.ts`：相位锁定多轨分层 + 单轨交叉淡化回退、小节/半小节量化切换、防抖滞回与胜负 Stinger 无重叠淡出。
   - `web-audio-dsp.ts` / `web-audio-backend.ts`：在首位创建 `masterGain` 后串联 `DynamicsCompressorNode`、独立子总线节点、共享算法脉冲响应 `ConvolverNode` 与最大 40 条声部链对象池，支持 `HRTF`/`equalpower`/`stereo` 自适应空间化与 `suspend`/`resumeContext`。
   - `audio-source.ts` / `audio-debug.ts` / `audio-system.ts`：解耦声源实体与调试快照构建，默认 `maxOneShots` 维持 `24` 以兼容既有契约测试。

## 影响与验证

- `packages/audio` 维持零 DOM/WebGL 类型与零第三方依赖，满足 `pnpm check:arch`。
- 既有 `packages/audio/tests/audio.test.ts`、`web-audio-backend.test.ts` 与集成测试全部无回归，并新增覆盖新架构的 `audio-architecture.test.ts` 及 `seven-world-audio.test.ts`。
- 首个全面接入方为 `apps/seven-world`（单一 `AudioContext`、`-45°`/`0°` 屏幕对齐空间听者、战斗/环境四层声景与原创管弦主题动态音乐）。
