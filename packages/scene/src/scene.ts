import type { Serializable } from '@ure/core';
import type { Frustum } from '@ure/math';
import type { RenderableDescriptor } from './renderable';
import { SceneNode, type SceneNodeOptions } from './scene-node';

export interface SerializedNode {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
  readonly scale: readonly [number, number, number];
  readonly active: boolean;
  readonly visible: boolean;
  readonly layerMask: number;
  readonly tags: readonly string[];
  readonly renderable: {
    readonly meshId: string;
    readonly materialId: string;
    readonly castShadow?: boolean | undefined;
    readonly receiveShadow?: boolean | undefined;
    readonly renderOrder?: number | undefined;
  } | null;
}

export interface SceneSnapshot {
  readonly version: 1;
  readonly name: string;
  readonly nodes: readonly SerializedNode[];
}

export interface VisibleRenderableItem {
  readonly node: SceneNode;
  readonly renderable: RenderableDescriptor;
}

/**
 * Spatial scene container managing a rooted `SceneNode` hierarchy, world-matrix propagation,
 * frustum/layer-filtered renderable collection, and basic scene serialization (URE-TD-001 §7.2).
 */
export class Scene implements Serializable<SceneSnapshot> {
  public name: string;
  public readonly root: SceneNode;

  private readonly nodesById = new Map<string, SceneNode>();
  private nextAutoId = 1;

  public constructor(name: string = 'DefaultScene') {
    this.name = name;
    this.root = new SceneNode('__root__', { name: `${name}:Root` });
    this.nodesById.set(this.root.id, this.root);
  }

  public get nodeCount(): number {
    return this.nodesById.size;
  }

  public createNode(options: SceneNodeOptions = {}, parent: SceneNode = this.root): SceneNode {
    const id = options.id ?? `node-${this.nextAutoId++}`;
    if (this.nodesById.has(id)) {
      throw new Error(`SceneNode with id "${id}" already exists in scene "${this.name}".`);
    }
    const node = new SceneNode(id, options);
    this.nodesById.set(id, node);
    parent.addChild(node);
    return node;
  }

  public getNodeById(id: string): SceneNode | undefined {
    return this.nodesById.get(id);
  }

  public findNodeByName(name: string): SceneNode | undefined {
    for (const node of this.nodesById.values()) {
      if (node.name === name) return node;
    }
    return undefined;
  }

  /** Remove a node and its entire descendant subtree from the scene index. */
  public destroyNode(node: SceneNode): boolean {
    if (node === this.root || !this.nodesById.has(node.id)) {
      return false;
    }
    node.parent?.removeChild(node);
    const toRemove: SceneNode[] = [];
    node.traverse((n) => toRemove.push(n));
    for (const item of toRemove) {
      this.nodesById.delete(item.id);
    }
    return true;
  }

  /** Remove all non-root nodes from the scene. */
  public clear(): void {
    const topChildren = [...this.root.children];
    for (const child of topChildren) {
      this.destroyNode(child);
    }
  }

  /** Propagate dirty local transforms to world matrices and world AABBs. */
  public updateWorldMatrices(force: boolean = false): void {
    this.root.updateWorldMatrix(force);
  }

  /**
   * Collect visible, active renderables matching `layerMask` and optional `frustum` into caller-owned `out`.
   * Reuses `out` array (`out.length = 0`) to minimize per-frame GC allocations.
   */
  public collectVisibleRenderables(
    out: VisibleRenderableItem[],
    frustum?: Frustum,
    layerMask: number = 0xffffffff,
  ): VisibleRenderableItem[] {
    out.length = 0;
    this.root.traverseVisible((node) => {
      if (!node.renderable) return;
      if ((node.layerMask & layerMask) === 0) return;
      if (frustum && !node.worldBounds.isEmpty() && !frustum.intersectsAABB(node.worldBounds)) {
        return;
      }
      out.push({ node, renderable: node.renderable });
    });
    return out;
  }

  public serialize(): SceneSnapshot {
    const nodes: SerializedNode[] = [];
    this.root.traverse((node) => {
      if (node === this.root) return;
      const p = node.transform.position;
      const r = node.transform.rotation;
      const s = node.transform.scale;
      nodes.push({
        id: node.id,
        name: node.name,
        parentId: node.parent === this.root ? null : (node.parent?.id ?? null),
        position: [p.x, p.y, p.z],
        rotation: [r.x, r.y, r.z, r.w],
        scale: [s.x, s.y, s.z],
        active: node.activeSelf,
        visible: node.visibleSelf,
        layerMask: node.layerMask,
        tags: [...node.tags],
        renderable: node.renderable
          ? {
              meshId: node.renderable.meshId,
              materialId: node.renderable.materialId,
              castShadow: node.renderable.castShadow,
              receiveShadow: node.renderable.receiveShadow,
              renderOrder: node.renderable.renderOrder,
            }
          : null,
      });
    });
    return {
      version: 1,
      name: this.name,
      nodes,
    };
  }

  public deserialize(snapshot: SceneSnapshot): void {
    this.clear();
    this.name = snapshot.name;

    const created = new Map<string, SceneNode>();
    for (const item of snapshot.nodes) {
      const node = new SceneNode(item.id, {
        name: item.name,
        active: item.active,
        visible: item.visible,
        layerMask: item.layerMask,
        renderable: item.renderable ?? undefined,
      });
      node.transform.setPosition(item.position[0], item.position[1], item.position[2]);
      node.transform.setRotation({
        x: item.rotation[0],
        y: item.rotation[1],
        z: item.rotation[2],
        w: item.rotation[3],
      });
      node.transform.setScale(item.scale[0], item.scale[1], item.scale[2]);
      for (const tag of item.tags) {
        node.addTag(tag);
      }
      this.nodesById.set(node.id, node);
      created.set(node.id, node);
    }

    for (const item of snapshot.nodes) {
      const node = created.get(item.id);
      if (!node) continue;
      const parent = item.parentId ? (created.get(item.parentId) ?? this.root) : this.root;
      parent.addChild(node);
    }
    this.updateWorldMatrices(true);
  }
}
