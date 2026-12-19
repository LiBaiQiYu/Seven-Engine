# Trisolaris · Seven Engine Three-Body Observatory

Standalone, zero-external-asset WebGPU/WebGL2 Three-Body system showcase powered by Seven-Engine.

- **Physics**: Deterministic `Float64` 4th-order Yoshida symplectic integrator with adaptive substepping, analytic mutual stellar occultation, radiative equilibrium thermodynamics, 6 Trisolaran Era states, Roche-limit tidal stress, and cloned Butterfly Effect ghost trajectory comparison.
- **High-Performance Art Direction**:
  - 3 independent procedural spectral stars (`B2` blue-white supergiant, `G2` golden photosphere, `M1` crimson dwarf) with scrolling seamless 3D-noise photosphere emissive maps, Fresnel chromosphere rims, and 6-instance half-res optical diffraction halos (zero per-frame particle billboard traversal).
  - 4-map PBR Trisolaran planet (`albedo` + `normal` + `metallicRoughness` ocean sun-glints + tectonic magma/city-light `emissive`) wrapped in a rotating 3D cyclone cloud & Rayleigh atmosphere shell.
  - 3-mode camera (`Barycenter Astrolabe` / `Planet Follow` / `Trisolaris Surface Sky View` with volcanic basalt caldera & obsidian monolith), event-driven Roche tidal disruption debris streams, and one-key clean gallery mode (`H`).

```bash
pnpm demo:three-body
```
