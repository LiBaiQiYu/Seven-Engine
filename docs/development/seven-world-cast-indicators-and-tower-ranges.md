# Seven World · 引导施法指示器、坡地技能指示、释放后范围圈弱化与 Alt 塔范围交付记录

- 日期：2026-12-27
- 分支：`dev-7w`（未提交，保留前序火焰/水体改动）
- 范围：`apps/seven-world` 应用层渲染/UI/输入/音频与快照契约；未修改 `packages/@ure/*` 引擎包。

---

## 1. 需求与实现

| 需求                     | 实现与补充                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 引导/持续施法指示器+时间 | 扩展 `SimUnitSnapshot` / `AbilitySlotSnapshot`：`castPhase(none/windup/channel)`、`castAbilityId`、`castLabel`、`castSlot`、`castRemainingSec`、`castDurationSec`、`castProgress`；保留 `channeling/channelProgress` 兼容。每个可见引导单位头顶显示进度条 + 剩余秒数（`黑洞 引导 2.9s`）；玩家底部技能栏上方显示完整引导条（`R 黑洞 引导中 2.9s / 3.2s`）；R 技能格同步显示进度细条与引导呼吸高亮。引导被取消/打断时状态即时消失，不残留。 |
| 斜坡技能被遮挡           | 新增 `render/terrain-overlay.ts`：`sampleTerrainOverlayY()` 在贴地高度上叠加有界坡度净空（上限 `0.2m`）；`TerrainRingMesh` / `TerrainDiscMesh` 每帧按地形网格重建顶点。覆盖范围：AbilityIndicatorLayer（96 环段、40 线分段、48×10 圆盘、36×14 锥形）、Black Hole 捕获/外拉环、CombatVisuals 延迟 AOE 环与进度盘、持续 zone 环（含 Enigma 虚空区）、Tidal Rune 环、冲击波环。                                                               |
| 技能指示器恢复原效果     | 恢复 `indicator-textures.ts` 与 `ability-indicator.ts` 的原有 Hextech / Arcane 瞄准指示效果：范围带双缘光环 + 虚线缺口 + 菱形节点、Reticle 双线弧段 + 卡口括号、AOE 圆盘填充/月牙/罗盘刻度、锥形扇区、线型技能导轨与箭头、材质原配色与透明度及带宽（范围带 `0.44m` / Reticle `0.36m` / 锥形边框 `0.38m`）；保留坡地贴合、加密采样与 `sampleTerrainOverlayY`，施法前摇预览同样维持原视觉。                                                  |
| 技能释放后范围圈变淡     | 仅对技能释放后/持续存在的范围圈减淡并收细：Black Hole 捕获/外拉环、延迟 AOE 外环与进度盘、伤害/治疗 zone、Enigma 午夜凋零虚空区外环与内核、潮汐符印环与冲击波环。释放后圈层改为 `blendMode: 'alpha'`（规避 WebGL2 `additive` 使用 `ONE, ONE` 时忽略 alpha 导致降透明无效，并保证双后端一致），同时降低材质 alpha 与线宽；技能本体特效保持主体地位。                                                                                        |
| 空间音频以镜头位置为准   | `SevenWorldSpatialListener` 改为严格绑定镜头：以 `TopDownCameraController` 的镜头目标位置（`target.x/z`）+ 镜头旋转角（`yaw`）计算屏幕对齐监听位姿，移除 `heroBlend` 与英雄位置输入；`SevenWorldAudioDirector.update` 不再查找玩家单位传给监听器。镜头平移、旋转、缩放时声像基准始终跟随镜头，不向英雄或固定点漂移。                                                                                                                       |
| 防御塔范围 Alt 显示      | 默认 `showTowerRanges = false`（`ArenaRenderer` 与 `main.ts`）；按住 `AltLeft/AltRight` 临时显示全部塔攻击范围，松开恢复；支持失焦/切页释放；保留 `T`/HUD 复选框作为固定显示开关（默认关闭）。绑定集中为 `TOWER_RANGE_REVEAL_CODES` 常量，后续快捷键编辑面板可直接覆盖。HUD tooltip 与复选框文案同步更新为「按住 Alt」。塔范围材质随纹理恢复至原配色/透明度。                                                                              |
| 预热与性能               | `CombatVisualsLayer` 新增 `getPrewarmItems()` 并纳入 `ArenaRenderer.prewarm()`；Black Hole 动态环网格纳入预热，避免首次施法编译/上传停顿。                                                                                                                                                                                                                                                                                                 |

---

## 2. 验证与截图

实机环境：Windows 11 / Chrome 158 / RTX 4080 / 内置浏览器 / 1920×1400 视口。

| 场景                           | 截图                                                                                             | 结果                                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 斜坡技能预览（Enigma E，白昼） | [seven-world-cast-preview-ramp.jpg](../assets/screenshots/seven-world-cast-preview-ramp.jpg)     | 已恢复原瞄准指示效果：明亮青色 AOE 指示圆盘、双线 Reticle、外圈范围带与卡口括号完整可见；坡面折线处连续无被地形吞没/截断。                                             |
| 斜坡持续施法（黑洞，白昼）     | [seven-world-cast-channel-ramp.jpg](../assets/screenshots/seven-world-cast-channel-ramp.jpg)     | 头顶显示 `黑洞 引导 2.9s` + 进度条；底部显示 `R 黑洞 引导中 2.9s / 3.2s`；R 格高亮；Black Hole 捕获/外拉范围环改为半透明淡紫细环，贴合坡面完整连续且明显淡于技能本体。 |
| 释放后虚空 zone（午夜凋零）    | [seven-world-zone-faint-ramp.jpg](../assets/screenshots/seven-world-zone-faint-ramp.jpg)         | Enigma E 释放后的虚空区外环与内核仅保留淡紫细圈，范围感克制；坡面连续无截断。                                                                                          |
| 防御塔范围默认状态             | [seven-world-tower-range-default.jpg](../assets/screenshots/seven-world-tower-range-default.jpg) | 默认 `getShowTowerRanges() === false`，无塔攻击范围外环。                                                                                                              |
| 按住 Alt 显示防御塔范围        | [seven-world-tower-range-alt.jpg](../assets/screenshots/seven-world-tower-range-alt.jpg)         | 按住 `AltLeft` 时 `getShowTowerRanges() === true`，红方外塔攻击范围外环出现；松开立即恢复隐藏。                                                                        |

控制台与交互验证：

- `?debug=1&backend=webgl2&hero=hero_enigma` 与 `?debug=1&backend=webgpu&hero=hero_enigma` 均正常进入场景，无新增 Shader/运行时错误（仅既有 `favicon.ico` 404）。
- WebGL2 实机监听器验证：镜头目标 `(86.5, 0)` → listener `x=86.5, z=0`；镜头平移至 `(41, 0)` → listener `x=41, z=0`；forward 为 `(0.707, 0, -0.707)`（与 `lol-45` 屏幕朝上方向一致），英雄位于 `(-137, 0)` 时不再产生混合偏移。WebGPU 同样验证 listener 跟随镜头目标 `(41, 0)`。
- 合成键盘事件（`AltLeft` keydown/keyup、`KeyE` 长按预览）和实际渲染帧验证通过。

---

## 3. 新增/修改文件

**新增**

- `apps/seven-world/src/render/terrain-overlay.ts`
- `tests/integration/seven-world-casting-indicators.test.ts`
- `docs/assets/screenshots/seven-world-cast-*.jpg`、`seven-world-zone-faint-ramp.jpg`、`seven-world-tower-range-*.jpg`
- `docs/development/seven-world-cast-indicators-and-tower-ranges.md`（本文）

**修改**

- 快照契约：`apps/seven-world/src/sim/sim-types.ts`、`apps/seven-world/src/sim/snapshot-builder.ts`
- 渲染：`render/ability-indicator.ts`、`render/indicator-textures.ts`、`render/combat-visuals.ts`、`render/black-hole-visuals.ts`、`render/stage2-structures.ts`、`render/arena-renderer.ts`
- 音频：`audio/spatial-listener.ts`、`audio/audio-director.ts`、`tests/integration/seven-world-audio.test.ts`、`docs/development/seven-world-audio-system.md`
- UI：`ui/combat-hud.ts`、`ui/dota-hud.ts`、`ui/m0-hud.ts`、`style.css`
- 输入：`app/input-controller.ts`、`app/main.ts`

---

## 4. 验证记录

| 检查                                        | 结果                                                                                                                                                                                                 |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck` / `pnpm seven-world:build` | 通过（生产构建 `6.39s`）。                                                                                                                                                                           |
| `pnpm check:arch` / `pnpm check:graphics`   | 通过（0 error；既有文件长度 warning 不涉及本轮新增逻辑；G001–G010 59/59）。                                                                                                                          |
| 针对性集成测试 9 文件                       | **56 tests 通过**：含 `seven-world-casting-indicators.test.ts` 2 tests（引导/施法时间快照与坡地净空）、`seven-world-audio.test.ts` 4 tests（含镜头目标监听锚定、固定声源随镜头平移过屏翻转声像）等。 |
| 全量 `pnpm test`                            | 224 文件通过 / 2 文件失败（684 tests 通过 / 2 失败）；失败仍为既有无关项 `phase7-terrain-materials-gtao`（`33.75`）与 `webgl2-backend`（`lodFade`）。                                                |
| 本轮改动文件 ESLint                         | 0 error / 0 warning。                                                                                                                                                                                |
| 浏览器实机（WebGL2 + WebGPU）               | 预览/引导/zone/黑洞/塔范围默认与 Alt 全部验证通过；WebGPU listener 随镜头目标更新；双后端均无新增控制台错误。                                                                                        |

---

## 5. 边界与后续建议

1. 头顶施法条仅对 **channel 引导** 或 **windup ≥ 0.45s 的长读条**显示；当前普通技能 0.12–0.18s 前摇不显示，避免全屏 AI 读条闪烁；未来新增长读条技能会自动接入。
2. 瞄准指示器恢复原视觉强度；释放后范围环采用 `alpha` 混合以在 WebGL2/WebGPU 双端正确降低透明度。Black Hole 捕获/外拉环与 zone/延迟 AOE 环均贴合坡地；单位脚下小选择环仍为小半径静态网格，极端崖边可能轻微穿插，可按需后续迁移到 `TerrainRingMesh`。
3. 空间音频监听器以镜头目标点（屏幕中心地面投影）+ 镜头 yaw 为基准，保持 MOBA 距离衰减、声像柔和度与混响区判定稳定；不再与英雄位置混合。若未来需要严格按相机眼点高度计算衰减，可在保持镜头基准的前提下单独调整衰减曲线。
4. `Alt` 绑定暂为 `input-controller.ts` 中的 `TOWER_RANGE_REVEAL_CODES` 常量；后续快捷键自由编辑可将其替换为持久化键位配置并接入设置面板。
5. 回归门禁：`tools/render-seven-world-music.mjs`（既有未跟踪脚本）存在与本轮无关的 ESLint `no-undef` 报错；本轮未触碰该文件。
