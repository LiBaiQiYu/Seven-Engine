/**
 * Art-directed cutouts derived from the project's rider-I and rider-III design
 * sheets. A piece's viewBox is also its placement relative to its joint.
 * All paths and paint servers are local to that piece, built only on load.
 */
export interface Piece {
  readonly svg: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function paint(id: string, colors: string, end = 'x2=".2" y2="1"'): string {
  const stops = colors.split(' ');
  return `<linearGradient id="${id}" ${end}>${stops
    .map((color, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="#${color}"/>`)
    .join('')}</linearGradient>`;
}

const feather = paint('feather', 'fffef3 fff6df e8dabb b0936e');
const dark = paint('dark', '456272 223749 101925');
const gold = paint('gold', '82411c f4be56 fff4ad d88b2e 71381c', 'x2=".95" y2=".32"');
const ink = '#38231c';

function piece(x: number, y: number, width: number, height: number, art: string, defs = ''): Piece {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}">
    <defs>${defs}</defs><g stroke-linejoin="round" stroke-linecap="round" stroke="${ink}" fill="none">${art}</g></svg>`;
  return { svg, x, y, width, height };
}

function stoneWheel(front: boolean): Piece {
  let chips = '';
  for (let i = 0; i < 19; i++) {
    chips += `<path transform="rotate(${i * 137.5})" d="M-7 -68l9 -4 7 4-3 4z" fill="${i % 3 ? '#685643' : '#fff4bd'}" opacity=".58"/>`;
  }
  return piece(
    -92,
    -92,
    184,
    184,
    `
    <circle r="85.5" fill="url(#stone)" stroke-width="5"/>
    <circle r="80" stroke="#73533e" stroke-width="3"/>
    <circle r="65" stroke="#947456" stroke-width="2"/>
    <g transform="rotate(${front ? 125 : 0})">
      <path d="M-83 -18L-65 -9 -51 -16 -43 2 -17 0M23 -81L15 -63 18 -55 5 -51 2 -28M65 51L47 44 44 31 30 35M-39 72L-36 52 -23 42M-51 -16l-5 -23M17 -63l21 -7" stroke="#654636" stroke-width="2.6"/>
      <path d="M-73 -12l10 7 10-6 7 17M19-78l-7 16M61 53l-17-7M-50 39l11 8" stroke="#fbe0a5" stroke-width="2.2"/>
      <path d="M-40 -60A72 72 0 0 1 -15 -71" stroke="#a94823" stroke-width="7"/>
      ${chips}
    </g>
    <circle r="31" stroke="#694d3a" stroke-width="2.5"/>
    <circle r="23" fill="#745038" stroke-width="3"/>
    <path d="M-18 -6A19 19 0 0 1 5 -18" stroke="#dfa762" stroke-width="3"/>
  `,
    paint('stone', 'f5ddb1 d1ac79 b79368 7a5f49'),
  );
}

function highWheel(r: number, count: number): Piece {
  let spokes = '';
  for (let i = 0; i < count; i++) {
    spokes += `<path transform="rotate(${(360 * i) / count})" d="M${i % 2 ? 6 : -6} 0L0 ${12 - r}" />`;
  }
  const edge = r + 3;
  return piece(
    -edge,
    -edge,
    2 * edge,
    2 * edge,
    `
    <g stroke-width="1.65">${spokes}</g>
    <circle r="${r - 5}" stroke-width="10"/>
    <circle r="${r - 6}" stroke="#805035" stroke-width="3"/>
    <circle r="${r - 12}" stroke="#6a3a20" stroke-width="6"/>
    <circle r="${r - 13}" stroke="#f0b956" stroke-width="3"/>
    <circle r="${r - 15}" stroke="#ffe8a4" stroke-width="1.4"/>
    <path d="M-7 ${r - 11}l2 -10h10l2 10z" fill="#b1361a" stroke-width="2"/>
    <circle cy="${r - 15}" r="2" fill="#ffdf8a" stroke="none"/>
    <circle r="11" stroke-width="2.5" fill="url(#gold)"/>
  `,
    gold,
  );
}

function tube(path: string, width: number, color: string): string {
  return `<path d="${path}" stroke-width="${width}"/>
    <path d="${path}" stroke="${color}" stroke-width="${width - 5}"/>
    <path d="${path}" stroke="#ffe4aa" stroke-width="1.7"/>`;
}

function timberFrame(): Piece {
  return piece(
    145,
    305,
    322,
    191,
    `
    ${tube('M163 472L237 364L290 463L397 364L237 364L225 338M163 472L290 463M451 472L395 360L389 325', 17, '#a76639')}
    ${tube('M389 326L414 316L395 332L380 332', 12, '#a76639')}
    <path d="M199 334Q199 328 224 330L268 335Q274 340 263 343L214 347Q201 346 199 334" fill="#673723" stroke-width="3"/>
    <path d="M211 336l44 3" stroke="#c9824b" stroke-width="2.7"/>
    <path d="M164 448L288 435M163 489L291 489" stroke-width="5"/>
    <path d="M164 448L288 435M163 489L291 489" stroke="#ffe4aa" stroke-width="1.2"/>
    <g stroke-width="3" fill="url(#gold)">
      <circle cx="163" cy="472" r="15"/><circle cx="451" cy="472" r="10"/><circle cx="290" cy="463" r="27"/>
    </g>
    <circle cx="290" cy="463" r="17" stroke-width="3" fill="#815039"/>
    <path d="M226 354l17 11M226 359l17 11M226 364l17 11M388 354l18 8M388 359l18 8M388 364l18 8" stroke="#ffe3a2" stroke-width="3"/>
  `,
    gold,
  );
}

function brassFrame(): Piece {
  return piece(
    117,
    182,
    304,
    337,
    `
    ${tube('M132 502Q124 358 252 304Q324 275 347 256L377 415M347 256L398 222L405 209L372 206', 15, '#b98036')}
    <path d="M392 202L391 214M403 205L402 214" stroke-width="3"/>
    ${tube('M348 257L285 251', 13, '#b98036')}
    <path d="M202 335L208 345M194 342L200 352M346 280L357 278M348 287L359 285" stroke-width="4"/>
    <path d="M284 256l14 4-14 2 14 4-14 2 11 7" stroke-width="4"/>
    <path d="M263 241Q284 234 327 243L344 247L341 255L272 258Q256 256 263 241Z" fill="#743b24" stroke-width="3"/>
    <path d="M268 247L336 249" stroke-width="2" stroke="#da9752" stroke-dasharray="3 4"/>
    <circle cx="132" cy="502" r="9" fill="url(#gold)" stroke-width="3"/>
    <circle cx="377" cy="415" r="22" fill="url(#gold)" stroke-width="3"/>
    <circle cx="377" cy="415" r="13" fill="url(#dark)" stroke="#ffe4aa" stroke-width="2"/>
  `,
    gold + dark,
  );
}

// Limb segments face +X. The rig maps 0..100 to each pair of solved joints.
function thigh(near: boolean): Piece {
  return piece(
    -16,
    -18,
    131,
    36,
    `
    <path d="M0 -13Q27 -18 60 -11L100 -10A10 10 0 1 1 100 10L55 10Q39 15 0 13A13 13 0 0 1 0 -13Z" fill="url(#leg)" stroke-width="3.5"/>
    <path d="M13 -8Q35 -12 78 -6" stroke="${near ? '#ffe89c' : '#d78848'}" stroke-width="3"/>
    <path d="M0 -14Q31 -17 52 -11L40 -3L46 0L30 6L38 10L11 14Q-10 15 -12 7Z" fill="url(#cuff)" stroke-width="3"/>
    <path d="M10 6L26 1M20 -3l11 -3" stroke="#86624c" stroke-width="2"/>
  `,
    legPaint(near) + paint('cuff', near ? 'fffcde f0d3a1 b47a4a' : 'c59a71 845137 5b3321'),
  );
}

function legPaint(near: boolean): string {
  return paint('leg', near ? 'ffbc48 f9a332 e66b20' : 'd57932 a74a21 782f1c', 'x2="0" y2="1"');
}

function shin(near: boolean): Piece {
  return piece(
    -14,
    -14,
    126,
    28,
    `
    <path d="M0 -8Q24 -12 54 -7L100 -6A6 6 0 1 1 100 6L42 7Q23 10 0 8Z" fill="url(#leg)" stroke-width="3.5"/>
    <path d="M13 -5Q32 -7 71 -3" stroke="${near ? '#ffdf81' : '#d58845'}" stroke-width="2.5"/>
    <path d="M75 -6L76 0M81 -6L82 0M87 -6L88 0" stroke="#88411c" stroke-width="1.6"/>
    <circle r="9.5" stroke-width="2.5" fill="url(#leg)"/>
    <path d="M-5 -2Q-4 -6 1 -5" stroke="${near ? '#ffe9a8' : '#eaa05b'}" stroke-width="2.6"/>
  `,
    legPaint(near),
  );
}

// The sole rests on the top face of the tread at y=0. Ankle anchor (-12,-16).
function foot(near: boolean): Piece {
  return piece(
    -26,
    -28,
    65,
    40,
    `
    <path d="M-18 0H18V7H-18Z" fill="#572e21" stroke-width="3"/>
    <path d="M-14 4H13" stroke="#ffce73" stroke-width="2"/>
    <path d="M-21 -16Q-20 -28 -8 -23L-1 -16Q9 -13 28 -11Q37 -9 31 -6L22 -4Q29 -1 22 0H-15Q-23 -2 -21 -16Z" fill="url(#leg)" stroke-width="3.5"/>
    <path d="M-9 -12L7 -1M-3 -12L22 -4" stroke="#833517" stroke-width="2.1"/>
    <path d="M-17 -16Q-17 -22 -10 -20M5 -11L18 -9" stroke="${near ? '#ffe08d' : '#de8546'}" stroke-width="2.4"/>
  `,
    legPaint(near),
  );
}

function crank(): Piece {
  return piece(
    -23,
    -13,
    143,
    26,
    `
    <rect x="0" y="-5.5" width="100" height="11" rx="4" stroke-width="3" fill="url(#gold)"/>
    <ellipse rx="16" ry="7.2" stroke-width="3.5" fill="url(#gold)"/>
    <ellipse rx="7" ry="3.2" stroke="none" fill="${ink}"/>
    <ellipse cx="100" rx="13" ry="6" stroke-width="3.5" fill="url(#gold)"/>
  `,
    gold,
  );
}

function torso(brass: boolean): Piece {
  const x = brass ? 67 : 0;
  const y = brass ? -88 : 0;
  return piece(
    x + 93,
    y + 132,
    255,
    218,
    `<g transform="translate(${x} ${y})">
    <path d="M193 280L101 276L135 295L108 302L195 320Z" fill="url(#dark)" stroke-width="4"/>
    <path d="M116 274L176 278L195 295L131 290Z" fill="url(#feather)" stroke-width="2"/>
    <path d="M313 140Q286 164 297 192C304 210 273 215 239 218Q195 220 158 269L137 264L148 281L119 285L153 296Q174 336 232 339Q297 345 322 308C356 252 312 222 333 180Z" fill="url(#feather)" stroke-width="4"/>
    <path d="M167 302Q203 339 234 324L224 321Q276 328 298 294Q284 303 266 301Q320 278 312 218Q343 302 276 327Q216 351 167 302Z" fill="#a27248" stroke="none" opacity=".33"/>
    <path d="M300 180Q292 197 307 215M309 192Q314 204 314 208M314 224L319 245" stroke="#a48166" stroke-width="1.7"/>
    <path d="M302 242C277 220 222 226 191 254Q144 287 108 277Q127 296 159 298L139 310L192 300L176 313Q249 309 284 274Z" fill="url(#dark)" stroke-width="3"/>
    <path d="M301 245Q283 218 238 227Q208 229 182 260L147 279Q169 280 186 272L176 283L211 276L204 285L241 274L235 286Q263 277 280 258Z" fill="url(#feather)" stroke-width="2"/>
    <path d="M205 264Q216 260 228 248L222 261Q235 259 245 245L242 256L262 244M187 287L154 293M221 285L203 298M195 272L221 244" stroke="#a27d5d" stroke-width="2.5"/>
    <path d="M160 291L173 287M180 287L193 281M192 299L211 291M219 296L229 291M237 289L245 285M255 279L265 268" stroke="#e9d3a4" stroke-width="2.2"/>
    <path d="M214 247Q235 225 262 236M253 244L257 241 264 242M192 264L204 253" stroke="#fffff4" stroke-width="3.7"/>
  </g>`,
    feather + dark,
  );
}

function grip(brass: boolean): Piece {
  if (brass)
    return piece(
      300,
      149,
      106,
      76,
      `
    ${tube('M370 206L397 208', 15, '#b98036')}
    <path d="M392 202L391 214" stroke-width="3"/>
    <path d="M354 156Q385 168 382 202Q386 222 375 214L367 213L360 208Q364 187 338 185L324 204L321 191L307 205Q307 155 354 156Z" fill="url(#feather)" stroke-width="4"/>
    <path d="M363 196L383 199M374 203L373 213M381 203L380 212M328 179L345 168" stroke-width="2.5"/>
    <path d="M319 174Q332 154 354 161" stroke="#fffdf3" stroke-width="4"/>
  `,
      feather,
    );
  return piece(
    252,
    220,
    166,
    132,
    `
    <path d="M276 239Q310 216 325 249L343 265L389 307Q405 305 409 324Q406 344 399 336Q394 343 389 336Q380 341 379 327L322 288Q301 282 288 272L276 294L278 280L261 291Q257 252 276 239Z" fill="url(#feather)" stroke-width="3.5"/>
    <path d="M399 319L400 334M389 318L390 335M325 267Q320 273 314 277M305 260L303 271" stroke="#77513b" stroke-width="2.4"/>
    <path d="M310 246L325 258M333 266L370 298" stroke="#ffffef" stroke-width="3.5"/>
    <path d="M279 278L286 264M280 269L284 260M271 274L275 261M314 258L320 254M342 292l6-6M349 297l6-6" stroke="#ad7648" stroke-width="1.6"/>
    <path d="M386 313Q389 309 394 311M404 318l1 6" stroke="#ffffee" stroke-width="2.2"/>
  `,
    feather,
  );
}

const ribbon = paint('ribbon', 'ee6a36 b02618 7e1917');
function streamer(brass: boolean): Piece {
  // The ties pivot in board coordinates at (361,125) and (269,146).
  if (brass)
    return piece(
      181,
      83,
      231,
      69,
      `
    <path d="M367 120Q332 97 296 110T229 100L250 120L224 119Q260 149 301 128T365 137Z" fill="#881e1a" stroke-width="3"/>
    <path d="M362 120C306 140 285 82 231 100Q213 106 189 90L204 109L191 114C251 138 241 87 303 132Q329 145 363 135Z" fill="url(#ribbon)" stroke-width="3.5"/>
    <path d="M254 102Q269 102 287 112M305 124Q325 135 351 129" stroke="#ff9360" stroke-width="3"/>
    <path d="M357 112Q378 119 404 111L403 133Q377 148 354 134Z" stroke-width="3" fill="url(#ribbon)"/>
    <path d="M367 131L392 129" stroke="#ff8053" stroke-width="2"/>
  `,
      ribbon,
    );
  return piece(
    134,
    112,
    149,
    64,
    `
    <path d="M274 139C231 150 228 112 191 124Q162 135 141 119L158 137L147 141Q178 154 201 139T243 151L270 151Z" fill="url(#ribbon)" stroke-width="3.5"/>
    <path d="M170 139Q195 126 207 131M218 133L238 144" stroke="#ffb25a" stroke-width="2.5"/>
    <path d="M157 138Q174 147 192 139M236 149L259 148" stroke="#6d201a" stroke-width="1.8"/>
  `,
    ribbon,
  );
}

const headband = `<path d="M-46 -14Q-11 -36 35 -24L30 -36Q-5 -47 -52 -27Z" fill="url(#ribbon)" stroke-width="3"/>
  <path d="M-39 -27Q-24 -35 1 -34" stroke="#ffab55" stroke-width="2.3"/>
  <path d="M-37 -20Q-9 -33 27 -27" stroke="#ffd87c" stroke-width="1.5" stroke-dasharray="3 4"/>
  <circle cx="-50" cy="-20" r="9" fill="#ab3021" stroke-width="3"/>
  <path d="M-56 -21Q-52 -28 -47 -25" stroke="#ffaf64" stroke-width="2"/>`;
const helmet = `<path d="M-51 22Q-73 -27 -30 -48Q20 -71 45 -18L11 -20L-28 -6L-35 25Z" fill="#603523" stroke-width="4"/>
  <path d="M-49 2Q-47 -39 -13 -44L11 -28L-14 -29L-25 4Z" fill="#995533" stroke="#d8944d" stroke-width="2"/>
  <path d="M-47 -10Q-38 -37 -16 -39" stroke="#ffdda1" stroke-dasharray="3 4" stroke-width="1.6"/>
  <path d="M-54 -8L31 -25" stroke="#d18535" stroke-width="11"/>
  <circle cx="-37" cy="6" r="12" fill="url(#gold)" stroke-width="2"/>
  <circle cx="-37" cy="6" r="5" fill="#78402a" stroke-width="2"/>
  <circle cx="17" cy="-12" r="27" fill="url(#gold)" stroke-width="3.5"/>
  <circle cx="17" cy="-12" r="19" fill="url(#glass)" stroke-width="2"/>
  <path d="M5 -17L17 -25M15 -18L25 -23" stroke="#ffefc5" stroke-width="3"/>`;
const eye = `<ellipse cx="14" cy="-9" rx="14" ry="18" fill="#e7c28d" stroke-width="2.7"/>
  <path d="M2 -8Q13 1 26 -8" stroke-width="3.2"/>
  <path d="M-37 -3l7 6m-5 -12 9 7m-4 -10 6 5M-8 3l5-4M-5 7l5-4" stroke="#bb8b56" stroke-width="1.6"/>
  <path d="M47 60q12 5 25 6M33 52l2-4m5 8 3-6m4 10 3-7M97 18l9 4" stroke="#c65b20" stroke-width="1.6"/>`;
const rockHead = 'translate(321 161) rotate(-5)';

function head(brass: boolean): Piece {
  const x = brass ? 360 : 321;
  const y = brass ? 85 : 161;
  return piece(
    x - 78,
    y - 65,
    243,
    148,
    `<g transform="${brass ? 'translate(360 85) rotate(-4)' : rockHead}">
    <path d="M-21 39Q-51 27 -47 -8L-61 -14L-46 -17L-64 -36L-32 -32L-46 -50Q-17 -47 -6 -42Q32 -46 43 -15L42 13Q25 37 2 44" fill="url(#feather)" stroke-width="3.7"/>
    <path d="M-14 21Q-9 10 5 4Q31 -1 49 14L148 40Q126 37 104 59Q68 98 35 65L7 36Q-11 35 -14 21Z" fill="url(#pouch)" stroke-width="3.5"/>
    <path d="M14 23Q81 57 108 51Q69 88 34 52Z" fill="#ffba48" stroke="none"/>
    <path d="M-7 21Q4 11 17 12Q27 9 35 -1Q49 -3 75 6Q142 25 153 41Q156 48 151 51Q148 43 139 42Q47 33 7 21L1 28Z" fill="#ffc659" stroke-width="3"/>
    <path d="M38 6Q74 13 112 26M25 39Q45 63 68 64" stroke="#ffec9b" stroke-width="3"/>
    <path d="M-16 14Q-5 12 -6 20M-38 12L-29 27M-29 14L-21 22" stroke-width="1.7"/>
    ${brass ? helmet : eye + headband}
    <path d="M53 47Q62 55 91 52M27 31L33 35M61 12L83 17" stroke="#ffe385" stroke-width="2"/>
    <ellipse cx="39" cy="7" rx="4" ry="1.6" fill="#935823" stroke="none"/>
  </g>`,
    feather +
      paint('pouch', 'ffdb76 fa9a31 e35b21 96361d') +
      (brass ? gold + paint('glass', 'b5f8ff 1e8a9b 113942 12202b') : ribbon),
  );
}

export function riderArt(era: 'rock' | 'brass') {
  const brass = era === 'brass';
  return {
    rear: brass ? highWheel(58, 18) : stoneWheel(false),
    front: brass ? highWheel(145, 36) : stoneWheel(true),
    frame: brass ? brassFrame() : timberFrame(),
    body: torso(brass),
    arm: grip(brass),
    head: head(brass),
    streamer: streamer(brass),
    // The shaded eyelid and crease live on the face. These eye layers retract
    // towards the crease rather than fading between two expression drawings.
    expression: brass
      ? null
      : {
          tail: piece(
            175,
            127,
            104,
            53,
            `
        <path d="M273 143C241 129 234 171 188 143L200 157L180 159Q209 181 236 160T271 153Z" fill="#9c3020" stroke-width="3"/>
        <path d="M200 157Q217 166 243 150" stroke="#eb723f" stroke-width="2.5"/>`,
          ),
          aperture: piece(
            -17,
            -21,
            34,
            42,
            `
        <ellipse rx="13.8" ry="17.8" fill="#fffce8" stroke-width="2.4"/>
        <path d="M-11 -8Q-3 -21 10 -10" stroke="#dec398" stroke-width="2.5"/>`,
          ),
          pupil: piece(
            -9,
            -13,
            18,
            26,
            `
        <ellipse rx="7.3" ry="10.5" fill="#77371d" stroke-width="1.2"/>
        <ellipse cx="1" rx="6" ry="9.5" fill="${ink}" stroke="none"/>
        <circle cx="2" cy="-4" r="3.1" fill="white" stroke="none"/>
        <circle cx="-2" cy="4" r="1.2" fill="#ffda84" stroke="none"/>`,
          ),
        },
    nearThigh: thigh(true),
    farThigh: thigh(false),
    nearShin: shin(true),
    farShin: shin(false),
    nearFoot: foot(true),
    farFoot: foot(false),
    crank: crank(),
  };
}
