import type { ComponentStore } from './component';
import type { EntityAllocator, EntityId } from './entity';

export interface EcsWorldSnapshot {
  readonly version: 1;
  readonly entities: readonly EntityId[];
  readonly components: Readonly<
    Record<string, readonly { readonly entity: EntityId; readonly data: unknown }[]>
  >;
}

function clonePlainValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) {
    const ctor = value.constructor as new (buf: ArrayBufferLike, off: number, len: number) => T;
    const copy = new Uint8Array(value.byteLength);
    copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return new ctor(copy.buffer, 0, (value as { length?: number }).length ?? copy.byteLength);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function serializeEcsState(
  allocator: EntityAllocator,
  storesByDef: ReadonlyMap<unknown, ComponentStore<unknown>>,
): EcsWorldSnapshot {
  const entities = allocator.collectAlive([]);
  const components: Record<string, { readonly entity: EntityId; readonly data: unknown }[]> = {};
  for (const store of storesByDef.values()) {
    if (!store.def.serializable) continue;
    const entries: { readonly entity: EntityId; readonly data: unknown }[] = [];
    for (let i = 0, n = store.size; i < n; i++) {
      const entity = store.getEntityAt(i);
      const val = store.getValueAt(i);
      if (entity === undefined || val === undefined) continue;
      const data = store.def.serialize ? store.def.serialize(val) : clonePlainValue(val);
      entries.push({ entity, data });
    }
    components[store.def.name] = entries;
  }
  return { version: 1, entities, components };
}

export function deserializeEcsState(
  snapshot: EcsWorldSnapshot,
  allocator: EntityAllocator,
  storesByDef: ReadonlyMap<unknown, ComponentStore<unknown>>,
  storesByName: ReadonlyMap<string, ComponentStore<unknown>>,
): void {
  for (const store of storesByDef.values()) store.clear();
  allocator.restoreAliveEntities(snapshot.entities);

  for (const [name, entries] of Object.entries(snapshot.components)) {
    const store = storesByName.get(name);
    if (!store) continue;
    for (let i = 0; i < entries.length; i++) {
      const item = entries[i];
      if (!item || !allocator.isAlive(item.entity)) continue;
      const value = store.def.deserialize
        ? store.def.deserialize(item.data)
        : clonePlainValue(item.data);
      store.set(item.entity, value);
    }
  }
}
