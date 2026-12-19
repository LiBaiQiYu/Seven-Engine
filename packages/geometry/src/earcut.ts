/**
 * Lightweight, zero-dependency 2D polygon triangulation with holes (ear clipping + hole bridging).
 * Supports arbitrary non-self-intersecting outer contours and interior hole loops.
 */

export type Vec2Point = readonly [number, number];

interface RingNode {
  i: number;
  x: number;
  y: number;
  prev: RingNode;
  next: RingNode;
  steiner: boolean;
}

const ZERO_PT: Vec2Point = [0, 0];

function makeNode(i: number, x: number, y: number): RingNode {
  const p = { i, x, y, steiner: false } as RingNode;
  p.prev = p;
  p.next = p;
  return p;
}

export function signedArea2D(points: readonly Vec2Point[]): number {
  let s = 0;
  for (let i = 0, n = points.length; i < n; i++) {
    const a = points[i] ?? ZERO_PT;
    const b = points[(i + 1) % n] ?? ZERO_PT;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s * 0.5;
}

function area(p: RingNode, q: RingNode, r: RingNode): number {
  return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
}

function equals(p1: RingNode, p2: RingNode): boolean {
  return p1.x === p2.x && p1.y === p2.y;
}

function pointInTriangle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  px: number,
  py: number,
): boolean {
  return (
    (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
    (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
    (bx - px) * (cy - py) >= (cx - px) * (by - py)
  );
}

function pointInTriExceptFirst(a: RingNode, b: RingNode, c: RingNode, p: RingNode): boolean {
  if (equals(p, a) || equals(p, b) || equals(p, c)) return false;
  return pointInTriangle(a.x, a.y, b.x, b.y, c.x, c.y, p.x, p.y);
}

function onSegment(p: RingNode, q: RingNode, r: RingNode): boolean {
  return (
    q.x <= Math.max(p.x, r.x) &&
    q.x >= Math.min(p.x, r.x) &&
    q.y <= Math.max(p.y, r.y) &&
    q.y >= Math.min(p.y, r.y)
  );
}

function sign(num: number): number {
  return num > 0 ? 1 : num < 0 ? -1 : 0;
}

function intersects(p1: RingNode, q1: RingNode, p2: RingNode, q2: RingNode): boolean {
  const o1 = sign(area(p1, q1, p2));
  const o2 = sign(area(p1, q1, q2));
  const o3 = sign(area(p2, q2, p1));
  const o4 = sign(area(p2, q2, q1));
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}

function locallyInside(a: RingNode, b: RingNode): boolean {
  if (area(a.prev, a, a.next) < 0) {
    return area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0;
  }
  return area(a, b, a.prev) < 0 || area(a, a.next, b) < 0;
}

function intersectsPolygon(a: RingNode, b: RingNode): boolean {
  let p = a;
  do {
    if (
      p.i !== a.i &&
      p.next.i !== a.i &&
      p.i !== b.i &&
      p.next.i !== b.i &&
      intersects(p, p.next, a, b)
    ) {
      return true;
    }
    p = p.next;
  } while (p !== a);
  return false;
}

function sectorContainsSector(m: RingNode, p: RingNode): boolean {
  return area(m.prev, m, p.prev) < 0 && area(p.next, m, m.next) < 0;
}

function insertNode(i: number, x: number, y: number, last: RingNode | null): RingNode {
  const p = makeNode(i, x, y);
  if (last) {
    p.next = last.next;
    p.prev = last;
    last.next.prev = p;
    last.next = p;
  }
  return p;
}

function removeNode(p: RingNode): void {
  p.next.prev = p.prev;
  p.prev.next = p.next;
}

function linkedList(
  points: readonly Vec2Point[],
  startIndex: number,
  clockwise: boolean,
): RingNode | null {
  let last: RingNode | null = null;
  const isCw = signedArea2D(points) < 0;
  if (clockwise === isCw) {
    for (let i = 0; i < points.length; i++) {
      const pt = points[i] ?? ZERO_PT;
      last = insertNode(startIndex + i, pt[0], pt[1], last);
    }
  } else {
    for (let i = points.length - 1; i >= 0; i--) {
      const pt = points[i] ?? ZERO_PT;
      last = insertNode(startIndex + i, pt[0], pt[1], last);
    }
  }
  if (last && equals(last, last.next)) {
    removeNode(last);
    last = last.next;
  }
  return last;
}

function filterPoints(start: RingNode | null, end?: RingNode): RingNode | null {
  if (!start) return null;
  let stop = end ?? start;
  let p = start;
  let again: boolean;
  do {
    again = false;
    if (!p.steiner && (equals(p, p.next) || area(p.prev, p, p.next) === 0)) {
      removeNode(p);
      p = stop = p.prev;
      if (p === p.next) break;
      again = true;
    } else {
      p = p.next;
    }
  } while (again || p !== stop);
  return stop;
}

function getLeftmost(start: RingNode): RingNode {
  let p = start;
  let leftmost = start;
  do {
    if (p.x < leftmost.x || (p.x === leftmost.x && p.y < leftmost.y)) leftmost = p;
    p = p.next;
  } while (p !== start);
  return leftmost;
}

function findHoleBridge(hole: RingNode, outerNode: RingNode): RingNode | null {
  let p = outerNode;
  const hx = hole.x;
  const hy = hole.y;
  let qx = -Infinity;
  let m: RingNode | null = null;
  if (equals(hole, p)) return p;
  do {
    if (equals(hole, p.next)) return p.next;
    if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
      const x = p.x + ((hy - p.y) * (p.next.x - p.x)) / (p.next.y - p.y);
      if (x <= hx && x > qx) {
        qx = x;
        m = p.x < p.next.x ? p : p.next;
        if (x === hx) return m;
      }
    }
    p = p.next;
  } while (p !== outerNode);

  if (!m) return null;
  const stop = m;
  const mx = m.x;
  const my = m.y;
  let tanMin = Infinity;
  p = m;
  do {
    if (
      hx >= p.x &&
      p.x >= mx &&
      hx !== p.x &&
      pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)
    ) {
      const tan = Math.abs(hy - p.y) / (hx - p.x);
      if (
        locallyInside(p, hole) &&
        (tan < tanMin ||
          (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))
      ) {
        m = p;
        tanMin = tan;
      }
    }
    p = p.next;
  } while (p !== stop);
  return m;
}

function splitPolygon(a: RingNode, b: RingNode): RingNode {
  const a2 = makeNode(a.i, a.x, a.y);
  const b2 = makeNode(b.i, b.x, b.y);
  a2.steiner = a.steiner;
  b2.steiner = b.steiner;
  const an = a.next;
  const bp = b.prev;
  a.next = b;
  b.prev = a;
  a2.next = an;
  an.prev = a2;
  b2.next = a2;
  a2.prev = b2;
  bp.next = b2;
  b2.prev = bp;
  return b2;
}

function eliminateHole(hole: RingNode, outerNode: RingNode): RingNode {
  const bridge = findHoleBridge(hole, outerNode);
  if (!bridge) return outerNode;
  const bridgeReverse = splitPolygon(bridge, hole);
  filterPoints(bridgeReverse, bridgeReverse.next);
  return filterPoints(bridge, bridge.next) ?? bridge;
}

function isEar(ear: RingNode): boolean {
  const a = ear.prev;
  const b = ear;
  const c = ear.next;
  if (area(a, b, c) >= 0) return false;
  let p = ear.next.next;
  while (p !== ear.prev) {
    if (pointInTriExceptFirst(a, b, c, p) && area(p.prev, p, p.next) >= 0) return false;
    p = p.next;
  }
  return true;
}

function earcutLinked(earStart: RingNode | null, triangles: number[]): void {
  if (!earStart) return;
  let ear: RingNode = earStart;
  let stop: RingNode = ear;
  let guard = 0;
  let count = 0;
  let tmp: RingNode = ear;
  do {
    count++;
    tmp = tmp.next;
  } while (tmp !== ear);
  const maxSteps = count * count + 16;

  while (ear.prev !== ear.next && guard++ < maxSteps) {
    const prev: RingNode = ear.prev;
    const next: RingNode = ear.next;
    if (isEar(ear)) {
      triangles.push(prev.i, ear.i, next.i);
      removeNode(ear);
      ear = next.next;
      stop = next.next;
      continue;
    }
    ear = next;
    if (ear === stop) {
      let cured = false;
      let a: RingNode = ear;
      do {
        let b: RingNode = a.next.next;
        while (b !== a.prev) {
          if (
            a.i !== b.i &&
            locallyInside(a, b) &&
            locallyInside(b, a) &&
            !intersectsPolygon(a, b)
          ) {
            const c = splitPolygon(a, b);
            earcutLinked(filterPoints(a, a.next), triangles);
            earcutLinked(filterPoints(c, c.next), triangles);
            cured = true;
            break;
          }
          b = b.next;
        }
        if (cured) break;
        a = a.next;
      } while (a !== ear);
      break;
    }
  }
}

/**
 * Triangulate a 2D simple polygon with optional interior holes into CCW triangle index triples.
 * Returned indices reference the concatenated array `[...outer, ...holes.flat()]`.
 */
export function triangulatePolygon2D(
  outer: readonly Vec2Point[],
  holes: readonly (readonly Vec2Point[])[] = [],
): number[] {
  if (outer.length < 3) return [];
  let outerNode = linkedList(outer, 0, false);
  outerNode = filterPoints(outerNode);
  if (!outerNode || outerNode.next === outerNode.prev) return [];
  if (holes.length > 0) {
    let offset = outer.length;
    const queue: RingNode[] = [];
    for (const hole of holes) {
      if (hole.length < 3) {
        offset += hole.length;
        continue;
      }
      const list = linkedList(hole, offset, true);
      offset += hole.length;
      if (!list) continue;
      if (list === list.next) list.steiner = true;
      queue.push(getLeftmost(list));
    }
    queue.sort((a, b) => a.x - b.x || a.y - b.y);
    for (const holeNode of queue) outerNode = eliminateHole(holeNode, outerNode);
  }
  const triangles: number[] = [];
  earcutLinked(outerNode, triangles);
  return triangles;
}
