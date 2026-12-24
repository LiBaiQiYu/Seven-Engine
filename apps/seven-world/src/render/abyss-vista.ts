import {
  createBoxGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  mergeMeshes,
  type Mesh,
  type MeshPrimitive,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { VistaBlueprint, VistaSpireDef } from '../data/vista-blueprint';

interface MistEntry {
  readonly mesh: MeshHandle;
  readonly material: Material;
  readonly model: Matrix4;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function buildSpireBatch(id: string, name: string, spires: readonly VistaSpireDef[]): Mesh {
  const unitScale = new Vector3(1, 1, 1);
  const parts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];

  for (const s of spires) {
    const height = Math.max(1, s.topY - s.baseY);
    const cyl = createCylinderGeometry({
      radiusTop: s.radiusTop,
      radiusBottom: s.radiusBottom,
      height,
      radialSegments: s.sides,
      id: `${id}.${s.id}`,
    });
    const prim = cyl.primitives[0];
    if (!prim) continue;
    const rot = new Quaternion().fromAxisAngle(Vector3.UP, s.yaw);
    const centerY = (s.baseY + s.topY) * 0.5;
    const matrix = new Matrix4().compose({ x: s.x, y: centerY, z: s.z }, rot, unitScale);
    parts.push({ primitive: prim, matrix });
  }

  return mergeMeshes(id, name, parts);
}

function buildDeepSpansMesh(bp: VistaBlueprint): Mesh {
  const parts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];

  for (const span of bp.deepSpans) {
    const len = Math.max(1, Math.abs(span.zEnd - span.zStart));
    const centerZ = (span.zStart + span.zEnd) * 0.5;
    const box = createBoxGeometry({
      width: span.width,
      height: span.thickness,
      depth: len,
    });
    const prim = box.primitives[0];
    if (!prim) continue;
    parts.push({
      primitive: prim,
      matrix: new Matrix4().makeTranslation(span.x, span.y, centerZ),
    });
  }

  return mergeMeshes('sw.vista.deepSpans', 'AbyssDeepSpans', parts);
}

/**
 * Purely visual Stage 0 Abyssal Parallax Vista layer (5-6 draw calls total, zero sim coupling).
 * Keeps shadow casting off and contrast muted to preserve MOBA tactical readability.
 */
export class AbyssVistaLayer {
  private readonly midSpiresMesh: MeshHandle | null;
  private readonly midSpiresMat: Material;
  private readonly farPeaksMesh: MeshHandle | null;
  private readonly farPeaksMat: Material;
  private readonly deepSpansMesh: MeshHandle | null;
  private readonly deepSpansMat: Material;
  private readonly mistEntries: MistEntry[] = [];
  private readonly identity = new Matrix4();

  constructor(renderer: ForwardRenderer, blueprint: VistaBlueprint) {
    const midSpires = blueprint.spires.filter((s) => s.layer === 'mid');
    const farPeaks = blueprint.spires.filter((s) => s.layer === 'far');

    this.midSpiresMesh =
      midSpires.length > 0
        ? renderer.uploadMesh(buildSpireBatch('sw.vista.midSpires', 'AbyssMidSpires', midSpires))
        : null;
    this.midSpiresMat = new Material({
      id: 'sw.mat.vista.mid',
      shadingModel: 'pbr',
      baseColor: colorLin(0x243144),
      roughness: 0.94,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: false,
    });

    this.farPeaksMesh =
      farPeaks.length > 0
        ? renderer.uploadMesh(buildSpireBatch('sw.vista.farPeaks', 'AbyssFarPeaks', farPeaks))
        : null;
    this.farPeaksMat = new Material({
      id: 'sw.mat.vista.far',
      shadingModel: 'pbr',
      baseColor: colorLin(0x1b2b40),
      roughness: 0.98,
      metallic: 0,
      castShadow: false,
      receiveShadow: false,
    });

    this.deepSpansMesh =
      blueprint.deepSpans.length > 0 ? renderer.uploadMesh(buildDeepSpansMesh(blueprint)) : null;
    this.deepSpansMat = new Material({
      id: 'sw.mat.vista.spans',
      shadingModel: 'pbr',
      baseColor: colorLin(0x1c2635),
      roughness: 0.92,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: false,
    });

    // Sort mist layers deepest -> shallowest for clean alpha layering.
    const orderedMist = [...blueprint.mistLayers].sort((a, b) => a.y - b.y);
    for (const layer of orderedMist) {
      const plane = createPlaneGeometry({
        width: layer.sizeX,
        depth: layer.sizeZ,
        widthSegments: 1,
        depthSegments: 1,
        id: `sw.vista.${layer.id}`,
      });
      this.mistEntries.push({
        mesh: renderer.uploadMesh(plane),
        material: new Material({
          id: `sw.mat.vista.${layer.id}`,
          shadingModel: 'unlit',
          baseColor: colorLin(layer.colorHex, layer.alpha),
          alphaMode: 'blend',
          blendMode: 'alpha',
          depthWrite: false,
          castShadow: false,
          receiveShadow: false,
        }),
        model: new Matrix4().makeTranslation(0, layer.y, 0),
      });
    }
  }

  public appendSubmissions(out: RenderSubmissionItem[]): void {
    if (this.farPeaksMesh) {
      out.push({
        mesh: this.farPeaksMesh,
        material: this.farPeaksMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.midSpiresMesh) {
      out.push({
        mesh: this.midSpiresMesh,
        material: this.midSpiresMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    if (this.deepSpansMesh) {
      out.push({
        mesh: this.deepSpansMesh,
        material: this.deepSpansMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    for (let i = 0; i < this.mistEntries.length; i++) {
      const entry = this.mistEntries[i];
      if (!entry) continue;
      out.push({
        mesh: entry.mesh,
        material: entry.material,
        worldMatrix: entry.model,
        castShadow: false,
      });
    }
  }
}
