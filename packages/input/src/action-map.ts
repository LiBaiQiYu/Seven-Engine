import type { InputStateReader } from './types';

export type ActionBinding =
  | { readonly type: 'key'; readonly code: string }
  | { readonly type: 'pointerButton'; readonly buttonMask: number };

/**
 * Configurable logical action mapping decoupled from raw DOM key codes (URE-TD-001 §17).
 */
export class ActionMap {
  private readonly bindings = new Map<string, ActionBinding[]>();

  public bindKey(action: string, code: string): this {
    return this.addBinding(action, { type: 'key', code });
  }

  public bindKeys(action: string, codes: readonly string[]): this {
    for (const code of codes) {
      this.bindKey(action, code);
    }
    return this;
  }

  public bindPointerButton(action: string, buttonMask: number): this {
    return this.addBinding(action, { type: 'pointerButton', buttonMask });
  }

  public unbindAction(action: string): this {
    this.bindings.delete(action);
    return this;
  }

  public getBindings(action: string): readonly ActionBinding[] {
    return this.bindings.get(action) ?? [];
  }

  public isActive(action: string, input: InputStateReader): boolean {
    const list = this.bindings.get(action);
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b) continue;
      if (b.type === 'key' && input.isKeyDown(b.code)) {
        return true;
      }
      if (b.type === 'pointerButton') {
        const primary = input.getPrimaryPointer();
        if (primary && (primary.buttons & b.buttonMask) !== 0) {
          return true;
        }
      }
    }
    return false;
  }

  public wasTriggered(action: string, input: InputStateReader): boolean {
    const list = this.bindings.get(action);
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b) continue;
      if (b.type === 'key' && input.wasKeyPressed(b.code)) {
        return true;
      }
      if (b.type === 'pointerButton') {
        const primary = input.getPrimaryPointer();
        if (primary && primary.justPressed && (primary.buttons & b.buttonMask) !== 0) {
          return true;
        }
      }
    }
    return false;
  }

  private addBinding(action: string, binding: ActionBinding): this {
    let list = this.bindings.get(action);
    if (!list) {
      list = [];
      this.bindings.set(action, list);
    }
    list.push(binding);
    return this;
  }
}
