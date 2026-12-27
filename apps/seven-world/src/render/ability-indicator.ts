import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Color, Matrix4 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { AbilitySpatialPreview } from '../sim/ability-spatial';
import type { CompiledMap } from '../sim/map-compiler';
import type { AbilityIndicatorKind } from '../sim/sim-types';
import type { IndicatorTextureAtlas } from './indicator-textures';
import { sampleTerrainOverlayY } from './terrain-overlay';

/**
 * Terrain-conforming zero-GC Hextech / Arcane ability indicator layer (Layer 4).
 * Consumes authoritative `AbilitySpatialPreview` (or `castPreview` during windup) and drapes
 * SDF-textured rings, animated chevron skillshots, blocked-wall remainders, cone sectors,
 * crescent circle AOEs, and unit-target energy tethers directly over `map.getHeightAt(x, z)`
 * with dense tessellation and slope-aware clearance so indicators stay visible across ramps.
 */

const RING_SEGS = 96;
const LINE_SEGS = 40;
const DISC_ANG_SEGS = 48;
const DISC_RAD_RINGS = 10;
const CONE_ANG_SEGS = 36;
const CONE_RAD_SEGS = 14;
const LIFT_Y = 0.2;
const RANGE_BAND_WIDTH = 0.44;
const RETICLE_BAND_WIDTH = 0.36;
const VERT_STRIDE = 8; // pos(3) + normal(3) + uv(2)

function colorLin(hex: number, a: number, lift = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.r *= lift;
  c.g *= lift;
  c.b *= lift;
  c.a = a;
  return c;
}

interface DynamicMeshSlot {
  readonly mesh: MeshHandle;
  readonly data: Float32Array;
}

function makeDynamicMesh(
  renderer: ForwardRenderer,
  id: string,
  vertexCount: number,
  indices: number[],
): DynamicMeshSlot {
  const pos = new Array<number>(vertexCount * 3).fill(0);
  const nor = new Array<number>(vertexCount * 3).fill(0);
  const uv = new Array<number>(vertexCount * 2).fill(0);
  for (let i = 0; i < vertexCount; i++) {
    nor[i * 3 + 1] = 1;
  }
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  const mesh = new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(indices, vertexCount),
    }),
  ]);
  const handle = renderer.uploadMesh(mesh);
  return { mesh: handle, data: vertices.data };
}

function buildRingIndices(segs: number): number[] {
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  return idx;
}

function buildGridIndices(cols: number, rows: number): number[] {
  const idx: number[] = [];
  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  return idx;
}

function writeVert(
  buf: Float32Array,
  vIdx: number,
  x: number,
  y: number,
  z: number,
  u: number,
  v: number,
): void {
  const o = vIdx * VERT_STRIDE;
  buf[o] = x;
  buf[o + 1] = y;
  buf[o + 2] = z;
  buf[o + 3] = 0;
  buf[o + 4] = 1;
  buf[o + 5] = 0;
  buf[o + 6] = u;
  buf[o + 7] = v;
}

export class AbilityIndicatorLayer {
  private readonly identity = new Matrix4();
  private readonly primaryRing: DynamicMeshSlot;
  private readonly secondaryRing: DynamicMeshSlot;
  private readonly attackRing: DynamicMeshSlot;
  private readonly targetRing: DynamicMeshSlot;
  private readonly lineValid: DynamicMeshSlot;
  private readonly lineBlocked: DynamicMeshSlot;
  private readonly wallBar: DynamicMeshSlot;
  private readonly discFill: DynamicMeshSlot;
  private readonly coneFill: DynamicMeshSlot;
  private readonly coneBorder: DynamicMeshSlot;
  private readonly tetherStrip: DynamicMeshSlot;

  private readonly castRangeMat: Material;
  private readonly secondaryRangeMat: Material;
  private readonly attackRangeMat: Material;

  private readonly cyanReticleMat: Material;
  private readonly allyReticleMat: Material;
  private readonly amberReticleMat: Material;
  private readonly redReticleMat: Material;

  private readonly cyanLineMat: Material;
  private readonly allyLineMat: Material;
  private readonly amberLineMat: Material;
  private readonly redLineMat: Material;
  private readonly chevronCyanMat: Material;
  private readonly chevronAmberMat: Material;
  private readonly blockedStripMat: Material;
  private readonly wallBarMat: Material;

  private readonly cyanDiscMat: Material;
  private readonly allyDiscMat: Material;
  private readonly redDiscMat: Material;

  private readonly cyanConeMat: Material;
  private readonly amberConeMat: Material;
  private readonly redConeMat: Material;

  private readonly cyanTetherMat: Material;
  private readonly allyTetherMat: Material;
  private readonly redTetherMat: Material;

  private animPhase = 0;

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly map: CompiledMap,
    atlas: IndicatorTextureAtlas,
  ) {
    const ringVerts = (RING_SEGS + 1) * 2;
    const ringIdx = buildRingIndices(RING_SEGS);
    this.primaryRing = makeDynamicMesh(renderer, 'sw.ind.ringPrimary', ringVerts, ringIdx);
    this.secondaryRing = makeDynamicMesh(renderer, 'sw.ind.ringSecondary', ringVerts, ringIdx);
    this.attackRing = makeDynamicMesh(renderer, 'sw.ind.ringAttack', ringVerts, ringIdx);
    this.targetRing = makeDynamicMesh(renderer, 'sw.ind.ringTarget', ringVerts, ringIdx);

    const stripVerts = (LINE_SEGS + 1) * 2;
    const stripIdx = buildRingIndices(LINE_SEGS);
    this.lineValid = makeDynamicMesh(renderer, 'sw.ind.lineValid', stripVerts, stripIdx);
    this.lineBlocked = makeDynamicMesh(renderer, 'sw.ind.lineBlocked', stripVerts, stripIdx);
    this.wallBar = makeDynamicMesh(renderer, 'sw.ind.wallBar', 4, [0, 2, 1, 1, 2, 3]);
    this.tetherStrip = makeDynamicMesh(renderer, 'sw.ind.tether', stripVerts, stripIdx);

    const discVerts = (DISC_ANG_SEGS + 1) * (DISC_RAD_RINGS + 1);
    this.discFill = makeDynamicMesh(
      renderer,
      'sw.ind.discFill',
      discVerts,
      buildGridIndices(DISC_ANG_SEGS, DISC_RAD_RINGS),
    );

    const coneVerts = (CONE_ANG_SEGS + 1) * (CONE_RAD_SEGS + 1);
    this.coneFill = makeDynamicMesh(
      renderer,
      'sw.ind.coneFill',
      coneVerts,
      buildGridIndices(CONE_ANG_SEGS, CONE_RAD_SEGS),
    );
    this.coneBorder = makeDynamicMesh(
      renderer,
      'sw.ind.coneBorder',
      (CONE_ANG_SEGS + 1) * 2,
      buildRingIndices(CONE_ANG_SEGS),
    );

    const alphaOpts = {
      shadingModel: 'unlit' as const,
      alphaMode: 'blend' as const,
      blendMode: 'alpha' as const,
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    };
    const addOpts = { ...alphaOpts, blendMode: 'additive' as const };

    this.castRangeMat = new Material({
      id: 'sw.ind.mat.castRange',
      baseColor: colorLin(0x67e8f9, 0.5, 1.08),
      baseColorTexture: atlas.rangeBand,
      uvScale: [18, 1],
      ...alphaOpts,
    });
    this.secondaryRangeMat = new Material({
      id: 'sw.ind.mat.secondaryRange',
      baseColor: colorLin(0x93c5fd, 0.44, 1.05),
      baseColorTexture: atlas.rangeBand,
      uvScale: [16, 1],
      ...alphaOpts,
    });
    this.attackRangeMat = new Material({
      id: 'sw.ind.mat.attackRange',
      baseColor: colorLin(0xff4d5a, 0.78, 1.15),
      baseColorTexture: atlas.rangeBand,
      uvScale: [18, 1],
      ...alphaOpts,
    });

    this.cyanReticleMat = new Material({
      id: 'sw.ind.mat.reticleCyan',
      baseColor: colorLin(0x38bdf8, 0.9, 1.18),
      baseColorTexture: atlas.reticleRing,
      uvScale: [4, 1],
      ...alphaOpts,
    });
    this.allyReticleMat = new Material({
      id: 'sw.ind.mat.reticleAlly',
      baseColor: colorLin(0x2dd4bf, 0.92, 1.18),
      baseColorTexture: atlas.reticleRing,
      uvScale: [4, 1],
      ...alphaOpts,
    });
    this.amberReticleMat = new Material({
      id: 'sw.ind.mat.reticleAmber',
      baseColor: colorLin(0xfbbf24, 0.9, 1.18),
      baseColorTexture: atlas.reticleRing,
      uvScale: [4, 1],
      ...alphaOpts,
    });
    this.redReticleMat = new Material({
      id: 'sw.ind.mat.reticleRed',
      baseColor: colorLin(0xff4757, 0.9, 1.18),
      baseColorTexture: atlas.reticleRing,
      uvScale: [4, 1],
      ...alphaOpts,
    });

    this.cyanLineMat = new Material({
      id: 'sw.ind.mat.lineCyan',
      baseColor: colorLin(0x38bdf8, 0.84, 1.12),
      baseColorTexture: atlas.lineSkillshot,
      ...alphaOpts,
    });
    this.allyLineMat = new Material({
      id: 'sw.ind.mat.lineAlly',
      baseColor: colorLin(0x2dd4bf, 0.84, 1.12),
      baseColorTexture: atlas.lineSkillshot,
      ...alphaOpts,
    });
    this.amberLineMat = new Material({
      id: 'sw.ind.mat.lineAmber',
      baseColor: colorLin(0xfbbf24, 0.86, 1.12),
      baseColorTexture: atlas.lineSkillshot,
      ...alphaOpts,
    });
    this.redLineMat = new Material({
      id: 'sw.ind.mat.lineRed',
      baseColor: colorLin(0xff4757, 0.82, 1.12),
      baseColorTexture: atlas.lineSkillshot,
      ...alphaOpts,
    });
    this.chevronCyanMat = new Material({
      id: 'sw.ind.mat.chevCyan',
      baseColor: colorLin(0x7dd3fc, 0.48, 1.2),
      baseColorTexture: atlas.chevronFlow,
      uvScale: [3, 1],
      ...addOpts,
    });
    this.chevronAmberMat = new Material({
      id: 'sw.ind.mat.chevAmber',
      baseColor: colorLin(0xfcd34d, 0.48, 1.2),
      baseColorTexture: atlas.chevronFlow,
      uvScale: [3, 1],
      ...addOpts,
    });
    this.blockedStripMat = new Material({
      id: 'sw.ind.mat.blockedStrip',
      baseColor: colorLin(0xf97316, 0.46),
      baseColorTexture: atlas.blockedHazard,
      uvScale: [2, 1],
      ...alphaOpts,
    });
    this.wallBarMat = new Material({
      id: 'sw.ind.mat.wallBar',
      baseColor: colorLin(0xfbbf24, 0.96, 1.25),
      baseColorTexture: atlas.wallImpactBar,
      ...addOpts,
    });

    this.cyanDiscMat = new Material({
      id: 'sw.ind.mat.discCyan',
      baseColor: colorLin(0x38bdf8, 0.72, 1.1),
      baseColorTexture: atlas.aoeDisc,
      uvScale: [4, 1],
      ...alphaOpts,
    });
    this.allyDiscMat = new Material({
      id: 'sw.ind.mat.discAlly',
      baseColor: colorLin(0x2dd4bf, 0.72, 1.1),
      baseColorTexture: atlas.aoeDisc,
      uvScale: [4, 1],
      ...alphaOpts,
    });
    this.redDiscMat = new Material({
      id: 'sw.ind.mat.discRed',
      baseColor: colorLin(0xff4757, 0.68, 1.1),
      baseColorTexture: atlas.aoeDisc,
      uvScale: [4, 1],
      ...alphaOpts,
    });

    this.cyanConeMat = new Material({
      id: 'sw.ind.mat.coneCyan',
      baseColor: colorLin(0x38bdf8, 0.78, 1.12),
      baseColorTexture: atlas.coneSector,
      ...alphaOpts,
    });
    this.amberConeMat = new Material({
      id: 'sw.ind.mat.coneAmber',
      baseColor: colorLin(0xfbbf24, 0.78, 1.12),
      baseColorTexture: atlas.coneSector,
      ...alphaOpts,
    });
    this.redConeMat = new Material({
      id: 'sw.ind.mat.coneRed',
      baseColor: colorLin(0xff4757, 0.75, 1.12),
      baseColorTexture: atlas.coneSector,
      ...alphaOpts,
    });

    this.cyanTetherMat = new Material({
      id: 'sw.ind.mat.tetherCyan',
      baseColor: colorLin(0x38bdf8, 0.9, 1.25),
      baseColorTexture: atlas.tetherBeam,
      uvScale: [3, 1],
      ...addOpts,
    });
    this.allyTetherMat = new Material({
      id: 'sw.ind.mat.tetherAlly',
      baseColor: colorLin(0x2dd4bf, 0.9, 1.25),
      baseColorTexture: atlas.tetherBeam,
      uvScale: [3, 1],
      ...addOpts,
    });
    this.redTetherMat = new Material({
      id: 'sw.ind.mat.tetherRed',
      baseColor: colorLin(0xff4757, 0.9, 1.25),
      baseColorTexture: atlas.tetherBeam,
      uvScale: [3, 1],
      ...addOpts,
    });
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    return [
      { mesh: this.primaryRing.mesh, material: this.castRangeMat, worldMatrix: this.identity },
      { mesh: this.targetRing.mesh, material: this.cyanReticleMat, worldMatrix: this.identity },
      { mesh: this.lineValid.mesh, material: this.cyanLineMat, worldMatrix: this.identity },
      { mesh: this.lineValid.mesh, material: this.chevronCyanMat, worldMatrix: this.identity },
      { mesh: this.lineBlocked.mesh, material: this.blockedStripMat, worldMatrix: this.identity },
      { mesh: this.wallBar.mesh, material: this.wallBarMat, worldMatrix: this.identity },
      { mesh: this.discFill.mesh, material: this.cyanDiscMat, worldMatrix: this.identity },
      { mesh: this.coneFill.mesh, material: this.cyanConeMat, worldMatrix: this.identity },
      { mesh: this.tetherStrip.mesh, material: this.cyanTetherMat, worldMatrix: this.identity },
    ];
  }

  public update(dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    this.animPhase += safeDt;

    // Astrolabe rotation & counter-rotation (zero allocation).
    this.castRangeMat.uvOffset[0] = (this.castRangeMat.uvOffset[0] + safeDt * 0.22) % 1;
    this.secondaryRangeMat.uvOffset[0] = (this.secondaryRangeMat.uvOffset[0] - safeDt * 0.16) % 1;
    this.attackRangeMat.uvOffset[0] = (this.attackRangeMat.uvOffset[0] - safeDt * 0.28) % 1;

    this.cyanReticleMat.uvOffset[0] = (this.cyanReticleMat.uvOffset[0] - safeDt * 0.24) % 1;
    this.allyReticleMat.uvOffset[0] = (this.allyReticleMat.uvOffset[0] - safeDt * 0.24) % 1;
    this.amberReticleMat.uvOffset[0] = (this.amberReticleMat.uvOffset[0] - safeDt * 0.3) % 1;
    this.redReticleMat.uvOffset[0] = (this.redReticleMat.uvOffset[0] - safeDt * 0.3) % 1;

    // Forward animated flow along skillshots & tethers.
    this.chevronCyanMat.uvOffset[0] = (this.chevronCyanMat.uvOffset[0] - safeDt * 1.35) % 1;
    this.chevronAmberMat.uvOffset[0] = (this.chevronAmberMat.uvOffset[0] - safeDt * 1.35) % 1;
    this.cyanTetherMat.uvOffset[0] = (this.cyanTetherMat.uvOffset[0] - safeDt * 1.6) % 1;
    this.allyTetherMat.uvOffset[0] = (this.allyTetherMat.uvOffset[0] - safeDt * 1.6) % 1;
    this.redTetherMat.uvOffset[0] = (this.redTetherMat.uvOffset[0] - safeDt * 1.6) % 1;
  }

  public appendAttackRangeRing(
    out: RenderSubmissionItem[],
    cx: number,
    cz: number,
    range: number,
  ): void {
    this.attackRangeMat.uvScale[0] = Math.max(8, Math.round(range * 1.4));
    this.updateRing(this.attackRing, cx, cz, range, RANGE_BAND_WIDTH, LIFT_Y);
    out.push({
      mesh: this.attackRing.mesh,
      material: this.attackRangeMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }

  public appendAbilityPreview(
    out: RenderSubmissionItem[],
    originX: number,
    originZ: number,
    preview: AbilitySpatialPreview,
  ): void {
    const { spec, aim, validity } = preview;
    if (spec.kind === 'none') return;

    const isInvalid =
      validity === 'invalid-target' || validity === 'on-cooldown' || validity === 'cc-blocked';
    const isAmber = validity === 'out-of-range' || aim.hitWall;
    const isAlly = spec.targetFilter === 'ally-hero';

    const reticleMat = isInvalid
      ? this.redReticleMat
      : validity === 'out-of-range'
        ? this.amberReticleMat
        : isAlly
          ? this.allyReticleMat
          : this.cyanReticleMat;
    const lineMat = isInvalid
      ? this.redLineMat
      : isAmber
        ? this.amberLineMat
        : isAlly
          ? this.allyLineMat
          : this.cyanLineMat;
    const chevMat = isAmber ? this.chevronAmberMat : this.chevronCyanMat;
    const discMat = isInvalid ? this.redDiscMat : isAlly ? this.allyDiscMat : this.cyanDiscMat;
    const coneMat = isInvalid
      ? this.redConeMat
      : validity === 'out-of-range'
        ? this.amberConeMat
        : this.cyanConeMat;
    const tetherMat = isInvalid
      ? this.redTetherMat
      : isAlly
        ? this.allyTetherMat
        : this.cyanTetherMat;

    // 1. Cast-range ring (for ranged non-self-centered abilities).
    if (!spec.selfCentered && spec.range > 0.5) {
      this.castRangeMat.uvScale[0] = Math.max(8, Math.round(spec.range * 1.4));
      this.updateRing(
        this.primaryRing,
        originX,
        originZ,
        spec.range,
        RANGE_BAND_WIDTH,
        LIFT_Y - 0.02,
      );
      out.push({
        mesh: this.primaryRing.mesh,
        material: this.castRangeMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }

    // 2. Kind-specific Hextech / Arcane geometry draped directly over terrain height.
    if (spec.kind === 'line' || spec.kind === 'direction' || spec.kind === 'dash') {
      const halfW = Math.max(0.55, spec.width * 0.55);
      const len = Math.max(0.5, Math.hypot(aim.endX - originX, aim.endZ - originZ));
      this.updateStrip(this.lineValid, originX, originZ, aim.endX, aim.endZ, halfW, LIFT_Y + 0.01);
      out.push({
        mesh: this.lineValid.mesh,
        material: lineMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      if (!isInvalid) {
        chevMat.uvScale[0] = Math.max(1.2, len / 3.4);
        out.push({
          mesh: this.lineValid.mesh,
          material: chevMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
      }
      if (aim.hitWall) {
        const remLen = Math.max(0.4, Math.hypot(aim.clampedX - aim.endX, aim.clampedZ - aim.endZ));
        this.blockedStripMat.uvScale[0] = Math.max(1, remLen / 1.5);
        this.updateStrip(
          this.lineBlocked,
          aim.endX,
          aim.endZ,
          aim.clampedX,
          aim.clampedZ,
          halfW,
          LIFT_Y,
        );
        out.push({
          mesh: this.lineBlocked.mesh,
          material: this.blockedStripMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
        this.updateWallBar(
          this.wallBar,
          aim.endX,
          aim.endZ,
          aim.dirX,
          aim.dirZ,
          halfW * 1.45,
          LIFT_Y + 0.03,
        );
        out.push({
          mesh: this.wallBar.mesh,
          material: this.wallBarMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
      }
      if (spec.kind === 'dash' && spec.secondaryRadius > 0.2) {
        this.updateDisc(this.discFill, aim.endX, aim.endZ, spec.secondaryRadius, LIFT_Y);
        this.updateRing(
          this.targetRing,
          aim.endX,
          aim.endZ,
          spec.secondaryRadius,
          RETICLE_BAND_WIDTH,
          LIFT_Y + 0.02,
        );
        out.push({
          mesh: this.discFill.mesh,
          material: discMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
        out.push({
          mesh: this.targetRing.mesh,
          material: reticleMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
      }
      return;
    }

    if (spec.kind === 'circle') {
      const cx = aim.aoeCenterX;
      const cz = aim.aoeCenterZ;
      const rad = Math.max(0.8, spec.radius);
      this.updateDisc(this.discFill, cx, cz, rad, LIFT_Y);
      this.updateRing(this.targetRing, cx, cz, rad, RETICLE_BAND_WIDTH, LIFT_Y + 0.02);
      out.push({
        mesh: this.discFill.mesh,
        material: discMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      out.push({
        mesh: this.targetRing.mesh,
        material: reticleMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      if (spec.secondaryRadius > rad + 0.2) {
        this.secondaryRangeMat.uvScale[0] = Math.max(10, Math.round(spec.secondaryRadius * 1.4));
        this.updateRing(
          this.secondaryRing,
          cx,
          cz,
          spec.secondaryRadius,
          RANGE_BAND_WIDTH * 0.85,
          LIFT_Y + 0.01,
        );
        out.push({
          mesh: this.secondaryRing.mesh,
          material: this.secondaryRangeMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
      }
      return;
    }

    if (spec.kind === 'cone') {
      const halfAng = Math.max(0.08, spec.halfAngleRad);
      this.updateCone(
        this.coneFill,
        this.coneBorder,
        originX,
        originZ,
        aim.yaw,
        spec.range,
        halfAng,
        LIFT_Y,
      );
      out.push({
        mesh: this.coneFill.mesh,
        material: coneMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      out.push({
        mesh: this.coneBorder.mesh,
        material: reticleMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      return;
    }

    if (spec.kind === 'unit-target' && preview.targetUnitId !== null) {
      const pulse = 1 + Math.sin(this.animPhase * 5.0) * 0.04;
      const r = Math.max(0.95, preview.targetUnitRadius + 0.42) * pulse;
      this.updateRing(
        this.targetRing,
        preview.targetUnitX,
        preview.targetUnitZ,
        r,
        RETICLE_BAND_WIDTH,
        LIFT_Y + 0.03,
      );
      const dist = Math.max(
        0.5,
        Math.hypot(preview.targetUnitX - originX, preview.targetUnitZ - originZ),
      );
      tetherMat.uvScale[0] = Math.max(1.5, dist / 2.4);
      this.updateStrip(
        this.tetherStrip,
        originX,
        originZ,
        preview.targetUnitX,
        preview.targetUnitZ,
        0.24,
        LIFT_Y + 0.02,
      );
      out.push({
        mesh: this.targetRing.mesh,
        material: reticleMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      out.push({
        mesh: this.tetherStrip.mesh,
        material: tetherMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
  }

  public appendActiveCastPreview(
    out: RenderSubmissionItem[],
    originX: number,
    originZ: number,
    castPreview: {
      readonly indicatorKind: AbilityIndicatorKind;
      readonly radius: number;
      readonly width: number;
      readonly halfAngleRad: number;
      readonly secondaryRadius: number;
      readonly targetX: number;
      readonly targetZ: number;
      readonly endX: number;
      readonly endZ: number;
      readonly hitWall: boolean;
    },
  ): void {
    const kind = castPreview.indicatorKind;
    if (kind === 'none') return;
    if (kind === 'line' || kind === 'direction' || kind === 'dash') {
      const halfW = Math.max(0.55, castPreview.width * 0.55);
      const len = Math.max(0.5, Math.hypot(castPreview.endX - originX, castPreview.endZ - originZ));
      this.updateStrip(
        this.lineValid,
        originX,
        originZ,
        castPreview.endX,
        castPreview.endZ,
        halfW,
        LIFT_Y + 0.01,
      );
      out.push({
        mesh: this.lineValid.mesh,
        material: castPreview.hitWall ? this.amberLineMat : this.cyanLineMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      const chevMat = castPreview.hitWall ? this.chevronAmberMat : this.chevronCyanMat;
      chevMat.uvScale[0] = Math.max(1.2, len / 3.4);
      out.push({
        mesh: this.lineValid.mesh,
        material: chevMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    } else if (kind === 'circle') {
      const rad = Math.max(0.8, castPreview.radius);
      this.updateDisc(this.discFill, castPreview.targetX, castPreview.targetZ, rad, LIFT_Y);
      this.updateRing(
        this.targetRing,
        castPreview.targetX,
        castPreview.targetZ,
        rad,
        RETICLE_BAND_WIDTH,
        LIFT_Y + 0.02,
      );
      out.push({
        mesh: this.discFill.mesh,
        material: this.cyanDiscMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      out.push({
        mesh: this.targetRing.mesh,
        material: this.cyanReticleMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    } else if (kind === 'cone') {
      const dx = castPreview.endX - originX;
      const dz = castPreview.endZ - originZ;
      const range = Math.max(1, Math.hypot(dx, dz));
      this.updateCone(
        this.coneFill,
        this.coneBorder,
        originX,
        originZ,
        Math.atan2(dx, dz),
        range,
        Math.max(0.08, castPreview.halfAngleRad),
        LIFT_Y,
      );
      out.push({
        mesh: this.coneFill.mesh,
        material: this.cyanConeMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      out.push({
        mesh: this.coneBorder.mesh,
        material: this.cyanReticleMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
  }

  private updateRing(
    slot: DynamicMeshSlot,
    cx: number,
    cz: number,
    radius: number,
    bandWidth: number,
    liftY: number,
  ): void {
    // Align texture crisp outer hairline (v = 0.85) with exact gameplay radius.
    const innerR = Math.max(0.08, radius - bandWidth * 0.85);
    const outerR = radius + bandWidth * 0.15;
    const buf = slot.data;
    for (let i = 0; i <= RING_SEGS; i++) {
      const a = (i / RING_SEGS) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ix = cx + ca * innerR;
      const iz = cz + sa * innerR;
      const ox = cx + ca * outerR;
      const oz = cz + sa * outerR;
      writeVert(
        buf,
        i * 2,
        ix,
        sampleTerrainOverlayY(this.map, ix, iz, liftY),
        iz,
        i / RING_SEGS,
        0,
      );
      writeVert(
        buf,
        i * 2 + 1,
        ox,
        sampleTerrainOverlayY(this.map, ox, oz, liftY),
        oz,
        i / RING_SEGS,
        1,
      );
    }
    this.renderer.updateMeshVertices(slot.mesh.id, 0, buf);
  }

  private updateStrip(
    slot: DynamicMeshSlot,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    halfW: number,
    liftY: number,
  ): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * halfW;
    const nz = (dx / len) * halfW;
    const buf = slot.data;
    for (let i = 0; i <= LINE_SEGS; i++) {
      const t = i / LINE_SEGS;
      const px = x0 + dx * t;
      const pz = z0 + dz * t;
      const lx = px - nx;
      const lz = pz - nz;
      const rx = px + nx;
      const rz = pz + nz;
      writeVert(buf, i * 2, lx, sampleTerrainOverlayY(this.map, lx, lz, liftY), lz, t, 0);
      writeVert(buf, i * 2 + 1, rx, sampleTerrainOverlayY(this.map, rx, rz, liftY), rz, t, 1);
    }
    this.renderer.updateMeshVertices(slot.mesh.id, 0, buf);
  }

  private updateWallBar(
    slot: DynamicMeshSlot,
    cx: number,
    cz: number,
    dirX: number,
    dirZ: number,
    halfLen: number,
    liftY: number,
  ): void {
    const tx = -dirZ * halfLen;
    const tz = dirX * halfLen;
    const wx = dirX * 0.22;
    const wz = dirZ * 0.22;
    const buf = slot.data;
    const x0 = cx - tx - wx;
    const z0 = cz - tz - wz;
    const x1 = cx - tx + wx;
    const z1 = cz - tz + wz;
    const x2 = cx + tx - wx;
    const z2 = cz + tz - wz;
    const x3 = cx + tx + wx;
    const z3 = cz + tz + wz;
    writeVert(buf, 0, x0, sampleTerrainOverlayY(this.map, x0, z0, liftY), z0, 0, 0);
    writeVert(buf, 1, x1, sampleTerrainOverlayY(this.map, x1, z1, liftY), z1, 0, 1);
    writeVert(buf, 2, x2, sampleTerrainOverlayY(this.map, x2, z2, liftY), z2, 1, 0);
    writeVert(buf, 3, x3, sampleTerrainOverlayY(this.map, x3, z3, liftY), z3, 1, 1);
    this.renderer.updateMeshVertices(slot.mesh.id, 0, buf);
  }

  private updateDisc(
    slot: DynamicMeshSlot,
    cx: number,
    cz: number,
    radius: number,
    liftY: number,
  ): void {
    const buf = slot.data;
    const stride = DISC_ANG_SEGS + 1;
    for (let r = 0; r <= DISC_RAD_RINGS; r++) {
      const rr = (r / DISC_RAD_RINGS) * radius;
      for (let c = 0; c <= DISC_ANG_SEGS; c++) {
        const a = (c / DISC_ANG_SEGS) * Math.PI * 2;
        const px = cx + Math.cos(a) * rr;
        const pz = cz + Math.sin(a) * rr;
        writeVert(
          buf,
          r * stride + c,
          px,
          sampleTerrainOverlayY(this.map, px, pz, liftY),
          pz,
          c / DISC_ANG_SEGS,
          r / DISC_RAD_RINGS,
        );
      }
    }
    this.renderer.updateMeshVertices(slot.mesh.id, 0, buf);
  }

  private updateCone(
    fillSlot: DynamicMeshSlot,
    borderSlot: DynamicMeshSlot,
    ox: number,
    oz: number,
    yaw: number,
    range: number,
    halfAngleRad: number,
    liftY: number,
  ): void {
    const buf = fillSlot.data;
    const stride = CONE_ANG_SEGS + 1;
    for (let r = 0; r <= CONE_RAD_SEGS; r++) {
      const rr = (r / CONE_RAD_SEGS) * range;
      for (let c = 0; c <= CONE_ANG_SEGS; c++) {
        const t = c / CONE_ANG_SEGS;
        const a = yaw - halfAngleRad + t * halfAngleRad * 2;
        const px = ox + Math.sin(a) * rr;
        const pz = oz + Math.cos(a) * rr;
        writeVert(
          buf,
          r * stride + c,
          px,
          sampleTerrainOverlayY(this.map, px, pz, liftY),
          pz,
          t,
          r / CONE_RAD_SEGS,
        );
      }
    }
    this.renderer.updateMeshVertices(fillSlot.mesh.id, 0, buf);

    const bBuf = borderSlot.data;
    const bandW = 0.38;
    const innerR = Math.max(0.15, range - bandW * 0.85);
    const outerR = range + bandW * 0.15;
    for (let c = 0; c <= CONE_ANG_SEGS; c++) {
      const t = c / CONE_ANG_SEGS;
      const a = yaw - halfAngleRad + t * halfAngleRad * 2;
      const ix = ox + Math.sin(a) * innerR;
      const iz = oz + Math.cos(a) * innerR;
      const ex = ox + Math.sin(a) * outerR;
      const ez = oz + Math.cos(a) * outerR;
      writeVert(bBuf, c * 2, ix, sampleTerrainOverlayY(this.map, ix, iz, liftY + 0.02), iz, t, 0);
      writeVert(
        bBuf,
        c * 2 + 1,
        ex,
        sampleTerrainOverlayY(this.map, ex, ez, liftY + 0.02),
        ez,
        t,
        1,
      );
    }
    this.renderer.updateMeshVertices(borderSlot.mesh.id, 0, bBuf);
  }
}
