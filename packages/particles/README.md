# `@ure/particles`

Universal Realtime Engine 低耦合、零 GC 高性能粒子系统（URE-TD-001 §14，ADR-0009）。

## 职责与边界

- **核心能力**：`ParticleEmitter`（点/球/圆锥/盒发射、连续速率与 `burst` 爆发、生命周期、速度/加速度/阻力、Color & Size Over Lifetime 曲线、Sprite Sheet 序列帧动画、相机公告板/拉伸公告板、地面与可插拔碰撞反弹）、零分配 SoA 紧凑 GPU 实例缓冲（`PARTICLE_INSTANCE_FLOATS = 12`）、自动响应移动端 `QualityProfile.maxParticles` 预算缩放的 `ParticleSystem` 与 `ParticleModule`（`PARTICLES_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math` 与 `@ure/core`，零 Scene / Renderer / Physics / Animation / Terrain / DOM 耦合。
