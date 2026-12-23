import { Vector3 } from '@ure/math';
import type { Rig } from './rig';
import { SIDES } from './rig';
import type { SurfacePoint } from './loft';
import type { Mesh } from '@ure/geometry';
import {
  Builder,
  CH_FUZZ,
  iriNormal,
  lookAt,
  skinIdx,
  specFromLook,
  toneAt,
  wingShadow,
} from './plumage-builder';
import { buildSkinnedSurfaceMesh } from './mesh-pack';
import { clamp, lerp, mulberry32, smoothstep } from './util';

/**
 * Fuzz: a few shells of the loft, just above and between the contour feathers, that the
 * shader fills with fine hairs running the way the feathers lie. Same vertex layout as
 * the feathers, so the same material draws it (channel CH_FUZZ):
 *   uv      = hair columns round the body, distance from the bill
 *   aTip.a  = how thickly this tract is fuzzed, aIri2.a = which shell (0 inner … 1 outer)
 */
export function buildFuzz(rig: Rig, layers = 3, rings = 120, segs = 80): Builder {
  const { loft, species } = rig;
  const b = new Builder();
  const sfc: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  const P = new Vector3();
  const prev = new Float32Array(segs + 1);
  const pts: Vector3[] = Array.from({ length: segs + 1 }, () => new Vector3());
  const iriN = new Vector3();
  const rng = mulberry32(species.seed + 99);
  const COLUMNS = 560;
  const sTop = loft.sMax - 0.12;
  interface V {
    p: Vector3;
    n: Vector3;
    d: number;
    s: number;
    a: number;
  }
  const grid: V[] = [];
  for (let i = 0; i <= rings; i++) {
    const s = sTop - (i / rings) * (sTop - 0.05);
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      loft.surface(s, a, sfc);
      if (i > 0) {
        const pt = pts[j];
        if (pt) prev[j] = (prev[j] ?? 0) + pt.distanceTo(sfc.p);
      }
      pts[j]?.copy(sfc.p);
      grid.push({ p: sfc.p.clone(), n: sfc.n.clone(), d: prev[j] ?? 0, s, a });
    }
  }
  for (let L = 0; L < layers; L++) {
    const lf = layers > 1 ? L / (layers - 1) : 0;
    const height = lerp(0.008, 0.03, lf);
    const start = b.pos.length / 3;
    for (let k = 0; k < grid.length; k++) {
      const g = grid[k];
      if (!g) continue;
      const j = k % (segs + 1);
      const phi = g.a <= Math.PI ? g.a / Math.PI : (2 * Math.PI - g.a) / Math.PI;
      const look = lookAt(species, g.s, phi);
      const tone = toneAt(species, look, g.s, phi);
      const { gold, glit } = tone;
      const shade = tone.shade * wingShadow(loft, g.s, g.a);
      let fuzz = look.fuzz ?? Math.min(0.55 + (look.loose ?? 0) * 0.6, 1);
      // keep the eyes and the root of the bill clear
      for (const side of SIDES) {
        fuzz *= smoothstep(
          species.eye.radius * 1.25,
          species.eye.radius * 2.1,
          g.p.distanceTo(rig.eyes[side].center),
        );
      }
      fuzz *= 1 - smoothstep(loft.sMax - 0.7, loft.sMax - 0.2, g.s);
      // no body fuzz on the folded wings
      {
        const wuv = loft.wingUV(g.s, g.a);
        if (wuv.u > 0.02 && wuv.u < 0.99) fuzz *= smoothstep(0.85, 1.15, Math.abs(wuv.v));
      }
      const sp = specFromLook(look, rng, shade, gold, species.shading.gold, glit);
      iriNormal(iriN, g.n, look);
      // small feathers, short fuzz: the head must not wear a halo
      P.copy(g.p).addScaledVector(
        g.n,
        height * (0.5 + 0.5 * Math.min(fuzz * 2, 1)) * clamp(look.width / 0.03, 0.4, 1),
      );
      const sk = loft.skin(g.s, g.a);
      b.pos.push(P.x, P.y, P.z);
      b.nor.push(g.n.x, g.n.y, g.n.z);
      b.uv.push((j / segs) * COLUMNS, g.d);
      b.root.push(P.x, P.y, P.z);
      b.hinge.push(1, 0, 0);
      b.data.push(lf, loft.bodyCoord(g.s) * 0.8, look.lift, CH_FUZZ);
      b.iriN.push(iriN.x, iriN.y, iriN.z);
      // fuzz over the show scales stays dark: the scales do the shining
      b.cBase.push(
        sp.base.r,
        sp.base.g,
        sp.base.b,
        look.fine ? 0 : (look.iriStrength * glit * (1 + gold)) / 4,
      );
      b.cTip.push(sp.tip.r, sp.tip.g, sp.tip.b, fuzz);
      b.cIri.push(sp.iri.r, sp.iri.g, sp.iri.b, look.iriPower / 32);
      b.cIri2.push(sp.iri2.r, sp.iri2.g, sp.iri2.b, lf);
      b.si.push(...skinIdx(rig, sk.bones));
      b.sw.push(...sk.weights);
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const a = start + i * (segs + 1) + j;
        const c = a + segs + 1;
        // rings run bill → tail, so this winding faces out
        b.idx.push(a, c, a + 1, c, c + 1, a + 1);
      }
    }
  }
  return b;
}

/** The skin under the feathers: the loft itself, skinned to the spine. */
export function buildSkinMesh(
  rig: Rig,
  id = 'bird.skin',
  rings = 64,
  segs = 36,
  inset = 0.007,
): Mesh {
  const sfc: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  const { loft } = rig;
  const pos: number[] = [];
  const si: number[] = [];
  const sw: number[] = [];
  const idx: number[] = [];
  const p = new Vector3();
  for (let i = 0; i <= rings; i++) {
    const s = (i / rings) * loft.sMax;
    for (let j = 0; j <= segs; j++) {
      const ang = (j / segs) * Math.PI * 2;
      const sk = loft.skin(s, ang);
      loft.surface(s, ang, sfc);
      // (deeper under the neck and throat: when the head turns far round, the skin there must not
      // bulge out between the feathers)
      p.copy(sfc.p).addScaledVector(sfc.n, -inset);
      pos.push(p.x, p.y, p.z);
      si.push(...skinIdx(rig, sk.bones));
      sw.push(...sk.weights);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      // no skin under the throat and the front of the neck: when the head comes down onto the
      // breast the feathers there slide over each other, but skin stretched straight from chin
      // to chest would stand out in front of them as a sheet (the scales there are a closed coat anyway)
      const sMid = ((i + 0.5) / rings) * loft.sMax;
      if (sMid > 4.3 && sMid < 9.0 && Math.cos(((j + 0.5) / segs) * Math.PI * 2) > -0.25) continue;
      const a = i * (segs + 1) + j;
      const b = a + segs + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  return buildSkinnedSurfaceMesh(id, pos, idx, si, sw);
}
