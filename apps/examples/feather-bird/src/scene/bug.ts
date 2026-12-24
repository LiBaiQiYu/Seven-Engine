import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { ForwardRenderer, MeshHandle } from '@ure/renderer-core';
import { Material } from '@ure/renderer-core';
import { colorHex } from '../mathx';
import { addEllipsoid, buildStaticMesh, emptyStaticArrays } from './static-mesh';
import { vertexColorPbrMaterial } from './fx';
import { buildLineMesh } from './sketch';

export interface BugAssets {
  readonly bodyHandle: MeshHandle;
  readonly wingHandle: MeshHandle;
  readonly bodyWireHandle: MeshHandle;
  readonly wingWireHandle: MeshHandle;
  readonly bodyMaterial: Material;
  readonly wingMaterial: Material;
  readonly bodyMatrix: Matrix4;
  readonly wingMatrixA: Matrix4;
  readonly wingMatrixB: Matrix4;
  readonly pos: Vector3;
  readonly quat: Quaternion;
  readonly scale: Vector3;
  dispose(): void;
}

export interface BugOptions {
  readonly id: string;
  readonly bodyRadius: readonly [number, number, number];
  readonly bodyColor: number;
  readonly wingLength: number;
  readonly wingWidth: number;
  readonly wingColor: number;
  readonly wingAlpha: number;
  readonly wingY?: number;
}

/** Small flying bug: ellipsoid body + one reusable wing quad (two wing submissions rotated around Z). */
export function createBugAssets(renderer: ForwardRenderer, opts: BugOptions): BugAssets {
  const bodyArrays = emptyStaticArrays();
  const bodyColor = colorHex(opts.bodyColor);
  addEllipsoid(
    bodyArrays,
    { x: 0, y: 0, z: 0 },
    opts.bodyRadius[0],
    opts.bodyRadius[1],
    opts.bodyRadius[2],
    bodyColor,
    8,
    6,
  );
  const bodyMesh = buildStaticMesh(`${opts.id}.body`, bodyArrays);
  const bodyHandle = renderer.uploadMesh(bodyMesh);
  const bodyWireHandle = renderer.uploadMesh(buildLineMesh(bodyMesh));
  const bodyMaterial = vertexColorPbrMaterial(`${opts.id}.body.mat`, 0.55);

  const wingArrays = emptyStaticArrays();
  const wingWhite = colorHex(0xffffff);
  const y = opts.wingY ?? 0;
  const w = opts.wingLength;
  const h = opts.wingWidth;
  const wingPos = [
    [0, y - h / 2, 0],
    [w, y - h / 2, 0],
    [w, y + h / 2, 0],
    [0, y + h / 2, 0],
  ];
  for (let i = 0; i < 4; i++) {
    const p = wingPos[i];
    if (!p) continue;
    wingArrays.pos.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
    wingArrays.nor.push(0, 0, 1);
    wingArrays.col.push(1, 1, 1);
  }
  wingArrays.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
  wingArrays.idx.push(0, 2, 1, 0, 3, 2);
  // Keep vertex color white; actual tint lives in the material base colour.
  void wingWhite;
  const wingMesh = buildStaticMesh(`${opts.id}.wing`, wingArrays);
  const wingHandle = renderer.uploadMesh(wingMesh);
  const wingWireHandle = renderer.uploadMesh(buildLineMesh(wingMesh));
  const wc = colorHex(opts.wingColor);
  const wingMaterial = new Material({
    id: `${opts.id}.wing.mat`,
    shadingModel: 'unlit',
    baseColor: { r: wc.r, g: wc.g, b: wc.b, a: opts.wingAlpha },
    alphaMode: 'blend',
    blendMode: 'alpha',
    doubleSided: true,
    depthTest: true,
    depthWrite: false,
    castShadow: false,
    receiveShadow: false,
  });

  return {
    bodyHandle,
    wingHandle,
    bodyWireHandle,
    wingWireHandle,
    bodyMaterial,
    wingMaterial,
    bodyMatrix: new Matrix4(),
    wingMatrixA: new Matrix4(),
    wingMatrixB: new Matrix4(),
    pos: new Vector3(),
    quat: new Quaternion(),
    scale: new Vector3(1, 1, 1),
    dispose(): void {
      renderer.destroyMesh(bodyHandle.id);
      renderer.destroyMesh(wingHandle.id);
      renderer.destroyMesh(bodyWireHandle.id);
      renderer.destroyMesh(wingWireHandle.id);
    },
  };
}
