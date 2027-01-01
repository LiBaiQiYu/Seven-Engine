import type { ForwardRenderer, TextureDesc, TextureHandle } from '@ure/renderer-core';

/**
 * Procedural anti-aliased SDF texture atlas for unified Hextech / Arcane MOBA indicators (Layer 4).
 * Uses pure white RGB luminance with linear alpha masks so both WebGL2 and WebGPU tint identically
 * without unlit `emissiveColor` leakage into transparent pixels.
 */

export interface IndicatorTextureAtlas {
  readonly rangeBand: TextureHandle;
  readonly reticleRing: TextureHandle;
  readonly unitFootRing: TextureHandle;
  readonly selectionRing: TextureHandle;
  readonly lineSkillshot: TextureHandle;
  readonly chevronFlow: TextureHandle;
  readonly blockedHazard: TextureHandle;
  readonly wallImpactBar: TextureHandle;
  readonly aoeDisc: TextureHandle;
  readonly coneSector: TextureHandle;
  readonly tetherBeam: TextureHandle;
  readonly orderPing: TextureHandle;
  readonly orderInvalid: TextureHandle;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function gaussian(x: number, center: number, sigma: number): number {
  const d = (x - center) / sigma;
  return Math.exp(-d * d);
}

function makeTex(
  renderer: ForwardRenderer,
  id: string,
  width: number,
  height: number,
  wrapS: 'repeat' | 'clamp-to-edge',
  wrapT: 'repeat' | 'clamp-to-edge',
  evalAlpha: (u: number, v: number) => number,
): TextureHandle {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const a = clamp01(evalAlpha(u, v));
      const o = (y * width + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(a * 255);
    }
  }
  const desc: TextureDesc = {
    id,
    width,
    height,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS,
    wrapT,
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 8,
    data,
  };
  return renderer.uploadTexture(desc);
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 1e-8 ? clamp01(((px - ax) * vx + (py - ay) * vy) / lenSq) : 0;
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

export function createIndicatorTextureAtlas(renderer: ForwardRenderer): IndicatorTextureAtlas {
  // 1. Range band: razor-crisp outer hairline peak at v = 0.85, soft inward aura, dash breaks + diamond pips.
  const rangeBand = makeTex(
    renderer,
    'sw.ind.tex.rangeBand',
    512,
    64,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const rim = gaussian(v, 0.85, 0.048);
      const outerBloom = smoothstep(1.0, 0.85, v) * smoothstep(0.76, 0.85, v) * 0.42;
      const innerAura = smoothstep(0.05, 0.82, v) * smoothstep(0.87, 0.81, v) * 0.24;
      const dashGap = smoothstep(0.42, 0.46, u) * smoothstep(0.58, 0.54, u);
      const segMask = 1.0 - dashGap * 0.88;
      const pip = clamp01(1.0 - (Math.abs(u - 0.5) * 18.0 + Math.abs(v - 0.85) * 11.0));
      const tick =
        clamp01(1.0 - Math.abs(u - 0.0) * 55.0) *
        smoothstep(0.45, 0.85, v) *
        smoothstep(0.96, 0.85, v);
      const tickR =
        clamp01(1.0 - Math.abs(u - 1.0) * 55.0) *
        smoothstep(0.45, 0.85, v) *
        smoothstep(0.96, 0.85, v);
      return Math.max((rim + outerBloom + innerAura) * segMask, pip * 0.92, (tick + tickR) * 0.7);
    },
  );

  // 2. Reticle ring: double-bevel outer (v=0.85) + inner (v=0.28) with cardinal chevron brackets (tile 4x).
  const reticleRing = makeTex(
    renderer,
    'sw.ind.tex.reticle',
    512,
    64,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const du = Math.min(u, 1.0 - u); // 0 at cardinal brackets, 0.5 at mid-arc
      const outerRim = gaussian(v, 0.85, 0.048);
      const outerHalo = smoothstep(1.0, 0.85, v) * smoothstep(0.7, 0.85, v) * 0.36;
      const innerLine = gaussian(v, 0.28, 0.028) * 0.45;
      const gapMask = 1.0 - smoothstep(0.44, 0.47, du) * 0.65;
      const bracketWidth = smoothstep(0.145, 0.095, du);
      const bracketBand = smoothstep(0.48, 0.56, v) * smoothstep(0.99, 0.92, v) * bracketWidth;
      const bevelCut = gaussian(v, 0.72 + du * 0.95, 0.038) * smoothstep(0.16, 0.02, du);
      const apexGem = clamp01(1.0 - (du * 26.0 + Math.abs(v - 0.68) * 6.5));
      return Math.max(
        (outerRim + outerHalo + innerLine) * gapMask,
        bracketBand * 0.55,
        bevelCut * 0.92,
        apexGem * 0.98,
      );
    },
  );

  // 3. Line / Direction / Dash skillshot: feathered origin, glowing side rails, subtle center spine & Hextech arrowhead.
  const lineSkillshot = makeTex(
    renderer,
    'sw.ind.tex.line',
    256,
    256,
    'clamp-to-edge',
    'clamp-to-edge',
    (u, v) => {
      const sym = Math.abs(v - 0.5) * 2.0; // 0 center -> 1 outer edge
      const originFade = smoothstep(0.0, 0.1, u);
      const inBody = smoothstep(0.84, 0.79, u);
      const railPos = 0.86;
      const bodyRail = gaussian(sym, railPos, 0.048) * inBody * originFade;
      const bodyGlow = smoothstep(railPos, railPos - 0.26, sym) * inBody * originFade;
      const bodyFill =
        smoothstep(railPos + 0.02, railPos - 0.04, sym) * (0.1 + 0.14 * u) * inBody * originFade;
      const centerSpine =
        gaussian(sym, 0.0, 0.026) * smoothstep(0.06, 0.16, u) * smoothstep(0.9, 0.8, u) * 0.36;

      // Sculpted arrowhead tip over u = 0.76 .. 0.995
      const tipSpan = clamp01((0.992 - u) / 0.22);
      const arrowEdge = Math.abs(sym - tipSpan);
      const arrowOutline =
        gaussian(arrowEdge, 0.0, 0.055) * smoothstep(0.75, 0.785, u) * smoothstep(1.0, 0.988, u);
      const arrowFill =
        smoothstep(tipSpan + 0.03, tipSpan - 0.03, sym) * smoothstep(0.76, 0.81, u) * 0.26;
      const innerCutSpan = clamp01((0.91 - u) / 0.13);
      const innerCut =
        gaussian(Math.abs(sym - innerCutSpan * 0.72), 0.0, 0.045) *
        smoothstep(0.77, 0.81, u) *
        smoothstep(0.93, 0.9, u) *
        0.75;
      const apex = clamp01(1.0 - Math.hypot((u - 0.965) * 18.0, sym * 8.5));
      // Subtle rear wing notches connecting body rails to arrowhead base
      const wing = distToSegment(u, sym, 0.775, railPos, 0.775, 0.985);
      const wingAlpha = gaussian(wing, 0.0, 0.024) * 0.85;
      return Math.max(
        bodyRail * 0.95,
        bodyGlow * 0.06,
        bodyFill,
        centerSpine,
        arrowOutline * 0.98,
        arrowFill,
        innerCut,
        apex * 0.98,
        wingAlpha,
      );
    },
  );

  // 4. Animated forward energy chevrons (>>>) for additive scroll overlay.
  const chevronFlow = makeTex(
    renderer,
    'sw.ind.tex.chevron',
    256,
    128,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const sym = Math.abs(v - 0.5) * 2.0; // 0 center -> 1 outer edge
      const sideMask = smoothstep(0.86, 0.66, sym);
      const d1 = Math.abs(((u + sym * 0.34) % 1.0) - 0.5);
      const d2 = Math.abs(((u + 0.5 + sym * 0.34) % 1.0) - 0.5);
      const c1 = gaussian(d1, 0.0, 0.085);
      const c2 = gaussian(d2, 0.0, 0.07) * 0.55;
      return Math.max(c1, c2) * sideMask;
    },
  );

  // 5. Blocked hazard diagonal hatch for wall-clipped skillshot/dash remainders.
  const blockedHazard = makeTex(
    renderer,
    'sw.ind.tex.blocked',
    128,
    128,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const sym = Math.abs(v - 0.5) * 2.0;
      const stripe = (u * 2.0 + v) % 1.0;
      const hatch = smoothstep(0.28, 0.36, stripe) * smoothstep(0.72, 0.64, stripe) * 0.56;
      const edgeDash =
        gaussian(sym, 0.9, 0.055) * (smoothstep(0.18, 0.25, u) * smoothstep(0.82, 0.75, u));
      const inside = smoothstep(0.96, 0.88, sym);
      return Math.max(hatch * inside, edgeDash * 0.9);
    },
  );

  // 6. Glowing tapered wall-stop impact bar with bright center diamond.
  const wallImpactBar = makeTex(
    renderer,
    'sw.ind.tex.wallBar',
    128,
    64,
    'clamp-to-edge',
    'clamp-to-edge',
    (u, v) => {
      const eu = Math.abs(u - 0.5) * 2.0;
      const ev = Math.abs(v - 0.5) * 2.0;
      const endFade = smoothstep(1.0, 0.65, eu);
      const core = gaussian(ev, 0.0, 0.24) * endFade;
      const halo = gaussian(ev, 0.0, 0.65) * endFade * 0.42;
      const diamond = clamp01(1.0 - (eu * 5.2 + ev * 1.45));
      return Math.max(core * 0.98, halo, diamond);
    },
  );

  // 7. Polar circle AOE disc (u = angle tiled 4x, v = radius 0..1).
  const aoeDisc = makeTex(
    renderer,
    'sw.ind.tex.aoeDisc',
    256,
    256,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const du = Math.min(u, 1.0 - u);
      const centerPip = smoothstep(0.13, 0.04, v) * 0.62;
      const baseVeil = (0.08 + smoothstep(0.45, 0.99, v) * 0.16) * smoothstep(1.0, 0.96, v);
      const midArc = gaussian(v, 0.54, 0.016) * 0.28 * (1.0 - smoothstep(0.4, 0.46, du) * 0.5);
      const crescent = smoothstep(0.74, 0.95, v) * smoothstep(1.0, 0.95, v) * 0.58;
      const outerEdge = gaussian(v, 0.96, 0.025) * 0.92;
      const compassTick =
        gaussian(du, 0.0, 0.022) * smoothstep(0.32, 0.42, v) * smoothstep(0.72, 0.62, v) * 0.34;
      return Math.max(centerPip, baseVeil + crescent * 0.6, midArc, outerEdge, compassTick);
    },
  );

  // 8. Cone sector (u = angle 0..1, v = radius 0..1).
  const coneSector = makeTex(
    renderer,
    'sw.ind.tex.cone',
    256,
    256,
    'clamp-to-edge',
    'clamp-to-edge',
    (u, v) => {
      const originFade = smoothstep(0.0, 0.11, v);
      const sideL = gaussian(u, 0.025, 0.018);
      const sideR = gaussian(u, 0.975, 0.018);
      const sides = Math.max(sideL, sideR) * originFade * smoothstep(1.0, 0.98, v) * 0.95;
      const centerSpear =
        gaussian(u, 0.5, 0.014) * smoothstep(0.12, 0.25, v) * smoothstep(0.95, 0.85, v) * 0.42;
      const midArc =
        gaussian(v, 0.54, 0.014) * 0.34 * smoothstep(0.0, 0.04, u) * smoothstep(1.0, 0.96, u);
      const outerGlow = smoothstep(0.8, 0.97, v) * smoothstep(1.0, 0.97, v) * 0.52;
      const outerArc = gaussian(v, 0.965, 0.024) * 0.95;
      const bodyFill = (0.1 + 0.12 * v) * originFade * smoothstep(1.0, 0.96, v);
      return Math.max(sides, centerSpear, midArc, outerArc, bodyFill + outerGlow * 0.5);
    },
  );

  // 9. Unit-target animated energy tether beam.
  const tetherBeam = makeTex(
    renderer,
    'sw.ind.tex.tether',
    256,
    64,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const ev = Math.abs(v - 0.5) * 2.0;
      const pulse = 0.58 + 0.42 * Math.sin(u * Math.PI * 2);
      const bead = Math.pow(clamp01(Math.cos((u - 0.5) * Math.PI * 2) * 0.5 + 0.5), 3.0);
      const core = gaussian(ev, 0.0, 0.16) * (0.72 + bead * 0.28);
      const halo = gaussian(ev, 0.0, 0.52) * 0.36 * pulse;
      return Math.max(core, halo);
    },
  );

  // 10. Ground Order Ping: 4 beveled inward chevrons + crisp ring + center diamond pip.
  const orderPing = makeTex(
    renderer,
    'sw.ind.tex.orderPing',
    256,
    256,
    'clamp-to-edge',
    'clamp-to-edge',
    (u, v) => {
      const px = u * 2.0 - 1.0;
      const py = v * 2.0 - 1.0;
      const r = Math.hypot(px, py);
      const ring = gaussian(r, 0.52, 0.042) * 0.86;
      const soft = gaussian(r, 0.52, 0.14) * 0.22;
      const diamond = clamp01(1.0 - (Math.abs(px) + Math.abs(py)) * 5.2);
      // 4 cardinal inward arrows
      const ax = Math.abs(px);
      const ay = Math.abs(py);
      const major = Math.max(ax, ay);
      const minor = Math.min(ax, ay);
      const d1 = distToSegment(major, minor, 0.62, 0.0, 0.86, 0.22);
      const chev =
        gaussian(d1, 0.0, 0.044) * smoothstep(0.56, 0.62, major) * smoothstep(0.92, 0.84, major);
      return Math.max(ring, soft, diamond * 0.96, chev * 0.98);
    },
  );

  // 11. Invalid Order Ping: caution ring + crisp diagonal beveled X emblem.
  const orderInvalid = makeTex(
    renderer,
    'sw.ind.tex.orderInvalid',
    256,
    256,
    'clamp-to-edge',
    'clamp-to-edge',
    (u, v) => {
      const px = u * 2.0 - 1.0;
      const py = v * 2.0 - 1.0;
      const r = Math.hypot(px, py);
      const ring = gaussian(r, 0.66, 0.055) * 0.92;
      const ringHalo = gaussian(r, 0.66, 0.15) * 0.22;
      const s1 = distToSegment(px, py, -0.34, -0.34, 0.34, 0.34);
      const s2 = distToSegment(px, py, -0.34, 0.34, 0.34, -0.34);
      const xMark = gaussian(Math.min(s1, s2), 0.0, 0.058) * 0.98;
      return Math.max(ring, ringHalo, xMark);
    },
  );

  // 12. Sleek unit foot ring: razor hairline at v = 0.80, faint inner bevel, subtle forward pip at u = 0/1.
  const unitFootRing = makeTex(
    renderer,
    'sw.ind.tex.unitFootRing',
    512,
    64,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const du = Math.min(u, 1.0 - u);
      const outerRim = gaussian(v, 0.8, 0.042);
      const outerSoft = smoothstep(0.98, 0.8, v) * smoothstep(0.68, 0.8, v) * 0.24;
      const innerBevel = gaussian(v, 0.36, 0.028) * 0.24;
      const subtleFill = smoothstep(0.35, 0.42, v) * smoothstep(0.81, 0.72, v) * 0.09;
      const pipSpan = clamp01((0.97 - v) / 0.25);
      const pipEdge = gaussian(Math.abs(du - pipSpan * 0.036), 0.0, 0.0085);
      const pipFill = smoothstep(pipSpan * 0.034 + 0.004, pipSpan * 0.034 - 0.004, du);
      const pip =
        Math.max(pipEdge, pipFill * 0.75) * smoothstep(0.7, 0.75, v) * smoothstep(0.99, 0.94, v);
      return Math.max(outerRim, outerSoft, innerBevel, subtleFill, pip * 0.96);
    },
  );

  // 13. Precision selection / target-lock reticle: slender double hairline + crisp tapered cardinal ticks (tile 4x).
  const selectionRing = makeTex(
    renderer,
    'sw.ind.tex.selectionRing',
    512,
    64,
    'repeat',
    'clamp-to-edge',
    (u, v) => {
      const du = Math.min(u, 1.0 - u);
      const outerRim = gaussian(v, 0.86, 0.036);
      const outerGlow = smoothstep(0.99, 0.86, v) * smoothstep(0.74, 0.86, v) * 0.26;
      const innerHair = gaussian(v, 0.3, 0.025) * 0.34;
      const midGap = 1.0 - smoothstep(0.41, 0.455, du) * 0.78;
      const cornerTick =
        smoothstep(0.085, 0.045, du) *
        gaussian(v, 0.62 + (0.08 - Math.min(du, 0.08)) * 2.2, 0.042) *
        0.92;
      const apexPip = clamp01(1.0 - (du * 28.0 + Math.abs(v - 0.76) * 7.5));
      const sideNotch =
        gaussian(du, 0.075, 0.011) * smoothstep(0.32, 0.42, v) * smoothstep(0.86, 0.78, v) * 0.65;
      return Math.max((outerRim + outerGlow + innerHair) * midGap, cornerTick, apexPip, sideNotch);
    },
  );

  return {
    rangeBand,
    reticleRing,
    unitFootRing,
    selectionRing,
    lineSkillshot,
    chevronFlow,
    blockedHazard,
    wallImpactBar,
    aoeDisc,
    coneSector,
    tetherBeam,
    orderPing,
    orderInvalid,
  };
}
