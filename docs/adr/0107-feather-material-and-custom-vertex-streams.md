# ADR-0107: 程序化羽毛材质模型与通用自定义顶点流

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联**：[ADR-0100](./0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md)、[ADR-0101](./0101-geometry-attributes-primitives-and-spatial-ops.md)、[ADR-0103](./0103-gltf-extensions-det-cull-flip-pbr-ext-and-vertex-attribs.md)

## 背景

移植程序化全羽毛鸟（参考 codevember-2026 `12/Feather`）需要三项现有引擎缺失的能力：

1. 每根羽毛需要 `root`、`hinge`、抬升/覆盖/通道、血小板法线、`base/tip/iri/iri2` 四组颜色等逐顶点数据，超出标准 PBR 顶点语义（POSITION/NORMAL/UV/TANGENT/COLOR_0/UV1）。
2. 羽毛须在顶点着色器中绕根部铰接抬起（蓬毛波、喉盾/头冠闪开、折叠翼摆动），随后再做 GPU 蒙皮；主通道与阴影通道要使用同一套形变。
3. 片元需要程序化羽枝/羽轴/扇贝边、基于 `fwidth` 的 LOD、Alpha-to-Coverage 梳齿边、逐羽血小板法线的结构色/虹彩以及下表面透光；这些无法用固定 PBR 参数表达。

现有 `Material` 只有封闭参数集，没有着色器扩展点；`@ure/geometry` 顶点语义固定；WebGL2/WebGPU 网格管线只消费固定属性与内置着色器。

## 决策

1. **通用自定义顶点属性语义**
   - `@ure/geometry` 的 `VertexSemantic` 新增 `CUSTOM_0..CUSTOM_7`，固定映射 `VERTEX_ATTRIBUTE_LOCATIONS`：
     - `CUSTOM_0..CUSTOM_4` → 位置 7、8、9、10、11；
     - `CUSTOM_5..CUSTOM_7` → 位置 13、14、15。
   - 不改动标准语义位置（TANGENT=3、COLOR_0=4、JOINTS=5、WEIGHTS=6、TEXCOORD_1=12）。
   - WebGPU 在 `meshLayout` 中为带自定义属性的几何额外生成 `feather` / `featherSkinned` 顶点布局（不与实例流 7..11 混用：羽毛变体不参与实例化）；缺失的自定义属性由零步长默认缓冲补齐。WebGL2 继续按 `VertexAttributeDesc.location` 通用启用 VAO 属性。

2. **新着色模型 `shadingModel: 'feather'` 与 `FeatherParams`**
   - `@ure/renderer-core` 新增 `feather.ts`：`FeatherParams`、`createFeatherParams()`、`cloneFeatherParams()`、`packFeatherUniforms()`、`FEATHER_UNIFORM_FLOATS = 80`、`FEATHER_SHADOW_FLOATS = 12`。
   - `MaterialOptions.feather` 与 `Material.feather` 提供逐材质参数：`fluff`、`lift[8]`、`gorget`、`crest`、`wingSpread[2]`、`wingLift[2]`、`wingOut[4]`、`wingPivot/span/chord[3]`、`flash`、`glint`、`palette`（4 个 3×3 列主序色相/饱和/明度矩阵，36 floats）。
   - `shadingModel: 'feather'` 默认：不透明、双面（`cullMode: 'none'`）、`alphaToCoverage: true`、`castShadow: true`、接收阴影。仍受调用方 `doubleSided/cullMode/alphaToCoverage/castShadow` 覆盖。

3. **羽毛顶点契约**（均按 `CUSTOM_n` 的 vec4 传递）
   - `CUSTOM_0`：`root.xyz, rand`
   - `CUSTOM_1`：`hinge.xyz, bodyCoordOrWingId`
   - `CUSTOM_2`：`liftGain, channel, 0, 0`
   - `CUSTOM_3`：`plateletNormal.xyz, 0`
   - `CUSTOM_4`：`base.rgb, iriStrength / 4`
   - `CUSTOM_5`：`tip.rgb, loose`（fuzz 壳为绒毛厚度）
   - `CUSTOM_6`：`iri.rgb, iriPower / 32`
   - `CUSTOM_7`：`iri2.rgb, cover`（fuzz 壳为壳层 0..1）
   - `channel`：`0` 普通轮廓羽、`1` 喉盾扇贝鳞羽、`2` 头冠鳞羽、`3` 飞羽片、`4` 绒羽壳；`bodyCoordOrWingId` 的 `2/3` 为折叠翼（左/右）、`4/5` 为展开翼片（左/右），沿用参考骨架约定。

4. **WebGL2 实现**
   - 新增 `feather-shader.ts`：`FEATHER_VERTEX_SHADER`（铰接形变 → 调色板 → GPU 蒙皮）、`FEATHER_FRAGMENT_SHADER`（程序化羽枝/羽轴/扇贝边、A2C 梳齿边与 `fwidth` LOD、结构色/虹彩、透光边、与 PBR 一致的阴影/IBL/动态光/MRT 输出）、`FEATHER_SHADOW_VERTEX_SHADER`（与主通道相同的铰接形变与蒙皮，仅输出深度）。
   - `gl-programs.ts` 编译 `ure.feather` 与 `ure.feather-shadow` 并绑定 Lights UBO；`gl-passes.ts` 主/阴影 pass 按材质选择程序；`gl-feather-uniforms.ts` 上传材质参数（含 `u_featherPal[4]`）。

5. **WebGPU 实现**
   - `wgsl-feather.ts` 提供 `vs_feather(_skinned)`、`fs_feather(_mrt)`、`featherShade` 及 `WGSL_FEATHER`；并入 `WGSL_PBR_SHADER` 共享模块。
   - `Uniforms` 末尾追加 80-float 羽毛块（`fParams/fLiftA/fLiftB/fWing/fWingOut/fPivot/fSpan/fChord/fPal[4]`），`mesh-uniforms.ts` 增加 `WIND_OFFSET_FLOATS`/`FEATHER_OFFSET_FLOATS`，`FULL_MESH_FLOATS` 由 260 扩为 340；`MeshPass` 对羽毛材质打包并全量上传。
   - 因 `fs_feather` 仅使用部分绑定，`buildMeshBindGroupEntries` 新增 `feather` 分支，只绑定该自动布局实际包含的条目（0/9/10/14/15/16/19/20/21）并保留常规布局不变。
   - `wgsl-shaders.ts` 的 `ShadowUniforms` 追加同一羽毛块，`ShadowPass` 对羽毛阴影选择 `feather/featherSkinned` 布局并上传 140-float 统一块。
   - 浮点导数（`fwidth`）集中在 `featherShade` 入口的非分支路径计算，满足 WGSL 统一控制流约束。

6. **范围与限制**
   - 羽毛材质支持普通静态与 GPU 蒙皮网格（4 权重，沿用 `MAX_GPU_SKIN_JOINTS = 128` 上限，见 [ADR-0108](./0108-gpu-skinning-128-joints.md)）；不支持 `InstancedMeshBatch`。
   - A2C 梳齿边需离屏/画布 MSAA ≥ 4；单采样路径仍有近零 alpha discard 与非 A2C 轮廓。
   - 未改动既有材质、管线与默认枚举行为；`CoreMaterial`（`@ure/graphics` 高层门面）暂不暴露羽毛模型。

## 影响与验证

- 新增 `packages/geometry/tests/feather-attributes.test.ts`、`packages/renderer-core/tests/feather-material.test.ts`、`packages/renderer-webgpu/tests/feather-layout.contract.test.ts`。
- 既有架构/图形/渲染/示例测试保持通过；GPU 路径已用临时 WebGL2 与 WebGPU 采样场景（静态 + 蒙皮，4 类 channel：轮廓、喉盾、飞羽、绒羽）在真实浏览器编译并渲染，无着色器或校验错误。
- 后续动作（已完成）：以该材质与顶点流为底座完成羽毛鸟示例 `apps/examples/feather-bird`（放样身体、84 骨骨架、羽区生成、全部行为层与完整场景交互），见[示例 README](../../apps/examples/feather-bird/README.md)；其余引擎/图形库能力缺口见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)。
