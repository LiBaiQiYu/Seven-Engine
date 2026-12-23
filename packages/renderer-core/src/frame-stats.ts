/** Per-pass CPU/GPU execution profile captured by `RenderGraph` with zero per-frame allocations (ADR-0019). */
export interface PassProfileEntry {
  readonly name: string;
  enabled: boolean;
  executed: boolean;
  cpuTimeMs: number;
  gpuTimeMs: number | null;
  drawCalls: number;
  triangles: number;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
}

export interface FrameRenderStats {
  drawCalls: number;
  shadowDrawCalls: number;
  triangles: number;
  lines: number;
  vertices: number;
  submittedObjects: number;
  culledObjects: number;
  /** Submissions rendered with a non-base LOD level from `RenderSubmissionItem.lods` (ADR-0127). */
  lodSelections: number;
  opaqueCalls: number;
  waterCalls: number;
  refractionCalls: number;
  distortionCalls: number;
  decalCalls: number;
  transparentCalls: number;
  instancedBillboardCalls: number;
  instancedBillboards: number;
  grassCalls: number;
  grassBlades: number;
  instancedMeshCalls: number;
  instancedMeshInstances: number;
  shadowResolution: number;
  shadowCascades: number;
  skyRendered: boolean;
  postProcessActive: boolean;
  taaActive: boolean;
  giActive: boolean;
  gpuMeshes: number;
  gpuTextures: number;
  gpuFramebuffers: number;
  geometryMemoryBytes: number;
  textureMemoryBytes: number;
  renderSubmitTimeMs: number;
  /** Async hardware GPU frame duration in ms (`null` when timing is disabled or unavailable). */
  gpuFrameTimeMs: number | null;
  gpuTimingSupported: boolean;
  renderTargetSwitches: number;
  framebufferCopies: number;
  activeRenderTargets: number;
  transientPoolHits: number;
  transientPoolMisses: number;
  sceneColorPyramidMips: number;
  passTimings: readonly PassProfileEntry[];
}

export function createEmptyFrameStats(): FrameRenderStats {
  return {
    drawCalls: 0,
    shadowDrawCalls: 0,
    triangles: 0,
    lines: 0,
    vertices: 0,
    submittedObjects: 0,
    culledObjects: 0,
    lodSelections: 0,
    opaqueCalls: 0,
    waterCalls: 0,
    refractionCalls: 0,
    distortionCalls: 0,
    decalCalls: 0,
    transparentCalls: 0,
    instancedBillboardCalls: 0,
    instancedBillboards: 0,
    grassCalls: 0,
    grassBlades: 0,
    instancedMeshCalls: 0,
    instancedMeshInstances: 0,
    shadowResolution: 0,
    shadowCascades: 0,
    skyRendered: false,
    postProcessActive: false,
    taaActive: false,
    giActive: false,
    gpuMeshes: 0,
    gpuTextures: 0,
    gpuFramebuffers: 0,
    geometryMemoryBytes: 0,
    textureMemoryBytes: 0,
    renderSubmitTimeMs: 0,
    gpuFrameTimeMs: null,
    gpuTimingSupported: false,
    renderTargetSwitches: 0,
    framebufferCopies: 0,
    activeRenderTargets: 0,
    transientPoolHits: 0,
    transientPoolMisses: 0,
    sceneColorPyramidMips: 0,
    passTimings: [],
  };
}

export function resetPerFrameStats(stats: FrameRenderStats): void {
  stats.drawCalls = 0;
  stats.shadowDrawCalls = 0;
  stats.triangles = 0;
  stats.lines = 0;
  stats.vertices = 0;
  stats.opaqueCalls = 0;
  stats.waterCalls = 0;
  stats.refractionCalls = 0;
  stats.distortionCalls = 0;
  stats.decalCalls = 0;
  stats.transparentCalls = 0;
  stats.instancedBillboardCalls = 0;
  stats.instancedBillboards = 0;
  stats.grassCalls = 0;
  stats.grassBlades = 0;
  stats.instancedMeshCalls = 0;
  stats.instancedMeshInstances = 0;
  stats.submittedObjects = 0;
  stats.culledObjects = 0;
  stats.lodSelections = 0;
  stats.shadowResolution = 0;
  stats.shadowCascades = 0;
  stats.skyRendered = false;
  stats.postProcessActive = false;
  stats.taaActive = false;
  stats.giActive = false;
  stats.renderTargetSwitches = 0;
  stats.framebufferCopies = 0;
  stats.sceneColorPyramidMips = 0;
}
