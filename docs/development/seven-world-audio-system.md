# Seven Engine — 专业 MOBA 游戏音频系统设计与交付报告

- **分支**：`dev-7w`
- **关联架构决策**：[ADR-0010](../adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)、[ADR-0027](../adr/0027-navigation-world-hud-and-web-audio-backend.md)、[ADR-0114](../adr/0114-spatial-audio-buses-doppler-and-procedural-generators.md)、[ADR-0139](../adr/0139-moba-audio-events-mixer-spatial-reverb-and-dynamic-music.md)

---

## 1. 第一阶段：现有音频系统审计报告

### 1.1 `@ure/audio` 引擎底座现状

审计范围：`packages/audio/src/`（改造前 6 个源文件）：`contracts.ts`（121 行）、`spatial.ts`（105 行）、`audio-system.ts`（435 行）、`web-audio-backend.ts`（438 行）、`mock-audio-backend.ts`（80 行）、`procedural-synth.ts`（124 行）。

- **已有优势**：
  - 具备平台解耦的 `IAudioBackend` 契约、无头测试用的 `MockAudioBackend` 与可注入 `WebAudioContextLike`。
  - 支持用户手势懒创建/解锁 `AudioContext`、单/双声道程序化生成器、`registerPcmClip`、`decodeAudioData`、`BiquadFilterNode` 低通吸收与 `StereoPannerNode` 左右声像。
  - `playOneShot` 支持首帧即时空间化与自然结束回调回收。
- **结构性缺口**：
  - 仅 4 条标量总线（`sfx`/`ambient`/`voice`/`ui`），缺失独立 `music`/`combat` 总线、真实 Web Audio 分组节点、主总线动态压缩与战斗期自动闪避（Ducking）。
  - 无 `AudioEvent` 注册与随机变体调度层。
  - 无优先级（P0–P4）抢占、同事件/分组上限、重复事件时间+空间合并与远距裁剪（仅 FIFO `MAX_ONE_SHOTS = 24`）。
  - 无 DSP 声部处理链对象池（每次播音均新建 `Filter -> Gain -> Panner`）。
  - 无集中式 `AudioResourceManager`（URL 回退加载、并发去重、引用计数、LRU 回收）。
  - 无 HRTF `PannerNode` / 空间化模式切换、无垂向距离加权 / MOBA 衰减曲线 / 声源方向锥 / 遮挡近似 / 共享 `ConvolverNode` 混响区域。
  - 无 `DynamicMusicEngine`、无 `AudioDebugSnapshot`、无页面切后台 `suspend`/`resumeContext`。
  - `audio-system.ts`（435 行）与 `web-audio-backend.ts`（438 行）已逼近仓库 `450` 行硬限制。

### 1.2 Seven World 应用层现状（改造前）

- `apps/seven-world/package.json` 与 `apps/seven-world/vite.config.ts` **未接入 `@ure/audio`**。
- `apps/seven-world/src/app/sound-fx.ts` 绕过引擎独立创建 `window.AudioContext`，每音效裸建 `OscillatorNode`/`BufferSourceNode`/`BiquadFilterNode`/`StereoPannerNode` 直连 `ctx.destination`。
- **关键空间 Bug**：`computeSpatial(worldX, worldZ, camX, camZ)` 使用未旋转的世界 `+X` 计算 `pan = (worldX - camX) / 36`，完全忽略默认 `-45°`（`lol-45`）斜角摄像机旋转，导致屏幕左右听觉定位系统性偏移 45°。
- 每 Tick 使用布尔开关 `hitPlayed` / `slashPlayed`，小兵受击可能吞掉玩家自身攻击。
- 缺失：脚步声（5 地面材质与轻重体量）、武器区分普攻、6 英雄 11 系技能多阶段生命周期、防御塔锁敌警告/开火/受击/摧毁、4 层环境声景、原创管弦主题动态音乐、玩家混音面板及开发者音频调试器。

---

## 2. 改造后架构（Phase 2–6）

### 2.1 `@ure/audio` 模块职责拆分（严格单向 DAG，零 DOM/WebGL 类型，零第三方依赖）

| 模块                                                                                      | 职责                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contracts.ts`                                                                            | 7 总线 `AudioBusId`、优先级 P0–P4、`AudioSpatialMode`、`AudioDistanceCurve`、`AudioReverbPreset`、`AudioEventDef`、`AudioReverbZone`、`AudioOcclusionQuery`、`MusicTrackConfig`、`AudioDebugSnapshot`                                                  |
| `spatial.ts` / `spatial-profiles.ts`                                                      | 保留默认 `inverse` 兼容；新增 `moba-hybrid`/`smoothstep`/`linear` 曲线、垂向距离权重、`panSoftness`、方向锥、遮挡（战斗可辨识度下限 `0.70×` 增益 / `1600 Hz` 低通）、`computeMobaListenerPose`、`evaluateReverbZones`、`STANDARD_ATTENUATION_PROFILES` |
| `mixer.ts`                                                                                | 7 总线独立音量/静音与战斗能量闪避（快起 `0.08 s`、慢放 `1.4 s`）                                                                                                                                                                                       |
| `event-registry.ts`                                                                       | 语义事件注册、确定性不连续重复变体挑选与音量/音高随机抖动                                                                                                                                                                                              |
| `voice-manager.ts`                                                                        | 全局/事件/分组并发上限、重复事件时间+空间合并、远距裁剪与严格优先级抢占（**P0 永不被低优先级淘汰**）                                                                                                                                                   |
| `resource-manager.ts`                                                                     | 资源状态机、多格式回退 URL 预加载（`.ogg` → `.mp3` → `.wav`）、并发去重、引用计数与 LRU 淘汰                                                                                                                                                           |
| `music-engine.ts`                                                                         | 相位锁定多轨分层 + 单轨交叉淡化回退、小节/半小节量化切换、防抖滞回与胜负 Stinger 无重叠淡出                                                                                                                                                            |
| `web-audio-types.ts` / `web-audio-clips.ts` / `web-audio-dsp.ts` / `web-audio-backend.ts` | 首位创建 `masterGain` → `DynamicsCompressorNode` → `destination`、6 条独立子总线、共享算法脉冲响应 `ConvolverNode`、上限 40 条 DSP 声部链对象池、`HRTF`/`equalpower`/`stereo` 自适应空间化与 `suspend`/`resumeContext`                                 |
| `audio-source.ts` / `audio-trigger.ts` / `audio-debug.ts` / `audio-system.ts`             | 声源实体、统一事件与一次性播放准入管道、调试快照构建与系统编排                                                                                                                                                                                         |

### 2.2 Seven World 音频子系统（`apps/seven-world/src/audio/`）

- `acoustic-world.ts`：由 `ARENA_V1_BLUEPRINT` 编译 5 个混响区域（石桥 `stone-bridge`、南北河道 `waterside`、蓝红高地基地 `chamber`、默认峡谷 `canyon`）、低成本 4 点地形高差 + 存活建筑遮挡近似、以及 5 种地表材质识别（`stone`/`dirt`/`grass`/`wood`/`water`）。
- `spatial-listener.ts`：严格以 `TopDownCameraController` 的镜头位置（`target.x/z`）与旋转角（`-45°` / `0°`）为空间音频监听基准，不再向英雄或单位位置混合；自由拉镜、平移与缩放时声像始终与屏幕方向对齐。
- `sfx-dsp.ts` / `sfx-synth-combat.ts` / `sfx-synth-abilities.ts` / `sfx-synth-env.ts`：确定性多层程序化 PCM 合成库（脚步 5 材质 × 轻重 × 3 变体、近/远程武器区分、6 种命中/未命中、11 系元素/机制技能及持续环绕 Loop、防御塔锁敌/开火/受击/摧毁、UI 反馈、4 层环境循环与偶发自然细节）。
- `sfx-events.ts`：完整声明式 `AudioEventDef[]` 语义事件目录。
- `combat-audio-bridge.ts`：只读消费 `SimWorldSnapshot`（**`SimWorld` 零入侵修改**），映射全部 `CombatEvent`、弹道生成、延迟 AOE 预告、持续区域 Loop 生命周期、防御塔锁敌警告、步频同步脚步与海克斯传送门四段音效。
- `ambient-director.ts`：4 层环境声景调度器——① 全局峡谷风声（随昼夜平滑起伏）② 蓝/河/红三域氛围交叉淡化 ③ 池化局部 3D 声源（2 瀑布、2 浅滩、最近 4 盏火盆池覆盖 28+ 火盆、神龛与符印）④ 偶发自然细节（鸟鸣、虫鸣、水滴、熔岩气泡、阵风，激战自动降频）。
- `audio-director.ts`：统一门面，严格只维护 **1 个 `AudioSystem` / 1 个 `AudioContext`**。`apps/seven-world/src/app/sound-fx.ts` 保留为空兼容壳以防外部引用失效。

---

## 3. 原创 MOBA 主题背景音乐规格 —《Rift of Tides》（裂潮之境）

### 3.1 创作规格

- **调性**：D 多利亚 / D 自然小调（`D Dorian / D Minor`）
- **速度 / 拍号**：`90 BPM`，`4/4`
- **时长 / 结构**：`48` 小节 = **`128.000 s`**（2 分 08 秒，无接缝循环）
- **段落与实测母带能量曲线（44.1 kHz / 16-bit 立体声 WAV）**：
  - **A. Intro（Bars 0–7，0.0–21.3 s）**：D 持续低音弦乐、空灵合唱、竖琴琶音、管钟、独奏长笛动机 — **RMS `-21.67 dBFS`**
  - **B. Main Theme（Bars 8–23，21.3–64.0 s）**：圆号与大提琴陈述原创主题（B1）→ 小提琴八度齐奏与定音鼓推进（B2） — **RMS `-18.40 dBFS`**
  - **C. Development（Bars 24–35，64.0–96.0 s）**：`Gm9–Dm–Ebmaj7–A7–Bbmaj7–C–Dm` 和声紧张推进、断奏低音弦乐、长号与战鼓、合唱 — **RMS `-16.99 dBFS`**
  - **D. Ambient Break（Bars 36–43，96.0–117.3 s）**：回落留白给战斗音效呼吸（竖琴、耳语合唱、长笛回声） — **RMS `-23.49 dBFS`**
  - **E. Loop Transition（Bars 44–47，117.3–128.0 s）**：`Gm9–Asus4–A7–Dsus2` 平滑衔接回 Bar 0 — **RMS `-20.95 dBFS`**

### 3.2 已生成真实音频母带资产

由 `tools/render-seven-world-music.mjs` 通过 `apps/seven-world/src/audio/music-synth.ts`（含 8 抽头环形无接缝音乐厅混响、32 Hz 高通、柔和峰值限幅器）渲染输出至 `apps/seven-world/public/audio/`：

| 文件                           |      时长 |        体积 |         峰值 |           RMS | 削波样本 |              循环首尾差 |
| ------------------------------ | --------: | ----------: | -----------: | ------------: | -------: | ----------------------: |
| `seven-world-theme-master.wav` | `128.0 s` | `21.53 MiB` | `-3.27 dBFS` | `-19.08 dBFS` |      `0` | `L=0.02938 / R=0.02454` |
| `seven-world-victory.wav`      |   `6.8 s` |   `1171 KB` | `-3.42 dBFS` | `-14.80 dBFS` |      `0` |            单次 Stinger |
| `seven-world-defeat.wav`       |   `6.8 s` |   `1171 KB` | `-4.24 dBFS` | `-16.08 dBFS` |      `0` |            单次 Stinger |

> 说明：当前本机环境未安装 `ffmpeg`，因此直接交付 44.1 kHz / 16-bit 立体声无损 WAV 母带（`< 25 MiB`，符合 Cloudflare Pages 单文件限制）。运行时动态音乐由 `music-worker.ts` 在独立 **Web Worker** 中异步合成 4 条相位锁定音轨（`normal` / `tension` / `combat` / `intense`）及胜负 Stinger，主线程零卡顿。后续安装 `ffmpeg` 后可直接转码生成游戏运行用 `.ogg` / `.mp3`：
>
> ```bash
> ffmpeg -i apps/seven-world/public/audio/seven-world-theme-master.wav -c:a libvorbis -q:a 5 apps/seven-world/public/audio/seven-world-theme-master.ogg
> ffmpeg -i apps/seven-world/public/audio/seven-world-theme-master.wav -c:a libmp3lame -b:a 160k apps/seven-world/public/audio/seven-world-theme-master.mp3
> ```

---

## 4. UI 混音控制与开发者音频调试器

- **正式游戏 UI（最小侵入）**：保留右下角 `♪` 静音按钮（左键静音/恢复）；**右键 `♪`** 弹出精简混音面板（主音量 / 音乐 / 战斗 / 音效 / 环境 5 路滑块 + `HRTF / Stereo` 空间化切换）。
- **开发者音频调试器（默认隐藏）**：`apps/seven-world/src/ui/audio-debug-panel.ts`，仅通过 `?audioDebug=1` 或快捷键 **`F8`** 呼出；实时展示活跃声部/上限/峰值、裁剪/合并/抢占计数、听者坐标与方向、混响区与湿声比、动态音乐状态/小节:拍号、各总线有效增益与战斗闪避比例、资源加载统计、以及相对听者朝向的 **2D 空间声源雷达图**。

---

## 5. 验证结果

- `packages/audio` 单元测试：`3 files / 13 tests` 全通过（含 `audio.test.ts`、`web-audio-backend.test.ts`、`audio-architecture.test.ts`）。
- 集成与压测：`7 files / 36 tests` 全通过（`phase9-nav-audio-tactical`、`m6-assets-debug-audio`、`feather-bird`、`seven-world-m0`、`seven-world-m1-combat`、`seven-world-m2-match`、`seven-world-audio`）。
  - `seven-world-audio.test.ts` 验证了 `-45°` / `0°` 声像准确对齐、4 混响区域切换、5 种地面脚步材质、28+ 火盆池化至 4 声源、以及 300 Tick 3v3 重度团战并发压测（全程声部 ≤ 36、P0 不丢失、含完整模拟与 AI 总计 `~1.19 ms/tick`）。
- 离线母带渲染：`node/tsx tools/render-seven-world-music.mjs` 耗时 `9.97 s`，0 削波。
- 架构/类型/构建检查结果见本次交付总结。

---

## 6. 2026-12-28 空间音频左右/方向修正

- **根因**：`WebAudioBackend` 只把监听坐标保存在 JS 字段中，从未同步到原生 `AudioContext.listener`；HRTF `PannerNode` 位置却设为 `listenerPos + 单位方向`。浏览器实际按默认原点 `(0,0,0)` 与默认朝向 `(0,0,-1)` 计算 HRTF 方向，导致声源方位随镜头坐标整体偏转/错位（听感左右与前后异常）。
- **修正**：
  1. `web-audio-spatial.ts` 新增 `applyWebAudioListenerPose`，每帧把监听位置、`forward`、`up` 同步到 `ctx.listener`（支持 AudioParam 与 `setPosition`/`setOrientation` 回退）；上下文延迟创建时立即应用已缓存的镜头位姿。
  2. HRTF/equalpower 声部启动时立即将 `PannerNode` 放到 `listenerPos + 单位方向`（取消默认值 0 到目标值的 20ms 缓动瞬态），后续帧再平滑更新；与原生 listener 位置保持同基准，方向相对量恒为单位向量。
  3. 非空间声源（UI、音乐、全局环境垫底）不再进入 HRTF panner，改为居中立体声直通，避免被 HRTF 前方滤波染色。
  4. 切换 `HRTF / Stereo` 时原地重路由活跃声部（`reconfigureChainMode`），无需等待循环声源重新触发。
  5. 新增 `web-audio-backend.test.ts` 回归测试，覆盖原生 listener 位姿同步、HRTF panner 相对方向、非空间直通与模式热切换；`packages/audio` 单元测试 `3 files / 14 tests` 通过。
- **实机验证**：WebGL2 镜头位于 `(41, 0.4, 0)`、`yaw=-45°` 时，`ctx.listener` 位置/朝向与游戏监听器一致；屏幕右侧世界点的 HRTF panner 相对向量与屏幕右向量点积为正，左侧为负；声像参数右 `+0.55` / 左 `-0.55`；切换 Stereo 后活跃声部立即改走 `StereoPannerNode`。全量 `pnpm test` 保持 224 文件通过 / 2 既有失败（684 tests 通过 / 2 失败）。
