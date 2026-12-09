import { CircularDependencyError, ModuleDependencyError } from './errors';
import type { ModuleToken } from './module-token';

/**
 * Pure topological dependency graph resolver for engine modules.
 * Validates explicit `dependencies` and token-based `requires`/`provides`, detects exact cycles,
 * and produces a deterministic initialization order preserving registration order when unconstrained.
 */

export interface ModuleDependencyNode {
  readonly name: string;
  readonly dependencies?: readonly string[] | undefined;
  readonly requires?: readonly ModuleToken<unknown>[] | undefined;
}

export function resolveModuleOrder<T extends ModuleDependencyNode>(
  registrationOrder: readonly string[],
  nodesByName: ReadonlyMap<string, T>,
  tokenProviders: ReadonlyMap<string, string>,
): T[] {
  const depsMap = new Map<string, Set<string>>();

  for (const name of registrationOrder) {
    const node = nodesByName.get(name);
    if (!node) continue;
    const deps = new Set<string>();

    for (const depName of node.dependencies ?? []) {
      if (!nodesByName.has(depName)) {
        throw new ModuleDependencyError(
          `Module "${name}" depends on missing module "${depName}".`,
          name,
        );
      }
      deps.add(depName);
    }

    for (const reqToken of node.requires ?? []) {
      const providerName = tokenProviders.get(reqToken.id);
      if (!providerName) {
        throw new ModuleDependencyError(
          `Module "${name}" requires service token "${reqToken.id}", but no registered module provides it.`,
          name,
        );
      }
      deps.add(providerName);
    }

    depsMap.set(name, deps);
  }

  // DFS cycle detection reports exact cycle path before topological ordering.
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  for (const name of registrationOrder) {
    state.set(name, 0);
  }

  const visit = (node: string): void => {
    state.set(node, 1);
    stack.push(node);
    const deps = depsMap.get(node);
    if (deps) {
      for (const dep of deps) {
        const s = state.get(dep) ?? 0;
        if (s === 1) {
          const idx = stack.indexOf(dep);
          throw new CircularDependencyError([...stack.slice(idx), dep]);
        }
        if (s === 0) {
          visit(dep);
        }
      }
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const name of registrationOrder) {
    if (state.get(name) === 0) {
      visit(name);
    }
  }

  // Deterministic Kahn sort preserving registration order among ready nodes.
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const name of registrationOrder) {
    inDegree.set(name, depsMap.get(name)?.size ?? 0);
    dependents.set(name, []);
  }
  for (const [name, deps] of depsMap.entries()) {
    for (const dep of deps) {
      dependents.get(dep)?.push(name);
    }
  }

  const ready: string[] = [];
  for (const name of registrationOrder) {
    if ((inDegree.get(name) ?? 0) === 0) {
      ready.push(name);
    }
  }

  const ordered: T[] = [];
  while (ready.length > 0) {
    const current = ready.shift();
    if (current === undefined) break;
    const node = nodesByName.get(current);
    if (node) ordered.push(node);

    for (const next of dependents.get(current) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        ready.push(next);
      }
    }
  }

  return ordered;
}
