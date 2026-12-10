# Elevation Vision, Animation State Machine & Tactical Camera API（ADR-0013）

本文档覆盖 `ADR-0013` 引入的四项通用引擎核心能力及其在可玩 3D 垂直切片 `apps/examples/elevation-arena` 中的组合用法。

---

## 1. `@ure/animation` — `AnimationStateMachine`

基于参数（`float` / `bool` / 一次性 `trigger`）驱动 `AnimationPlayer.crossFadeTo(...)` 的零分配骨骼动画状态机：

```ts
import { AnimationStateMachine } from '@ure/animation';

const fsm = new AnimationStateMachine(player)
  .addState({ name: 'Idle', clipId: 'Idle', wrapMode: 'loop' })
  .addState({ name: 'Walk', clipId: 'Walk', wrapMode: 'loop', speed: 1.35 })
  .addState({ name: 'Wave', clipId: 'Wave', wrapMode: 'once' })
  .addTransition({
    from: 'Idle',
    to: 'Walk',
    duration: 0.14,
    condition: (p) => p.getBool('isMoving'),
  })
  .addTransition({
    from: 'Walk',
    to: 'Idle',
    duration: 0.18,
    condition: (p) => !p.getBool('isMoving'),
  })
  .addTransition({
    from: '*',
    to: 'Wave',
    trigger: 'wave',
    priority: 10,
    duration: 0.12,
  })
  .addTransition({
    from: 'Wave',
    to: 'Idle',
    hasExitTime: true,
    exitTime: 0.72,
    duration: 0.2,
  })
  .start('Idle');

// 每帧驱动（零临时对象分配）
fsm.setBool('isMoving', moved);
fsm.update(deltaTime);
```

---

## 2. `@ure/camera` — `TopDownCameraController`

俯视角/斜 45° 战术相机控制器，支持世界边界约束平移、缩放联动俯仰角微调与可切换的平滑目标跟随锁：

```ts
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';

const ctrl = new TopDownCameraController({
  target: { x: 0, y: 0, z: 0 },
  pitch: 0.92,
  distance: 15.5,
  minDistance: 7.5,
  maxDistance: 30,
  bounds: { minX: -14, maxX: 14, minZ: -14, maxZ: 14 },
});

ctrl.update(camera, { moveX, moveZ, panDeltaX, panDeltaY, zoomDelta }, dt, heroPos, isLocked);
```

---

## 3. `@ure/terrain` — 三维通视与高地视域场

- `checkHeightmapLineOfSight(heightmap, ax, ay, az, bx, by, bz, options?)`：精确三维视线步进检测，支持外部障碍物高度回调 `extraHeightAt(x, z)`（柱子、树林、城墙）。
- `HeightmapViewshedSolver`：预分配 `Float32Array` 网格的高性能零 GC 视域求解器：

```ts
import { HeightmapViewshedSolver } from '@ure/terrain';

const solver = new HeightmapViewshedSolver(heightmap, {
  gridWidth: 80,
  gridHeight: 80,
  extraHeightAt: (x, z) => obstacleHeight(x, z),
});

const visibility = solver.evaluate([
  { x: hero.x, z: hero.z, radius: 9.2, eyeHeight: 0.9, maxElevationGain: 1.05 },
  { x: ward.x, z: ward.z, radius: 9.8, eyeHeight: 1.15, maxElevationGain: 1.15 },
]);

const canSeeEnemy = solver.isVisible(enemy.x, enemy.z, 0.28);
```

---

## 4. `@ure/renderer-core` / WebGL2 / WebGPU — `updateTexture` 与 `WorldOverlayConfig`

- `renderer.updateTexture(id, rgbaBytes)`：在 WebGL2（`gl.texSubImage2D`）与 WebGPU（`device.queue.writeTexture`）中执行原地零重分配纹理更新，并在 `webglcontextrestored` 后自动恢复最新内容。
- `renderer.environment.worldOverlay`（`WorldOverlayConfig`，默认 `enabled: false`）：按世界 `XZ` 坐标双线性采样动态 `RGBA8` 遮罩贴图：
  - `R` 通道：通用光照/可见度调制 `[0, 1]`（结合 `minBrightness`、`desaturation`、`unseenTint`）。
  - `G` 通道：主高亮指示强度 `[0, 1]`（叠加 `highlightColor`，如视野圈、点击脉冲）。
  - `B` 通道：辅助强调强度 `[0, 1]`（叠加 `accentColor`，如石阶斜坡、守卫范围圈）。

---

## 5. 可玩垂直切片：`apps/examples/elevation-arena`

```bash
pnpm demo:arena        # 启动开发服 http://127.0.0.1:5174/
pnpm demo:arena:build  # 生产构建
pnpm demo:arena:preview # 本地预览 http://127.0.0.1:4174/
```
