import { createInkSurge } from './ink-surge';
import { Matrix4 } from '@ure/math';
import paper from './art/paper.png';
import peaks from './art/peaks.png';
import shore from './art/shore.png';
import pine from './art/pine.png';
import grass from './art/grass.png';
import { createInkBridge } from './ink-bridge';
import { ease } from './rock-route';
import type { RideMotion } from './motion';
import type { SpriteSheet } from './sprites';

function art(url: string, width: number, height: number) {
  return { url, width, height, x: 0, y: 0 };
}
function wash(width: number, height: number, body: string) {
  return {
    width,
    height,
    x: 0,
    y: 0,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  };
}

export function createScroll(sheet: SpriteSheet) {
  const { add, items } = sheet;
  const page = add(art(paper, 1280, 720));
  const sun = add(wash(214, 214, '<circle cx="107" cy="107" r="87" fill="#de7040"/>'));
  const ring = add(
    wash(
      214,
      214,
      '<path d="M178 50A93 93 0 1 0 198 105Q189 39 111 17Q185 51 185 109A77 77 0 1 1 178 50" fill="#433323"/><path d="M157 22A99 99 0 1 0 203 126" stroke="#845536" stroke-width="3" fill="none"/>',
    ),
  );
  const mountain = add(art(peaks, 1280, 720));
  const bankArt = art(shore, 1792, 628);
  const river = add(
    wash(
      12,
      240,
      '<defs><linearGradient id="t" x2="0" y2="1"><stop stop-color="#dcdfbb"/><stop offset="1" stop-color="#558579"/></linearGradient></defs><rect width="12" height="240" fill="url(#t)"/>',
    ),
  );
  const bank = add(bankArt);
  const mist = add(
    wash(
      600,
      320,
      '<defs><radialGradient id="f"><stop stop-color="#fff3d2"/><stop offset=".5" stop-color="#f9eccf" stop-opacity=".86"/><stop offset="1" stop-color="#f9eccf" stop-opacity="0"/></radialGradient></defs><ellipse cx="300" cy="160" rx="300" ry="160" fill="url(#f)"/>',
    ),
  );
  const water = add(
    wash(
      24,
      320,
      '<defs><linearGradient id="w" x2="0" y2="1"><stop stop-color="#86b39f" stop-opacity="0"/><stop offset=".32" stop-color="#61988b"/><stop offset="1" stop-color="#214c4c"/></linearGradient></defs><rect width="24" height="320" fill="url(#w)"/>',
    ),
  );
  const ribbons = Array.from({ length: 16 }, () => add(bankArt));
  const ripple = add(
    wash(
      512,
      200,
      '<path stroke="#ffedbb" stroke-width="2" opacity=".48" d="M16 14h50m5 0h13m125 15h60m45 8h23M84 72h96m-70 6h35m255 13h85M37 113h23m172 4h80m-7 5h24M161 156h37m122 27h125"/><path stroke="#183e3e" stroke-width="2" opacity=".38" d="M40 27h60m5 0h44m262 34h54M115 119h72m80 18h35m99-4h85M21 177h58"/>',
    ),
    true,
  );
  const surge = createInkSurge(sheet);
  const road = items.length;
  const bridge = createInkBridge(sheet);
  const shadow = add(
    wash(
      500,
      32,
      '<ellipse cx="250" cy="16" rx="242" ry="12" fill="#362c20" opacity=".28"/><path d="M48 16h116m170 0h116" stroke="#423221" stroke-width="6" stroke-linecap="round"/>',
    ),
  );
  const root = new Matrix4();
  return (
    ride: RideMotion,
    left: number,
    top: number,
    w: number,
    h: number,
    ink: number,
    end: number,
  ) => {
    const t = ride.travelTime - 14,
      time = ride.seconds;
    const reveal = ease(t, -2, 0);
    const pan = ease(t, -2, 12);
    const horizon = 492;
    const scale = Math.max(w / 1280, (horizon - top) / 520);
    page.put(left, top, 0, w / 1280, h / 720);
    page.material.baseColor.a = ink;
    const x = left + w * (0.786 - 0.21 * reveal - 0.07 * pan);
    const y = top + (horizon - top) * (w < 920 ? 0.345 : 0.43 - 0.16 * reveal);
    const size = Math.min(1.32, (horizon - top) / 650);
    sun.put(x, y, 0, size, size, 107, 107);
    ring.put(x, y, 4 * reveal, size, size, 107, 107);
    ring.material.baseColor.a = 4 * ink * (1 - ink);
    sun.material.baseColor.a = ink;
    mountain.put(
      left - (1280 * scale - w) * 0.55 - 50 * pan,
      horizon - 480 * scale,
      0,
      scale + 0.05,
      scale,
    );
    mountain.material.baseColor.a = ink;
    const s = Math.max(0.88, Math.min(1.55, (horizon - top) / 520));
    const narrow = 1 - ease(w, 820, 1350);
    const tower = left + w * (0.955 - 0.26 * pan + narrow * (0.075 + 0.135 * pan));
    river.put(left, horizon, 0, w / 12, 1);
    river.material.baseColor.a = ink;
    const bx = tower - 1186 * s;
    // Clamp the distant banks to the frame edges, keeping a single pagoda.
    const u = (left - bx) / (1792 * s);
    bank.material.uvScale[0] = w / (1792 * s);
    bank.material.uvOffset[0] = u;
    bank.put(left, horizon - 486 * s, 0, w / 1792, s);
    bank.material.baseColor.a = ink;
    mist.put(
      tower + 40 * Math.sin(time * 0.62),
      horizon - 165 * s,
      0,
      1.44 * s,
      1.62 * s,
      300,
      160,
    );
    const fog = 1 - ease(t, 2.7, 6.85);
    mist.material.baseColor.a = ink * (0.12 + 0.22 * narrow + (0.88 - 0.22 * narrow) * fog);
    const bottom = Math.max(top + h, 830);
    water.put(left, horizon + 60 * s, 0, w / 24, (bottom - horizon - 60 * s) / 320);
    water.material.baseColor.a = ink;
    // Mirror narrow samples of the same bank in the river. No frame readback.
    const dy = (bottom - 566) / ribbons.length;
    for (let i = 0; i < ribbons.length; i++) {
      const line = ribbons[i];
      if (!line) continue;
      const mat = line.material;
      mat.uvScale[0] = w / (1792 * s);
      mat.uvOffset[0] = u + (0.002 + i * 0.0007) * Math.sin(time * 2 + i * 4.8);
      mat.uvScale[1] = -22 / 628;
      mat.uvOffset[1] = (142 + (i + 1) * 22) / 628;
      mat.baseColor.a = ink * (1 - fog) * 0.42;
      line.put(left, 566 + i * dy, 0, w / 1792, (dy + 0.35) / 628);
    }
    ripple.strip(
      left,
      603,
      w,
      Math.max(200, bottom - 603),
      560,
      ride.distance * 0.067 + 12 * Math.sin(time * 0.9),
    );
    ripple.material.baseColor.a = ink * (0.55 + 0.13 * Math.cos(time * 2));
    surge(t, left, top, w, h, ink);
    bridge(left, w, ride.distance, ink);
    shadow.put(57, 544);
    shadow.material.baseColor.a = ink;
    // Every road and rider cutout has just been posed in local coordinates.
    const arch = ease(t, 0, 4.5) - ease(t, 4.5, 9);
    const slope = 0.047 * Math.sin((Math.PI * Math.min(9, Math.max(0, t))) / 4.5);
    const c = Math.cos(slope),
      a = Math.sin(slope);
    root.set(
      c,
      -a,
      0,
      307 * (1 - c) - 560 * a,
      a,
      c,
      0,
      -560 * (1 - c) - 307 * a + 40 * arch,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    );
    for (let i = road; i < end; i++) items[i]?.worldMatrix.premultiply(root);
  };
}

export function createForeground({ add }: SpriteSheet) {
  const branch = add(art(pine, 656, 525));
  const reed = add(art(grass, 280, 282));
  return (ride: RideMotion, left: number, top: number, w: number, h: number, ink: number) => {
    const t = ride.travelTime - 14;
    const size = Math.min(1.2, w / 1550, h / 800);
    const pass = 0.1 * ease(t, -2, 2) + 0.9 * ease(t, 2, 6.5);
    branch.put(left - size * (50 + 610 * pass), top - 20, 0, size, size);
    branch.material.baseColor.a = ink;
    reed.put(left + w + 35, top + h + 16, 0, size, size, 280, 282);
    reed.material.baseColor.a = ink;
  };
}
