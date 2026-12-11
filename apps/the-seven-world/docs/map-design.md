# 单路 MOBA 地图 · 基础设计方案 v1.7

> 状态：**阶段 1（地形灰盒）、阶段 2（建筑）已完成；阶段 3 第一批（近战 / 远程小兵、攻城投石车、草丛）已完成**，装饰 / 树 / 水体预设 / 灯光未做，阶段 4 未开始。产出文件、实测数字与自检结果见第 9 章（阶段 1）、第 10 章（阶段 2）、第 11 章（阶段 3）。
> 配图：`layout-topdown.svg`、`layout-profile.svg` 是方案草图；**实测图以 `preview/topdown.png`、`preview/lane-zoom.png`（地形）、`preview/models-sheet.png`、`preview/lane-buildings.png`（建筑）、`preview/units-sheet.png`、`preview/brush-lane.png`（单位 / 草丛）为准**（都由导出文件重新解析渲染）。
> **目标引擎：Seven-Engine (URE)** — https://github.com/LiBaiQiYu/Seven-Engine 。第 5、6 章按它的真实接口写，改引擎只需改这两章。

## 0. 已确认决策

| #   | 决策项   | 结论                                                                                            |
| --- | -------- | ----------------------------------------------------------------------------------------------- |
| 1   | 资产范围 | 场景 + 建筑 + 植被 + 小兵 / 攻城投石车（静态分件模型，无蒙皮 / 动画片段），**不含英雄角色模型** |
| 2   | 中央区域 | **石桥 + 两侧浅滩**（桥为独立网格，浅滩走高度图）                                               |
| 3   | 附加数据 | 额外导出 **walkable mask + 草丛多边形 + 建筑占地**                                              |
| 4   | 对称方式 | **镜像对称**（x → -x，z 不变）                                                                  |
| 5   | 目标引擎 | **Seven-Engine (URE)**，TypeScript + WebGL2（WebGPU 原型），21 个 `@ure/*` 包，零运行时依赖     |
| 6   | 植被方案 | **GLB 实例 + JSON 散点**（基线）；引擎原生 GPU 草 / 风树留作后续可选优化，本版不依赖            |

引擎已核对的硬约束：**右手系 Y-Up**、列主序 `Float32Array` 矩阵、零全局可变单例、TypeScript Strict。已有 `apps/examples/elevation-arena`（MOBA 高地竞技场：4 层 splat、POM、GTAO、夜间 LUT、A*/RVO、极坐标树林视野、HUD、音频）可作接入参考。

## 1. 总体口径

| 项       | 值                                                                | 说明                                             |
| -------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| 单位     | 1 = 1 m                                                           |                                                  |
| 坐标系   | Y-Up 右手系；+X 蓝→红；+Z 朝相机（屏幕下）；-Z 远离相机（屏幕上） | 与引擎不变量一致                                 |
| 镜头     | 俯角 52.7°（`TopDownCameraController.pitch = 0.92`），沿 -Z 观察  | 决定崖高上限与近/远侧布局                        |
| 对称     | 镜像对称（x → -x）                                                | 红方实例 = 蓝方实例 x 取反、rotY 取反（360 − θ） |
| 阵营     | 蓝 = -X 端，红 = +X 端                                            |                                                  |
| 地形网格 | 257 × 257 采样，1 m/格，世界 256 m × 256 m                        |                                                  |
| 高度范围 | heightMin = -16，heightMax = +24（16-bit）                        | 40 m / 65535 ≈ 0.61 mm/级                        |
| 水面     | y = -1.0（河床 -1.6，涉水 0.6 m）                                 |                                                  |

![俯视布局](layout-topdown.svg)

## 2. 地形设计

### 2.1 高程分级

| 层  | 名称         | 路面 y | 蓝方 x 范围 |
| --- | ------------ | ------ | ----------- |
| T3  | 基地高地     | +3.2   | -116 ~ -88  |
| T2  | 水晶台地     | +1.6   | -87 ~ -62   |
| T1  | 主路         | 0.0    | -61 ~ -17   |
| T0  | 河床（浅滩） | -1.6   | -12 ~ +12   |

### 2.2 坡道与崖

| 坡道        | x 范围    | z 范围         | 高差        | 长度 | 坡度  |
| ----------- | --------- | -------------- | ----------- | ---- | ----- |
| R1 高地坡道 | -88 ~ -82 | \|z\| ≤ 5      | +3.2 → +1.6 | 6 m  | 14.9° |
| R2 台地坡道 | -62 ~ -57 | \|z\| ≤ 6      | +1.6 → 0    | 5 m  | 17.7° |
| R3 河岸坡道 | -17 ~ -12 | 5 ≤ \|z\| ≤ 18 | 0 → -1.6    | 5 m  | 17.7° |

其余高差全部做成崖：台地边缘（1.6 m / 1 格 = 58°）、高地边缘（1.6 m / 1 格 = 58°）、桥台（1.6 m / 1 格 = 58°）、中央开阔区侧壁（4.1 m / 1 格 = 76°）、远侧山体（4 m / 1 格 = 76°）、近侧深谷（6 m / 1 格 = 80.6°）、瀑布（6 m / 1 格 = 80.6°）、基地后墙（4.4 m / 1 格 = 77°）。坡道两侧各留 1 格侧墙——侧墙高度随坡道一起下降，到坡脚自然归零。

**坡度规则**：可行走面坡度 ≤ 25°（坡道实际 14.9–17.7°，坡脚过渡格最大 24.3°），崖 ≥ 45°（实测 58–87°）。20–45° 的过渡坡只出现在**不可行走带**（坡道侧墙、桥台翼墙），由 walkable mask 明确排除——引擎不需要靠坡度推断可走性，`slopeWalkableMaxDeg = 25` 只作二次校验。

换算成引擎的坡度口径（`slope = 1 - normal.y`）：崖面本身 `0.47`（58°）、坡道 `0.047`（17.7°）。但引擎按**中心差分**读坡度（`getNormalAt` 的半格差分，在轴向崖线上与 ±1 采样差分同值），1 格宽的崖会被摊成 2 格：1.6 m 台阶读到 `0.22`、4 m 崖 `0.55`、6 m 崖 `0.68`，坡道读到 `0.013 ~ 0.048`。权重图的岩石过渡带因此取 `smoothstep(0.10, 0.20)`（`ROCK_SLOPE_START / ROCK_SLOPE_FULL`），正好卡在坡道与 1.6 m 台阶之间，中间是引擎默认的 `rockSlopeStart = 0.14`——崖全是岩、坡道一点不沾。

**崖线走网格轴向**：斜向崖线在 1 m 网格上会出锯齿，所以所有崖线沿 X 或 Z 走向，转角处倒角。引擎的高度查询与渲染网格共用对角线 `(0,0)-(1,1)`，轴向崖线正好避开斜向三角形。

### 2.3 走廊边界（可行走范围，蓝方半区）

| x 范围     | 可行走 \|z\| | 路面 y      | 说明                                             |
| ---------- | ------------ | ----------- | ------------------------------------------------ |
| -116 ~ -88 | ≤ 18         | +3.2        | 基地高地，后墙在 x = -116                        |
| -88 ~ -82  | ≤ 5          | +3.2 → +1.6 | R1 坡道，侧墙 \|z\| ∈ [5, 6]                     |
| -87 ~ -62  | ≤ 14         | +1.6        | 水晶台地（\|z\| ≤ 5 时从 -82 起）                |
| -62 ~ -57  | ≤ 6          | +1.6 → 0    | R2 坡道，侧墙 \|z\| ∈ [6, 7]                     |
| -61 ~ -22  | ≤ 14         | 0           | 主路：铺装 \|z\| ≤ 9（x ≥ -57），其余为 5 m 草带 |
| -22 ~ -17  | ≤ 18         | 0           | 中央开阔区（36 m 宽）                            |
| -17 ~ -12  | ≤ 4          | 0           | 桥头，翼墙 \|z\| ∈ [4, 5]                        |
| -17 ~ -12  | 5 ~ 18       | 0 → -1.6    | R3 河岸坡道                                      |
| -12 ~ +12  | ≤ 4          | 0           | **桥面**（独立网格，不在高度图里）               |
| -12 ~ +12  | 5 ~ 18       | -1.6        | 浅滩（涉水 0.6 m）                               |

表里 x 范围含两端采样，相邻行重叠处取并集：x = -22 按开阔区算（|z| ≤ 18）；x = -87 处 |z| ≤ 5 是 R1 坡道、|z| > 5 是台地。

可玩全长 232 m（|x| ≤ 116），最宽 36 m（基地、中央），最窄 8 m（桥面）。**不可走口径**只有一条：walkable 单元 = 四角采样都在走廊内 且 单元倾角 ≤ 25°。所以崖面、坡道侧墙、桥台翼墙、桥下与桥侧 1 m 带都被排除——崖面本身占的那 1 格就是不可走带，不需要再额外留边。实测可走 6944 m²（mask）+ 192 m²（桥面）。

### 2.4 边界与镜头

- **远相机侧（-Z）**：走廊边界处崖面升 4 m，之后缓升到地图边缘的 +17 ~ +19 m（实测 17.0 ~ 18.8），做背景山体。
- **近相机侧（+Z）**：走廊边界处陡降 6 m 进深谷，之后缓降到地图边缘的 -14 m（实测 -14.5 ~ -13.5）。**近侧只下沉、不抬升**——52.7° 俯视下，崖高 h 会遮住其身后约 h / 1.31 的地面（1.6 m → 1.2 m，3.2 m → 2.4 m，4 m → 3.1 m），近侧任何抬升都会挡镜头。自检实测：近侧走廊外比同列走廊地面至少低 6.06 m。
- **河道**：远侧从峡谷流出（z < -18，两岸崖壁从 4 m 升到地图边缘的 +18），近侧在 z = 18（浅滩外沿 = 走廊边界）跌成瀑布落入深谷：水面 -1.0 → 瀑布脚 -7.66，落差 6.66 m，再往近侧降到 -14。
- **基地背后**：x = -116 是基地后墙，墙后接山体。

### 2.5 中央：石桥 + 两侧浅滩

- **石桥**（独立 GLB + 独立碰撞）：桥面 x ∈ [-12, +12]、z ∈ [-4, +4]，**顶面 y = 0，与主路齐平**；栏板高 1.0 m；两个桥墩在 x = ±4；桥台在 x = ±12，翼墙沿桥头（x ∈ [-17, -12] 与 [12, 17]）封住 |z| ∈ [4, 5] 的缝——桥头（y = 0）与河岸坡道（下降）之间的高差就靠这道墙。桥台列 x = ±12（|z| ≤ 4）留在高度图里、高程 0，桥面正好搭在这一列上；|x| ≤ 11 是河床 -1.6。
- **桥下不可行走**（桥墩 + 桥台封死）。因此**每个 (x, z) 只有一个可行走面**——引擎只需要"高度图 ∪ 独立桥面"的地面查询，**不需要多层 navmesh**。这是本方案把桥的技术风险压到最低的关键，也正好对上引擎的 2D 导航网格。
- **两侧浅滩**：|z| ∈ [5, 18]，河床 -1.6、水面 -1.0，各 13 m 宽。桥侧 |z| ∈ [4, 5] 的 1 m 带不可走（栏板落在这里），浅滩与桥面之间没有并排的落脚点。
- 三条过河路线：桥（8 m，中路，高地）、近侧浅滩（13 m）、远侧浅滩（13 m）。桥面比浅滩高 1.6 m，有视野优势。

### 2.6 草丛（视野）

只放低地（主路草带与中央开阔区），台地与基地不放。蓝方 4 片，红方镜像，共 8 片：

| id           | 多边形 (x, z)                           |
| ------------ | --------------------------------------- |
| brush_blue_1 | [-54,-14] [-44,-14] [-44,-9] [-54,-9]   |
| brush_blue_2 | [-36,9] [-24,9] [-24,14] [-36,14]       |
| brush_blue_3 | [-22,-18] [-18,-18] [-18,-13] [-22,-13] |
| brush_blue_4 | [-22,13] [-18,13] [-18,18] [-22,18]     |

![纵剖面](layout-profile.svg)

## 3. 建筑与摆放

| id                 | 资产            | 位置 (x, y, z) | rotY | 占地         | 备注                          |
| ------------------ | --------------- | -------------- | ---- | ------------ | ----------------------------- |
| tower_blue_base_1  | BLD_tower_base  | (-91, 3.2, -8) | 90   | 圆 r = 2.2   | 守 R1 坡道口（远侧）          |
| tower_blue_base_2  | BLD_tower_base  | (-91, 3.2, +8) | 90   | 圆 r = 2.2   | 守 R1 坡道口（近侧）          |
| crystal_blue       | BLD_crystal     | (-72, 1.6, 0)  | 90   | 圆 r = 3.0   | 水晶台地中央                  |
| tower_blue_outer_1 | BLD_tower_outer | (-54, 0, 0)    | 90   | 圆 r = 2.2   | 主路靠基地一侧，居中（z = 0） |
| tower_blue_outer_2 | BLD_tower_outer | (-34, 0, 0)    | 90   | 圆 r = 2.2   | 主路靠河一侧，居中（z = 0）   |
| nexus_blue         | BLD_nexus       | (-102, 3.2, 0) | 90   | 圆 r = 4.0   | 基地主水晶                    |
| spawn_blue         | BLD_spawn       | (-110, 3.2, 0) | 90   | 无（纯装饰） | 出生 / 回复点                 |
| base_wall_blue     | BLD_base_wall   | (-116, 3.2, 0) | 90   | 盒 2 × 36    | 封住高地后侧                  |
| bridge             | BLD_bridge      | (0, 0, 0)      | 0    | 见 2.5       | 全图唯一，不分阵营            |

模型默认正面朝 +Z。蓝方建筑统一 rotY = 90（面向 +X 敌方），红方 = 蓝方 x 取反、rotY 取反（270）。两座外塔都在主路中线上（z = 0），|x| = 34 / 54，间距 20 m。

**外塔落位调整记录**：

- v1.4：从 |x| = 26 / 46 挪到 40 / 66（outer_1 上水晶台地，y = 1.6，z = +9），桥头 28 m 内无塔。
- v1.5：outer_2 从 z = -5 移到 z = 0（主路中线）。
- v1.6：两座外塔都回主路并居中——outer_2 |x| = 34、outer_1 |x| = 54，z = 0，间距 20 m。outer_1 离开台地是因为台地中线上是水晶（-72, 0，r = 3），居中后净距只剩 0.8 m 且堵住 R2 坡道口。

能摆的空间有限：每侧低地只有 |x| ∈ [17, 54] 是平地（再往里是 R2 坡道），outer_1 最远到 |x| = 54，塔身离坡脚 0.8 m。

### 3.1 挂点（阶段 2 落地）

模型内的空节点 `socket_*`，坐标是**模型局部坐标**（原点 = 底面中心，正面朝 +Z）；`scene.json` 的 `placements[].sockets` 给出同一批挂点的世界坐标（= 位置 + rotY × 局部坐标），引擎不解析 GLB 也能用。

| 资产                       | socket_attack | socket_hpbar | socket_fx   |
| -------------------------- | ------------- | ------------ | ----------- |
| BLD_tower_outer            | (0, 6.4, 0)   | (0, 8.2, 0)  | (0, 7.0, 0) |
| BLD_tower_base             | (0, 8.6, 0)   | (0, 10.2, 0) | (0, 9.2, 0) |
| BLD_crystal                | —             | (0, 6.4, 0)  | (0, 3.3, 0) |
| BLD_nexus                  | —             | (0, 8.4, 0)  | (0, 4.6, 0) |
| BLD_spawn                  | —             | —            | (0, 0.9, 0) |
| BLD_base_wall / BLD_bridge | —             | —            | —           |

- **塔**：`socket_attack` 在能量核心中心（弹道起点），`socket_fx` 在核心顶端，`socket_hpbar` 在模型顶上方约 0.5 m。
- **水晶 / 基地**：`socket_fx` 在主水晶中心，`socket_hpbar` 在顶上方。
- **桥的 y = 0 是桥面顶面**（不是底面）：桥墩向下伸到河床 -1.6，与 `surfaces[0].y = 0` 一致；桥面多边形内没有任何高于 y = 0 的几何。

## 4. 资产清单

| 资产               | 型号 / 实例 | 三角面 | 贴图       | 备注                                                                                          |
| ------------------ | ----------- | ------ | ---------- | --------------------------------------------------------------------------------------------- |
| BLD_tower_outer    | 1 / 4       | ≤ 8k   | 1024²      | socket_attack / socket_hpbar / socket_fx                                                      |
| BLD_tower_base     | 1 / 4       | ≤ 9k   | 1024²      | 同上，造型更高                                                                                |
| BLD_crystal        | 1 / 2       | ≤ 6k   | 1024²      |                                                                                               |
| BLD_nexus          | 1 / 2       | ≤ 10k  | 2048²      |                                                                                               |
| BLD_base_wall      | 1 / 2       | ≤ 6k   | 1024²      |                                                                                               |
| BLD_spawn          | 1 / 2       | ≤ 3k   | 512²       |                                                                                               |
| BLD_bridge         | 1 / 1       | ≤ 8k   | 1024²      | 含桥面、栏板、桥墩、桥台翼墙                                                                  |
| DECO_rock_a/b/c    | 3 / 若干    | ≤ 1.5k | 512²       | 崖线补体积                                                                                    |
| DECO_ruin_a/b/c    | 3 / 若干    | ≤ 2k   | 512²       | 遗迹柱 / 拱                                                                                   |
| DECO_lamp          | 1 / 若干    | ≤ 800  | 512²       | 可直接配 `createPointLight`                                                                   |
| DECO_banner        | 1 / 若干    | ≤ 400  | 512²       | 阵营色槽位；引擎有 PBD 布可驱动                                                               |
| VEG_brush_a/b/c    | 3 / 280     | ≤ 300  | 1024² 图集 | 交叉面片（正反成对），与 brush 多边形对应；**已完成**                                         |
| VEG_tree_a/b/c/d   | 4 / 若干    | ≤ 800  | 512²       | 只放不可通行区                                                                                |
| VEG_shrub_a/b      | 2 / 若干    | ≤ 300  | 512²       |                                                                                               |
| UNIT_minion_melee  | 1 / 若干    | ≤ 1200 | 1024² 图集 | 近战小兵：8 节点（body / head / arm_l / arm_r / leg_l / leg_r / weapon / shield）；**已完成** |
| UNIT_minion_ranged | 1 / 若干    | ≤ 1200 | 1024² 图集 | 远程小兵：7 节点（无 shield，法杖顶端 `mat_crystal`）；**已完成**                             |
| UNIT_siege         | 1 / 若干    | ≤ 2400 | 1024² 图集 | 攻城投石车：7 节点（frame / 四个轮 / arm / projectile）；**已完成**                           |

整包预算：三角面 ≤ 200k，贴图 ≤ 24 张（未压缩 GLB 约 40–80 MB）。**英雄角色不在本版范围内**；小兵 / 攻城投石车是静态分件模型（无蒙皮 / 动画片段），引擎按节点做程序动画。

阶段 2 实测（7 个建筑 GLB）：三角面 984 / 1040 / 708 / 928 / 396 / 408 / 412（合计 4876），未压缩 GLB 合计 4.36 MB。三角面远低于上限——几何只做体块与棱线，表面细节交给贴图与法线。贴图按"每套 3 张（baseColor / normal / ORM）"算：建筑 7 套 = 21 张，装饰与植被在阶段 3 共用 1 套 1024² 图集（3 张），合计正好 24 张。

阶段 3 第一批实测（3 个单位 + 3 个草丛 GLB）：三角面 680 / 524 / 1960 / 36 / 32 / 28（合计 3260），未压缩 GLB 合计 14.54 MB（同一套 2.38 MB 图集内嵌 6 份，按贴图名去重后只算 3 张）。贴图预算不变：21 + 3 = **24 张**。

## 5. 导出契约

### 5.1 GLB（模型 / 建筑）

- glTF 2.0 binary，**未压缩**（无 Draco / meshopt / KTX2），贴图内嵌 PNG/JPG；Y-Up 右手系、米。
- 原点 = 底面中心（塔基 / 脚底落在 y = 0），正面朝 +Z，朝向由 JSON 的 `rotY` 决定。
- 材质：PBR metallic-roughness，baseColor(sRGB) + normal + ORM(线性，可选)，**不用自定义扩展**。引擎 `GltfMaterialAsset` 正好是这五个槽位（baseColor / normal / metallicRoughness / occlusion / emissive），1:1 映射。
- **不需要 TANGENT 顶点属性**：引擎用屏幕空间余切帧算切线。
- **阵营色**：材质名带 `_team` 后缀的槽位由引擎替换 baseColorFactor，一套模型服务红蓝两边。
- **挂点**：模型内放空节点 `socket_attack` / `socket_hpbar` / `socket_fx`；引擎 `GltfNodeAsset` 保留节点名与层级，空节点（`meshIndex: undefined`）可用；JSON 同时给出世界坐标，引擎不解析 GLB 也能用。
- 自检：gltf-validator 0 error + 引擎 `inspectGltfAsset(asset, 48)`（空网格 / 退化三角形 / 超 48 根骨骼）+ 自写结构自检（法线外向、底面贴地、包围盒与 JSON 占地一致、挂点存在）。

阶段 2 实际导出的口径：

- **材质命名**：`mat_stone`（内嵌 baseColor + normal + ORM，ORM 的 R/G/B = AO / 粗糙度 / 金属度，REPEAT 平铺，金属度 / 粗糙度因子取 1）、`mat_metal`（metallic 0.92 / roughness 0.42）、`mat_crystal`（`emissiveFactor`，核心 glTF，无自定义扩展）只有因子；`mat_team` 是阵营色槽位（只有 `baseColorFactor`，无贴图）。全部 OPAQUE、单面。
- **贴图**：程序化生成的可平铺石质贴图（砖缝 + 颗粒 + 色差 + 崩口），PNG 内嵌；法线贴图按 glTF 约定（+X 沿 +U、+Y 沿图像上方）。引擎用屏幕空间余切帧算切线，**接进去要确认 Y 轴朝向是否需要翻转**（与 three.js 加载 glTF 时 `normalScale.y = -1` 同一类问题）。
- **原点例外**：只有桥的 y = 0 是桥面顶面（桥墩伸到 -1.6），其余模型都是底面中心贴地。
- **校验结果**：gltf-validator 7 个模型 **0 error**；每个模型 1 条 warning `MESH_PRIMITIVE_GENERATED_TANGENT_SPACE`（因为按上面第 3 条故意不给 TANGENT），info 是挂点空节点与无贴图材质上的 UV。引擎侧 `inspectGltfAsset` 还没跑（工作区没有引擎仓库）。

阶段 3 第一批（单位 / 草丛）实际导出的口径：

- **静态模型 + 分件节点**：根节点 = 模型名（无网格），每个部件一个节点 + 一个网格（mesh 名 = `${模型名}_${节点名}`），**节点只有平移**（无 rotation / scale / matrix），顶点是节点局部坐标，沿父链累加回模型空间。不做蒙皮、不带动画片段——引擎按节点做程序动画（走路摆腿、挥砍、投石车甩臂）。
- **枢轴与挂点**：枢轴 = 关节位置（规格里写模型空间坐标，导出时反推成节点平移）；挂点是空节点 `socket_attack` / `socket_hpbar` / `socket_fx`，**可以挂在部件节点上**（`socket_attack` 挂在近战 / 远程的 `weapon`、投石车的 `arm` 上，手臂一动挂点跟着动），`hpbar` / `fx` 挂根。
- **朝向**：角色正面 +Z、右手在 -X；原点在脚底 / 轮底中心（投石车在四轮接地中心）。
- **材质**：`mat_atlas`（内嵌 baseColor + normal + ORM，OPAQUE 单面）、`mat_brush`（同一套图集，`alphaMode: "MASK"`、`alphaCutoff: 0.5`、**单面**，见 6.9）、`mat_team`（阵营色槽位，只有因子）、`mat_crystal`（`emissiveFactor`，远程法杖顶端）。
- **图集**：贴图名 `LANE_atlas_baseColor` / `LANE_atlas_orm` / `LANE_atlas_normal`，1024²、4×4 个 256² 分区、11 个在用（cloth / cloth_dark / metal / leather / skin / wood / stone / rope / grass_a / grass_b / grass_c）。UV 只落在分区内缩 4 px 的矩形里（mip 0~2 不串色）；6 个 GLB 内嵌**同一套图集**（同名同字节），引擎按贴图名去重后只算 3 张。
- **投石车静止姿势 = 装填姿势**：长臂端在后下方（弹兜 + 弹药），配重在前上方；`socket_attack` 与 `projectile` 节点的枢轴同在弹药中心。
- **校验结果**：gltf-validator 13 个模型（7 建筑 + 6 单位 / 草丛）**0 error**；warning 全部是设计内的无 TANGENT（单位按带贴图的 primitive 数量各报 1 条）。

### 5.2 地形

| 文件                    | 格式                                   | 用途                                                                       |
| ----------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `terrain/height_16.png` | 16-bit 灰度，257 × 257                 | 通用工具 / 预览                                                            |
| `terrain/height_16.raw` | uint16 LE，257 × 257（约 129 KB）      | **引擎首选**：`new Uint16Array(buf)` → Float32Array → `new Heightmap(...)` |
| `terrain/weights.png`   | RGBA 8-bit，257 × 257                  | 通用工具 / 预览                                                            |
| `terrain/weights.rgba`  | RGBA8 原始字节，257 × 257（约 264 KB） | **引擎首选**：直接 `renderer.uploadTexture({ format: 'rgba8', data })`     |
| `terrain/walkable.png`  | 8-bit 单通道，**256 × 256**            | 每个像素 = 一个导航单元                                                    |

- **高度映射**：`h = heightMin + v / 65535 × (heightMax − heightMin)`；存储顺序 `heights[gz * widthSamples + gx]`（行 = +Z，列 = +X），与我们的图像方向一致，**不需要转置或翻转**。
- **不要用 `Heightmap.fromPixels`**：它只读 8-bit 字节（`byteVal / 255`），40 m 范围下每级 15.7 cm，坡道会出台阶。浏览器 canvas 读回也只有 8-bit，所以 16-bit 走 `.raw` 最省事。
- **权重图四层**（`R=layer0, G=layer1, B=layer2, A=layer3`，对应 2×2 图集象限 `0=TL, 1=TR, 2=BL, 3=BR`）：

| 通道 | 层     | 引擎材质预设      | 用在哪                                                                |
| ---- | ------ | ----------------- | --------------------------------------------------------------------- |
| R    | layer0 | `packed-dirt`     | 主路铺装 \|z\| ≤ 9、R3 河岸坡道、河床与峡谷底                         |
| G    | layer1 | `moss-grass`      | 草带、中央开阔区、台地边缘、背景山体（与岩石混合）                    |
| B    | layer2 | `cliff-rock`      | 崖壁、岩体（`triplanarCliffLayer = 2`）                               |
| A    | layer3 | `stone-flagstone` | 石板铺装：基地高地、R1 / R2 坡道、水晶台地 \|z\| ≤ 12、桥头（吃 POM） |

- **不导出地表 albedo / normal / ORM**：引擎用 2×2 程序化图集 + triplanar + POM 自己生成（8 个预设：stone-flagstone / cliff-rock / moss-grass / packed-dirt / weathered-wood / forged-metal / oxidized-bronze / temple-marble）。引擎没有雪预设，要雪得新加材质（需 ADR）。
- **A 通道预乘**：浏览器解码 PNG 时 alpha 预乘会污染 RGB，用 `createImageBitmap(blob, { premultiplyAlpha: 'none' })` 或直接读 `weights.rgba`。
- **walkable 口径**：256 × 256 单元（不是 257 采样），像素 (gx, gz) 覆盖世界 `[originX + gx, originX + gx + 1) × [originZ + gz, originZ + gz + 1)`，与 `NavGrid` 的单元中心 `originX + (gx + 0.5) × cellSize` 对齐；255 = 可走，0 = 不可走。规则只有一条：**四角采样都在走廊内 且 单元倾角 ≤ 25°**（按渲染对角线 `(0,0)-(1,1)` 取两个三角形里更陡的）。山体 / 深谷 / 河道峡谷 / 崖面 / 坡道侧墙 / 桥台翼墙 / 桥下与桥侧 1 m 带因此全部落选。
- **桥面不在 mask 里**（192 个单元，与 mask 零重叠），由 `surfaces[].walkable = true` 声明；导航的 `walkableSampler` 要把它 OR 进去，见 6.4。
- **建筑占地不进 mask**：塔被摧毁后要放行，进 mask 就得重建网格；用 `NavGrid.addDynamicObstacle`（6.4）。
- **背景噪声有意不对称**：可玩区的高度 / 权重 / mask 严格镜像，背景山体与深谷的低频噪声左右不同（最大差 1.6 m），避免一眼看穿的镜像感。

### 5.3 scene.json

顶层字段：`meta`、`terrain`、`surfaces`（高度图之外的可行走面，即桥面）、`water`、`lighting`、`brush`、`spawns`、`units`、`placements`、`vegetation`。字段名与引擎对齐（`sun.direction`、`ambient.skyColor`、`water.*`）。阶段 1 新增三个字段：`meta.stage`（当前阶段）、`surfaces[].walkable`（导航要把这块面 OR 进可走采样）、`water[].navCost`（浅滩的寻路代价倍率）。阶段 2 再加三个：`meta.teamColors`（阵营色建议值）、`surfaces[].placementId`（桥面 ↔ 桥的摆放互指）、`placements[].surface`（桥的摆放指回桥面）。阶段 3 再加两个：`units[]`（单位目录：模型 / 节点层级 / 挂点 / 阵营色槽位）、`vegetation[].instances[].brushId`（实例属于哪片草丛），`meta.version` 升到 `1.3`。

约定：`sun.direction` 是**从表面指向光源**的单位向量（引擎 `DirectionalLightData.direction` 的定义），不是光线行进方向，导出前已归一化；可行走面上的摆放物 y 可由高度图重算，独立网格必须用 JSON 的 y；植被给**烘焙好的实例列表**，区域 + 密度 + 种子只作元数据。

下面是阶段 1 实际导出的 `scene.json`（数组压成一行便于阅读，文件里是逐行展开的）：

```json
{
  "meta": {
    "version": "1.1",
    "units": "meter",
    "upAxis": "Y",
    "handedness": "right",
    "xAxis": "blue->red",
    "zAxis": "towardCamera",
    "symmetry": "mirrorX",
    "camera": { "pitchDeg": 52.7, "lookAxis": "-Z" },
    "stage": "phase-1-terrain"
  },
  "terrain": {
    "heightmap": "terrain/height_16.png",
    "heightRaw": "terrain/height_16.raw",
    "resolution": [257, 257],
    "cellSize": 1,
    "size": [256, 256],
    "originX": -128,
    "originZ": -128,
    "axisU": "+X",
    "axisV": "+Z",
    "heightMin": -16,
    "heightMax": 24,
    "slopeWalkableMaxDeg": 25,
    "weights": {
      "file": "terrain/weights.png",
      "raw": "terrain/weights.rgba",
      "layers": ["packed-dirt", "moss-grass", "cliff-rock", "stone-flagstone"],
      "triplanarCliffLayer": 2
    },
    "walkable": {
      "file": "terrain/walkable.png",
      "resolution": [256, 256],
      "semantics": "cell",
      "originX": -128,
      "originZ": -128,
      "cellSize": 1
    }
  },
  "surfaces": [
    {
      "id": "bridge_deck",
      "asset": "models/BLD_bridge.glb",
      "y": 0,
      "walkable": true,
      "polygon": [
        [-12, -4],
        [12, -4],
        [12, 4],
        [-12, 4]
      ]
    }
  ],
  "water": [
    {
      "id": "river",
      "type": "plane",
      "y": -1,
      "bounds": [
        [-16, -128],
        [16, 18]
      ],
      "preset": "stylizedRiver",
      "flowDir": [0, 0, 1],
      "flowSpeed": 0.6,
      "navCost": 1.6,
      "shallowColor": "#0D9EA8",
      "deepColor": "#031A3D",
      "absorptionRgb": [0.46, 0.155, 0.072],
      "foamShoreWidth": 1.35,
      "foamShoreIntensity": 1.2
    },
    { "id": "waterfall", "type": "fall", "x": [-12, 12], "z": 18, "topY": -1, "bottomY": -7.658 }
  ],
  "lighting": {
    "sun": {
      "direction": [0.2994, 0.7585, 0.5788],
      "color": "#FFF5E6",
      "intensity": 2.4,
      "castShadow": true
    },
    "ambient": {
      "skyColor": "#9EC7FA",
      "groundColor": "#38302B",
      "intensity": 0.45,
      "iblIntensity": 0.85
    },
    "shadows": { "technique": "csm", "cascadeCount": 3, "csmMaxDistance": 90 },
    "fog": { "color": "#9DB4C8", "start": 70, "end": 260 }
  },
  "brush": [
    {
      "id": "brush_blue_1",
      "polygon": [
        [-54, -14],
        [-44, -14],
        [-44, -9],
        [-54, -9]
      ]
    },
    {
      "id": "brush_blue_2",
      "polygon": [
        [-36, 9],
        [-24, 9],
        [-24, 14],
        [-36, 14]
      ]
    },
    {
      "id": "brush_blue_3",
      "polygon": [
        [-22, -18],
        [-18, -18],
        [-18, -13],
        [-22, -13]
      ]
    },
    {
      "id": "brush_blue_4",
      "polygon": [
        [-22, 13],
        [-18, 13],
        [-18, 18],
        [-22, 18]
      ]
    },
    {
      "id": "brush_red_1",
      "polygon": [
        [54, -14],
        [44, -14],
        [44, -9],
        [54, -9]
      ]
    },
    {
      "id": "brush_red_2",
      "polygon": [
        [36, 9],
        [24, 9],
        [24, 14],
        [36, 14]
      ]
    },
    {
      "id": "brush_red_3",
      "polygon": [
        [22, -18],
        [18, -18],
        [18, -13],
        [22, -13]
      ]
    },
    {
      "id": "brush_red_4",
      "polygon": [
        [22, 13],
        [18, 13],
        [18, 18],
        [22, 18]
      ]
    }
  ],
  "spawns": { "blue": [[-110, 3.2, 0]], "red": [[110, 3.2, 0]] },
  "placements": [],
  "vegetation": []
}
```

阶段 2 的 `placements[]` 条目（文件里是 17 条：蓝方 8 + 红方镜像 8 + 桥 1）：

```json
{
  "id": "tower_blue_outer_2",
  "asset": "models/BLD_tower_outer.glb",
  "team": "blue",
  "role": "tower_outer",
  "pos": [-34, 0, 0],
  "rotY": 90,
  "scale": 1,
  "footprint": { "type": "circle", "r": 2.2 },
  "teamColorSlots": ["mat_team"],
  "sockets": { "attack": [-34, 6.4, 0], "fx": [-34, 7, 0], "hpbar": [-34, 8.2, 0] }
}
```

- `footprint` 是**世界轴向**的占地（圆 r 或盒 w × d），用来给 `NavGrid.addDynamicObstacle`；出生点与桥是 `null`。
- 桥的条目：`team: "neutral"`、`role: "bridge"`、`pos: [0,0,0]`、`rotY: 0`、`footprint: null`、`surface: "bridge_deck"`——桥面多边形在 `surfaces[0]`，不在 mask 里。
- 红方条目 = 蓝方条目把 id 里的 `blue` 换成 `red`、x 取反、rotY 取反（90 → 270），挂点世界坐标跟着重算。
- `meta.teamColors = { "blue": "#4C8DFF", "red": "#E5484D" }` 只是建议值，引擎按 `teamColorSlots` 的材质名替换 `baseColorFactor`。

阶段 3 第一批的 `units[]` 条目（3 条：`minion_melee` / `minion_ranged` / `siege`；只给目录、不给落位——单位由对局逻辑刷出）：

```json
{
  "id": "minion_melee",
  "asset": "models/UNIT_minion_melee.glb",
  "role": "minion_melee",
  "footprint": { "type": "circle", "r": 0.5 },
  "height": 1.24,
  "nodes": [
    { "name": "body", "parent": null },
    { "name": "head", "parent": "body" },
    { "name": "arm_l", "parent": "body" },
    { "name": "arm_r", "parent": "body" },
    { "name": "leg_l", "parent": null },
    { "name": "leg_r", "parent": null },
    { "name": "weapon", "parent": "arm_r" },
    { "name": "shield", "parent": "arm_l" }
  ],
  "sockets": { "attack": [-0.25, 1.045, 0.303], "hpbar": [0, 1.5, 0], "fx": [0, 0.6, 0] },
  "teamColorSlots": ["mat_team"]
}
```

- `nodes[].parent = null` 表示挂在根节点（模型名）下；层级与 GLB 一致。
- `sockets` 是**静止姿势下**的模型空间坐标（= GLB 里挂点沿父链累加的结果）。要跟着手臂动的挂点（`attack`）直接读 GLB 的节点层级；这份 JSON 给不解析 GLB 的路径用。

阶段 3 第一批的 `vegetation[]` 条目（3 条：`VEG_brush_a` / `_b` / `_c` 各一条，共 280 个实例）：

```json
{
  "asset": "models/VEG_brush_a.glb",
  "instances": [
    { "pos": [-52.964, 0, -11.527], "rotY": 105, "scale": 1.18, "brushId": "brush_blue_1" }
  ],
  "region": { "density": 0.907, "seed": 4207, "exclude": [] }
}
```

- `brushId` 指向 `brush[]` 里的某片草丛：引擎按片分组做视野判定（6.5），也方便按片重刷 / 隐藏。
- `region` 只作元数据（`density` = 实际实例数 ÷ 抖动网格数；`exclude` 为空——实例只落在各自多边形内、离边 ≥ 0.3 m）。
- 树 / 灌木的条目（`VEG_tree_*` / `VEG_shrub_*`）还没做，届时 `region.exclude` 填 `["walkable", "water", "footprints"]`。

## 6. Seven-Engine 接入清单

### 6.1 地形

```ts
// height_16.raw（uint16 LE）→ Float32Array → Heightmap 构造器
const u16 = new Uint16Array(rawBuffer);
const heights = new Float32Array(u16.length);
for (let i = 0; i < u16.length; i++) {
  heights[i] = heightMin + (u16[i]! / 65535) * (heightMax - heightMin);
}
const heightmap = new Heightmap({
  widthSamples: 257,
  depthSamples: 257,
  worldWidth: 256,
  worldDepth: 256,
  heights,
  originX: -128,
  originZ: -128,
});
```

- `Terrain({ id, heightmap, chunkCells: 16, maxLod: 3, lodDistances: [70, 140], lodHysteresis: 1.5 })`：256 格 → 16 × 16 块。示例的 `[14, 26]` 是 48 m 世界的值，256 m 要同比例放大。
- 高度查询 `getHeightAt` 与渲染网格共用对角线 `(0,0)-(1,1)`，法线 `getNormalAt` 用半格中心差分。

### 6.2 地表材质

- `createTerrainSplatParams({ weightMap, albedoAtlas, normalHeightAtlas, triplanarCliffLayer: 2, layerPomWeights: [0, 0.2, 0.3, 1.0] })`；图集用 `createTerrainAtlasTextures` 按我们的四层预设生成。
- 引擎默认 `triplanarCliffLayer = 3`，按我们的映射必须改成 `2`。
- `cliffSlopeRange` 默认 `[0.68, 0.88]`（按 `N.y` 读）：崖面本身 `N.y ≈ 0.53` 吃满 triplanar；按采样法线，1.6 m 台阶读 `0.78` 只吃一半（石板与岩石过渡），4 m / 6 m 崖读 `0.45` / `0.32` 吃满；坡道 `N.y ≥ 0.95` 完全不吃。
- `layerTileScales` 是"每 [0,1] 地形 UV 的平铺次数"，**必须按世界尺寸放大**（示例 48 m 用 `[9, 10, 12, 8]`，256 m 约 ×5）；`triplanarScale`（默认 0.38）是世界空间频率不用缩放；`macroScale`（默认 0.085）在 256 m 上会过密，建议降到 0.02 左右。
- `TerrainSplatMap` 的自动权重（按高程 / 坡度规则生成砂土 / 草地 / 陡岩 / 积雪）不适合我们的分区设计，直接喂自己的 weightMap。

### 6.3 物理

- `createHeightfieldShape({ widthSamples, depthSamples, worldWidth, worldDepth, originX, originZ, heights })` 直接取 `heightmap` 的字段，`physics.addBody({ id: 'map-terrain', shape })`。
- **桥面 = 静态 Box 碰撞体**（`createBoxShape(24, 1, 8)`，顶面 y = 0），角色落点取"高度场与桥面盒的最高命中"；桥下河床被 mask 排除，导航不会走进去。
- 草丛用 `isTrigger: true` 的 Box 触发器（`physics.onTrigger` / `getTriggerEvents()`）。
- `physics.raycast(ray)` 内置高度场 DDA + Möller–Trumbore，可直接做高低地视线遮挡。

### 6.4 导航

```ts
const deck = scene.surfaces.find((s) => s.id === 'bridge_deck')!;
const river = scene.water.find((w) => w.id === 'river')!;
const inMask = (x, z) => walkable[cellIndex(x, z)]! > 0; // walkable.png，256×256 单元
const onDeck = (x, z) => pointInPolygon(x, z, deck.polygon); // 桥面不在 mask 里
const inFord = (x, z) => inMask(x, z) && heightmap.getHeightAt(x, z) < river.y;
const nav = new NavGrid({
  width: 256,
  height: 256,
  worldWidth: 256,
  worldDepth: 256,
  originX: -128,
  originZ: -128,
  walkableSampler: (x, z) => inMask(x, z) || onDeck(x, z), // mask ∪ 桥面
  costSampler: (x, z) => (inFord(x, z) ? river.navCost! : 1), // 浅滩略贵，A* 优先走桥
});
```

- **桥面单元必须 OR 进 `walkableSampler`**：mask 里没有桥面，不加这一步两岸就断成两个分量。桥面单元的地面高度也不在高度图里（下面是河床 -1.6），落点取桥面 Box 碰撞体（6.3），不要用 `getHeightAt`。
- **浅滩加价要带 `inMask` 条件**：桥面单元在高度图上同样是 -1.6，裸判高度会把桥面也加价 1.6×，桥就再也不会被优先。
- `baseCost` 是 `Uint8Array`：`0` = 不可走，`10..250` = `1.0..25.0×` 代价。
- **建筑占地用 `addDynamicObstacle({ id, x, z, radius })`**：塔被摧毁后 `removeDynamicObstacle(id)` 即可放行，不用重建网格。
- `hasCellLineOfSight` 是防切角的 supercover 检测，而且**代价敏感**（`c > startCost + 5` 会断），浅滩的高代价不会被拉直抄近路。
- `findNearestWalkableCell` 负责"点到不可走区域"的吸附；穿地形位移技能（闪现 / 雪球类）落地时也走它，避免落进崖体或桥下。
- 自检用同一套代价跑过 8 邻接 Dijkstra（`tools/check-terrain.mjs`）：两座 outer_2 之间（x = ∓34，z = 0），含桥面 68.0、只走浅滩 88.9，桥面确实被优先。

### 6.5 视野

- `HeightmapViewshedSolver(heightmap, { gridWidth, gridHeight, extraHeightAt })` + `evaluate([{ x, z, radius, eyeHeight, maxElevationGain }])` + `isVisible(x, z, y)`：高地视野优势直接可用。
- 草丛 / 树林遮挡走 `extraHeightAt(x, z)` 或 `ViewshedOccluder`；单点判定用 `checkHeightmapLineOfSight`。
- 桥面区域在 `extraHeightAt` 里补上桥面高度（相对河床 +1.6 m），桥下视线即被桥体遮挡；桥面上的人按 y = 0 正常判定。
- 引擎基准是 128 × 128 网格 `< 1 ms`；我们的图 257 × 257，**视域网格保持 128 × 128 或 192 × 192**，不要跟着高度图放大。
- 战争迷雾走 `renderer.environment.worldOverlay`（R = 可见度、G = 高亮、B = 强调）。

### 6.6 相机与阴影

- `TopDownCameraController({ pitch: 0.92, distance, minDistance, maxDistance, bounds: { minX: -116, maxX: 116, minZ: -30, maxZ: 30 } })`。
- 阴影用 `technique: 'csm'`、`cascadeCount: 3`、`csmMaxDistance: 90`（默认 65）；单图模式的 `orthoExtent` 默认只有 8.5 m，对 256 m 地图太小。

### 6.7 资源

- `parseGlb(arrayBuffer)` → `GltfAsset`：节点名与层级保留，贴图是原始字节（PNG / JPEG / WebP），材质是标准 metallic-roughness。
- 贴图解码在应用层：`createImageBitmap(new Blob([image.data], { type: image.mimeType }), { premultiplyAlpha: 'none' })` 再上传。
- 审计 `inspectGltfAsset(asset, 48)`，可选 `optimizeMeshGeometry(mesh, 10_000)` 焊接顶点、剔除退化三角形。

### 6.8 水体

- 河道用 `WaterSurface({ baseLevel: -1.0, preset: 'stylizedRiver', rippleField })`；涟漪场 `WaterRippleField` 用 `bakeShorelineFromHeightmap((x, z) => heightmap.getHeightAt(x, z), 0, 2.6)` 从我们的高度图烘焙岸线。
- 网格 `createWaterGridMesh({ id, width: 32, depth: 146, segmentsX, segmentsZ })` 铺在 x ∈ [-16, 16]、z ∈ [-128, 18]（即 `water[0].bounds`）。平面必须盖过岸坡出水点 |x| ≈ 13.9，只铺到 12 会在岸边留一条干沟；z = 18 处接瀑布。
- 涉水 0.6 m 对应引擎的 5 级涉水涟漪与 `sampleBuoyancyAcceleration`。
- **瀑布引擎没有预设**：应用层做一个竖直面片 + 滚动贴图，或走 `@ure/vfx`。

### 6.9 植被

- **本版用 GLB 实例 + JSON 散点**（决策 6）：`vegetation[].instances` 的每个实例用 `packMeshInstanceTRS` 打进 `InstancedMeshBatch`，同型号合并成一次绘制；`region`（密度 / 种子 / 排除区）只作元数据，加载时不用。
- **草丛面片是"正反成对 + 单面 MASK"**：`mat_brush` = `alphaMode: "MASK"`、`alphaCutoff: 0.5`、`doubleSided: false`。每片草丛由若干张立着的四边形组成，每张写**两个重合的四边形**（绕向相反、顶点法线相同），法线统一是"几何法线 × 0.35 + 朝上 × 0.95"归一化。
  - 为什么不用 `doubleSided: true`：双面材质在背面会翻转法线，朝上偏置的光照法线翻过去就指向地面，整片草从背面看是黑的。正反两片重合、绕向相反，任何视角都只画到正面那一片，而两片的法线都朝上——不依赖引擎的背面翻转行为。
  - 代价：顶点与索引翻倍（草丛 36 / 32 / 28 三角面，仍远低于上限）。
  - 接引擎时要确认：`MASK` 的 alpha 取自 baseColor 的 A 通道，且贴图解码**不能预乘 alpha**（`createImageBitmap(blob, { premultiplyAlpha: 'none' })`，同 5.2 的 A 通道）；透明像素的 RGB 已填成草色，边缘不会出黑边。
- 草丛的遮挡 / 视野判定走 `brush[]` 多边形 + `instances[].brushId`（6.5），不需要逐面片求交。
- 引擎原生 GPU 草（`GrassBatch`）、3 层风树（`FoliageWindParams`）、PBD 布旗帜留作后续可选优化，本版不依赖，资产清单也不因此增减。

### 6.10 灯光

- `renderer.environment.sun.direction` 是**从表面指向光源**的方向（引擎默认 `{ x: 0.55, y: 0.82, z: 0.35 }`），JSON 用同一约定。
- `ambient` 对应 `skyColor / groundColor / intensity / iblIntensity`；灯柱直接用 `createPointLight`（32 盏 UBO 上限）；昼夜用 `evaluateDayNightCycle` + 双 3D LUT。

### 6.11 需要应用层补的 5 件事

1. **16-bit 高度图读取**：走 `.raw`，不要走 `Heightmap.fromPixels`（8-bit）。
2. **桥面地面查询**：高度场与桥面 Box 取最高命中（引擎只有高度场）。
3. **瀑布**：引擎无预设。
4. **阵营色替换**：按 `teamColorSlots` 的材质名改 `baseColorFactor`。
5. **贴图解码**：`GltfImageAsset.data` 是原始字节，解码与上传在应用层。

### 6.12 单位（阶段 3 第一批）

- `parseGlb` 出来的 `GltfNodeAsset` 保留节点名与层级，节点**只有平移**，所以程序动画就是给节点矩阵再乘一个绕枢轴的旋转 / 平移，不需要骨骼：走路摆 `leg_l` / `leg_r`、挥砍转 `arm_r`、投石车甩 `arm`（`projectile` 与 `socket_attack` 挂在 `arm` 上，跟着长臂走）、车轮转 `wheel_*`。
- 节点名是契约的一部分（`body` / `head` / `arm_l` / `arm_r` / `leg_l` / `leg_r` / `weapon` / `shield`；投石车 `frame` / `wheel_fl` / `wheel_fr` / `wheel_rl` / `wheel_rr` / `arm` / `projectile`），改名要同步改 `scene.json` 的 `units[].nodes`。
- 同一套模型服务红蓝两边：按 `teamColorSlots`（`mat_team`）替换 `baseColorFactor`；远程小兵法杖顶端的 `mat_crystal` 自带 `emissiveFactor`，不需要额外灯光。
- 贴图按名字去重：6 个 GLB 里的 `LANE_atlas_*` 是同一套图集，纹理缓存要按贴图名命中，否则会多占 5 份 2.38 MB。

## 7. 可调参数（改这里即可，不影响结构）

- **整体尺寸**：232 m 可玩长度按 5v5 节奏设定（移速约 6 m/s 时穿越约 39 s）。参考模式「海克斯大乱斗」是《英雄联盟》2025 年 10 月上线的 5v5 单线乱斗（嚎哭深渊 / 屠夫之桥 / 莲华栈桥三图轮换），5v5 假设成立；若改做 3v3 可整体 × 0.8。
- **桥面高度**：默认与主路齐平（y = 0），高出水面 1.0 m 的低桥。若要更明显的拱桥，抬到 +0.8 并加桥头坡道，代价是桥面不再是平面（`surfaces[].y` 要改成高度曲线）。
- **层高**：+3.2 / +1.6 / 0 / -1.6 是"每级 1.6 m"的等差设置，可整体缩放。
- **镜头**：俯角按 `pitch: 0.92`（52.7°）设计。若引擎把它定义为与竖直轴的夹角，遮挡带要按 37.3°（h / 0.76）重算，崖高上限需再降。

## 8. 制作路线（确认后按序推进）

1. **阶段 1 · 地形灰盒**（数据与自检已完成，见第 9 章）：高度图 + 权重图 + walkable + 地形 JSON。高度图由"分区规则 + 崖线 + 低频噪声"生成，保证可复现。**引擎里验证坡度、视野、镜头遮挡还没做**——本工作区没有引擎仓库，留作接入的第一步。
2. **阶段 2 · 建筑**（已完成，见第 10 章）：7 个 GLB（外塔 / 基地塔 / 水晶 / 基地 / 后墙 / 出生点 / 石桥）+ 17 条摆放。gltf-validator 0 error；**引擎侧 `inspectGltfAsset` 与法线贴图 Y 轴朝向还没验证**。
3. **阶段 3 · 单位与草丛**（第一批已完成，见第 11 章）：近战 / 远程小兵、攻城投石车、草丛 3 个变体 + 280 个实例散点，共用 1 套 1024² 图集。**装饰 / 树 / 灌木 / 水体预设 / 灯光还没做**（`DECO_*`、`VEG_tree_*`、`VEG_shrub_*` 仍在清单里待做）。
4. **阶段 4 · 自检打包**：gltf-validator + `inspectGltfAsset` + 结构自检 + 俯视预览图（预览图必须来自重新解析导出文件的渲染器）。

工具链沿用零依赖 Node 脚本（build / render / check / validate）；Node 自带 zlib 就能写 16-bit PNG、raw 字节与 GLB，不需要 Python。唯一的例外是 gltf-validator：它只在校验时临时装到工作区外（`npm install --prefix "$env:TEMP/mcode-gltf-validator" gltf-validator`，再用 `GLTF_VALIDATOR_DIR` 指过去）。

## 9. 阶段 1 产出与自检（已完成）

### 9.1 文件

| 文件                                          | 内容                                                                                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terrain/height_16.png` / `height_16.raw`     | 16-bit 高度，257 × 257（PNG 大端 / raw uint16 LE，132 KB）                                                                                               |
| `terrain/weights.png` / `weights.rgba`        | RGBA 四层权重，257 × 257，每采样四通道和为 255                                                                                                           |
| `terrain/walkable.png`                        | 256 × 256 单元 mask（255 / 0）                                                                                                                           |
| `scene.json`                                  | 地形 + 桥面 + 水体 + 灯光 + 草丛 + 出生点 + 17 条摆放（阶段 2）+ 3 条单位目录与 3 条草丛实例（阶段 3）；`meta.version 1.3` / `stage phase-3-units-brush` |
| `preview/topdown.png`（+ `.svg`、两张纯栅格） | 全图：地形 / 可走性 / 沿 X 纵剖面                                                                                                                        |
| `preview/lane-zoom.png`（+ `.svg`）           | 可玩带放大（z ∈ [-34, 34]，8 px/m）                                                                                                                      |
| `tools/build-terrain.mjs`                     | 生成器                                                                                                                                                   |
| `tools/check-terrain.mjs`                     | 自检（重新解析导出文件，59 项）                                                                                                                          |
| `tools/render-preview.mjs`                    | 预览渲染（同样重新解析导出文件）                                                                                                                         |
| `tools/lib/layout.mjs`                        | 布局常量 + 地形函数（改地图只改这里）                                                                                                                    |
| `tools/lib/png.mjs`                           | PNG 编解码（8/16-bit 灰度、RGB8、RGBA8）                                                                                                                 |
| `tools/lib/json.mjs`                          | `scene.json` 的紧凑 JSON 格式（阶段 1 / 2 共用）                                                                                                         |
| `models/BLD_*.glb`（7 个）                    | 阶段 2 建筑模型，见第 10 章                                                                                                                              |
| `tools/build-buildings.mjs`                   | 建筑生成器（模型 + 摆放）                                                                                                                                |
| `tools/check-buildings.mjs`                   | 建筑自检（重新解析 GLB / JSON / 地形，23 项）                                                                                                            |
| `tools/validate-models.mjs`                   | gltf-validator 校验（需要临时安装的包）                                                                                                                  |
| `tools/render-buildings.mjs`                  | 建筑预览（自写 z-buffer 光栅器 + Chrome 文字标注）                                                                                                       |
| `tools/lib/mesh.mjs`                          | 网格原语：lathe / hexa / extrude + 变换 / 镜像 / 合并                                                                                                    |
| `tools/lib/glb.mjs`                           | GLB 读写（写出与重新解析）                                                                                                                               |
| `tools/lib/texgen.mjs`                        | 程序化可平铺石质贴图（baseColor / normal / ORM）                                                                                                         |
| `tools/lib/model-spec.mjs`                    | 文档 §3 / §4 / §5.1 的建筑规格（自检脚本独立重写）                                                                                                       |

命令：`npm run all`（地形 build → check → preview，再建筑 build → check → preview，再单位 / 草丛 build → check → preview）。零依赖，Node ≥ 22.2（`zlib.crc32`），实测 v24.14.1。预览的 `.png`：地形那两张由本机 Chrome / Edge 无头栅格化 SVG 得到；建筑与单位那四张由自写光栅器出图、文字标注再走 Chrome，找不到浏览器时只出无标注的图。

### 9.2 实测数字

| 项               | 实测                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------- |
| 高度范围         | -14.48 ~ +18.81 m（步长 0.61 mm，uint16 无饱和）                                          |
| 可走面积         | mask 6944 m² + 桥面 192 m²                                                                |
| 坡道倾角         | R1 14.93°，R2 / R3 17.74 ~ 17.77°                                                         |
| 可走单元最大倾角 | 24.34°（R2 坡脚与侧墙的过渡格）                                                           |
| 崖倾角           | 57.99°（1.6 m 台阶）~ 87.14°（峡谷壁）                                                    |
| 连通             | mask 1 个分量（经两侧浅滩）；mask ∪ 桥面 1 个分量                                         |
| 最窄可走列       | 10 m（R1 坡道顶，x ≈ ±87.5）；河道列 34 m（桥面 8 + 两侧浅滩）                            |
| 寻路             | 浅滩 1.6× 代价下，两座 outer_2（x = ∓34，z = 0）之间最短路走桥面：68.00 vs 只走浅滩 88.94 |
| 对称             | 可玩区高度 / 权重 / mask 零偏差；背景噪声最大不对称 1.60 m                                |
| 镜头             | 近侧走廊外比同列地面低 ≥ 6.06 m；远侧先升 ≥ 4.10 m；边缘 +17.0 ~ +18.8 / -14.5 ~ -13.5    |
| 水体             | 岸坡出水点 \|x\| ≈ 13.88；涉水 0.60 m；桥面净空 1.00 m；瀑布 -1.0 → -7.658                |
| 权重覆盖         | dirt 11.1% / grass 21.1% / rock 62.6% / flagstone 5.3%                                    |

### 9.3 自检覆盖

59 项全过（`node tools/check-terrain.mjs`，退出码 0）：文件格式、PNG ↔ raw 逐字节一致、值域、布局常量 vs 文档表、高程分级、三条坡道、11 条崖线、walkable 规则双向复核、桥面与 mask 零重叠、连通与出生点、Dijkstra 寻路、8 片草丛、文档 §3 的 16 座建筑落位、对称、权重和与覆盖、镜头遮挡、水体、JSON 契约。文档里的分级 / 走廊数字在自检脚本里独立重写了一遍，用来交叉验证 `layout.mjs` 的常量。

### 9.4 阶段 1 改掉的设计细节

1. **瀑布位置** z ≈ 20 → z = 18（浅滩外沿 = 走廊边界）。
2. **可玩全长** 224 m → 232 m（|x| ≤ 116，原数字算错了）。
3. **水面平面** x ∈ [-12, 12] → [-16, 16]：岸坡在 |x| ≈ 13.9 才出水，铺到 12 会在岸边留一条干沟。
4. **岩石过渡带** 改成 `smoothstep(0.10, 0.20)`：引擎按中心差分读坡度，1.6 m 台阶只读到 0.22，按 0.14–0.32 的带子只有四成岩石。
5. **中央开阔区** x = ±22 这一列归开阔区（原来按主路算，开阔区边上的草丛落在不可走格里）。
6. **权重和** 量化后强制归一到 255（四个 0.25 会变成 64 × 4 = 256）。
7. **sun.direction** 导出前归一化（设计值 0.3 / 0.76 / 0.58 的长度是 1.002）。
8. **导航口径**：桥面单元要 OR 进 `walkableSampler`；浅滩加价要带 mask 条件，否则桥面单元也会被加价。

## 10. 阶段 2 产出与自检（已完成）

### 10.1 文件

| 文件                         | 内容                                                                |
| ---------------------------- | ------------------------------------------------------------------- |
| `models/BLD_tower_outer.glb` | 外塔，984 三角面，高 7.7 m，贴图 1024² × 3                          |
| `models/BLD_tower_base.glb`  | 基地塔，1040 三角面，高 9.6 m，贴图 1024² × 3                       |
| `models/BLD_crystal.glb`     | 水晶，708 三角面，高 5.6 m，贴图 1024² × 3                          |
| `models/BLD_nexus.glb`       | 基地主水晶，928 三角面，高 7.0 m，贴图 2048² × 3                    |
| `models/BLD_base_wall.glb`   | 基地后墙，396 三角面，36.0 × 5.9 × 2.0 m，贴图 1024² × 3            |
| `models/BLD_spawn.glb`       | 出生点，408 三角面，高 2.2 m，贴图 512² × 3                         |
| `models/BLD_bridge.glb`      | 石桥，412 三角面，32.0 × 2.8 × 10.0 m（含翼墙压顶），贴图 1024² × 3 |
| `preview/models-sheet.png`   | 7 个模型：正面 + 3/4 视图、挂点、贴图样张                           |
| `preview/lane-buildings.png` | 17 条摆放的俯视 + 正视立面                                          |

未压缩 GLB 合计 4.36 MB（其中贴图 3.97 MB）；`scene.json` 的 `placements` 17 条、`meta.stage = phase-2-buildings`、`meta.version = 1.2`。

### 10.2 实测数字

| 项             | 实测                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------- |
| 三角面         | 984 / 1040 / 708 / 928 / 396 / 408 / 412，合计 4876（上限合计 50k）                      |
| 顶点           | 2288 / 2424 / 1648 / 2172 / 792 / 968 / 840（每个面独立顶点，不共享）                    |
| 壳             | 179 个封闭壳，全部水密、有向体积为正                                                     |
| 挂点           | 11 个（塔 3 + 水晶 / 基地 2 + 出生点 1），JSON 世界坐标与模型逐一吻合                    |
| 占地           | 塔 r 2.20 / 水晶 r 3.00 / 基地 r 4.00 / 后墙 36.0 × 2.0 / 出生点 r 1.80 / 桥 32.0 × 10.0 |
| 摆放           | 17 条；368 个占地单元全部可走；16 座建筑地面高度与高度图一致                             |
| 桥             | 桥面多边形内高于 y = 0 的三角形 0；y = 0 的桥面三角形 2；压在可走格的顶点 0              |
| gltf-validator | 7 个模型 0 error；每个模型 1 条 warning（切线空间，设计内）                              |

### 10.3 自检覆盖

`node tools/check-buildings.mjs` → 23 / 23（退出码 0），全部基于重新解析的导出文件：

- **文件**：GLB 头部、JSON chunk 可解析、BIN 长度与 `buffers[0].byteLength` 一致。
- **契约**：无扩展 / 无外部 URI、属性集合（无 TANGENT）、索引范围与 POSITION min/max、4 字节对齐与无交错、内嵌 PNG 的尺寸与通道、REPEAT 采样器、材质集合与 `_team` 槽位只有因子。
- **几何**：按位置焊接后的水密性（每条边恰好两个三角形、方向相反）、有向体积为正、绕向与顶点法线一致、法线单位长度、无退化三角形。
- **落位**：底面贴地、顶面高度区间、包围盒与占地、挂点是空节点且坐标符合规格。
- **预算**：三角面上限、整包体积。
- **摆放**：17 条 / id 唯一 / 模型文件存在 / 7 个模型都被引用、红蓝镜像、地面高度、占地可走、挂点世界坐标、桥面与摆放互指、出生点与 `scene.spawns` 一致、`meta.stage`、桥面无遮挡且不压可走格。

`node tools/validate-models.mjs`（gltf-validator）→ 7 个模型 0 error。引擎侧 `inspectGltfAsset` 没跑（没有引擎仓库）。

### 10.4 阶段 2 定下的细节

1. **阵营色槽位**叫 `mat_team`（材质名带 `_team` 后缀），只有 `baseColorFactor`；默认导出中性灰，引擎按 `meta.teamColors` 替换。
2. **每个模型一套贴图**（baseColor + normal + ORM），不共用图集：建筑 7 套 = 21 张，装饰 / 植被在阶段 3 共用 1 套，正好卡 24 张预算。
3. **桥的 y = 0 是桥面顶面**；桥墩伸到河床 -1.6。翼墙压顶（|x| ∈ [12, 16]）的范围由导出的 `walkable.png` 推出——那一格连续不可走的那一段。
4. **桥的摆放与桥面互指**：`surfaces[0].placementId = "bridge"`，摆放条目里 `surface: "bridge_deck"`，避免同一个模型被实例化两次。
5. **出生点没有占地**（纯装饰），桥的 `footprint` 也是 `null`——桥面走 `surfaces`。
6. **贴图法线按 glTF 约定**（+Y 沿图像上方）；引擎用屏幕空间余切帧时要确认是否需要翻转 Y。
7. **端墩比墙脚收 4 cm**：否则端墩与墙脚在 x = ±18 共用同一条底边，按位置焊接后会被算成重复边（自检抓到的第一处问题）。
8. **"压在可走格上"按严格内部判定**：顶点与三角形内 7 个采样点必须严格落在可走格内部，贴在格边界上的墙面不算——翼墙压顶的外沿正好在 z = ±5 这条边界上（自检抓到的第二处问题）。

### 10.5 阶段 2 之后的落位调整（v1.4 → v1.6）

外塔落位改过三次，当前状态见 §3 表：

- **v1.4**：外塔从 |x| = 26 / 46 挪到 40 / 66，outer_1 上水晶台地（y = 1.6，z = +9）。原因：四座外塔原来都贴着桥，桥头 14 m 内就有塔。
- **v1.5**：outer_2 从 z = -5 挪到 z = 0（主路中线）。原因：原来偏在 z = -5，离两侧走廊边界 9 m / 19 m，不居中。
- **v1.6**：两座外塔都回主路并居中——outer_2 |x| = 34、outer_1 |x| = 54，z = 0，间距 20 m。outer_1 离开台地是因为台地中线上是水晶（-72, 0，r = 3），居中后净距只剩 0.8 m 且堵住 R2 坡道口。
- **同步改动**：`tools/lib/layout.mjs` 的 `PLANNED_PLACEMENTS`；`tools/check-terrain.mjs` 的寻路端点跟着 outer_2 走（-23 / 22 → -40 / 40 → -34 / 34），否则"两座外塔之间"这句话和实际端点对不上；`scene.json` 由 `build-buildings.mjs` 重新生成（17 条摆放、34 个挂点世界坐标）。
- **复跑结果**：建筑自检 23 / 23、地形自检 59 / 59、gltf-validator 7 个模型 0 error；`preview/lane-buildings.png`、`preview/topdown*.{png,svg}`、`preview/lane-zoom.{png,svg}` 已重出。

## 11. 阶段 3 第一批产出与自检（单位 + 草丛，已完成）

### 11.1 文件

| 文件                                   | 内容                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `models/UNIT_minion_melee.glb`         | 近战小兵，680 三角面，8 节点，高 1.24 m，占地 r 0.5                                            |
| `models/UNIT_minion_ranged.glb`        | 远程小兵，524 三角面，7 节点，高 1.45 m，占地 r 0.5                                            |
| `models/UNIT_siege.glb`                | 攻城投石车，1960 三角面，7 节点，2.02 × 1.94 × 4.00 m，占地 r 2.6                              |
| `models/VEG_brush_a.glb` / `_b` / `_c` | 草丛 3 个变体，36 / 32 / 28 三角面（9 / 8 / 7 对面片），高 1.33 / 1.52 / 1.65 m                |
| `preview/units-sheet.png`              | 6 个模型：正面（挂点）/ 3/4 / 爆炸图（节点枢轴 + 父子连线）、图集样张与材质图例                |
| `preview/brush-lane.png`               | 车道俯视（8 片草丛 + 280 个实例）+ 草丛近景（52.7° 游戏视角 / 正交俯视，带小兵与投石车做比例） |
| `tools/build-units.mjs`                | 生成器（模型 + 图集 + 散点 + `scene.json` 的 `units` / `vegetation`）                          |
| `tools/check-units.mjs`                | 自检（重新解析 GLB / JSON / 地形，27 项）                                                      |
| `tools/render-units.mjs`               | 预览渲染（`tools/lib/raster.mjs`：自写 z-buffer + 逐像素 UV 采样 + alpha 测试 + 背面剔除）     |
| `tools/lib/unit-spec.mjs`              | 文档 §4 / §5.1 / §5.3 的单位与草丛规格（自检脚本独立重写）                                     |
| `tools/lib/atlas.mjs`                  | 1024² 图集（11 个分区）+ 部件 UV 映射 + 草丛面片                                               |

未压缩 GLB 合计 14.54 MB（图集 2.38 MB × 6 份，同名同字节）；`scene.json` 的 `units` 3 条、`vegetation` 3 条（280 个实例）、`meta.version = 1.3`、`meta.stage = phase-3-units-brush`。`glb.mjs` 扩了分件节点 / `alphaMode` / 贴图名之后重跑 `build-buildings.mjs`，7 个建筑 GLB 的 SHA256 与阶段 2 逐字节一致。

### 11.2 实测数字

| 项             | 实测                                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 三角面         | 680 / 524 / 1960 / 36 / 32 / 28，合计 3260（上限 1200 / 1200 / 2400 / 48 / 48 / 48）                                                                     |
| 顶点           | 1532 / 1192 / 4128 / 72 / 64 / 56                                                                                                                        |
| 节点           | 近战 8、远程 7、投石车 7、草丛 1；31 个 primitive、25 个网格、9 个挂点                                                                                   |
| 壳             | 单位 105 个壳全部水密、有向体积为正                                                                                                                      |
| 图集           | 1024² × 3（baseColor 669 KB / ORM 600 KB / normal 1168 KB）；11 个分区全部用到，3116 个三角形不跨分区                                                    |
| 尺寸           | 近战高 1.24 m（包围盒 r 0.47 / 占地 0.5），远程 1.45 m（0.42 / 0.5），投石车 1.94 m（2.45 / 2.6），草丛 1.33 / 1.52 / 1.65 m（1.00 / 0.90 / 0.95 / 1.3） |
| 草丛实例       | brush_a 108 / brush_b 82 / brush_c 90，共 280；8 片草丛 45 / 55 / 20 / 20（蓝红对称）                                                                    |
| gltf-validator | 13 个模型 0 error；warning 全是无 TANGENT（设计内）                                                                                                      |

### 11.3 自检覆盖

`node tools/check-units.mjs` → 27 / 27（退出码 0），全部基于重新解析的导出文件：

- **文件**（2）：6 个 GLB 头部合法、声明长度 = 文件长度；JSON chunk 可解析、BIN 长度一致。
- **契约**（6）：无扩展 / 无外部 URI、属性集合（无 TANGENT）、索引范围与 POSITION min/max、4 字节对齐与无交错、内嵌 PNG 的尺寸与通道（baseColor RGBA8、normal / ORM RGB8）、材质集合与 `mat_brush` 的 MASK 0.5 单面。
- **图集**（4）：6 个 GLB 的 3 张图同名同字节（按唯一图像计 3 张）；11 个分区都有内容且平均色互不相同、只有草分区带 alpha、透明像素的 RGB 是草色；未用分区是中性灰 / 平面法线 / 非金属；UV 全落在内缩矩形里且三角形不跨分区。
- **节点**（5）：根节点 = 模型名且无网格、节点名不重复；节点集合与父子关系符合规格；节点只有平移且沿父链累加 = 规格枢轴（±0.1 mm）；每个有网格的节点一个 mesh、名字正确；挂点是空节点且坐标符合规格。
- **几何**（3）：单位每个节点的网格按材质焊接后水密、有向体积为正、绕向与顶点法线一致；草丛每片 = 4 顶点 6 索引的四边形、正反成对（顶点重合、绕向相反、法线相同）、法线朝上偏置、底边贴地。
- **预算**（2）：三角面上限、整包体积。
- **尺寸**（1）：底面贴地、顶面在规格区间内、包围盒在占地半径内。
- **scene.json**（4）：`meta` 标记阶段 3；`units[]` 3 条与规格一致；`vegetation[]` 3 条模型存在、实例非空；实例落在对应 brush 多边形内（离边 ≥ 0.3 m）、y 与高度图一致、rotY / scale 在范围内。

`node tools/validate-models.mjs`（gltf-validator）→ 13 个模型 0 error。引擎侧 `inspectGltfAsset` 没跑（没有引擎仓库）；法线贴图 Y 轴朝向仍未验证。

### 11.4 阶段 3 第一批定下的细节

1. **单位是静态模型 + 分件节点**，不做蒙皮 / 动画片段：节点只有平移，引擎按节点名做程序动画（6.12）。
2. **四种模型共用 1 套 1024² 图集**：贴图名统一 `LANE_atlas_*`，贴图总数仍是 24 张。UV 按部件主轴（PCA）当 U、V = U × N（不镜像），窗口随机偏移后映射进分区内缩 4 px 的矩形。
3. **草丛面片改成"正反成对 + 单面 MASK"**，不再用 `doubleSided: true`（原因见 6.9）。预览渲染里核对过：三个变体在正面 / 3/4 / 俯视三个视图下，正面与背面的三角形数都正好各半。
4. **草丛散点用抖动网格**（间距 1.05 m、抖动 0.35、离边 ≥ 0.3 m），抖动按到边距离收紧、不丢样本，所以实例数 = 网格数（9×5 / 11×5 / 4×5）；每片草丛独立随机序列（`seed + 多边形序号 × 17`），红蓝不共用序列。
5. **投石车静止姿势 = 装填姿势**（长臂在后下方），`socket_attack` 与 `projectile` 的枢轴同在弹药中心；甩臂动画由引擎做。
6. **自检与生成器共用 `unit-spec.mjs` 一个规格源**（与建筑用 `model-spec.mjs` 同 pattern），自检另从导出文件反推枢轴 / 挂点 / 散点网格。
7. 修掉的坑：轮心局部坐标的部件不能再减一次节点枢轴；同一 primitive 内不同壳不能有重合顶点（会破坏水密边检查）；散点与草丛布局的随机数改用 lowbias32（`rnd`）——texgen 风格的 `hash` 在小整数键上分布不匀（图集内部的噪声 hash 还没换，观感靠预览图确认）。
