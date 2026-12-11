import {
  AnimationClip,
  AnimationPlayer,
  AnimationStateMachine,
  type IAnimationSystem,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import { type GltfAsset, type GltfImageAsset, parseGlb } from '@ure/assets';
import { createCapsuleGeometry } from '@ure/geometry';
import { Quaternion, Vector3, clamp } from '@ure/math';
import type { NavigationSystem } from '@ure/nav';
import {
  type ForwardRenderer,
  Material,
  type TextureDesc,
  type TextureHandle,
  createStylizedMaterialParams,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { ArenaMapData } from './arena-map';
import type { BlackHolePullSample } from './black-hole-ability';

/** Subtle tileable optical-lens ripple normal map enhancing refraction on flat voxel facets. */
function createOpticalCloakNormalDesc(): TextureDesc {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const dx = Math.cos(u * 2) * 0.42 + Math.cos(u * 3 + v * 2) * 0.24;
      const dy = Math.sin(v * 2) * 0.42 + Math.sin(u * 2 - v * 3) * 0.24;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  return {
    id: 'arena:optical-cloak-normal',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: false,
  };
}

async function decodeImageToRgba8(
  image: GltfImageAsset,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null> {
  if (image.data.byteLength === 0 || typeof createImageBitmap !== 'function') return null;
  const copy = new Uint8Array(image.data.byteLength);
  copy.set(image.data);
  const blob = new Blob([copy], { type: image.mimeType || 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return null;
  }
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return {
    width: imgData.width,
    height: imgData.height,
    data: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
  };
}

async function uploadEmbeddedTextures(
  asset: GltfAsset,
  renderer: ForwardRenderer,
): Promise<Map<number, TextureHandle>> {
  const handles = new Map<number, TextureHandle>();
  for (let i = 0; i < asset.textures.length; i++) {
    const tex = asset.textures[i];
    if (!tex) continue;
    const img = asset.images[tex.imageIndex];
    if (!img) continue;
    const decoded = await decodeImageToRgba8(img);
    if (!decoded) continue;
    const handle = renderer.uploadTexture({
      id: `${asset.id}:tex:${i}`,
      width: decoded.width,
      height: decoded.height,
      format: 'rgba8',
      minFilter: tex.sampler.minFilter,
      magFilter: tex.sampler.magFilter,
      wrapS: tex.sampler.wrapS,
      wrapT: tex.sampler.wrapT,
      generateMipmaps: tex.sampler.minFilter === 'linear-mipmap-linear',
      data: decoded.data,
    });
    handles.set(i, handle);
  }
  return handles;
}

export interface HeroMoveTarget {
  readonly x: number;
  readonly z: number;
  readonly pulseAge: number;
  readonly active: boolean;
}

/**
 * Playable hero controller using `pixel-character.glb`, `@ure/animation` `AnimationStateMachine`,
 * and slope-aware ramp/cliff steering on top of `ArenaMapData`.
 */
export class ArenaHeroController {
  public readonly rootNode: SceneNode;
  public readonly position = new Vector3(-1.4, 0, 1.4);
  public readonly velocity = { x: 0, z: 0 };
  public yaw = Math.PI * 0.75; // Initially facing NE toward Dire high-ground ramp
  public moveSpeed = 5.4;
  public visionRadius = 9.2;
  public hp = 1200;
  public readonly maxHp = 1200;
  public mana = 520;
  public readonly maxMana = 520;

  private readonly scene: Scene;
  private readonly map: ArenaMapData;
  private readonly renderer: ForwardRenderer;
  private readonly animSystem: IAnimationSystem;
  private readonly materials: Map<string, Material>;
  private navigator: NavigationSystem | null = null;

  private skeletonInstance: SkeletonInstance | null = null;
  private player: AnimationPlayer | null = null;
  private fsm: AnimationStateMachine | null = null;
  private meshNode: SceneNode | null = null;
  private heroMaterial: Material | null = null;
  private cloakNormalTex: TextureHandle | null = null;
  private cloakTarget = false;
  private cloakFactor = 0;
  private cloakTime = 0;

  private readonly waypoints: { x: number; z: number }[] = [];
  private lastClickX = 0;
  private lastClickZ = 0;
  private clickPulseAge = 99;
  private isMovingNow = false;
  private gravityStatus: 'none' | 'pulled' | 'trapped' = 'none';
  private readonly rotQuat = new Quaternion();

  public constructor(
    scene: Scene,
    renderer: ForwardRenderer,
    animSystem: IAnimationSystem,
    map: ArenaMapData,
    materials: Map<string, Material>,
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.animSystem = animSystem;
    this.map = map;
    this.materials = materials;

    this.position.y = map.heightmap.getHeightAt(this.position.x, this.position.z);
    this.rootNode = scene.createNode({ id: 'arena-hero-root', name: 'ArenaHero' });
    this.rootNode.transform.setPosition(this.position.x, this.position.y, this.position.z);
    this.rootNode.transform.rotation.fromAxisAngle(Vector3.UP, this.yaw);
    this.rootNode.transform.markDirty();
  }

  public get currentFsmState(): string {
    const base = this.fsm?.currentState ?? (this.isMovingNow ? 'Walk' : 'Idle');
    const cloakTag = this.cloakFactor > 0.05 ? ' · 隐身' : '';
    const gravTag =
      this.gravityStatus === 'trapped'
        ? ' · 引力束缚'
        : this.gravityStatus === 'pulled'
          ? ' · 引力牵引'
          : '';
    return `${base}${cloakTag}${gravTag}`;
  }

  public get isCloaked(): boolean {
    return this.cloakTarget;
  }

  public toggleCloak(): boolean {
    this.cloakTarget = !this.cloakTarget;
    return this.cloakTarget;
  }

  public setCloaked(enabled: boolean): void {
    this.cloakTarget = enabled;
  }

  public get skinningMatrices(): Float32Array | null {
    return this.skeletonInstance ? this.skeletonInstance.skinMatrices : null;
  }

  public get moveTarget(): HeroMoveTarget {
    return {
      x: this.lastClickX,
      z: this.lastClickZ,
      pulseAge: this.clickPulseAge,
      active: this.waypoints.length > 0 || this.clickPulseAge < 1.1,
    };
  }

  public async loadCharacter(url: string = '/models/pixel-character.glb'): Promise<boolean> {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buffer = await resp.arrayBuffer();
      const asset = parseGlb(buffer, 'arena:pixel-hero');
      const meshEntry = asset.meshes[0];
      const skinAsset = asset.skins[0];
      if (!meshEntry || !skinAsset) throw new Error('Missing skinned mesh');

      const texHandles = await uploadEmbeddedTextures(asset, this.renderer);
      const matAsset = asset.materials[0];
      const baseTex =
        matAsset?.baseColorTextureIndex !== undefined
          ? (texHandles.get(matAsset.baseColorTextureIndex) ?? null)
          : null;

      const baseColor = matAsset
        ? {
            r: matAsset.baseColor[0],
            g: matAsset.baseColor[1],
            b: matAsset.baseColor[2],
            a: matAsset.baseColor[3],
          }
        : { r: 1, g: 1, b: 1, a: 1 };
      const heroMat = new Material({
        id: 'mat:arena-hero',
        shadingModel: 'pbr',
        baseColor,
        baseColorTexture: baseTex,
        metallic: matAsset?.metallicFactor ?? 0,
        roughness: matAsset?.roughnessFactor ?? 0.88,
        castShadow: true,
        receiveShadow: true,
        ior: 1.32,
        refractionThickness: 0.88,
        chromaticDispersion: 0.48,
        fresnelRimColor: { r: 0.42, g: 0.9, b: 1.0, a: 1 },
        fresnelRimIntensity: 1.05,
        fresnelPower: 2.6,
        refractionTint: { r: 0.92, g: 0.98, b: 1.0, a: 1 },
        refractionDepthPrePass: true,
        stylized: createStylizedMaterialParams({
          gradientStrength: 0.52,
          gradientMinY: 0.0,
          gradientMaxY: 1.75,
          gradientBottomColor: { r: 0.68, g: 0.72, b: 0.78, a: 1 },
          gradientTopColor: { r: 1.16, g: 1.14, b: 1.08, a: 1 },
          rimColor: { r: 0.46, g: 0.88, b: 1.0, a: 1 },
          rimIntensity: 0.72,
          rimPower: 2.8,
          rimSkyBias: 0.62,
        }),
      });
      this.materials.set(heroMat.id, heroMat);
      this.heroMaterial = heroMat;
      this.cloakNormalTex = this.renderer.uploadTexture(createOpticalCloakNormalDesc());

      const handle = this.renderer.uploadMesh(meshEntry);
      const meshNode = this.scene.createNode(
        {
          id: 'arena-hero-mesh',
          name: 'HeroPixelMesh',
          renderable: {
            meshId: handle.id,
            materialId: heroMat.id,
            localBounds: meshEntry.bounds,
            castShadow: true,
            receiveShadow: true,
          },
        },
        this.rootNode,
      );
      meshNode.transform.setScale(1.12, 1.12, 1.12);
      this.meshNode = meshNode;

      // Build skeleton, AnimationPlayer, and declarative AnimationStateMachine
      const nodeToJoint = new Map<number, number>();
      skinAsset.jointNodeIndices.forEach((nodeIdx, jIdx) => nodeToJoint.set(nodeIdx, jIdx));

      const skeleton = new Skeleton(
        skinAsset.name,
        skinAsset.jointNodeIndices.map((nodeIdx, jIdx) => {
          const n = asset.nodes[nodeIdx];
          const ibm = skinAsset.inverseBindMatrices?.subarray(jIdx * 16, jIdx * 16 + 16);
          return {
            name: skinAsset.jointNames[jIdx] ?? `joint-${jIdx}`,
            parentIndex: skinAsset.parentJointIndices[jIdx] ?? -1,
            restTranslation: n
              ? { x: n.translation[0], y: n.translation[1], z: n.translation[2] }
              : undefined,
            restRotation: n
              ? { x: n.rotation[0], y: n.rotation[1], z: n.rotation[2], w: n.rotation[3] }
              : undefined,
            restScale: n ? { x: n.scale[0], y: n.scale[1], z: n.scale[2] } : undefined,
            inverseBindMatrix: ibm,
          };
        }),
      );
      this.skeletonInstance = new SkeletonInstance(skeleton);
      this.player = new AnimationPlayer('arena-hero-player', this.skeletonInstance);

      for (const clipAsset of asset.animations) {
        const tracks = clipAsset.channels
          .map((ch) => {
            const boneIndex = nodeToJoint.get(ch.targetNodeIndex);
            if (boneIndex === undefined) return null;
            return new KeyframeTrack({
              boneIndex,
              property: ch.path,
              interpolation: ch.interpolation,
              times: ch.times,
              values: ch.values,
            });
          })
          .filter((t): t is KeyframeTrack => t !== null);
        this.player.addClip(
          new AnimationClip(clipAsset.name, clipAsset.name, tracks, clipAsset.duration),
        );
      }

      this.animSystem.register(this.player);

      const clipNames = this.player.getClipIds();
      const idleClip = clipNames.find((c) => /idle/i.test(c)) ?? clipNames[0] ?? 'Idle';
      const walkClip = clipNames.find((c) => /walk|run/i.test(c)) ?? idleClip;
      const waveClip = clipNames.find((c) => /wave|attack/i.test(c)) ?? idleClip;

      this.fsm = new AnimationStateMachine(this.player)
        .addState({ name: 'Idle', clipId: idleClip, wrapMode: 'loop', speed: 1 })
        .addState({ name: 'Walk', clipId: walkClip, wrapMode: 'loop', speed: 1.35 })
        .addState({ name: 'Wave', clipId: waveClip, wrapMode: 'once', speed: 1.25 })
        .addTransition({
          from: 'Idle',
          to: 'Walk',
          duration: 0.14,
          condition: (p) => p.getBool('isMoving'),
        })
        .addTransition({
          from: 'Walk',
          to: 'Idle',
          duration: 0.18,
          condition: (p) => !p.getBool('isMoving'),
        })
        .addTransition({
          from: '*',
          to: 'Wave',
          duration: 0.12,
          trigger: 'wave',
          priority: 10,
          allowSelfTransition: true,
        })
        .addTransition({
          from: 'Wave',
          to: 'Walk',
          duration: 0.12,
          priority: 5,
          condition: (p) => p.getBool('isMoving'),
        })
        .addTransition({
          from: 'Wave',
          to: 'Idle',
          duration: 0.2,
          hasExitTime: true,
          exitTime: 0.72,
        })
        .start('Idle', 0);

      return true;
    } catch {
      const mesh = createCapsuleGeometry({
        radius: 0.4,
        length: 0.8,
        radialSegments: 12,
        capSegments: 6,
        id: 'arena:fallback-hero',
      });
      this.renderer.uploadMesh(mesh);
      const mat = new Material({
        id: 'mat:arena-hero',
        shadingModel: 'pbr',
        baseColor: { r: 0.92, g: 0.28, b: 0.22, a: 1 },
        metallic: 0.15,
        roughness: 0.45,
        ior: 1.32,
        refractionThickness: 0.88,
        chromaticDispersion: 0.48,
        fresnelRimColor: { r: 0.42, g: 0.9, b: 1.0, a: 1 },
        fresnelRimIntensity: 1.05,
        fresnelPower: 2.6,
      });
      this.materials.set(mat.id, mat);
      this.heroMaterial = mat;
      this.cloakNormalTex = this.renderer.uploadTexture(createOpticalCloakNormalDesc());
      const node = this.scene.createNode(
        {
          id: 'arena-fallback-hero',
          name: 'FallbackHeroMesh',
          renderable: {
            meshId: mesh.id,
            materialId: mat.id,
            localBounds: mesh.bounds,
            castShadow: true,
            receiveShadow: true,
          },
        },
        this.rootNode,
      );
      node.transform.setPosition(0, 0.8, 0);
      this.meshNode = node;
      return false;
    }
  }

  public setNavigator(nav: NavigationSystem): void {
    this.navigator = nav;
  }

  public getActiveWaypoints(): readonly { readonly x: number; readonly z: number }[] {
    return this.waypoints;
  }

  public get preferredVelocity(): { readonly x: number; readonly z: number } {
    const wp = this.waypoints[0];
    if (!wp || this.gravityStatus === 'trapped') return { x: 0, z: 0 };
    const dx = wp.x - this.position.x;
    const dz = wp.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.18) return { x: 0, z: 0 };
    return { x: (dx / dist) * this.moveSpeed, z: (dz / dist) * this.moveSpeed };
  }

  public spendMana(cost: number): void {
    this.mana = clamp(this.mana - cost, 0, this.maxMana);
  }

  public healHero(hpGain: number, manaGain: number): void {
    this.hp = clamp(this.hp + hpGain, 0, this.maxHp);
    this.mana = clamp(this.mana + manaGain, 0, this.maxMana);
  }

  public commandMoveTo(x: number, z: number): { readonly x: number; readonly z: number } {
    const limit = this.map.worldSize * 0.5 - 1.7;
    const tx = clamp(x, -limit, limit);
    const tz = clamp(z, -limit, limit);
    this.waypoints.length = 0;

    if (this.navigator) {
      const res = this.navigator.findPath(this.position.x, this.position.z, tx, tz, {
        smooth: true,
        snapBlockedEndpoints: true,
        maxSnapCells: 14,
      });
      if (res.waypoints.length > 0) {
        for (let i = 0; i < res.waypoints.length; i++) {
          const pt = res.waypoints[i];
          if (pt) this.waypoints.push({ x: pt.x, z: pt.z });
        }
      } else {
        this.waypoints.push({ x: tx, z: tz });
      }
    } else {
      this.waypoints.push({ x: tx, z: tz });
    }

    const finalWp = this.waypoints[this.waypoints.length - 1];
    this.lastClickX = finalWp ? finalWp.x : tx;
    this.lastClickZ = finalWp ? finalWp.z : tz;
    this.clickPulseAge = 0;
    return { x: this.lastClickX, z: this.lastClickZ };
  }

  public commandWaypoints(points: readonly { readonly x: number; readonly z: number }[]): void {
    this.waypoints.length = 0;
    for (const p of points) {
      this.waypoints.push({ x: p.x, z: p.z });
    }
    const last = points[points.length - 1];
    if (last) {
      this.lastClickX = last.x;
      this.lastClickZ = last.z;
      this.clickPulseAge = 0;
    }
  }

  public stopMovement(): void {
    this.waypoints.length = 0;
    this.isMovingNow = false;
    this.fsm?.setBool('isMoving', false);
  }

  public faceTarget(x: number, z: number): void {
    const dx = x - this.position.x;
    const dz = z - this.position.z;
    if (Math.hypot(dx, dz) > 1e-4) {
      this.yaw = Math.atan2(dx, dz);
      this.rotQuat.fromAxisAngle(Vector3.UP, this.yaw);
      this.rootNode.transform.rotation.copy(this.rotQuat);
      this.rootNode.transform.markDirty();
    }
  }

  public triggerWave(): void {
    this.waypoints.length = 0;
    this.fsm?.setBool('isMoving', false);
    this.fsm?.setTrigger('wave');
  }

  public update(
    deltaTime: number,
    gravityPull?: BlackHolePullSample | null,
    rvoVelocity?: { readonly vx: number; readonly vz: number } | null,
  ): void {
    const dt = Math.min(0.05, Math.max(0, deltaTime));
    this.clickPulseAge += dt;
    // Gentle Dota 2 base HP & Mana regeneration
    this.hp = Math.min(this.maxHp, this.hp + 9 * dt);
    this.mana = Math.min(this.maxMana, this.mana + 18 * dt);

    const prevX = this.position.x;
    const prevZ = this.position.z;
    let moved = false;
    const trapped = Boolean(gravityPull?.immobilized);
    this.gravityStatus = trapped ? 'trapped' : gravityPull ? 'pulled' : 'none';

    if (trapped) {
      // Completely bound inside the Black Hole control radius: own locomotion suppressed!
      this.waypoints.length = 0;
    } else {
      while (this.waypoints.length > 0) {
        const wp = this.waypoints[0];
        if (!wp) break;
        const reachDist = this.waypoints.length > 1 ? 0.34 : 0.2;
        if (Math.hypot(wp.x - this.position.x, wp.z - this.position.z) <= reachDist) {
          this.waypoints.shift();
        } else {
          break;
        }
      }

      const wp = this.waypoints[0];
      if (wp) {
        const dx = wp.x - this.position.x;
        const dz = wp.z - this.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 1e-4) {
          const prefVx = (dx / dist) * this.moveSpeed;
          const prefVz = (dz / dist) * this.moveSpeed;
          const useVx = rvoVelocity ? rvoVelocity.vx : prefVx;
          const useVz = rvoVelocity ? rvoVelocity.vz : prefVz;
          const speed = Math.hypot(useVx, useVz);
          const dirX = speed > 1e-4 ? useVx / speed : dx / dist;
          const dirZ = speed > 1e-4 ? useVz / speed : dz / dist;
          const step = Math.min(dist, Math.max(speed, 0.5) * dt);
          const nx = this.position.x + dirX * step;
          const nz = this.position.z + dirZ * step;

          if (this.map.isWalkable(nx, nz)) {
            this.position.x = nx;
            this.position.z = nz;
            moved = true;
          } else {
            const angles = [0.45, -0.45, 0.9, -0.9];
            for (const a of angles) {
              const c = Math.cos(a);
              const s = Math.sin(a);
              const sx = this.position.x + (dirX * c - dirZ * s) * step * 0.85;
              const sz = this.position.z + (dirX * s + dirZ * c) * step * 0.85;
              if (this.map.isWalkable(sx, sz)) {
                this.position.x = sx;
                this.position.z = sz;
                moved = true;
                break;
              }
            }
            if (!moved) {
              this.waypoints.shift();
            }
          }

          if (moved) {
            const targetYaw = Math.atan2(dirX, dirZ);
            let deltaYaw = targetYaw - this.yaw;
            while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
            while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
            this.yaw += deltaYaw * Math.min(1, dt * 14);
          }
        }
      }
    }

    // Apply physical Black Hole gravitational displacement (closer = stronger pull; trapped = swirled inward)
    if (gravityPull) {
      const lim = this.map.worldSize * 0.5 - 1.4;
      const gx = clamp(this.position.x + gravityPull.pullX * dt, -lim, lim);
      const gz = clamp(this.position.z + gravityPull.pullZ * dt, -lim, lim);
      if (trapped || this.map.isWalkable(gx, gz)) {
        this.position.x = gx;
        this.position.z = gz;
      }
      if (trapped) {
        this.yaw += dt * 4.5;
      }
    }

    this.velocity.x = dt > 1e-4 ? (this.position.x - prevX) / dt : 0;
    this.velocity.z = dt > 1e-4 ? (this.position.z - prevZ) / dt : 0;
    this.isMovingNow = moved;
    this.position.y = this.map.heightmap.getHeightAt(this.position.x, this.position.z);

    this.rootNode.transform.setPosition(this.position.x, this.position.y, this.position.z);
    this.rotQuat.fromAxisAngle(Vector3.UP, this.yaw);
    this.rootNode.transform.rotation.copy(this.rotQuat);
    this.rootNode.transform.markDirty();

    this.fsm?.setBool('isMoving', moved);
    this.fsm?.update(dt);

    // Smooth optical cloak phase-shift (transmission 0 <-> 0.90 + animated ripple normals)
    this.cloakTime += dt;
    const goal = this.cloakTarget ? 1 : 0;
    const blend = 1 - Math.exp(-9 * dt);
    this.cloakFactor += (goal - this.cloakFactor) * blend;
    if (Math.abs(goal - this.cloakFactor) < 0.002) this.cloakFactor = goal;

    if (this.heroMaterial) {
      const active = this.cloakFactor > 0.004;
      this.heroMaterial.transmission = active ? this.cloakFactor * 0.9 : 0;
      this.heroMaterial.normalTexture = active ? this.cloakNormalTex : null;
      this.heroMaterial.normalScale = active ? 0.65 * this.cloakFactor : 0;
      this.heroMaterial.roughness = active ? 0.12 : 0.88;
      this.heroMaterial.fresnelRimIntensity = active
        ? 0.95 + Math.sin(this.cloakTime * 4) * 0.12
        : 0;
      this.heroMaterial.castShadow = !active;
    }
  }

  public getMeshNode(): SceneNode | null {
    return this.meshNode;
  }
}
