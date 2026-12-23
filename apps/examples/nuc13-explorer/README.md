# Intel NUC 13 Extreme · Seven Engine Dual-Backend 3D Explorer

Procedural WebGPU + WebGL2 interactive 3D teardown explorer for the **Intel NUC 13 Extreme (Raptor Canyon)**, ported to Seven Engine with zero external 3D assets.

> 模型设计来源于 **MiniMax M4** 模型实现。

- **Engine upgrades (ADR-0098 / ADR-0099)**: anisotropic texture filtering (`maxAnisotropy: 16`), material `polygonOffset`, `alphaMode: 'mask'` shadow cutout, transparent `InstancedMeshBatch` sorting, hardware `colorSpace: 'srgb'` mipmaps, `Material.clone()` + `createShadowMaterial`, and `@ure/geometry` ops (`extrudeShape2D`, `earcut`, `curves`, `MeshBVH`).
- **Dual-backend HDR studio rendering**: WebGPU default (with automatic WebGL2 fallback and `?backend=webgl2`), `bakeHdrEnvironmentAuto` GPU Compute IBL on WebGPU (`128×128`, 6 mips, CPU fallback on WebGL2), directional PCF shadows, transparent `shadow-only` studio catcher floor, ACES Filmic tone mapping, optional DOF, and sleek dual-channel airflow streamlines (cool intake → warm exhaust with curved multi-strand ghost lines and directional chevrons).
- **Futuristic glass HUD**: translucent frosted-glass floating header, tabbed control drawer (10 states / 11 cameras / 19 parts), auto-sizing inspector card, and centered bottom dock.

```bash
pnpm demo:nuc13
pnpm demo:nuc13:build
```
