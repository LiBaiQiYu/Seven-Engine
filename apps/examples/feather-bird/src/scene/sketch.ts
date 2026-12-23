import type { ViewportMetrics } from '@ure/core';
import type { PerspectiveCamera } from '@ure/camera';
import { Mesh, MeshPrimitive, createInterleavedVertexBuffer, type IndexArray } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
} from '@ure/renderer-core';
import type { BirdHandle } from '../bird';
import { colorHex } from '../mathx';

const IDENTITY = new Matrix4();

export const SKETCH_PAPER_COLOR: readonly [number, number, number] = [0.945, 0.941, 0.91];
export const SKETCH_GRID_COLOR: readonly [number, number, number] = [0.435, 0.561, 0.416];
export const SKETCH_INK_COLOR: readonly [number, number, number] = [0.169, 0.227, 0.173];
export const SKETCH_INK_OPACITY = 0.85;

/** Convert a triangle mesh into a hardware line-list mesh, sharing vertex + skinning buffers. */
export function buildLineMesh(source: Mesh): Mesh {
  const primitives: MeshPrimitive[] = [];
  for (const prim of source.primitives) {
    const idx = prim.indices;
    const vcount = prim.vertices.vertexCount;
    const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(vcount / 3);
    const lineCount = triCount * 6;
    const lineIdx: Uint16Array | Uint32Array =
      vcount > 65535 ? new Uint32Array(lineCount) : new Uint16Array(lineCount);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? (idx[t * 3] ?? 0) : t * 3;
      const i1 = idx ? (idx[t * 3 + 1] ?? 0) : t * 3 + 1;
      const i2 = idx ? (idx[t * 3 + 2] ?? 0) : t * 3 + 2;
      const o = t * 6;
      lineIdx[o] = i0;
      lineIdx[o + 1] = i1;
      lineIdx[o + 2] = i1;
      lineIdx[o + 3] = i2;
      lineIdx[o + 4] = i2;
      lineIdx[o + 5] = i0;
    }
    primitives.push(
      new MeshPrimitive({
        id: `${prim.id}:wire`,
        vertices: prim.vertices,
        indices: lineIdx as IndexArray,
        topology: 'lines',
        skinning: prim.skinning,
      }),
    );
  }
  return new Mesh(`${source.id}:wire`, `${source.name}:wire`, primitives);
}

/**
 * Millimetre paper matching the reference grade pass: 5 / 25 / 50 CSS-px grid lines,
 * one CSS pixel wide, max-blended in display space from the top-left corner.
 */
function createPaperPixels(physicalW: number, physicalH: number, dpr: number): Uint8Array {
  const w = Math.max(2, Math.round(physicalW));
  const h = Math.max(2, Math.round(physicalH));
  const data = new Uint8Array(w * h * 4);
  const paper = [0.945, 0.941, 0.91] as const;
  const grid = [0.435, 0.561, 0.416] as const;
  const steps = [5, 25, 50] as const;
  const alphas = [0.12, 0.22, 0.35] as const;
  const invDpr = 1 / Math.max(1, dpr);
  const thresholds = [1 / 5, 1 / 25, 1 / 50] as const;
  let o = 0;
  for (let y = 0; y < h; y++) {
    const cy = (y + 0.5) * invDpr;
    for (let x = 0; x < w; x++) {
      const cx = (x + 0.5) * invDpr;
      let line = 0;
      for (let i = 0; i < 3; i++) {
        const stepPx = steps[i] ?? 50;
        const threshold = thresholds[i] ?? 0.02;
        const fx = cx / stepPx;
        const fy = cy / stepPx;
        const on = fx - Math.floor(fx) <= threshold || fy - Math.floor(fy) <= threshold;
        if (on) {
          const a = alphas[i] ?? 0;
          if (a > line) line = a;
        }
      }
      const inv = 1 - line;
      data[o] = Math.round((paper[0] * inv + grid[0] * line) * 255);
      data[o + 1] = Math.round((paper[1] * inv + grid[1] * line) * 255);
      data[o + 2] = Math.round((paper[2] * inv + grid[2] * line) * 255);
      data[o + 3] = 255;
      o += 4;
    }
  }
  return data;
}

/**
 * Engine-rendered wireframe ("sketch") layer: depth-tested line-list meshes for the branch and
 * the bird's non-feather parts over a millimetre-paper background, working identically on
 * WebGL2 (`gl.LINES`) and WebGPU (`line-list`).
 */
export class SketchLayer {
  public readonly inkMaterial: Material;
  public readonly paperMaterial: Material;
  private readonly paperQuad: MeshHandle;
  private paperTexture: TextureHandle | null = null;
  private paperW = 0;
  private paperH = 0;
  private readonly paperMatrix = new Matrix4();
  private birdHandles: MeshHandle[] = [];
  private birdReady = false;
  private branchHandles: MeshHandle[] = [];
  private branchNames: string[] = [];
  private branchMeshIds: string[] = [];
  private branchKey = '';

  public constructor(private readonly renderer: ForwardRenderer) {
    this.inkMaterial = new Material({
      id: 'sketch.ink.mat',
      shadingModel: 'unlit',
      // 85% ink (#2b3a2c) over the paper colour, matching the reference `drawWire` grade mix.
      baseColor: colorHex(0x495648),
      depthTest: true,
      depthWrite: true,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.paperMaterial = new Material({
      id: 'sketch.paper.mat',
      shadingModel: 'unlit',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      depthTest: false,
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    const quad = createInterleavedVertexBuffer(
      [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
      [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      [0, 0, 1, 0, 1, 1, 0, 1],
    );
    this.paperQuad = renderer.uploadMesh(
      new Mesh('sketch.paper.quad', 'sketch.paper.quad', [
        new MeshPrimitive({
          id: 'sketch.paper.quad:p',
          vertices: quad,
          indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
        }),
      ]),
    );
  }

  public initBird(bird: BirdHandle): void {
    if (this.birdReady) return;
    this.birdReady = true;
    this.birdHandles = bird.parts.map((part) => this.renderer.uploadMesh(buildLineMesh(part.mesh)));
  }

  public setBranch(sources: readonly Mesh[]): void {
    const key = sources.map((s) => s.id).join('|');
    if (key === this.branchKey) return;
    for (const id of this.branchMeshIds) this.renderer.destroyMesh(id);
    this.branchMeshIds = [];
    this.branchHandles = [];
    this.branchNames = [];
    for (const source of sources) {
      const lineMesh = buildLineMesh(source);
      this.branchHandles.push(this.renderer.uploadMesh(lineMesh));
      this.branchNames.push(source.name);
      this.branchMeshIds.push(lineMesh.id);
    }
    this.branchKey = key;
  }

  private ensurePaper(viewport: ViewportMetrics): void {
    const w = Math.max(2, Math.round(viewport.physicalWidth || 1));
    const h = Math.max(2, Math.round(viewport.physicalHeight || 1));
    if (this.paperTexture && this.paperW === w && this.paperH === h) return;
    const scale = w / Math.max(1, viewport.logicalWidth || w);
    const data = createPaperPixels(w, h, scale);
    if (this.paperTexture) this.renderer.destroyTexture(this.paperTexture.id);
    const tex = this.renderer.uploadTexture({
      id: 'sketch.paper.tex',
      width: w,
      height: h,
      format: 'rgba8',
      minFilter: 'nearest',
      magFilter: 'nearest',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data,
    });
    this.paperTexture = tex;
    this.paperMaterial.baseColorTexture = tex;
    this.paperW = w;
    this.paperH = h;
  }

  /** Fills `submissions` with the paper backdrop + wireframe line meshes for this frame. */
  public submit(
    submissions: RenderSubmissionItem[],
    camera: PerspectiveCamera,
    viewport: ViewportMetrics,
    birdWorld: Matrix4,
    jointMatrices: Float32Array,
  ): void {
    this.ensurePaper(viewport);
    const vm = camera.viewMatrix.elements;
    const rx = vm[0] ?? 1;
    const ry = vm[4] ?? 0;
    const rz = vm[8] ?? 0;
    const ux = vm[1] ?? 0;
    const uy = vm[5] ?? 1;
    const uz = vm[9] ?? 0;
    const bx = vm[2] ?? 0;
    const by = vm[6] ?? 0;
    const bz = vm[10] ?? -1;
    const d = 1;
    const cx = camera.position.x - bx * d;
    const cy = camera.position.y - by * d;
    const cz = camera.position.z - bz * d;
    const height = 2 * d * Math.tan(camera.fovY * 0.5);
    const width = height * camera.aspectRatio;
    const m = this.paperMatrix.elements;
    m[0] = rx * width;
    m[1] = ry * width;
    m[2] = rz * width;
    m[3] = 0;
    m[4] = ux * height;
    m[5] = uy * height;
    m[6] = uz * height;
    m[7] = 0;
    m[8] = bx;
    m[9] = by;
    m[10] = bz;
    m[11] = 0;
    m[12] = cx;
    m[13] = cy;
    m[14] = cz;
    m[15] = 1;
    submissions.push({
      mesh: this.paperQuad,
      material: this.paperMaterial,
      worldMatrix: this.paperMatrix,
      renderOrder: -10000,
      castShadow: false,
    });
    for (const handle of this.branchHandles) {
      submissions.push({
        mesh: handle,
        material: this.inkMaterial,
        worldMatrix: IDENTITY,
        renderOrder: 0,
        castShadow: false,
      });
    }
    for (const handle of this.birdHandles) {
      submissions.push({
        mesh: handle,
        material: this.inkMaterial,
        worldMatrix: birdWorld,
        jointMatrices,
        renderOrder: 0,
        castShadow: false,
      });
    }
  }

  /** Submits only the depth-tested wireframe line meshes (for live `SceneOverlayRenderPass`, ADR-0111). */
  public submitWireframeOnly(
    submissions: RenderSubmissionItem[],
    birdWorld: Matrix4,
    jointMatrices: Float32Array,
    getBranchMatrix?: (name: string) => Matrix4,
  ): void {
    for (let i = 0; i < this.branchHandles.length; i++) {
      const handle = this.branchHandles[i];
      if (!handle) continue;
      const name = this.branchNames[i] ?? '';
      submissions.push({
        mesh: handle,
        material: this.inkMaterial,
        worldMatrix: getBranchMatrix ? getBranchMatrix(name) : IDENTITY,
        renderOrder: 0,
        castShadow: false,
      });
    }
    for (const handle of this.birdHandles) {
      submissions.push({
        mesh: handle,
        material: this.inkMaterial,
        worldMatrix: birdWorld,
        jointMatrices,
        renderOrder: 0,
        castShadow: false,
      });
    }
  }

  public dispose(): void {
    for (const id of this.branchMeshIds) this.renderer.destroyMesh(id);
    this.branchMeshIds = [];
    this.branchHandles = [];
    for (const handle of this.birdHandles) this.renderer.destroyMesh(handle.id);
    this.birdHandles = [];
    if (this.paperTexture) {
      this.renderer.destroyTexture(this.paperTexture.id);
      this.paperTexture = null;
    }
    this.renderer.destroyMesh(this.paperQuad.id);
  }
}
