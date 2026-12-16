import type { SpriteSheet } from './sprites';

const span = 1152;
const top = 400;
const height = 470;

// The pier centre lies on the repeat seam. The second arc leaves the
// underside in shadow while the open middle shows the moving river.
function masonry() {
  let courses = '';
  for (let row = 0; row < 11; row++) {
    const y = 185 + row * 23;
    courses += `M0 ${y}h1152`;
    for (let x = 24 + (row % 2) * 48; x < span; x += 96)
      courses += `M${x} ${y}l${row % 2 ? 3 : -4} 23h10`;
  }
  let joints = '';
  for (let i = 1; i < 37; i++) {
    const a = (i * Math.PI) / 37;
    const x = Math.cos(a);
    const y = Math.sin(a);
    joints += `M${576 + 552 * x} ${421 - 232 * y}L${576 + 517 * x} ${421 - 199 * y}`;
  }
  return `
    <path fill="#234741" opacity=".7" d="M0 428H94L147 442L79 446L121 452H0ZM1152 428H1058L1005 442L1073 446L1031 452H1152Z"/>
    <path stroke="#efdb99" stroke-width="2" d="M0 443H110M1042 443H1152M54 457H99M1053 457H1098"/>
    <path fill="#354b40" d="M0 175H1152V439H1072V424A496 185 0 0 0 80 424V439H0Z"/>
    <path fill="url(#stone)" d="M0 175H1152V439H1128V421A552 232 0 0 0 24 421V439H0Z"/>
    <path d="${courses}" stroke="#3e5246" stroke-width="2" opacity=".86" clip-path="url(#wall)" fill="none"/>
    <path fill="#b9a880" stroke="#504936" stroke-width="2" d="M24 421A552 232 0 0 1 1128 421H1093A517 199 0 0 0 59 421Z"/>
    <path fill="none" stroke="#edd7a5" stroke-width="3" d="M27 421A549 229 0 0 1 1125 421"/>
    <path stroke="#675e43" stroke-width="1.6" d="${joints}"/>
    <path fill="none" stroke="#233e36" stroke-width="5" d="M59 421A517 199 0 0 1 1093 421"/>
  `;
}

function parapet() {
  let posts = '';
  for (let i = 0; i < 8; i++) {
    const lamp = i % 4 === 0;
    posts += `<g transform="translate(${144 * i + 72} 0)">
      <path fill="#816748" stroke="#382d21" stroke-width="2" d="M-10 150V144H-6V97H-10V93L0 84L10 93V97H6V144H10V150Z"/>
      <path stroke="#ebca8a" stroke-width="3" d="M-4 99V142M-8 94H5"/>
      ${
        lamp
          ? `<circle cy="70" r="46" fill="url(#glow)"/>
      <path fill="#ad4820" stroke="#74291e" d="M0 48V57M-7 57H7V87H-7Z"/>
      <ellipse cy="72" rx="14" ry="13" fill="url(#lamp)" stroke="#a3361f"/>
      <g fill="none" stroke="#b84a23" opacity=".65">
        <ellipse cy="72" rx="8" ry="13"/><ellipse cy="72" rx="4" ry="13"/>
        <path d="M-13 68H13M-14 72H14M-13 76H13"/>
      </g>`
          : ''
      }
    </g>`;
  }
  let cuts = '';
  for (let x = 36; x < span; x += 72) cuts += `M${x} 151l-4 14 2 18h9`;
  return `
    <path fill="#685038" d="M0 106H1152V113H0ZM0 140H1152V151H0Z"/>
    <path stroke="#f3d58e" stroke-width="3" d="M0 108H1152"/>
    ${posts}
    <path fill="#455e50" d="M0 151H1152V181H0Z"/>
    <path fill="#dfc28f" d="M0 150H1152V164H0Z"/>
    <path stroke="#3b3828" stroke-width="2" d="M0 150H1152M0 165H1152"/>
    <path d="${cuts}" stroke="#564c38" fill="none" opacity=".7"/>
    <path stroke="#fff1bd" stroke-width="4" d="M0 161H1152"/>
  `;
}

export function createInkBridge(sheet: SpriteSheet) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${span} ${height}">
    <defs>
      <linearGradient id="stone" x2="0" y2="1">
        <stop stop-color="#dfc28f"/><stop offset=".5" stop-color="#827e60"/><stop offset="1" stop-color="#576655"/>
      </linearGradient>
      <radialGradient id="lamp">
        <stop stop-color="#ffed9d"/><stop offset=".65" stop-color="#ffc55d"/><stop offset="1" stop-color="#e56732"/>
      </radialGradient>
      <radialGradient id="glow">
        <stop stop-color="#ffb53c" stop-opacity=".9"/><stop offset="1" stop-color="#ffc55d" stop-opacity="0"/>
      </radialGradient>
      <clipPath id="wall"><path d="M0 175H1152V439H1128V421A552 232 0 0 0 24 421V439H0Z"/></clipPath>
    </defs>
    ${masonry()}${parapet()}
  </svg>`;
  const bridge = sheet.add({ svg, x: 0, y: 0, width: span, height }, true);
  return (left: number, width: number, distance: number, ink: number) => {
    const x = left - 240;
    bridge.material.baseColor.a = ink;
    bridge.strip(x, top, width + 480, height, span, distance + x);
  };
}
