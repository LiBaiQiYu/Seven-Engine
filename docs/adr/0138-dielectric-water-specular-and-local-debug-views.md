# ADR-0138: 介电水体 Fresnel 加权镜面、夜间体积可读性与本地九视图诊断层

- **Status:** Accepted
- **Date:** 2026-12-27
- **关联 ADR**: [ADR-0017](./0017-fluid-and-water-rendering-system.md)、[ADR-0035](./0035-webgpu-hdr-postprocess.md)、[ADR-0134](./0134-terrain-splat-aspect-shore-wetness-and-lit-water.md)、[ADR-0136](./0136-river-flow-advection-canopy-occlusion-and-graphics-facade-expansion.md)、[ADR-0137](./0137-instanced-material-shader-extensions.md)

## 背景

Seven World 河道在引入环境火焰 8 灯池后，白昼河面在火炬附近仍出现大面积金黄「金属箔」状碎高光，伴随局部过曝与暗部近黑。逐项排查确认：

1. 关闭所有动态点光后金黄箔片立即消失，水体回到清澈青绿，证明主因位于水体动态点光 Shader，而非天空反射或后处理单独造成。
2. 双后端 `evaluateWaterDynamicLights` 原先对每个点光直接叠加 `glint + broad + surfScatter + volHalo`，其 GGX 高光**未乘 Fresnel F0**，反而乘以 `(0.38 + 0.62 * fresnel)`（约 19 倍非物理反射抬升）；基础 `specularRoughness = 0.088` 叠加高幅值程序法线（`normalScale = 1.45`、贴图 strength `2.25`、多层波浪与双相位流图）产生高频碎箔。
3. 夜间 LUT 压暗阴影后，水体体积辐照与月光/天空散射不足，导致河面接近纯黑；高挂火炬的 `nearWater` 用竖直高度差指数衰减，几乎截断了正常高度火炬水面散射。
4. 本地调试视图若在 Shader 内额外 `linearToSrgb`，会与场景后处理 gamma/LUT 叠加导致 Normal/Roughness 对比度被洗白，难以定位问题。

## 决策

1. **介电水体 Fresnel-GGX 镜面（双后端）**
   - `@ure/renderer-webgl2`（`water-chunks.ts` / `water-lighting-chunk.ts` / `water-shader.ts`）与 `@ure/renderer-webgpu`（`wgsl-water-detail.ts` / `wgsl-water-lighting.ts` / `wgsl-water.ts`）新增 `waterFresnelSchlick` 与 `evaluateWaterSpecularFresnelGGX`。
   - 水体明确为介电材质：`Metallic = 0`、`IOR = 1.333`、`F0 ≈ 0.02`，由 `iorF0 = ((ior - 1)/(ior + 1))²` 推导并与 `fresnelF0` 混合；太阳与动态点光镜面均按 `GGX × F(V·H)` 计算，移除 `(0.38 + 0.62 * fresnel)` / `(0.28 + 0.72 * effFresnel)` 非物理抬升。
   - 动态点光独立输出 `outSpecular` / `WaterDynamicLightResult.specular` 供 `direct-specular` 诊断视图使用。

2. **法线与 Roughness 稳定性**
   - 多尺度波浪重新分配大/中/小振幅（小尺度 `0.042` 高频驻波），增加 `exp(-camDist * 0.016/0.06)` 距离衰减；双相位流图法线权重改为 `0.64/0.36`、斜率长度限制 `≤ 0.82`，法线贴图增加 `20–64 m` 距离柔化。
   - `specRough = base + waveRough*0.22 + distance*0.04 + grazing*0.015`（`0.025..0.36`）；Seven World 基础 `specularRoughness` 由 `0.088` 调整为 `0.15`；动态灯 `glint` 粗糙度夹紧 `[0.16, 0.28]` 并乘 `0.85`，`broad` 保持 `0.24`，使灯反射保持平滑液面形态而非箔片。
   - 程序化法线贴图生成强度 `2.25 → 1.5`、材质 `normalScale 1.45 → 1.0`、`normalDetailStrength 0.72 → 0.58`、`normalDetailScaleB 1.56 → 1.4`。

3. **动态灯体积散射与夜间可读性**
   - 火炬/点光表面散射结合水平近水距离 `exp(-max(horizDist - 0.6, 0) * 0.16)` 与软竖直衰减 `vertFalloff = exp(-max(abs(pr.y - worldPos.y) - 0.85, 0) * 0.45)`，并对非镜面 `dynScatter` 乘光学深度权重 `clamp(smoothstep(0.04, 0.55, opticalDepth), 0.15, 1.0)`；`volHalo` 系数 `0.28`（`tintMix` 偏水体色相）、`surfScatter` 系数 `0.065`（白混 `0.18`），既保留贴水符印散射，也消除高挂火盆在桥墙浅水处的乳白雾晕。
   - 距离相关 `mapFade` 与 `specRough` 均除以 `u_unitsPerMeter` / `u.params[2].w`；双后端流图法线斜率限幅后统一重新 `normalize` 并对齐 `rot` 旋转方向。
   - 水体体积辐照加入有界低光环境散射提升 `nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2)`：仅放大真实月光/天空环境项，日间与大部分黄昏保持 `1.0` 不变，不增加 Emissive 伪清澈。

4. **本地九视图诊断层（默认关闭、零新增 Pass/Draw Call）**
   - `@ure/renderer-core` 新增 `WaterDebugView`、`WATER_DEBUG_VIEWS`、`waterDebugViewToInt`、`parseWaterDebugView`、`WaterMaterialParams.debugView`（默认 `'final'`），并由 `@ure/graphics/advanced` 再导出。
   - WebGL2 新增 `uniform int u_waterDebugView`（`gl-water-uniforms.ts`）；WebGPU 复用既有 288-float uniform 末段 `riverC.z`（`water-uniforms.ts` 下标 286）。
   - 统一编号：`0 final`、`1 base-color`、`2 normal`、`3 roughness`、`4 metallic`（纯黑确认介电）、`5 fresnel`、`6 environment-reflection`、`7 direct-specular`（`spec/(1+spec)` 压缩）、`8 water-depth`（`clamp(depth / 2.2, 0, 1)` 深蓝→青色阶）。
   - 诊断代码拆入 `water-debug-chunk.ts` 的 `applyWaterDebugView(...)`，保持 `water-shader.ts ≤ 450` 行；开启后处理时诊断输出保持线性 HDR 语义（单次 ToneMap + Gamma），关闭后处理直出时（`u_applyOutputEncoding == 1` / `encode(dbgCol)`）执行单次编码，双后端表面 G-buffer 统一写入 `specRough`。
   - Seven World 支持 `?waterDebug=<view>` URL 参数、`ArenaRenderer.setWaterDebugView()` / `getWaterDebugView()`，默认 `final` 不影响正式渲染与游戏 HUD。

## 后果

- **正面**：白昼河面恢复清澈青绿与透底石块，高光收敛为火炬附近平滑暖色光斑；黄昏/月夜河面保持深蓝体积层次与适度暖色光照反馈，不再接近纯黑或金属箔片；双后端参数与视觉一致；诊断层可在不改代码的情况下逐层定位 Base/Normal/Roughness/Metallic/Fresnel/Reflection/Specular/Depth。
- **约束与代价**：
  - 夜间 `nightScatterLift` 是受环境亮度驱动的有界可读性补偿（上限 `2.2×`），不是独立 Emissive；极暗室内/洞穴环境仍可能压低水体。
  - 未引入实时反射/SSR/全屏 Pass；环境反射仍为天空+云+冠层解析反射；动态点光仍受前向灯光池（Seven World 8 盏）预算约束。
  - 诊断视图仍经过场景 LUT/Bloom 后处理（已去除 Shader 双重 sRGB），因此图中颜色用于相对分层判断而非原始数值线性读数。
- **验证**：
  - `packages/renderer-core/tests/water-dielectric-debug.contract.test.ts`
  - `packages/renderer-webgl2/tests/water-dielectric-shading.contract.test.ts`
  - `packages/renderer-webgpu/tests/water-dielectric-shading.contract.test.ts`
  - `tests/integration/seven-world-water.test.ts`
  - 双后端实机截图与性能记录见 [seven-world-water-rendering.md](../development/seven-world-water-rendering.md)。
