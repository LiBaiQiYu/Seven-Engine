# 流体与水体渲染系统 API 指南（`@ure/water` + ADR-0017）

本系统由平台无关仿真包 `@ure/water` 与渲染管线（`WaterRenderPass`、`shadingModel: 'water'`、`UnderwaterConfig`）组成，提供完整的 3D 动态水体与水下视角能力：

- **Gerstner 动态波形**（4 组定向摆线波，CPU/GPU 数值严格一致）
- **多尺度波浪法线混合**（Gerstner 解析宏法线 + 双层交叉滚动细节法线 + 实时交互涟漪法线，Whiteout 混合）
- **Fresnel 反射**（水上 Schlick 反射 + GGX 太阳高光闪烁；水下 Snell 窗口与全内反射）
- **屏幕空间折射与色散**（基于只读 `sceneCopyTarget` 颜色+深度快照与前景深度保护）
- **RGB Beer-Lambert 水深颜色衰减**（红/绿/蓝三通道波长吸收）
- **3D 世界空间水底焦散**（由 `invViewProjection` + 深度缓冲重建水底世界坐标并投射动态 Voronoi 色散焦散）
- **双源水面泡沫**（浪尖 Jacobian 白沫 + 岸线/礁石周期拍岸浪花 + 交互涟漪泡沫）
- **水面与岸边交互**（`WaterRippleField` 2D 波动方程、地形岸线反射与波幅衰减、点击/浮动物体涟漪）
- **水下视角后处理**（水下 Beer-Lambert 距离雾、水底焦散、水下阳光光柱与液态镜头微颤）

---

## 1. 创建动态波面与岸线交互场（`@ure/water`）

```ts
import { WaterRippleField, WaterSurface, createWaterGridMesh } from '@ure/water';

// 1. 构建 2D 涟漪与岸线交互场，并从地形高度图烘焙岸线深度遮罩
const ripples = new WaterRippleField({
  resolution: 64,
  minX: -22,
  minZ: -22,
  sizeX: 44,
  sizeZ: 44,
});
ripples.bakeShorelineFromHeightmap((x, z) => heightmap.getHeightAt(x, z), 0, 2.6);

// 2. 构建 4 组 Gerstner 动态波面（预设：'calmLake' | 'coastal' | 'stormyOcean' | 'stylizedRiver'）
const water = new WaterSurface({
  baseLevel: 0,
  preset: 'coastal',
  chopScale: 1.0,
  shoreWaveDamping: 0.82,
  rippleField: ripples,
});

// 3. 创建细分水体网格（自动扩展垂直 AABB，防止高波峰被错误视锥裁剪）
const waterMesh = createWaterGridMesh({
  id: 'ocean-grid',
  width: 64,
  depth: 64,
  segmentsX: 112,
  segmentsZ: 112,
});
```

---

## 2. 绑定水体材质与每帧同步（`@ure/renderer-core`）

```ts
import { Material } from '@ure/renderer-core';

const interactionPixels = new Uint8Array(64 * 64 * 4);
ripples.packInteractionTexture(interactionPixels);
const interactionTex = renderer.uploadTexture({
  id: 'water-interaction',
  width: 64,
  height: 64,
  format: 'rgba8',
  data: interactionPixels,
  minFilter: 'linear',
  magFilter: 'linear',
});

const waterMat = new Material({
  id: 'mat:ocean',
  shadingModel: 'water',
  water: {
    shallowColor: { r: 0.05, g: 0.62, b: 0.66, a: 1 },
    deepColor: { r: 0.012, g: 0.1, b: 0.24, a: 1 },
    absorptionRgb: [0.46, 0.155, 0.072],
    causticsIntensity: 1.25,
    foamShoreWidth: 1.35,
    foamShoreIntensity: 1.2,
    interactionTexture: interactionTex,
    interactionBounds: [-22, -22, 44, 44],
  },
});

// 每帧更新：推进涟漪方程、同步 Gerstner Uniform 与水下相机状态
ripples.step(dt);
ripples.packInteractionTexture(interactionPixels);
renderer.updateTexture('water-interaction', interactionPixels);

waterMat.water!.time = simTime;
water.packUniforms(waterMat.water!.gerstnerWaves, waterMat.water!.gerstnerParams);

const surfaceY = water.sampleHeightAt(camera.position.x, camera.position.z, simTime);
renderer.environment.underwater.enabled = true;
renderer.environment.underwater.waterLevel = surfaceY;
renderer.environment.underwater.submersion = Math.max(
  0,
  Math.min(1, (surfaceY - camera.position.y + 0.08) / 0.28),
);
renderer.environment.underwater.time = simTime;
```

---

## 3. 浮力与入水交互

```ts
// 零 GC 阿基米德浮力与水阻采样（可接入任意物理刚体或漂浮控制器）
water.sampleBuoyancyAcceleration(bodyPos, bodyVel, bodyRadius, simTime, outAcc);

// 点击水面或物体入水时注入圆形扩散涟漪与泡沫
ripples.addImpulse(worldX, worldZ, 2.2, 0.95, 1.0);
```

---

## 4. 实时演示

运行完整海岸/礁石/水下沉没遗迹综合演示：

```bash
pnpm demo:fluid
```

- 按 **`1` / `2` / `U`** 在海岸全景、浅滩礁石与**水下视角**之间平滑切换；
- **左键点击水面**实时投放交互涟漪与软粒子水花；
- 面板支持实时切换 **平缓湖面 / 热带海岸 / 狂风暴浪** 波谱并调节波浪陡度、焦散强度、泡沫强度与太阳仰角。
