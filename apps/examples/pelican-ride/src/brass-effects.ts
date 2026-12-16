import { ease } from './rock-route';
import type { SpriteSheet } from './sprites';
import type { BrassRoute } from './brass-route';
import type { RideMotion } from './motion';

function art(width: number, height: number, body: string) {
  return {
    width,
    height,
    x: 0,
    y: 0,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  };
}
function clockFace() {
  let ticks = '';
  for (let i = 0; i < 60; i++) {
    ticks += `<path transform="rotate(${i * 6})" d="M0 -315v${i % 5 === 0 ? 42 : 16}" stroke-width="${i % 5 === 0 ? 10 : 4}"/>`;
  }
  return art(
    760,
    760,
    `<defs><radialGradient id="bronze"><stop stop-color="#cc8943"/><stop offset=".6" stop-color="#602c20"/><stop offset=".88" stop-color="#2c1c23"/><stop offset=".9" stop-color="#d6964b"/><stop offset=".96" stop-color="#f6cb78"/><stop offset="1" stop-color="#60341f"/></radialGradient></defs>
 <g transform="translate(380 380)" stroke="#ffe29e" fill="none">
 <circle r="374" fill="url(#bronze)" stroke-width="5"/>
 <circle r="349" stroke="#663123" stroke-width="6"/><circle r="321" stroke-width="2"/>
 ${ticks}<circle r="249" stroke-width="3"/><circle r="237" stroke-width="1"/>
 <path d="M-203 90L-160 54L-141 60L0 -12L126 -174L130 -209L151 -227L154 -195L0 13L-137 78L-149 94Z" fill="#ffe7a1"/>
 <circle r="24" fill="#412320" stroke-width="5"/><circle r="10" fill="#eec067"/>
 </g>`,
  );
}

export function createBrassEffects(sheet: SpriteSheet) {
  const upright = sheet.add(
    art(
      168,
      400,
      '<defs><linearGradient id="m"><stop stop-color="#301621"/><stop offset=".14" stop-color="#f3bf60"/><stop offset=".25" stop-color="#542820"/><stop offset=".7" stop-color="#452228"/><stop offset=".91" stop-color="#be6c32"/><stop offset="1" stop-color="#251827"/></linearGradient></defs><rect width="168" height="400" fill="url(#m)"/>',
    ),
  );
  const dial = sheet.add(clockFace());
  const puff = art(
    240,
    132,
    '<defs><radialGradient id="h"><stop stop-color="#fff3cd" stop-opacity=".88"/><stop offset="1" stop-color="#fff3cd" stop-opacity="0"/></radialGradient></defs><ellipse cx="120" cy="66" rx="120" ry="66" fill="url(#h)"/>',
  );
  const mote = art(
    28,
    28,
    '<defs><radialGradient id="dust"><stop stop-color="#fffdea"/><stop offset=".18" stop-color="#ffed90" stop-opacity=".86"/><stop offset="1" stop-color="#ffc43b" stop-opacity="0"/></radialGradient></defs><circle cx="14" cy="14" r="14" fill="url(#dust)"/>',
  );
  const motes = Array.from({ length: 38 }, () => sheet.add(mote));
  const light = sheet.add(
    art(
      760,
      720,
      `<defs><linearGradient id="shaft" x2=".14" y2="1">
    <stop stop-color="#ffdf8a" stop-opacity="0"/><stop offset=".22" stop-color="#fff0a5" stop-opacity=".39"/>
    <stop offset=".65" stop-color="#ffbb45" stop-opacity=".14"/><stop offset="1" stop-color="#fb782b" stop-opacity="0"/>
    </linearGradient></defs><path fill="url(#shaft)" d="M576 0H660L159 720H0ZM677 0H690L252 720H206ZM717 0H760L453 720H332Z"/>`,
    ),
  );
  const steam = Array.from({ length: 15 }, () => sheet.add(puff));
  return (
    ride: RideMotion,
    route: BrassRoute,
    top: number,
    h: number,
    time: number,
    left: number,
    width: number,
  ) => {
    const strength = ease(time, 28, 30) * (1 - ease(time, 40, 42));
    light.material.baseColor.a = strength * 0.39;
    light.put(left + width * (0.2 + 0.03 * Math.sin(time * 0.75)), top, 0, width / 1430, h / 720);
    for (let i = 0; i < motes.length; i++) {
      const particle = motes[i];
      if (!particle) continue;
      const phase = (ride.seconds * (0.063 + 0.012 * (i % 7)) + i * 0.6123) % 1;
      const x = left + width * (1 - phase);
      const y =
        top + h * (0.25 + 0.62 * ((i * 0.413) % 1) - 0.18 * phase) + 41 * Math.sin(i + 7 * phase);
      const size = 0.2 + (i % 8) * 0.061;
      particle.material.baseColor.a = strength * 0.76 * Math.sin(phase * Math.PI) ** 2;
      particle.put(x, y, 0, size, size, 14, 14);
    }
    dial.material.baseColor.a = upright.material.baseColor.a = time < 28 ? 1 : 0;
    upright.put(route.edge - 84, top, 0, 1, h / 400);
    dial.put(route.edge, 300, 0, 1, 1, 380, 380);
    for (let i = 0; i < steam.length; i++) {
      const sprite = steam[i];
      if (!sprite) continue;
      const age = (ride.seconds * 0.69 + i * 0.618) % 1;
      const size = 0.32 + age * 2.3;
      sprite.material.baseColor.a = route.steam * Math.sin(age * Math.PI) * 0.67;
      sprite.put(
        625 - 1010 * age,
        536 - age * (75 + 60 * Math.cos(i * 5)),
        0.08 * Math.sin(age * 5 + i),
        size,
        size,
        120,
        66,
      );
    }
  };
}
