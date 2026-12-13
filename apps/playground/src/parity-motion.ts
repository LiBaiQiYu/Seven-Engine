import { createSphereGeometry, Mesh, MeshPrimitive } from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type MeshHandle,
} from '@ure/renderer-core';

export interface MotionSettings {
  shift: boolean;
  bend: boolean;
  batchShadow: boolean;
  skinShadow: boolean;
}

export function createMotion(renderer: ForwardRenderer, box: MeshHandle) {
  const instanceCount = 11;
  const batch = {
    id: 'tiles-row',
    mesh: box,
    material: new Material({ id: 'enamel', roughness: 0.37 }),
    instanceCount,
    instanceData: new Float32Array(instanceCount * MESH_INSTANCE_FLOATS),
    version: 0,
    castShadow: true,
  };
  const primitive = createSphereGeometry({ widthSegments: 48, heightSegments: 32, radius: 1 })
    .primitives[0];
  if (!primitive) throw new Error('Missing sphere geometry');
  const joints = new Uint16Array(primitive.vertexCount * 4),
    weights = new Float32Array(joints.length);
  for (let i = 0; i < primitive.vertexCount; i++) {
    const x = primitive.vertices.data[(i * primitive.vertices.strideBytes) / 4] ?? 0;
    const right = Math.min(1, Math.max(0, 0.5 + x * 2));
    joints[i * 4 + 1] = 1;
    weights[i * 4] = 1 - right;
    weights[i * 4 + 1] = right;
  }
  const rig = new Mesh('hinge', 'hinge', [
    new MeshPrimitive({
      id: 'hinge0',
      vertices: primitive.vertices,
      indices: primitive.indices,
      skinning: { joints, weights },
    }),
  ]);
  const pose = new Float32Array(32);
  const item = {
    mesh: renderer.uploadMesh(rig),
    material: new Material({
      id: 'brass',
      baseColor: { r: 0.96, g: 0.52, b: 0.07, a: 1 },
      metallic: 0.48,
    }),
    worldMatrix: new Matrix4()
      .makeTranslation(0, -1.04, -0.57)
      .multiply(new Matrix4().makeScale(1.5, 0.16, 0.16)),
    jointMatrices: pose,
    castShadow: true,
  };
  const joint = new Matrix4(),
    axis = new Vector3(0, 0, 1),
    rotation = new Quaternion(),
    unit = new Vector3(1, 1, 1);
  const position = new Vector3(),
    color = { r: 0, g: 0, b: 0, a: 1 };
  let shifted: boolean | undefined;
  return {
    item,
    batches: [batch],
    update(options: MotionSettings) {
      batch.castShadow = options.batchShadow;
      item.castShadow = options.skinShadow;
      const angle = options.bend ? 0.51 : 0;
      // Joint transforms in bind space, both hinged at the local origin.
      pose.set(joint.compose(Vector3.ZERO, rotation.fromAxisAngle(axis, -angle), unit).elements);
      pose.set(joint.compose(Vector3.ZERO, rotation.fromAxisAngle(axis, angle), unit).elements, 16);
      if (shifted === options.shift) return;
      shifted = options.shift;
      for (let i = 0; i < instanceCount; i++) {
        const phase = i * 0.85 + (shifted ? Math.PI : 0);
        position.set((i - 5) * 0.43, 1.15 + Math.sin(phase) * 0.12, -0.35);
        color.r = 0.52 + 0.44 * Math.cos(i * 0.48);
        color.g = 0.46 + 0.38 * Math.sin(i * 0.55);
        color.b = 0.48 - 0.46 * Math.cos(i * 0.48);
        packMeshInstanceTRS(
          batch.instanceData,
          i,
          position,
          0.5 * Math.sin(phase),
          0.25,
          0.29 + 0.09 * Math.cos(phase),
          0.22,
          color,
        );
      }
      batch.version++;
    },
  };
}
