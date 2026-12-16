// P4 Workload C (Negative Sample): Compute shader with GroupMemoryBarrierWithGroupSync() in Slang.

[[vk::binding(0, 0)]]
RWStructuredBuffer<float> buf;

groupshared float sharedTile[64];

[shader("compute")]
[numthreads(64, 1, 1)]
void cs_main(uint3 lid : SV_GroupThreadID, uint3 gid : SV_DispatchThreadID) {
  sharedTile[lid.x] = buf[gid.x];
  GroupMemoryBarrierWithGroupSync();
  uint partner = lid.x ^ 1u;
  buf[gid.x] = 0.5 * (sharedTile[lid.x] + sharedTile[partner]);
}
