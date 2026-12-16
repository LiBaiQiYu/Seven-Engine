import { PigmentField } from '@ure/water';
import { ease } from './rock-route';
import type { SpriteSheet } from './sprites';

const width = 192,
  height = 112;
const id = 'scroll-wet-ink';
// The brush first strikes near the red sun. A second stroke breaks at
// the river, then a reverse stroke climbs the far bank before the wipe.
export function createInkSurge(sheet: SpriteSheet) {
  const field = new PigmentField(width, height);
  const wash = sheet.dynamic(id, width, height, field.rgba);
  const art = {
    width: 32,
    height: 44,
    x: 0,
    y: 0,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 44">
 <path d="M19 1Q18 11 27 24C33 43 9 48 4 32Q1 22 19 1" fill="#142527"/>
 <path d="M3 13l1 4 1-5Z M24 14l5 6-1-4Z" fill="#364944"/></svg>`,
  };
  // Dry bristles separate as the wet stroke crests. Reveal in local brush
  // coordinates so the return stroke uses the same texture and deposition.
  const nib = sheet.add({
    width: 768,
    height: 448,
    x: 0,
    y: 0,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 768 448">
 <path fill="#162629" d="M17 447L40 396Q99 216 203 172Q266 144 341 231C248 158 202 184 162 252L179 236Q113 291 93 370L97 342L49 448L52 406Z"/>
 <path fill="#1a3637" opacity=".75" d="M33 356Q136 116 249 158C165 157 96 251 33 356M89 386Q186 145 274 203Q195 171 89 386M212 170Q277 132 399 276L353 235L421 305Q293 172 212 170"/>
 <path fill="#172523" d="M170 198Q254 101 366 207Q260 119 170 198M248 154Q331 127 378 176C348 149 293 160 248 154M105 313Q139 210 255 178C175 198 156 228 105 313"/>
 <g fill="none" stroke="#192d2d" stroke-linecap="round">
 <path stroke-width="2.8" d="M31 338Q124 134 227 147M188 174Q236 131 302 156M269 141q71 -12 115 28M290 179Q338 204 378 245M143 276q46 -71 99 -72"/>
 <path d="M62 279Q162 121 239 139M211 147q99 -36 158 9M362 151l24 18M366 224l61 62M168 249Q224 185 258 210"/>
 <path stroke="#efe6ce" opacity=".83" stroke-width="2" d="M66 369Q126 220 192 191M105 296l24 -39M158 237q26 -38 71 -54M232 167q33 2 61 20M111 306l15 -23"/>
 </g>
 ${Array.from({ length: 112 }, (_, i) => {
   const t = i / 112;
   const x = 42 + 340 * t + 22 * Math.cos(i * 11);
   const y = 333 - 195 * Math.sin(t * 2.1) + Math.sin(i * 5) * 34 + 26 * Math.cos(i * 17);
   return (
     '<ellipse cx="' +
     x +
     '" cy="' +
     y +
     '" rx="' +
     (0.6 + 3 * Math.cos(i) ** 8) +
     '" ry="' +
     (1 + 6 * Math.cos(i) ** 8) +
     '" fill="#10232a" transform="rotate(' +
     (51 - t * 96) +
     ' ' +
     x +
     ' ' +
     y +
     ')"/>'
   );
 }).join('')}</svg>`,
  });
  const drops = Array.from({ length: 62 }, () => sheet.add(art));
  let cycle = -1,
    tick = -1;
  return (t: number, left: number, top: number, w: number, h: number, visibility: number) => {
    const event = t < 2.5 ? 0 : t < 7.5 ? 1 : 2;
    const age = t - (event === 0 ? -1.85 : event === 1 ? 2.5 : 7.5);
    const direction = event === 1 ? 1 : -1;
    const length = event === 0 ? 3.99 : 4.9;
    const fade = visibility * ease(age, 0, 0.23) * (1 - ease(age, length - 1.85, length));
    const now = Math.max(0, Math.min(100, Math.floor(age * 20 + 1e-6)));
    if (cycle !== event || now < tick) {
      field.reset();
      cycle = event;
      tick = -1;
    }
    const ox = direction < 0 ? 160 : 18;
    if (now !== tick) {
      while (tick < now) {
        tick++;
        if (tick < 32) {
          const u = tick / 32;
          const x = ox + direction * (u * 108 + 6 * Math.sin(8 * u));
          const y = 81 - 50 * Math.sin(u * 2.65) * Math.exp(-u * 0.8) + 6 * Math.cos(u * 8);
          const r = 1.15 + 6 * (1 - u) ** 2;
          field.splat(x, y, r, direction * 1.6, -1.2 + u * 3, 1.25);
          for (let j = 1; j <= 4; j++) {
            const f = 1.75 * Math.sin(tick * 1.8 + j * 11);
            field.splat(
              x + 5 * j,
              y + f * r * 2,
              0.85 + (0.94 * j) / 4,
              direction * 1.15,
              -1.2 + f * 2,
              0.73,
            );
          }
        }
        field.step();
      }
      sheet.update(id, field.pack());
    }
    const span = Math.min(w * 0.89, h * 1.26);
    const high = (span * height) / width;
    const x = direction > 0 ? left - span * 0.07 : left + w - span * 0.88;
    const y =
      event === 0 ? Math.max(top + h * 0.36 - high * 0.44, 560 - high * 0.87) : 560 - high * 0.63;
    wash.put(x, y, 0, span / width, high / height);
    wash.material.baseColor.a = fade * (event === 0 ? 0.49 : 0.65);
    const reveal = 0.15 + 0.53 * ease(age, 0, 1.64);
    nib.material.uvScale[0] = direction * reveal;
    nib.material.uvOffset[0] = direction < 0 ? reveal : 0;
    nib.material.baseColor.a = fade * 0.92;
    nib.put(
      x + span * (direction < 0 ? 1 - reveal - 0.073 : 0),
      y,
      0,
      (span * reveal) / 768,
      high / 448,
    );
    for (let i = 0; i < drops.length; i++) {
      const drop = drops[i];
      if (!drop) continue;
      const phase = (i * 0.61803) % 1;
      const a = Math.max(0, age - 0.018 * i);
      const speed = (i * 0.75488) % 1;
      const dx = direction * (0.065 + speed * 0.49);
      const dy = 0.31 + 0.85 * phase;
      const k = span * (0.000087 + 0.00054 * speed ** 5);
      drop.material.baseColor.a =
        fade * ease(a, 0, 0.08) * (1 - ease(a, 0.92, 1.75)) * (0.55 + 0.44 * phase);
      drop.put(
        x + span * (ox / width + direction * i * 0.008 + a * dx),
        y + high * (0.71 - 0.41 * Math.sin(i * 0.047) - dy * a + 0.57 * a * a),
        Math.atan2(dx, dy - 1.14 * a),
        k,
        k * (1 + 1.3 * Math.abs(dy - 1.14 * a)),
        16,
        27,
      );
    }
  };
}
