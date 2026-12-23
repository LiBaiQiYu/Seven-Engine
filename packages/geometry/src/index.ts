export {
  type IndexArray,
  type PrimitiveTopology,
  type SkinningVertexData,
  VERTEX_ATTRIBUTE_LOCATIONS,
  type VertexAttributeDesc,
  type VertexBufferData,
  type VertexComponentType,
  type VertexSemantic,
} from './types';

export {
  Mesh,
  MeshPrimitive,
  type MeshPrimitiveInit,
  computeVertexBufferBounds,
  createIndexArray,
  createInterleavedVertexBuffer,
  packSkinningBuffer,
} from './mesh';

export {
  type BoxOptions,
  type PlaneOptions,
  type SpriteQuadOptions,
  createBoxGeometry,
  createPlaneGeometry,
  createSpriteQuadGeometry,
} from './primitives-flat';

export {
  type CapsuleOptions,
  type ConeOptions,
  type CylinderOptions,
  type SphereOptions,
  createCapsuleGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createSphereGeometry,
} from './primitives-curved';

export { type Vec2Point, signedArea2D, triangulatePolygon2D } from './earcut';

export {
  type ExtrudeShapeOptions,
  circleLoop2D,
  extrudeShape2D,
  rectLoop2D,
  roundedRectLoop2D,
} from './extrude-shape';

export {
  type MeshRayHit,
  computeVertexNormals,
  intersectMeshRay,
  mergeMeshPrimitives,
  mergeMeshes,
  transformMeshPrimitive,
} from './mesh-ops';

export {
  type RoundedBoxOptions,
  type TorusOptions,
  type TubeOptions,
  createRoundedBoxGeometry,
  createTorusGeometry,
  createTubeGeometry,
} from './primitives-advanced';

export {
  type ArcLengthSamples,
  type Vec3Point,
  resamplePolylineUniform,
  sampleCatmullRom3,
  sampleFilletPolyline,
  sampleQuadraticBezier3,
} from './curves';

export { type MeshBVH, buildMeshBVH, intersectMeshBVH, refitMeshBVH } from './bvh';

export {
  type ExtendedVertexInputs,
  cleanDegenerateTriangles,
  createExtendedVertexBuffer,
  createWireframeIndices,
  generateTangents,
  quantizeNormalizedAttribute,
} from './vertex-utils';
export { countMeshLineSegments, createWireframeMesh } from './wireframe';

export {
  computeBoxUV,
  computeCylindricalUV,
  computePlanarUV,
  scaleUV,
  weldVertices,
} from './uv-weld';

export {
  arcPoints2D,
  clipPolygon2D,
  cubicBezier2D,
  generateGridMatrices,
  generateLinearStackMatrices,
  quadraticBezier2D,
  svgPathToLoops2D,
} from './shape-2d';

export {
  type LatheOptions,
  type LoftOptions,
  createLatheGeometry,
  createLoftGeometry,
} from './lathe-loft';

export { computeCreasedNormals, subdivideMeshMidpoint } from './mesh-normals';

export { type ConvexHullResult, OBB, computeConvexHull } from './bounds-advanced';

export {
  type SceneTLASHit,
  type SceneTLASInstance,
  createTLASInstance,
  intersectSceneTLAS,
} from './tlas';

export {
  type CsgOp,
  type CsgOptions,
  CsgSolid,
  computeMeshSignedVolume,
  csgIntersect,
  csgOperation,
  csgSubtract,
  csgUnion,
} from './csg';
export {
  CsgBspNode,
  type CsgPlane,
  type CsgPolygon,
  type CsgVec2,
  type CsgVec3,
  type CsgVertex,
} from './csg-bsp';
export {
  MeshSurfaceSampler,
  type MeshSurfaceSamplerOptions,
  type SurfacePixelBuffer,
  type SurfacePixelSampleOptions,
  type SurfaceSample,
  createSurfaceSample,
  samplePixelBuffer,
} from './surface-sampler';
