import { EngineError } from '@ure/core';
import { AABB, Matrix4, Transform, type Vector3 } from '@ure/math';
import type { RenderableDescriptor } from './renderable';

export interface SceneNodeOptions {
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly layerMask?: number | undefined;
  readonly active?: boolean | undefined;
  readonly visible?: boolean | undefined;
  readonly renderable?: RenderableDescriptor | undefined;
  readonly localBounds?: AABB | undefined;
}

/**
 * Hierarchical 3D spatial node with dirty-propagating world transform, inherited active/visibility
 * state, layer masks, and lazily updated world AABB (URE-TD-001 §7.2).
 */
export class SceneNode {
  public readonly id: string;
  public name: string;
  public readonly transform: Transform;
  public layerMask: number;
  public renderable: RenderableDescriptor | null;

  private _parent: SceneNode | null = null;
  private readonly _children: SceneNode[] = [];
  private _activeSelf: boolean;
  private _activeInHierarchy: boolean;
  private _visibleSelf: boolean;
  private _visibleInHierarchy: boolean;

  private readonly _worldMatrix = new Matrix4();
  private _localBounds: AABB | null;
  private readonly _worldBounds = new AABB();
  private _worldDirty = true;
  private readonly _tags = new Set<string>();

  public constructor(id: string, options: SceneNodeOptions = {}) {
    this.id = id;
    this.name = options.name ?? id;
    this.transform = new Transform();
    this.layerMask = options.layerMask ?? 0xffffffff;
    this.renderable = options.renderable ?? null;
    this._localBounds = options.localBounds ?? options.renderable?.localBounds ?? null;
    this._activeSelf = options.active ?? true;
    this._activeInHierarchy = this._activeSelf;
    this._visibleSelf = options.visible ?? true;
    this._visibleInHierarchy = this._visibleSelf;
  }

  public get parent(): SceneNode | null {
    return this._parent;
  }

  public get children(): readonly SceneNode[] {
    return this._children;
  }

  public get activeSelf(): boolean {
    return this._activeSelf;
  }

  public get activeInHierarchy(): boolean {
    return this._activeInHierarchy;
  }

  public get visibleSelf(): boolean {
    return this._visibleSelf;
  }

  public get visibleInHierarchy(): boolean {
    return this._visibleInHierarchy;
  }

  public get worldMatrix(): Matrix4 {
    return this._worldMatrix;
  }

  public get localBounds(): AABB | null {
    return this._localBounds;
  }

  public set localBounds(bounds: AABB | null) {
    this._localBounds = bounds;
    this._worldDirty = true;
  }

  public get worldBounds(): AABB {
    return this._worldBounds;
  }

  public get tags(): ReadonlySet<string> {
    return this._tags;
  }

  public addTag(tag: string): this {
    this._tags.add(tag);
    return this;
  }

  public removeTag(tag: string): this {
    this._tags.delete(tag);
    return this;
  }

  public hasTag(tag: string): boolean {
    return this._tags.has(tag);
  }

  public setActive(active: boolean): this {
    if (this._activeSelf === active) return this;
    this._activeSelf = active;
    this.propagateFlags();
    return this;
  }

  public setVisible(visible: boolean): this {
    if (this._visibleSelf === visible) return this;
    this._visibleSelf = visible;
    this.propagateFlags();
    return this;
  }

  public markWorldDirty(): void {
    this._worldDirty = true;
    for (let i = 0; i < this._children.length; i++) {
      this._children[i]?.markWorldDirty();
    }
  }

  public addChild(child: SceneNode): this {
    if (child === this) {
      throw new EngineError(`SceneNode "${this.id}" cannot be a child of itself.`, {
        code: 'LIFECYCLE_INVALID_STATE',
      });
    }
    if (this.isDescendantOf(child)) {
      throw new EngineError(
        `Reparenting "${child.id}" under "${this.id}" would create a cycle in the scene graph.`,
        { code: 'LIFECYCLE_INVALID_STATE' },
      );
    }
    if (child._parent === this) {
      return this;
    }
    if (child._parent) {
      child._parent.removeChild(child);
    }
    child._parent = this;
    this._children.push(child);
    child.propagateFlags();
    child.markWorldDirty();
    return this;
  }

  public removeChild(child: SceneNode): boolean {
    const idx = this._children.indexOf(child);
    if (idx === -1) return false;
    this._children.splice(idx, 1);
    child._parent = null;
    child.propagateFlags();
    child.markWorldDirty();
    return true;
  }

  public isDescendantOf(ancestor: SceneNode): boolean {
    let cursor = this._parent;
    while (cursor !== null) {
      if (cursor === ancestor) return true;
      cursor = cursor._parent;
    }
    return false;
  }

  /**
   * Recompute world matrix and world AABB top-down when local transform or ancestor changed.
   */
  public updateWorldMatrix(force: boolean = false): void {
    const needsUpdate = force || this._worldDirty || this.transform.isDirty;
    if (needsUpdate) {
      const local = this.transform.getLocalMatrix();
      if (this._parent) {
        this._worldMatrix.multiplyMatrices(this._parent._worldMatrix, local);
      } else {
        this._worldMatrix.copy(local);
      }
      this.recomputeWorldBounds();
      this._worldDirty = false;
    }

    for (let i = 0; i < this._children.length; i++) {
      this._children[i]?.updateWorldMatrix(needsUpdate);
    }
  }

  /** Extract world-space translation into `out` (assumes world matrix is up to date). */
  public getWorldPosition(out: Vector3): Vector3 {
    const e = this._worldMatrix.elements;
    return out.set(e[12] ?? 0, e[13] ?? 0, e[14] ?? 0);
  }

  /** Depth-first traversal across this subtree. */
  public traverse(visitor: (node: SceneNode) => void): void {
    visitor(this);
    for (let i = 0; i < this._children.length; i++) {
      this._children[i]?.traverse(visitor);
    }
  }

  /** Depth-first traversal pruning inactive or hidden subtrees immediately. */
  public traverseVisible(visitor: (node: SceneNode) => void): void {
    if (!this._activeSelf || !this._visibleSelf) return;
    visitor(this);
    for (let i = 0; i < this._children.length; i++) {
      this._children[i]?.traverseVisible(visitor);
    }
  }

  private propagateFlags(): void {
    const parentActive = this._parent ? this._parent._activeInHierarchy : true;
    const parentVisible = this._parent ? this._parent._visibleInHierarchy : true;
    this._activeInHierarchy = parentActive && this._activeSelf;
    this._visibleInHierarchy = parentVisible && this._visibleSelf;
    for (let i = 0; i < this._children.length; i++) {
      this._children[i]?.propagateFlags();
    }
  }

  private recomputeWorldBounds(): void {
    const sourceBounds = this._localBounds ?? this.renderable?.localBounds ?? null;
    if (sourceBounds && !sourceBounds.isEmpty()) {
      this._worldBounds.copy(sourceBounds).transformByMatrix4(this._worldMatrix);
    } else {
      this._worldBounds.makeEmpty();
    }
  }
}
