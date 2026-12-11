# @ure/nav

Headless, zero-GC 2.5D navigation, pathfinding, flow-field, and reciprocal crowd avoidance subsystem for Universal Realtime Engine (URE, ADR-0027).

## Capabilities

- **`NavGrid`**: Compact typed-array walkability & movement-cost grid with reference-counted `O(r^2)` dynamic obstacle stamping/removal, nearest-walkable goal snapping, and supercover line-of-sight checks.
- **`NavPathfinder`**: Zero-allocation generation-stamped binary-heap A* with strict diagonal corner-cutting prevention, partial-path fallback, and LOS string-pulling path smoothing.
- **`FlowField`**: Fast single-goal Dijkstra integration & bilinear direction field for `O(1)` per-agent steering across hundreds of units.
- **`RvoCrowdSolver`**: Deterministic Reciprocal Velocity Obstacle local avoidance preventing head-on deadlocks and unit overlap in tight corridors.
- **`NavigationModule` / `NAV_TOKEN`**: Standard URE module registration without DOM, Renderer, Terrain, or Scene coupling.
