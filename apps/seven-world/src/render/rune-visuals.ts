import {
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createTorusGeometry,
  mergeMeshes,
  type Mesh,
  type MeshPrimitive,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type PointLightData,
  type RenderEnvironment,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import { RUNE_DEFS, RUNE_TELEGRAPH_SEC, type RuneKind } from '../data/runes-defs';
import type { CompiledMap } from '../sim/map-compiler';
import type { RuneSlotSnapshot } from '../sim/objective-system';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildRingMesh } from './graybox-mesh-builder';
import type { IndicatorTextureAtlas } from './indicator-textures';

/**
 * Dedicated 3D Dota 2 river rune visuals layer (visual-only, read-only consumer of snapshots).
 * Renders recessed stone pedestals, telegraph converging rings, hover highlight rings,
 * dynamic slot point lights, and 7 distinct sculpted floating crystal rune emblems.
 */

function colorLin(hex: number, a = 1, lift = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.r *= lift;
  c.g *= lift;
  c.b *= lift;
  c.a = a;
  return c;
}

function reqPrim(mesh: Mesh): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

function buildRuneEmblemMesh(kind: RuneKind): Mesh {
  const unit = { x: 1, y: 1, z: 1 };
  const id = `sw.rune.mesh.${kind}`;

  if (kind === 'bounty') {
    const coin = reqPrim(
      createCylinderGeometry({
        radiusTop: 0.56,
        radiusBottom: 0.56,
        height: 0.16,
        radialSegments: 12,
      }),
    );
    const crest = reqPrim(createBoxGeometry({ width: 0.34, height: 0.72, depth: 0.24 }));
    const wing = reqPrim(createConeGeometry({ radius: 0.2, height: 0.58, radialSegments: 4 }));
    const rotX = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
    return mergeMeshes(id, id, [
      { primitive: coin, matrix: new Matrix4().compose({ x: 0, y: 0, z: 0 }, rotX, unit) },
      { primitive: crest, matrix: new Matrix4().makeTranslation(0, 0.04, 0) },
      {
        primitive: wing,
        matrix: new Matrix4().compose(
          { x: -0.52, y: 0.08, z: 0 },
          new Quaternion().fromEuler(0, 0, Math.PI * 0.36),
          unit,
        ),
      },
      {
        primitive: wing,
        matrix: new Matrix4().compose(
          { x: 0.52, y: 0.08, z: 0 },
          new Quaternion().fromEuler(0, 0, -Math.PI * 0.36),
          unit,
        ),
      },
    ]);
  }

  if (kind === 'double_damage') {
    const spire = reqPrim(createConeGeometry({ radius: 0.22, height: 1.05, radialSegments: 5 }));
    const base = reqPrim(createConeGeometry({ radius: 0.2, height: 0.52, radialSegments: 5 }));
    const collar = createTorusGeometry({
      radius: 0.44,
      tubeRadius: 0.055,
      radialSegments: 8,
      tubularSegments: 16,
      id: `${id}.collar`,
    });
    const flip = new Quaternion().fromAxisAngle(Vector3.FORWARD, Math.PI);
    return mergeMeshes(id, id, [
      { primitive: spire, matrix: new Matrix4().makeTranslation(-0.26, 0.24, 0) },
      { primitive: base, matrix: new Matrix4().compose({ x: -0.26, y: -0.42, z: 0 }, flip, unit) },
      { primitive: spire, matrix: new Matrix4().makeTranslation(0.26, 0.14, 0) },
      { primitive: base, matrix: new Matrix4().compose({ x: 0.26, y: -0.5, z: 0 }, flip, unit) },
      {
        primitive: collar,
        matrix: new Matrix4().compose(
          { x: 0, y: -0.04, z: 0 },
          new Quaternion().fromEuler(Math.PI * 0.5, 0, 0),
          unit,
        ),
      },
    ]);
  }

  if (kind === 'haste') {
    const wing = reqPrim(createConeGeometry({ radius: 0.24, height: 1.0, radialSegments: 4 }));
    const core = reqPrim(createBoxGeometry({ width: 0.28, height: 0.85, depth: 0.28 }));
    return mergeMeshes(id, id, [
      {
        primitive: core,
        matrix: new Matrix4().compose(
          { x: 0, y: 0, z: 0 },
          new Quaternion().fromEuler(0.35, Math.PI * 0.25, 0),
          unit,
        ),
      },
      {
        primitive: wing,
        matrix: new Matrix4().compose(
          { x: -0.34, y: 0.12, z: -0.14 },
          new Quaternion().fromEuler(-0.4, 0, 0.52),
          unit,
        ),
      },
      {
        primitive: wing,
        matrix: new Matrix4().compose(
          { x: 0.34, y: 0.12, z: -0.14 },
          new Quaternion().fromEuler(-0.4, 0, -0.52),
          unit,
        ),
      },
    ]);
  }

  if (kind === 'regeneration') {
    const core = reqPrim(createConeGeometry({ radius: 0.32, height: 0.85, radialSegments: 6 }));
    const flip = new Quaternion().fromAxisAngle(Vector3.FORWARD, Math.PI);
    const node = reqPrim(createBoxGeometry({ width: 0.22, height: 0.22, depth: 0.22 }));
    return mergeMeshes(id, id, [
      { primitive: core, matrix: new Matrix4().makeTranslation(0, 0.32, 0) },
      { primitive: core, matrix: new Matrix4().compose({ x: 0, y: -0.32, z: 0 }, flip, unit) },
      { primitive: node, matrix: new Matrix4().makeTranslation(0.42, 0.16, 0) },
      { primitive: node, matrix: new Matrix4().makeTranslation(-0.42, -0.16, 0) },
      { primitive: node, matrix: new Matrix4().makeTranslation(0, 0.0, 0.42) },
    ]);
  }

  if (kind === 'invisibility') {
    const prism = reqPrim(createConeGeometry({ radius: 0.38, height: 0.92, radialSegments: 4 }));
    const flip = new Quaternion().fromAxisAngle(Vector3.FORWARD, Math.PI);
    return mergeMeshes(id, id, [
      { primitive: prism, matrix: new Matrix4().makeTranslation(0, 0.42, 0) },
      { primitive: prism, matrix: new Matrix4().compose({ x: 0, y: -0.42, z: 0 }, flip, unit) },
    ]);
  }

  if (kind === 'arcane') {
    const oct = reqPrim(createConeGeometry({ radius: 0.34, height: 0.68, radialSegments: 6 }));
    const flip = new Quaternion().fromAxisAngle(Vector3.FORWARD, Math.PI);
    const ring = createTorusGeometry({
      radius: 0.56,
      tubeRadius: 0.06,
      radialSegments: 8,
      tubularSegments: 20,
      id: `${id}.ring`,
    });
    return mergeMeshes(id, id, [
      { primitive: oct, matrix: new Matrix4().makeTranslation(0, 0.32, 0) },
      { primitive: oct, matrix: new Matrix4().compose({ x: 0, y: -0.32, z: 0 }, flip, unit) },
      {
        primitive: ring,
        matrix: new Matrix4().compose(
          { x: 0, y: 0, z: 0 },
          new Quaternion().fromEuler(0.95, 0.35, 0.4),
          unit,
        ),
      },
    ]);
  }

  // shield
  const plate = reqPrim(
    createCylinderGeometry({
      radiusTop: 0.52,
      radiusBottom: 0.34,
      height: 0.26,
      radialSegments: 6,
    }),
  );
  const boss = reqPrim(createConeGeometry({ radius: 0.26, height: 0.32, radialSegments: 6 }));
  const rotX = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  return mergeMeshes(id, id, [
    {
      primitive: plate,
      matrix: new Matrix4().compose({ x: 0, y: 0.02, z: 0 }, rotX, { x: 1, y: 1, z: 1.18 }),
    },
    { primitive: boss, matrix: new Matrix4().compose({ x: 0, y: 0.02, z: 0.2 }, rotX, unit) },
    {
      primitive: boss,
      matrix: new Matrix4().compose(
        { x: 0, y: 0.02, z: -0.2 },
        new Quaternion().fromAxisAngle(Vector3.RIGHT, -Math.PI * 0.5),
        unit,
      ),
    },
  ]);
}

interface SlotVisualState {
  readonly anchorId: string;
  readonly x: number;
  readonly z: number;
  readonly pedestalModel: Matrix4;
  readonly runeModel: Matrix4;
  readonly ringModel: Matrix4;
  readonly ringMat: Material;
  readonly telegraphMat: Material;
  readonly light: PointLightData;
}

export class RuneVisualsLayer {
  private readonly pedestalMesh: MeshHandle;
  private readonly pedestalMat: Material;
  private readonly haloRingMesh: MeshHandle;
  private readonly telegraphRingMesh: MeshHandle;
  private readonly runeMeshes = new Map<RuneKind, MeshHandle>();
  private readonly runeMats = new Map<RuneKind, Material>();
  private readonly slots: SlotVisualState[] = [];
  private readonly waterLevel: number;
  private readonly rotQ = new Quaternion();
  private readonly scaleV = new Vector3(1, 1, 1);
  private readonly scratchColor = new Color();
  private hoveredAnchorId: string | null = null;

  public constructor(
    renderer: ForwardRenderer,
    env: RenderEnvironment,
    map: CompiledMap,
    indicators?: IndicatorTextureAtlas,
  ) {
    this.waterLevel = map.blueprint.waterLevel;
    this.pedestalMesh = renderer.uploadMesh(buildRingMesh('sw.rune.pedestal', 0.85, 1.48, 24));
    this.pedestalMat = new Material({
      id: 'sw.rune.mat.pedestal',
      shadingModel: 'pbr',
      baseColor: colorLin(0x4b5563),
      roughness: 0.88,
      metallic: 0.08,
      castShadow: false,
      receiveShadow: true,
    });
    this.haloRingMesh = renderer.uploadMesh(buildRingMesh('sw.rune.halo', 0.8, 1.04, 40));
    this.telegraphRingMesh = renderer.uploadMesh(
      buildRingMesh('sw.rune.telegraph', 1.22, 1.44, 44),
    );

    const allKinds = Object.keys(RUNE_DEFS) as RuneKind[];
    for (let i = 0; i < allKinds.length; i++) {
      const kind = allKinds[i];
      if (!kind) continue;
      const def = RUNE_DEFS[kind];
      this.runeMeshes.set(kind, renderer.uploadMesh(buildRuneEmblemMesh(kind)));
      const isInvis = kind === 'invisibility';
      this.runeMats.set(
        kind,
        new Material({
          id: `sw.rune.mat.${kind}`,
          shadingModel: 'unlit',
          baseColor: colorLin(def.colorHex, isInvis ? 0.68 : 0.96, isInvis ? 1.55 : 1.75),
          ...(isInvis ? { alphaMode: 'blend' as const, depthWrite: false } : {}),
          castShadow: false,
          receiveShadow: false,
        }),
      );
    }

    const makeRingMat = (
      id: string,
      alpha: number,
      tex: IndicatorTextureAtlas['rangeBand'] | undefined,
      uTile: number,
    ): Material =>
      new Material({
        id,
        shadingModel: 'unlit',
        baseColor: colorLin(0xfbbf24, alpha, 1.35),
        ...(tex ? { baseColorTexture: tex, uvScale: [uTile, 1] as const } : {}),
        alphaMode: 'blend',
        blendMode: 'alpha',
        depthWrite: false,
        doubleSided: true,
        castShadow: false,
        receiveShadow: false,
      });

    for (let i = 0; i < map.blueprint.objectiveAnchors.length; i++) {
      const a = map.blueprint.objectiveAnchors[i];
      if (!a) continue;
      const bedY = map.getHeightAt(a.x, a.z);
      const light: PointLightData = {
        position: new Vector3(a.x, this.waterLevel + 0.7, a.z),
        color: { r: 1, g: 0.8, b: 0.25, a: 1 },
        intensity: 0,
        range: 5.5,
        enabled: false,
      };
      env.pointLights.push(light);
      this.slots.push({
        anchorId: a.id,
        x: a.x,
        z: a.z,
        pedestalModel: new Matrix4().makeTranslation(a.x, bedY + 0.04, a.z),
        runeModel: new Matrix4(),
        ringModel: new Matrix4(),
        ringMat: makeRingMat(`sw.rune.ringMat.${a.id}`, 0.78, indicators?.selectionRing, 4),
        telegraphMat: makeRingMat(`sw.rune.teleMat.${a.id}`, 0.62, indicators?.rangeBand, 10),
        light,
      });
    }
  }

  public setHoveredAnchorId(anchorId: string | null): void {
    this.hoveredAnchorId = anchorId;
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const out: RenderSubmissionItem[] = [];
    const first = this.slots[0];
    if (!first) return out;
    out.push({
      mesh: this.pedestalMesh,
      material: this.pedestalMat,
      worldMatrix: first.pedestalModel,
      castShadow: false,
    });
    out.push({
      mesh: this.haloRingMesh,
      material: first.ringMat,
      worldMatrix: first.pedestalModel,
      castShadow: false,
    });
    out.push({
      mesh: this.telegraphRingMesh,
      material: first.telegraphMat,
      worldMatrix: first.pedestalModel,
      castShadow: false,
    });
    for (const [kind, mesh] of this.runeMeshes) {
      const mat = this.runeMats.get(kind);
      if (mat)
        out.push({ mesh, material: mat, worldMatrix: first.pedestalModel, castShadow: false });
    }
    return out;
  }

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot | null,
    simTimeSec: number,
    nightFactor: number,
    camTargetX: number,
  ): void {
    const runes: readonly RuneSlotSnapshot[] = snapshot?.runes ?? [];
    const nightBoost = 1 + nightFactor * 0.45;
    for (let i = 0; i < this.slots.length; i++) {
      const sv = this.slots[i];
      if (!sv) continue;
      out.push({
        mesh: this.pedestalMesh,
        material: this.pedestalMat,
        worldMatrix: sv.pedestalModel,
        castShadow: false,
      });

      const rs = runes.find((r) => r.anchorId === sv.anchorId);
      const nearCam = Math.abs(sv.x - camTargetX) <= 62;
      if (!rs || rs.state === 'empty') {
        sv.light.enabled = false;
        sv.light.intensity = 0;
        continue;
      }

      const lc = this.scratchColor.fromHex(rs.colorHex).convertSRGBToLinear();
      sv.light.color.r = lc.r;
      sv.light.color.g = lc.g;
      sv.light.color.b = lc.b;
      sv.light.enabled = nearCam;

      if (rs.state === 'telegraph') {
        const prog = Math.max(0, Math.min(1, 1 - rs.timerSec / RUNE_TELEGRAPH_SEC));
        const rScale = 1.65 - prog * 0.72 + Math.sin(simTimeSec * 8.0) * 0.06;
        sv.telegraphMat.baseColor.set(lc.r * 1.35, lc.g * 1.35, lc.b * 1.35, 0.38 + prog * 0.5);
        sv.telegraphMat.uvOffset[0] = (simTimeSec * 0.32) % 1;
        this.rotQ.fromAxisAngle(Vector3.UP, simTimeSec * 1.4);
        this.scaleV.set(rScale, 1, rScale);
        sv.ringModel.compose(
          { x: sv.x, y: this.waterLevel + 0.06, z: sv.z },
          this.rotQ,
          this.scaleV,
        );
        out.push({
          mesh: this.telegraphRingMesh,
          material: sv.telegraphMat,
          worldMatrix: sv.ringModel,
          castShadow: false,
        });
        sv.light.intensity = (1.1 + prog * 0.8 + Math.sin(simTimeSec * 7.0) * 0.2) * nightBoost;
        continue;
      }

      // Active floating sculpted rune + water halo ring
      const kind = rs.runeKind ?? 'bounty';
      const mesh = this.runeMeshes.get(kind);
      const mat = this.runeMats.get(kind);
      if (!mesh || !mat) continue;

      const hovered = this.hoveredAnchorId === sv.anchorId;
      const hoverBoost = hovered ? 1.2 : 1.0;
      const bobY = this.waterLevel + 0.82 + Math.sin(simTimeSec * 2.8 + i * 1.5) * 0.14;
      this.rotQ.fromAxisAngle(Vector3.UP, simTimeSec * (hovered ? 2.4 : 1.25) + i);
      this.scaleV.set(hoverBoost, hoverBoost, hoverBoost);
      sv.runeModel.compose({ x: sv.x, y: bobY, z: sv.z }, this.rotQ, this.scaleV);
      out.push({ mesh, material: mat, worldMatrix: sv.runeModel, castShadow: false });

      const haloS = (hovered ? 1.35 : 0.96) + Math.sin(simTimeSec * 4.0 + i) * 0.08;
      const lift = hovered ? 1.85 : 1.35;
      sv.ringMat.baseColor.set(lc.r * lift, lc.g * lift, lc.b * lift, hovered ? 0.96 : 0.78);
      sv.ringMat.uvOffset[0] = (-simTimeSec * 0.22) % 1;
      this.rotQ.fromAxisAngle(Vector3.UP, -simTimeSec * 1.1);
      this.scaleV.set(haloS, 1, haloS);
      sv.ringModel.compose({ x: sv.x, y: this.waterLevel + 0.06, z: sv.z }, this.rotQ, this.scaleV);
      out.push({
        mesh: this.haloRingMesh,
        material: sv.ringMat,
        worldMatrix: sv.ringModel,
        castShadow: false,
      });
      sv.light.intensity =
        ((hovered ? 3.8 : 2.6) + Math.sin(simTimeSec * 4.0 + i) * 0.35) * nightBoost;
    }
  }
}
