// P4 Workload C (Negative Sample): Compute shader with workgroupBarrier() & storage buffer.
// Per ADR-0081, WebGL2 (GLSL ES 3.00) must reject this cleanly rather than silently dropping sync.

@group(0) @binding(0) var<storage, read_write> buf: array<f32>;
var<workgroup> sharedTile: array<f32, 64>;

@compute @workgroup_size(64, 1, 1)
fn cs_main(@builtin(local_invocation_id) lid: vec3<u32>, @builtin(global_invocation_id) gid: vec3<u32>) {
  sharedTile[lid.x] = buf[gid.x];
  workgroupBarrier();
  let partner = lid.x ^ 1u;
  buf[gid.x] = 0.5 * (sharedTile[lid.x] + sharedTile[partner]);
}
