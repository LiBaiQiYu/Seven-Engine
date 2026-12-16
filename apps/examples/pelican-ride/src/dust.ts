import { rideSpec, type RideMotion } from './motion';
import type { Piece } from './rider-art';
import type { SpriteSheet } from './sprites';

function stamp(width: number, height: number, ink: string): Piece {
  return {
    x: -width / 2,
    y: -height / 2,
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${ink}</svg>`,
  };
}

/** Three shared prints. Their positions are derived from the tread travel so a
 * redraw, a camera resize and a dropped frame cannot change emission order. */
export function createDust(sheet: SpriteSheet): (ride: RideMotion) => void {
  const rock = rideSpec('rock');
  const ground = rock.rearY + rock.rearRadius;
  const strand = stamp(
    78,
    20,
    `<path d="M1 2Q19 12 32 9T76 16Q57 13 43 14T1 2" fill="#ffce76" opacity=".62"/>
     <path d="M19 7Q31 8 38 6T63 11Q42 7 34 9T19 7M5 11L26 16 20 16Z" fill="#fff0b2"/>
     <path d="M42 16L76 17 53 18Z" fill="#a84c22" opacity=".68"/>`,
  );
  const sand = stamp(
    30,
    16,
    `<path d="M2 9L8 6 11 10 5 12ZM20 4L25 2 26 5 21 6Z" fill="#ae5029"/>
     <path d="M2 8L8 5 10 7 4 9Z" fill="#ffe38c"/>
     <circle cx="16" cy="13" r="1.8" fill="#743826"/>`,
  );
  const spark = stamp(
    26,
    20,
    `<circle cx="4" cy="5" r="2.5" fill="#ffce67"/>
     <circle cx="16" cy="12" r="3" fill="#fff2b0"/>
     <circle cx="23" cy="17" r="1.4" fill="#ffb343"/>`,
  );

  const particles = Array.from({ length: 10 }, (_, i) => {
    const light = i >= 6;
    const wisp = i < 2;
    return {
      sprite: sheet.add(wisp ? strand : light ? spark : sand),
      offset: (i * 137) % 219,
      reach: (wisp ? 208 : light ? 231 : 121) + ((i * 37) % 67),
      rise: (wisp ? 13 : light ? 32 : 3) + ((i * 13) % (light ? 24 : 10)),
      spin: wisp ? 0.09 : (i % 2 ? 1 : -1) * (light ? 1.2 : 4.2),
      size: wisp ? 1.15 : 0.62 + ((i * 7) % 5) * 0.09,
    };
  });
  return (ride) => {
    const force = Math.min(1, ride.rpm / 48);
    const lift = Math.sqrt(ride.rpm / 48);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!p) continue;
      const travel = ride.distance - p.offset;
      const u = Math.max(0, travel % p.reach) / p.reach;
      // The first contact is hidden behind the tire. Broaden the brush stroke
      // during flight and lose opacity before the next chip leaves the tread.
      const scale = p.size * (0.42 + 0.96 * u);
      const arc = 4 * u * (1 - u);
      p.sprite.material.baseColor.a = force * arc * (1 - 0.5 * u);
      p.sprite.put(
        rock.rearX - u * p.reach,
        ground - arc * p.rise * lift,
        p.spin * (u - 0.5),
        scale,
        scale,
      );
    }
  };
}
