# ADR-0099: 双后端 Alpha-Mask 阴影裁剪、透明实例化排序、硬件 sRGB 纹理、ShadowMaterial 与 `@ure/geometry` 曲线/BVH

- **Status:** Accepted
- **Date:** 2026-12-19
- **关联**：[ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md)、[ADR-0026](./0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)、[ADR-0098](./0098-anisotropy-polygon-offset-and-geometry-ops.md)

## 背景

完成 NUC 13 Extreme 双后端实机渲染审计后，识别出 4 类高性价比的通用底层缺口：

1. **双后端阴影 pass 不支持 `alphaMode: 'mask'`**：仅 `dissolve` 做了片段 `discard`，导致六角孔网、格栅、树叶等镂空材质投出实心矩形阴影。
2. **`OpaqueRenderPass` 无条件提交所有 `instancedMeshBatches`**：半透明实例化批次（如 X-Ray 或淡出状态下的鳍片/螺丝）未进入 `TransparentRenderPass` 排序，可能与透明外壳产生混合顺序错误。
3. **纹理缺少硬件色彩空间声明（sRGB vs Linear）与材质工具缺口**：所有 `rgba8` 纹理在 GPU 线性 mipmap 阶段按 sRGB 值直接插值（能量不守恒），高频孔网和细文字缩远失真；同时缺少标准 `Material.clone()` 与仅接影透明地面材质（`shadingModel: 'shadow-only'` / `createShadowMaterial`）。
4. **`@ure/geometry` 缺少曲线弧长采样与网格 BVH 加速**：导线/气流等路径采样仍散落在应用层，复杂硬表面射线拾取依赖暴力逐三角形求交。

## 决策

全部新增能力均采用**向后兼容的可选契约（opt-in）**，不改变既有基线场景的默认输出。

1. **双后端 `ShadowPass` 支持 `alphaMode: 'mask'` 裁剪（静态 / 蒙皮 / 实例化）**
   - WebGL2 扩充 `SHADOW_DEPTH_VERTEX_SHADER`、`INSTANCED_SHADOW_VERTEX_SHADER` 与 `SHADOW_DEPTH_FRAGMENT_SHADER`，传入 `v_uv`、`u_uvScale`/`u_uvOffset`、`u_alphaCutoff`、`u_baseAlpha` 与 `u_baseColorMap`（单元 `0`，不影响阴影图单元 `5`），仅在 `u_alphaCutoff > 0.0` 时采样并执行 `discard`。
   - WebGPU 在 `WGSL_SHADOW_DEPTH_SHADER` 与 `ShadowPass` 中新增携带 UV 的 `alphaMask` 变体（`variant` 第 4 位 `8`），提供 `vs_shadow_mask`、`vs_shadow_skinned_mask`、`vs_shadow_instanced_mask` 与 `fs_shadow_mask`（同时兼容 `dissolve` 裁剪）；仅对 `alphaMode === 'mask' && alphaCutoff > 0` 绑定纹理视图、采样器及独立 `@group(0) @binding(3)` `ShadowMaskUniforms` 并启用片段着色器，确保非 mask 阴影管线的 `ShadowUniforms` 布局与带宽零膨胀。

2. **透明阶段支持 `instancedMeshBatches` 排序与阴影过滤**
   - `ShadowRenderPass` 跳过 `batch.material.isTransparent && batch.castShadow !== true` 的批次。
   - `OpaqueRenderPass` 仅提交 `!batch.material.isTransparent` 的批次。
   - `TransparentRenderPass` 收集并按批次包围中心距相机距离由远及近提交 `batch.material.isTransparent` 批次，复用内部缓存数组避免稳态分配，正确计入 `stats.transparentCalls`。

3. **可选纹理色彩空间 `TextureDesc.colorSpace?: 'srgb' | 'linear'`**
   - 默认 `undefined` 维持旧行为（`RGBA8` / `rgba8unorm` + shader `srgbToLinear`），保证既有基线测试零回归。
   - 当 `colorSpace === 'srgb'` 且格式为 `rgba8`（WebGL2 同时支持 `rgb8`）时：
     - WebGL2 使用 `gl.SRGB8_ALPHA8` / `gl.SRGB8`，硬件在线性空间生成 mipmap 并解码采样。
     - WebGPU 使用 `rgba8unorm-srgb`，并配备同格式 `Mipmaps` 管线生成线性 mipmap。
   - PBR 与实例化 PBR 主着色器读取纹理 `isSrgb` 标志（WebGL2：`u_baseColorIsSrgb` / `u_emissiveIsSrgb`；WebGPU：`u.transition.w` 位 `32` 对应 `baseColor` 位 `64` 对应 `emissive`），避免重复 gamma 解码。`terrainSplat` / `refraction` / `decal` 暂保持原 `srgbToLinear` 语义。

4. **`Material.clone()` 与 `shadingModel: 'shadow-only'`（`createShadowMaterial`）**
   - `Material.prototype.clone(overrides?)` 深拷贝可写颜色/数组/子参数并保留纹理句柄引用，消除应用层手写克隆。
   - `MaterialShadingModel` 新增 `'shadow-only'`，默认 `alphaMode: 'blend'`、`depthWrite: false`、`castShadow: false`、`receiveShadow: true`。
   - WebGL2（`pbrProgram` + `u_isShadowOnly`）与 WebGPU（`u.emission.w == 3.0`）直接复用主阴影采样（兼容单图 PCF、CSM 与 alpha-mask 阴影），输出 `vec4(baseColor.rgb, (1.0 - shadow) * baseColor.a)`，实现无边缘灰雾的透明影棚接影地面。

5. **`@ure/geometry` 新增 `curves.ts` 与 `bvh.ts`**
   - `curves.ts`：`sampleFilletPolyline`、`resamplePolylineUniform`、`QuadraticBezierCurve3`、`CatmullRomCurve3` 与等弧长采样。
   - `bvh.ts`：`buildMeshBVH` / `intersectMeshBVH`，基于扁平化数组与中位划分 SAH 近似的 AABB 层次包围体加速射线-三角形求交（输出契约兼容 `MeshRayHit`）。

## 暂缓项（留待 ADR-0100）

- 离屏 HDR MSAA（`sampleCount: 4` 与 MRT/深度 resolve）及 `alphaToCoverage`：涉及全部 11 个 RenderGraph Pass 的多采样附件与 resolve，单独作为下一轮 ADR 推进。
- 运行时负行列式缩放（`det < 0`）自动绕序翻转与矩形面光（RectAreaLight / LTC）。

## 后果

- **收益**：镂空网板与格栅可投射真实孔洞阴影；透明实例化批次不再抢画在不透明阶段；sRGB 贴图获得正确线性 mipmap 与更高远景锐度；影棚地面消除可见渐变圆盘；曲线采样与 BVH 加速沉淀为全仓可复用原语。
- **权衡**：`TextureDesc.colorSpace: 'srgb'` 对 WebGL2 与 WebGPU 主 PBR/实例化着色器生效，特殊材质通道暂保持既有行为；`TransparentRenderPass` 按批次中心排序而非逐实例排序（单批内部仍共享单一 draw call）。
