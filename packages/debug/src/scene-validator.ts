import type { AABB, Matrix4 } from '@ure/math';

/**
 * Headless Scene Audit / Test Utility (URE-TD-001 §23 M6, ADR-0010).
 * Validates transforms, bounds, IDs, and mobile draw/triangle budgets without coupling to Scene/Renderer.
 */

export interface SceneAuditNodeSnapshot {
  readonly id: string;
  readonly name: string;
  readonly worldMatrix: Matrix4;
  readonly worldBounds?: AABB | null | undefined;
  readonly visible?: boolean | undefined;
}

export interface SceneAuditBudget {
  readonly maxDrawCalls?: number | undefined;
  readonly maxTriangles?: number | undefined;
  readonly maxGpuMemoryBytes?: number | undefined;
}

export interface SceneAuditIssue {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly nodeId?: string | undefined;
  readonly message: string;
}

export interface SceneAuditReport {
  readonly passed: boolean;
  readonly checkedNodes: number;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly issues: readonly SceneAuditIssue[];
}

export function auditSceneSnapshot(
  nodes: readonly SceneAuditNodeSnapshot[],
  telemetry?: {
    readonly drawCalls?: number | undefined;
    readonly triangles?: number | undefined;
    readonly totalGpuMemoryBytes?: number | undefined;
  },
  budget: SceneAuditBudget = {},
): SceneAuditReport {
  const issues: SceneAuditIssue[] = [];
  const seenIds = new Set<string>();

  for (const node of nodes) {
    if (seenIds.has(node.id)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_NODE_ID',
        nodeId: node.id,
        message: `Duplicate node id "${node.id}" ("${node.name}").`,
      });
    } else {
      seenIds.add(node.id);
    }

    const els = node.worldMatrix.elements;
    for (let i = 0; i < 16; i++) {
      if (!Number.isFinite(els[i] ?? 0)) {
        issues.push({
          severity: 'error',
          code: 'NON_FINITE_TRANSFORM',
          nodeId: node.id,
          message: `Node "${node.name}" has NaN/Infinity in worldMatrix[${i}].`,
        });
        break;
      }
    }

    const b = node.worldBounds;
    if (b) {
      const isCanonicalEmpty =
        b.min.x === Infinity &&
        b.min.y === Infinity &&
        b.min.z === Infinity &&
        b.max.x === -Infinity &&
        b.max.y === -Infinity &&
        b.max.z === -Infinity;
      if (!isCanonicalEmpty) {
        const finite =
          Number.isFinite(b.min.x) &&
          Number.isFinite(b.min.y) &&
          Number.isFinite(b.min.z) &&
          Number.isFinite(b.max.x) &&
          Number.isFinite(b.max.y) &&
          Number.isFinite(b.max.z);
        if (!finite) {
          issues.push({
            severity: 'error',
            code: 'NON_FINITE_BOUNDS',
            nodeId: node.id,
            message: `Node "${node.name}" has NaN/Infinity world AABB.`,
          });
        } else if (b.min.x > b.max.x || b.min.y > b.max.y || b.min.z > b.max.z) {
          issues.push({
            severity: 'error',
            code: 'INVERTED_BOUNDS',
            nodeId: node.id,
            message: `Node "${node.name}" has inverted world AABB.`,
          });
        }
      }
    }
  }

  const maxDraws = budget.maxDrawCalls ?? 150;
  const maxTris = budget.maxTriangles ?? 250_000;
  const maxMem = budget.maxGpuMemoryBytes ?? 128 * 1024 * 1024;

  if (telemetry?.drawCalls !== undefined && telemetry.drawCalls > maxDraws) {
    issues.push({
      severity: 'warning',
      code: 'DRAW_CALL_BUDGET_EXCEEDED',
      message: `Draw calls (${telemetry.drawCalls}) exceed budget (${maxDraws}).`,
    });
  }
  if (telemetry?.triangles !== undefined && telemetry.triangles > maxTris) {
    issues.push({
      severity: 'warning',
      code: 'TRIANGLE_BUDGET_EXCEEDED',
      message: `Triangles (${telemetry.triangles}) exceed budget (${maxTris}).`,
    });
  }
  if (telemetry?.totalGpuMemoryBytes !== undefined && telemetry.totalGpuMemoryBytes > maxMem) {
    issues.push({
      severity: 'warning',
      code: 'GPU_MEMORY_BUDGET_EXCEEDED',
      message: `Estimated GPU memory (${Math.round(telemetry.totalGpuMemoryBytes / 1024)} KB) exceeds budget.`,
    });
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const iss of issues) {
    if (iss.severity === 'error') errorCount++;
    else warningCount++;
  }

  return {
    passed: errorCount === 0,
    checkedNodes: nodes.length,
    errorCount,
    warningCount,
    issues,
  };
}
