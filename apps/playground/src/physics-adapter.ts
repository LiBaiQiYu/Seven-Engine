import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { Quaternion, type Ray, SeededRandom, Vector3 } from '@ure/math';
import {
  type IPhysicsWorld,
  type RigidBody,
  VortexField,
  createBoxShape,
  createHeightfieldShape,
  createPlaneShape,
  createSphereShape,
} from '@ure/physics';
import { type ForwardRenderer, Material, type MeshHandle } from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { Heightmap } from '@ure/terrain';

interface BodyVisualLink {
  readonly body: RigidBody;
  readonly node: SceneNode;
}

/**
 * Decoupled Physics <-> Scene synchronization adapter for the Playground (ADR-0005).
 * `@ure/physics` never imports `@ure/scene` or `@ure/renderer-core`.
 */
export class PhysicsSandboxAdapter {
  private readonly physics: IPhysicsWorld;
  private readonly scene: Scene;
  private readonly meshes: Map<string, MeshHandle>;
  private readonly materials: Map<string, Material>;

  private readonly links: BodyVisualLink[] = [];
  private readonly rng = new SeededRandom(1337);
  private readonly scratchPos = new Vector3();
  private readonly scratchRot = new Quaternion();
  private readonly vortexField: VortexField;

  private readonly dynBoxMeshId = 'mesh.phys.box';
  private readonly dynSphereMeshId = 'mesh.phys.sphere';
  private readonly dynBoxMatId = 'mat.phys.box';
  private readonly dynSphereMatId = 'mat.phys.sphere';
  private readonly dynBoxBounds;
  private readonly dynSphereBounds;
  private spawnCounter = 0;
  private activeHeightmap: Heightmap | null = null;
  public readonly beaconBodyId = 'trigger-beacon';
  public readonly beaconMaterial: Material;
  private onBodyAdded?: ((bodyId: string) => void) | undefined;
  private onBodiesReset?: (() => void) | undefined;

  public constructor(
    physics: IPhysicsWorld,
    scene: Scene,
    renderer: ForwardRenderer,
    meshes: Map<string, MeshHandle>,
    materials: Map<string, Material>,
  ) {
    this.physics = physics;
    this.scene = scene;
    this.meshes = meshes;
    this.materials = materials;

    const boxMesh = createBoxGeometry({
      width: 0.7,
      height: 0.7,
      depth: 0.7,
      id: this.dynBoxMeshId,
    });
    const sphereMesh = createSphereGeometry({
      radius: 0.38,
      widthSegments: 20,
      heightSegments: 14,
      id: this.dynSphereMeshId,
    });
    this.dynBoxBounds = boxMesh.bounds;
    this.dynSphereBounds = sphereMesh.bounds;

    this.meshes.set(boxMesh.id, renderer.uploadMesh(boxMesh));
    this.meshes.set(sphereMesh.id, renderer.uploadMesh(sphereMesh));

    this.materials.set(
      this.dynBoxMatId,
      new Material({
        id: this.dynBoxMatId,
        shadingModel: 'pbr',
        baseColor: { r: 0.92, g: 0.28, b: 0.38, a: 1 },
        metallic: 0.32,
        roughness: 0.36,
        castShadow: true,
        receiveShadow: true,
      }),
    );
    this.materials.set(
      this.dynSphereMatId,
      new Material({
        id: this.dynSphereMatId,
        shadingModel: 'pbr',
        baseColor: { r: 0.98, g: 0.78, b: 0.24, a: 1 },
        metallic: 0.88,
        roughness: 0.2,
        castShadow: true,
        receiveShadow: true,
      }),
    );

    const beaconMesh = createBoxGeometry({
      width: 2.2,
      height: 0.08,
      depth: 2.2,
      id: 'mesh.trigger.beacon',
    });
    this.meshes.set(beaconMesh.id, renderer.uploadMesh(beaconMesh));
    this.beaconMaterial = new Material({
      id: 'mat.trigger.beacon',
      shadingModel: 'pbr',
      baseColor: { r: 0.1, g: 0.72, b: 0.95, a: 0.35 },
      emissiveColor: { r: 0.05, g: 0.45, b: 0.6, a: 1 },
      alphaMode: 'blend',
      metallic: 0.1,
      roughness: 0.3,
      castShadow: false,
      receiveShadow: false,
    });
    this.materials.set(this.beaconMaterial.id, this.beaconMaterial);

    this.scene
      .createNode({
        id: 'node-trigger-beacon',
        name: 'Trigger Sensor Pad',
        renderable: {
          meshId: beaconMesh.id,
          materialId: this.beaconMaterial.id,
          localBounds: beaconMesh.bounds,
        },
      })
      .transform.setPosition(0.4, 0.05, 2.3);

    this.physics.addBody({
      id: this.beaconBodyId,
      type: 'static',
      shape: createBoxShape(1.1, 0.9, 1.1),
      position: { x: 0.4, y: 0.9, z: 2.3 },
      isTrigger: true,
    });

    this.vortexField = new VortexField({
      id: 'playground-vortex',
      center: { x: 0, y: 1.5, z: 2.2 },
      swirlStrength: 16,
      pullStrength: 6,
      liftStrength: 11.5,
      radius: 8,
    });
    this.vortexField.enabled = false;
    this.physics.addForceField(this.vortexField);

    this.resetStack();
  }

  public setEntityHooks(onBodyAdded: (bodyId: string) => void, onBodiesReset: () => void): void {
    this.onBodyAdded = onBodyAdded;
    this.onBodiesReset = onBodiesReset;
    for (const link of this.links) onBodyAdded(link.body.id);
  }

  /** Switch physical ground between Terrain `HeightfieldShape` and flat `PlaneShape`. */
  public setTerrainHeightfield(heightmap: Heightmap | null): void {
    this.activeHeightmap = heightmap;
    this.physics.removeBody('phys-ground');
    if (heightmap) {
      this.physics.addBody({
        id: 'phys-ground',
        shape: createHeightfieldShape({
          widthSamples: heightmap.widthSamples,
          depthSamples: heightmap.depthSamples,
          worldWidth: heightmap.worldWidth,
          worldDepth: heightmap.worldDepth,
          originX: heightmap.originX,
          originZ: heightmap.originZ,
          heights: heightmap.heights,
        }),
        material: { restitution: 0.25, friction: 0.5 },
      });
    } else {
      this.physics.addBody({
        id: 'phys-ground',
        shape: createPlaneShape(Vector3.UP, 0),
        material: { restitution: 0.25, friction: 0.6 },
      });
    }
    for (const link of this.links) link.body.wakeUp();
  }

  /** Drop spheres and crates onto the elevated alpine hillsides so they roll down into the basin. */
  public spawnHillsideRoll(): number {
    const hm = this.activeHeightmap;
    const spots: readonly (readonly [number, number])[] = [
      [-8.5, -5.5],
      [8.5, -5.0],
      [-7.5, 6.2],
      [7.8, 5.8],
    ];
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      if (!sp) continue;
      const sx = sp[0];
      const sz = sp[1];
      const groundY = hm ? hm.getHeightAt(sx, sz) : 0;
      if (i % 2 === 0) {
        this.spawnSphere(sx, groundY + 1.2, sz);
      } else {
        this.spawnBox(sx, groundY + 1.2, sz);
      }
      const last = this.links[this.links.length - 1];
      if (last) {
        // Slight inward nudge toward the central valley & trigger pad
        const inv = 1 / Math.max(1, Math.hypot(sx, sz));
        last.body.linearVelocity.set(-sx * inv * 2.2, 0.5, -sz * inv * 2.2);
      }
    }
    return spots.length;
  }

  public setVortexEnabled(enabled: boolean): void {
    this.vortexField.enabled = enabled;
  }

  public spawnBox(x?: number, y?: number, z?: number): void {
    const px = x ?? this.rng.nextRange(-1.4, 1.4);
    const py = y ?? this.rng.nextRange(3.2, 5.0);
    const pz = z ?? this.rng.nextRange(1.4, 3.0);
    const id = `phys-box-${++this.spawnCounter}`;

    const body = this.physics.addBody({
      id,
      shape: createBoxShape(0.35, 0.35, 0.35),
      position: { x: px, y: py, z: pz },
      rotation: new Quaternion().fromEuler(
        this.rng.nextRange(-0.2, 0.2),
        this.rng.nextRange(0, 3.14),
        this.rng.nextRange(-0.2, 0.2),
      ),
      mass: 1.2,
      material: { restitution: 0.2, friction: 0.65 },
    });
    const node = this.scene.createNode({
      id: `node-${id}`,
      name: `Physics Box #${this.spawnCounter}`,
      renderable: {
        meshId: this.dynBoxMeshId,
        materialId: this.dynBoxMatId,
        localBounds: this.dynBoxBounds,
      },
    });
    node.transform.setPosition(px, py, pz).setRotation(body.rotation);
    this.links.push({ body, node });
    this.onBodyAdded?.(id);
  }

  public spawnSphere(x?: number, y?: number, z?: number): void {
    const px = x ?? this.rng.nextRange(-1.4, 1.4);
    const py = y ?? this.rng.nextRange(3.5, 5.2);
    const pz = z ?? this.rng.nextRange(1.4, 3.0);
    const id = `phys-sphere-${++this.spawnCounter}`;

    const body = this.physics.addBody({
      id,
      shape: createSphereShape(0.38),
      position: { x: px, y: py, z: pz },
      mass: 1.0,
      material: { restitution: 0.68, friction: 0.35 },
    });
    const node = this.scene.createNode({
      id: `node-${id}`,
      name: `Bouncy Sphere #${this.spawnCounter}`,
      renderable: {
        meshId: this.dynSphereMeshId,
        materialId: this.dynSphereMatId,
        localBounds: this.dynSphereBounds,
      },
    });
    node.transform.setPosition(px, py, pz);
    this.links.push({ body, node });
    this.onBodyAdded?.(id);
  }

  /** Cast a ray into PhysicsWorld and apply an upward kick impulse if a dynamic body is hit. */
  public pokeRay(ray: Ray): string | null {
    const hit = this.physics.raycast(ray, { maxDistance: 100 });
    if (!hit || !hit.body.isDynamic) {
      return null;
    }
    const impulse = new Vector3(
      ray.direction.x * 4.5,
      Math.max(5.5, ray.direction.y * 4.5 + 6.5),
      ray.direction.z * 4.5,
    );
    hit.body.applyImpulseAtPoint(impulse, hit.point);
    return hit.body.id;
  }

  /** Sync physics poses into SceneNodes with smooth fixed-timestep render interpolation `alpha`. */
  public syncToScene(alpha: number): void {
    for (let i = 0; i < this.links.length; i++) {
      const link = this.links[i];
      if (!link) continue;
      link.body.getInterpolatedTransform(alpha, this.scratchPos, this.scratchRot);
      link.node.transform
        .setPosition(this.scratchPos.x, this.scratchPos.y, this.scratchPos.z)
        .setRotation(this.scratchRot);
    }
  }

  public resetStack(): void {
    for (const link of this.links) {
      this.physics.removeBody(link.body.id);
      this.scene.destroyNode(link.node);
    }
    this.links.length = 0;
    this.onBodiesReset?.();

    if (!this.physics.getBody('phys-ground')) {
      this.setTerrainHeightfield(this.activeHeightmap);
    }

    // Spawn a 3-cube stack + 2 bouncy spheres in front of the M1 showcase stage
    this.spawnBox(-0.6, 0.45, 2.2);
    this.spawnBox(-0.6, 1.25, 2.2);
    this.spawnBox(-0.55, 2.05, 2.2);
    this.spawnSphere(0.7, 2.8, 2.2);
    this.spawnSphere(0.3, 4.1, 2.4);
  }

  public dispose(): void {
    for (const link of this.links) {
      this.scene.destroyNode(link.node);
    }
    this.links.length = 0;
  }
}
