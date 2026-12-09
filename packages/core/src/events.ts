/**
 * Type-safe low-frequency EventBus for engine lifecycle, configuration, and state events.
 *
 * Performance rule (URE-TD-001 §5.3, ADR-0003):
 * Do NOT broadcast per-entity per-frame transforms or physics impulses through EventBus.
 * Use contiguous arrays or direct subsystem contracts for hot paths.
 */

export type EventHandler<TPayload> = (payload: TPayload) => void;
export type Unsubscribe = () => void;

interface ListenerSlot {
  handler: EventHandler<unknown>;
  once: boolean;
}

interface EventChannel {
  slots: ListenerSlot[];
  dispatchDepth: number;
}

export class EventBus<TEvents extends Record<string, unknown>> {
  private readonly channels = new Map<keyof TEvents, EventChannel>();

  /** Subscribe to an event and return an idempotent unsubscribe callback. */
  public on<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): Unsubscribe {
    return this.addSlot(event, handler as EventHandler<unknown>, false);
  }

  /** Subscribe to a single occurrence of an event. */
  public once<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): Unsubscribe {
    return this.addSlot(event, handler as EventHandler<unknown>, true);
  }

  /** Remove a specific handler from an event channel. */
  public off<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): void {
    const channel = this.channels.get(event);
    if (!channel) return;

    const target = handler as EventHandler<unknown>;
    const idx = channel.slots.findIndex((s) => s.handler === target);
    if (idx === -1) return;

    if (channel.dispatchDepth > 0) {
      // Copy-on-write during active emit prevents corrupting in-flight iteration.
      channel.slots = channel.slots.filter((_, i) => i !== idx);
    } else {
      channel.slots.splice(idx, 1);
    }

    if (channel.slots.length === 0) {
      this.channels.delete(event);
    }
  }

  /**
   * Dispatch an event synchronously. Zero array allocations when listeners do not
   * mutate subscriptions during dispatch.
   */
  public emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const channel = this.channels.get(event);
    if (!channel || channel.slots.length === 0) return;

    const slots = channel.slots;
    channel.dispatchDepth++;
    let hasOnce = false;
    try {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (!slot) continue;
        if (slot.once) {
          hasOnce = true;
        }
        slot.handler(payload);
      }
    } finally {
      channel.dispatchDepth--;
      if (hasOnce) {
        const current = this.channels.get(event);
        if (current) {
          const remaining = current.slots.filter((s) => !s.once);
          if (remaining.length === 0) {
            this.channels.delete(event);
          } else {
            current.slots = remaining;
          }
        }
      }
    }
  }

  public listenerCount<K extends keyof TEvents>(event?: K): number {
    if (event !== undefined) {
      return this.channels.get(event)?.slots.length ?? 0;
    }
    let total = 0;
    for (const channel of this.channels.values()) {
      total += channel.slots.length;
    }
    return total;
  }

  public clear<K extends keyof TEvents>(event?: K): void {
    if (event !== undefined) {
      this.channels.delete(event);
    } else {
      this.channels.clear();
    }
  }

  private addSlot<K extends keyof TEvents>(
    event: K,
    handler: EventHandler<unknown>,
    once: boolean,
  ): Unsubscribe {
    let channel = this.channels.get(event);
    if (!channel) {
      channel = { slots: [], dispatchDepth: 0 };
      this.channels.set(event, channel);
    }

    const slot: ListenerSlot = { handler, once };
    if (channel.dispatchDepth > 0) {
      channel.slots = [...channel.slots, slot];
    } else {
      channel.slots.push(slot);
    }

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      this.removeSlot(event, slot);
    };
  }

  private removeSlot<K extends keyof TEvents>(event: K, slot: ListenerSlot): void {
    const channel = this.channels.get(event);
    if (!channel) return;
    const idx = channel.slots.indexOf(slot);
    if (idx === -1) return;

    if (channel.dispatchDepth > 0) {
      channel.slots = channel.slots.filter((s) => s !== slot);
    } else {
      channel.slots.splice(idx, 1);
    }
    if (channel.slots.length === 0) {
      this.channels.delete(event);
    }
  }
}
