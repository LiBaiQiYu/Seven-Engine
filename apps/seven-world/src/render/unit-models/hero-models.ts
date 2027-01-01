import type { Mesh } from '@ure/geometry';
import { SkinnedMeshBuilder } from './stylized-mesh-builder';
import { UNIT_SWATCH, type UnitPaletteSpec } from './unit-palette-atlas';
import { E_BONE, ENIGMA_PIVOTS, H_BONE, HUMANOID_PIVOTS } from './unit-skeleton';

export type HeroModelKey =
  | 'hero_vanguard'
  | 'hero_bruiser'
  | 'hero_controller'
  | 'hero_marksman'
  | 'hero_assassin'
  | 'hero_enchanter'
  | 'hero_enigma';

export const HERO_MODEL_KEYS: readonly HeroModelKey[] = [
  'hero_vanguard',
  'hero_bruiser',
  'hero_controller',
  'hero_marksman',
  'hero_assassin',
  'hero_enchanter',
  'hero_enigma',
];

export function resolveHeroModelKey(
  heroId: string | undefined,
  role: string | undefined,
): HeroModelKey {
  if (
    heroId === 'hero_vanguard' ||
    heroId === 'hero_bruiser' ||
    heroId === 'hero_controller' ||
    heroId === 'hero_marksman' ||
    heroId === 'hero_assassin' ||
    heroId === 'hero_enchanter' ||
    heroId === 'hero_enigma'
  ) {
    return heroId;
  }
  switch (role) {
    case 'vanguard':
      return 'hero_vanguard';
    case 'bruiser':
      return 'hero_bruiser';
    case 'controller':
      return 'hero_controller';
    case 'marksman':
      return 'hero_marksman';
    case 'assassin':
      return 'hero_assassin';
    case 'enchanter':
      return 'hero_enchanter';
    default:
      return 'hero_vanguard';
  }
}

export function getHeroPaletteSpec(key: HeroModelKey, tintHex: number): UnitPaletteSpec {
  switch (key) {
    case 'hero_vanguard':
      return {
        skin: { hex: 0xe6bc96, roughness: 0.72, metallic: 0, pattern: 'skin' },
        primaryArmor: { hex: tintHex, roughness: 0.36, metallic: 0.42, pattern: 'plate' },
        trimMetal: { hex: 0xd4a95e, roughness: 0.28, metallic: 0.82, pattern: 'plate' },
        darkLeather: { hex: 0x263140, roughness: 0.8, metallic: 0.08, pattern: 'plain' },
        weaponSteel: { hex: 0xd6e0ec, roughness: 0.2, metallic: 0.9, pattern: 'plate' },
        wood: { hex: 0x6f4c32, roughness: 0.86, metallic: 0, pattern: 'wood' },
        cloth: { hex: 0x1e4a8c, roughness: 0.86, metallic: 0, pattern: 'cloth' },
        emissive: {
          hex: 0x7be8ff,
          roughness: 0.2,
          metallic: 0.1,
          emissiveHex: 0x38bdf8,
          emissiveGain: 1.5,
          pattern: 'glow',
        },
        hornBone: { hex: 0xd9d2c2, roughness: 0.68, metallic: 0.04, pattern: 'plain' },
        accent: { hex: 0x60a5fa, roughness: 0.36, metallic: 0.55, pattern: 'plate' },
      };
    case 'hero_bruiser':
      return {
        skin: { hex: 0xd49c74, roughness: 0.74, metallic: 0, pattern: 'skin' },
        primaryArmor: { hex: tintHex, roughness: 0.44, metallic: 0.34, pattern: 'plate' },
        trimMetal: { hex: 0x454046, roughness: 0.34, metallic: 0.76, pattern: 'plate' },
        darkLeather: { hex: 0x2d2424, roughness: 0.82, metallic: 0.06, pattern: 'plain' },
        weaponSteel: { hex: 0xb5bcc7, roughness: 0.24, metallic: 0.86, pattern: 'plate' },
        wood: { hex: 0x5c3a24, roughness: 0.88, metallic: 0, pattern: 'wood' },
        cloth: { hex: 0x7c2d12, roughness: 0.88, metallic: 0, pattern: 'cloth' },
        emissive: {
          hex: 0xfdba74,
          roughness: 0.2,
          metallic: 0.1,
          emissiveHex: 0xf97316,
          emissiveGain: 1.65,
          pattern: 'glow',
        },
        hornBone: { hex: 0xc8bfa8, roughness: 0.7, metallic: 0.04, pattern: 'plain' },
        accent: { hex: 0xea580c, roughness: 0.4, metallic: 0.4, pattern: 'plate' },
      };
    case 'hero_controller':
      return {
        skin: { hex: 0xefd0b8, roughness: 0.7, metallic: 0, pattern: 'skin' },
        primaryArmor: { hex: tintHex, roughness: 0.68, metallic: 0.14, pattern: 'cloth' },
        trimMetal: { hex: 0xcba668, roughness: 0.28, metallic: 0.8, pattern: 'plate' },
        darkLeather: { hex: 0x231d36, roughness: 0.8, metallic: 0.08, pattern: 'plain' },
        weaponSteel: { hex: 0xcbd5e1, roughness: 0.22, metallic: 0.82, pattern: 'plate' },
        wood: { hex: 0x573b32, roughness: 0.86, metallic: 0, pattern: 'wood' },
        cloth: { hex: 0x581c87, roughness: 0.88, metallic: 0, pattern: 'cloth' },
        emissive: {
          hex: 0xe9d5ff,
          roughness: 0.18,
          metallic: 0.1,
          emissiveHex: 0xc084fc,
          emissiveGain: 1.75,
          pattern: 'glow',
        },
        hornBone: { hex: 0xd8c6e8, roughness: 0.65, metallic: 0.04, pattern: 'plain' },
        accent: { hex: 0x818cf8, roughness: 0.34, metallic: 0.48, pattern: 'plate' },
      };
    case 'hero_marksman':
      return {
        skin: { hex: 0xebc49f, roughness: 0.72, metallic: 0, pattern: 'skin' },
        primaryArmor: { hex: tintHex, roughness: 0.56, metallic: 0.2, pattern: 'plate' },
        trimMetal: { hex: 0xc4a269, roughness: 0.32, metallic: 0.72, pattern: 'plate' },
        darkLeather: { hex: 0x3b2f26, roughness: 0.84, metallic: 0.04, pattern: 'plain' },
        weaponSteel: { hex: 0xd1fae5, roughness: 0.22, metallic: 0.82, pattern: 'plate' },
        wood: { hex: 0x7c5332, roughness: 0.82, metallic: 0, pattern: 'wood' },
        cloth: { hex: 0x065f46, roughness: 0.88, metallic: 0, pattern: 'cloth' },
        emissive: {
          hex: 0x6ee7b7,
          roughness: 0.2,
          metallic: 0.1,
          emissiveHex: 0x10b981,
          emissiveGain: 1.4,
          pattern: 'glow',
        },
        hornBone: { hex: 0xd6cfb8, roughness: 0.72, metallic: 0.02, pattern: 'plain' },
        accent: { hex: 0x34d399, roughness: 0.4, metallic: 0.4, pattern: 'plain' },
      };
    case 'hero_assassin':
      return {
        skin: { hex: 0xe6c7bc, roughness: 0.7, metallic: 0, pattern: 'skin' },
        primaryArmor: { hex: 0x2a2335, roughness: 0.42, metallic: 0.45, pattern: 'plate' },
        trimMetal: { hex: tintHex, roughness: 0.26, metallic: 0.76, pattern: 'plate' },
        darkLeather: { hex: 0x181520, roughness: 0.78, metallic: 0.1, pattern: 'plain' },
        weaponSteel: { hex: 0x94a3b8, roughness: 0.18, metallic: 0.92, pattern: 'plate' },
        wood: { hex: 0x3b2b2e, roughness: 0.86, metallic: 0, pattern: 'wood' },
        cloth: { hex: 0x831843, roughness: 0.86, metallic: 0, pattern: 'cloth' },
        emissive: {
          hex: 0xf9a8d4,
          roughness: 0.18,
          metallic: 0.12,
          emissiveHex: 0xf472b6,
          emissiveGain: 1.85,
          pattern: 'glow',
        },
        hornBone: { hex: 0xd4c8d8, roughness: 0.65, metallic: 0.04, pattern: 'plain' },
        accent: { hex: 0xdb2777, roughness: 0.32, metallic: 0.5, pattern: 'plate' },
      };
    case 'hero_enchanter':
      return {
        skin: { hex: 0xf2d4be, roughness: 0.68, metallic: 0, pattern: 'skin' },
        primaryArmor: { hex: 0xe2e8f0, roughness: 0.46, metallic: 0.3, pattern: 'plate' },
        trimMetal: { hex: 0xf0c259, roughness: 0.24, metallic: 0.86, pattern: 'plate' },
        darkLeather: { hex: 0x2b3e50, roughness: 0.78, metallic: 0.08, pattern: 'plain' },
        weaponSteel: { hex: 0xe0f2fe, roughness: 0.18, metallic: 0.82, pattern: 'plate' },
        wood: { hex: 0x8a6d4b, roughness: 0.82, metallic: 0, pattern: 'wood' },
        cloth: { hex: tintHex, roughness: 0.86, metallic: 0, pattern: 'cloth' },
        emissive: {
          hex: 0x99f6e4,
          roughness: 0.18,
          metallic: 0.1,
          emissiveHex: 0x22d3ee,
          emissiveGain: 1.65,
          pattern: 'glow',
        },
        hornBone: { hex: 0xfef3c7, roughness: 0.6, metallic: 0.06, pattern: 'plain' },
        accent: { hex: 0xfde047, roughness: 0.28, metallic: 0.7, pattern: 'plate' },
      };
    case 'hero_enigma':
      return {
        skin: { hex: 0x3b1f6b, roughness: 0.52, metallic: 0.22, pattern: 'plate' },
        primaryArmor: { hex: 0x2d0f54, roughness: 0.46, metallic: 0.32, pattern: 'plate' },
        trimMetal: { hex: 0x7c3aed, roughness: 0.28, metallic: 0.68, pattern: 'plate' },
        darkLeather: { hex: 0x160a2e, roughness: 0.7, metallic: 0.15, pattern: 'plain' },
        weaponSteel: { hex: 0x4c1d95, roughness: 0.25, metallic: 0.75, pattern: 'plate' },
        wood: { hex: 0x1e1b4b, roughness: 0.78, metallic: 0.1, pattern: 'plain' },
        cloth: { hex: 0x3b0764, roughness: 0.72, metallic: 0.14, pattern: 'cloth' },
        emissive: {
          hex: 0x67e8f9,
          roughness: 0.16,
          metallic: 0.1,
          emissiveHex: 0x38bdf8,
          emissiveGain: 1.85,
          pattern: 'glow',
        },
        hornBone: { hex: 0xc084fc, roughness: 0.35, metallic: 0.4, pattern: 'plate' },
        accent: { hex: 0xa855f7, roughness: 0.25, metallic: 0.55, pattern: 'plate' },
      };
  }
}

function addBaseHumanoidBody(b: SkinnedMeshBuilder, heavy: boolean, robed: boolean): void {
  const sp = HUMANOID_PIVOTS.spine;
  const hd = HUMANOID_PIVOTS.head;
  const aL = HUMANOID_PIVOTS.armL;
  const aR = HUMANOID_PIVOTS.armR;
  const lL = HUMANOID_PIVOTS.legL;
  const lR = HUMANOID_PIVOTS.legR;
  const cp = HUMANOID_PIVOTS.cape;

  // Pelvis / belt / tassets
  b.addTaperedPrism({
    botW: heavy ? 0.5 : 0.44,
    botD: heavy ? 0.32 : 0.28,
    topW: heavy ? 0.48 : 0.4,
    topD: heavy ? 0.3 : 0.26,
    h: 0.18,
    y: HUMANOID_PIVOTS.pelvis.y + 0.04,
    swatch: UNIT_SWATCH.darkLeather,
    bone: H_BONE.pelvis,
  });
  // Belt buckle / sash trim
  b.addTaperedPrism({
    botW: 0.18,
    botD: 0.08,
    topW: 0.14,
    topD: 0.06,
    h: 0.11,
    y: HUMANOID_PIVOTS.pelvis.y + 0.05,
    z: heavy ? 0.16 : 0.14,
    swatch: UNIT_SWATCH.trimMetal,
    bone: H_BONE.pelvis,
  });

  // Sculpted V-tapered cuirass / torso (subtle pelvis blend at waist)
  b.addTaperedPrism({
    botW: heavy ? 0.44 : 0.36,
    botD: heavy ? 0.28 : 0.24,
    topW: heavy ? 0.62 : 0.5,
    topD: heavy ? 0.36 : 0.3,
    h: 0.44,
    y: sp.y + 0.21,
    swatch: UNIT_SWATCH.primaryArmor,
    bone: H_BONE.pelvis,
    topBone: H_BONE.spine,
    topBoneWeight: 0.92,
  });
  // Raised chest gorget collar
  b.addFacetedCylinder({
    rBot: heavy ? 0.22 : 0.18,
    rTop: heavy ? 0.19 : 0.16,
    h: 0.1,
    sides: 8,
    y: sp.y + 0.44,
    swatch: UNIT_SWATCH.trimMetal,
    bone: H_BONE.spine,
  });
  // Center chest crest emblem
  b.addTaperedPrism({
    botW: 0.12,
    botD: 0.07,
    topW: 0.22,
    topD: 0.08,
    h: 0.2,
    y: sp.y + 0.27,
    z: heavy ? 0.17 : 0.15,
    swatch: UNIT_SWATCH.accent,
    bone: H_BONE.spine,
  });

  // Layered chamfered pauldrons
  for (const side of [-1, 1] as const) {
    const sx = side < 0 ? aL.x : aR.x;
    const bone = side < 0 ? H_BONE.armL : H_BONE.armR;
    b.addTaperedPrism({
      botW: heavy ? 0.3 : 0.22,
      botD: heavy ? 0.36 : 0.28,
      topW: heavy ? 0.22 : 0.16,
      topD: heavy ? 0.28 : 0.22,
      h: heavy ? 0.19 : 0.14,
      x: sx + side * 0.04,
      y: sp.y + 0.38,
      rz: side * -0.26,
      swatch: heavy ? UNIT_SWATCH.trimMetal : UNIT_SWATCH.primaryArmor,
      bone,
    });
    // Upper arm + tapered bracer gauntlet
    b.addTaperedPrism({
      botW: 0.15,
      botD: 0.15,
      topW: heavy ? 0.2 : 0.17,
      topD: heavy ? 0.2 : 0.17,
      h: 0.26,
      x: sx,
      y: aL.y - 0.13,
      swatch: UNIT_SWATCH.darkLeather,
      bone,
    });
    b.addTaperedPrism({
      botW: heavy ? 0.19 : 0.15,
      botD: heavy ? 0.19 : 0.15,
      topW: 0.15,
      topD: 0.15,
      h: 0.24,
      x: sx,
      y: aL.y - 0.35,
      swatch: UNIT_SWATCH.primaryArmor,
      bone,
    });
    // Hand fist
    b.addFacetedCylinder({
      rBot: 0.075,
      rTop: 0.085,
      h: 0.1,
      sides: 6,
      x: sx,
      y: aL.y - 0.48,
      swatch: UNIT_SWATCH.skin,
      bone,
    });
  }

  // Head + faceted jaw + glowing visor eyes
  b.addFacetedCylinder({
    rBot: 0.17,
    rTop: 0.2,
    h: 0.34,
    sides: 8,
    y: hd.y + 0.18,
    swatch: UNIT_SWATCH.skin,
    bone: H_BONE.head,
  });
  for (const side of [-1, 1] as const) {
    b.addTaperedPrism({
      botW: 0.085,
      botD: 0.05,
      topW: 0.075,
      topD: 0.04,
      h: 0.055,
      x: side * 0.08,
      y: hd.y + 0.2,
      z: 0.18,
      swatch: UNIT_SWATCH.emissive,
      bone: H_BONE.head,
    });
  }

  // Legs + knee greaves + armored boots (or flared arcane robe skirt)
  if (robed) {
    b.addFacetedCylinder({
      rBot: 0.42,
      rTop: 0.24,
      h: 0.56,
      sides: 8,
      y: 0.3,
      swatch: UNIT_SWATCH.cloth,
      bone: H_BONE.pelvis,
      capBot: false,
    });
    b.addFacetedCylinder({
      rBot: 0.435,
      rTop: 0.415,
      h: 0.08,
      sides: 8,
      y: 0.08,
      swatch: UNIT_SWATCH.trimMetal,
      bone: H_BONE.pelvis,
      capBot: false,
      capTop: false,
    });
    for (const side of [-1, 1] as const) {
      const lx = side < 0 ? lL.x : lR.x;
      const lb = side < 0 ? H_BONE.legL : H_BONE.legR;
      b.addTaperedPrism({
        botW: 0.18,
        botD: 0.28,
        topW: 0.15,
        topD: 0.2,
        h: 0.12,
        x: lx,
        y: 0.06,
        z: 0.05,
        swatch: UNIT_SWATCH.darkLeather,
        bone: lb,
      });
    }
  } else {
    for (const side of [-1, 1] as const) {
      const lx = side < 0 ? lL.x : lR.x;
      const lb = side < 0 ? H_BONE.legL : H_BONE.legR;
      b.addTaperedPrism({
        botW: 0.16,
        botD: 0.16,
        topW: heavy ? 0.21 : 0.18,
        topD: heavy ? 0.21 : 0.18,
        h: 0.38,
        x: lx,
        y: 0.36,
        swatch: UNIT_SWATCH.darkLeather,
        bone: lb,
      });
      b.addTaperedPrism({
        botW: heavy ? 0.21 : 0.18,
        botD: heavy ? 0.32 : 0.28,
        topW: 0.17,
        topD: 0.21,
        h: 0.18,
        x: lx,
        y: 0.09,
        z: 0.04,
        swatch: UNIT_SWATCH.primaryArmor,
        bone: lb,
      });
    }
  }

  // Flowing multi-segment cape bound cleanly to H_BONE.cape
  b.addTaperedPrism({
    botW: heavy ? 0.56 : 0.46,
    botD: 0.045,
    topW: heavy ? 0.42 : 0.36,
    topD: 0.05,
    h: 0.46,
    y: cp.y - 0.22,
    z: cp.z - 0.04,
    rx: 0.12,
    swatch: UNIT_SWATCH.cloth,
    bone: H_BONE.cape,
  });
  b.addTaperedPrism({
    botW: heavy ? 0.68 : 0.54,
    botD: 0.038,
    topW: heavy ? 0.54 : 0.44,
    topD: 0.042,
    h: 0.42,
    y: cp.y - 0.6,
    z: cp.z - 0.11,
    rx: 0.18,
    swatch: UNIT_SWATCH.cloth,
    bone: H_BONE.cape,
  });
}

export function buildHeroSkinnedMesh(key: HeroModelKey): Mesh {
  const b = new SkinnedMeshBuilder();
  if (key === 'hero_enigma') {
    const rt = ENIGMA_PIVOTS.root;
    const tr = ENIGMA_PIVOTS.torso;
    const hd = ENIGMA_PIVOTS.head;
    const cr = ENIGMA_PIVOTS.crown;
    const aL = ENIGMA_PIVOTS.armL;
    const aR = ENIGMA_PIVOTS.armR;
    // Tapered floating cosmic void tail
    b.addFacetedCylinder({
      rBot: 0.04,
      rTop: 0.32,
      h: 0.78,
      sides: 8,
      y: rt.y - 0.22,
      swatch: UNIT_SWATCH.cloth,
      bone: E_BONE.root,
    });
    // Broad sculpted abyssal torso + glowing chest core
    b.addTaperedPrism({
      botW: 0.4,
      botD: 0.28,
      topW: 0.72,
      topD: 0.42,
      h: 0.54,
      y: tr.y + 0.24,
      swatch: UNIT_SWATCH.primaryArmor,
      bone: E_BONE.torso,
    });
    b.addFacetedCylinder({
      rBot: 0.14,
      rTop: 0.1,
      h: 0.2,
      sides: 6,
      y: tr.y + 0.28,
      z: 0.22,
      rx: Math.PI * 0.5,
      swatch: UNIT_SWATCH.emissive,
      bone: E_BONE.torso,
    });
    // Faceted spiked pauldrons
    for (const side of [-1, 1] as const) {
      b.addFacetedCylinder({
        rBot: 0.22,
        rTop: 0.06,
        h: 0.28,
        sides: 6,
        x: side * 0.44,
        y: tr.y + 0.46,
        rz: side * -0.45,
        swatch: UNIT_SWATCH.trimMetal,
        bone: E_BONE.torso,
      });
    }
    // Void head + twin radiant eyes
    b.addFacetedCylinder({
      rBot: 0.18,
      rTop: 0.22,
      h: 0.36,
      sides: 8,
      y: hd.y + 0.18,
      swatch: UNIT_SWATCH.primaryArmor,
      bone: E_BONE.head,
    });
    for (const side of [-1, 1] as const) {
      b.addTaperedPrism({
        botW: 0.1,
        botD: 0.05,
        topW: 0.08,
        topD: 0.04,
        h: 0.06,
        x: side * 0.09,
        y: hd.y + 0.2,
        z: 0.19,
        swatch: UNIT_SWATCH.emissive,
        bone: E_BONE.head,
      });
    }
    // Orbiting cosmic crown ring bound to E_BONE.crown
    b.addRing({
      radius: 0.42,
      tubeRadius: 0.04,
      radialSegs: 6,
      tubularSegs: 20,
      y: cr.y + 0.46,
      rx: 0.32,
      rz: 0.18,
      swatch: UNIT_SWATCH.emissive,
      bone: E_BONE.crown,
    });
    // Elongated claw arms with void cuffs
    for (const side of [-1, 1] as const) {
      const ax = side < 0 ? aL.x : aR.x;
      const ab = side < 0 ? E_BONE.armL : E_BONE.armR;
      b.addTaperedPrism({
        botW: 0.16,
        botD: 0.16,
        topW: 0.22,
        topD: 0.22,
        h: 0.56,
        x: ax,
        y: aL.y - 0.24,
        swatch: UNIT_SWATCH.accent,
        bone: ab,
      });
      b.addFacetedCylinder({
        rBot: 0.11,
        rTop: 0.03,
        h: 0.26,
        sides: 5,
        x: ax,
        y: aL.y - 0.62,
        rx: Math.PI,
        swatch: UNIT_SWATCH.emissive,
        bone: ab,
      });
    }
    return b.buildMesh(`sw.hero.${key}`, true);
  }

  const hd = HUMANOID_PIVOTS.head;
  const wp = HUMANOID_PIVOTS.weaponR;
  const oh = HUMANOID_PIVOTS.offhandL;
  const heavy = key === 'hero_vanguard' || key === 'hero_bruiser';
  const robed = key === 'hero_controller' || key === 'hero_enchanter';
  addBaseHumanoidBody(b, heavy, robed);

  switch (key) {
    case 'hero_vanguard':
      // Greathelm dome + crest + curved horns
      b.addFacetedCylinder({
        rBot: 0.25,
        rTop: 0.2,
        h: 0.2,
        sides: 8,
        y: hd.y + 0.34,
        swatch: UNIT_SWATCH.trimMetal,
        bone: H_BONE.head,
      });
      b.addTaperedPrism({
        botW: 0.08,
        botD: 0.38,
        topW: 0.04,
        topD: 0.3,
        h: 0.18,
        y: hd.y + 0.49,
        swatch: UNIT_SWATCH.accent,
        bone: H_BONE.head,
      });
      for (const side of [-1, 1] as const) {
        b.addFacetedCylinder({
          rBot: 0.065,
          rTop: 0.015,
          h: 0.28,
          sides: 6,
          x: side * 0.26,
          y: hd.y + 0.46,
          rz: side * -0.58,
          swatch: UNIT_SWATCH.hornBone,
          bone: H_BONE.head,
        });
      }
      // Kite tower shield on offhandL
      b.addTaperedPrism({
        botW: 0.1,
        botD: 0.34,
        topW: 0.12,
        topD: 0.56,
        h: 0.72,
        x: oh.x - 0.12,
        y: oh.y + 0.04,
        z: oh.z + 0.14,
        swatch: UNIT_SWATCH.primaryArmor,
        bone: H_BONE.offhandL,
      });
      b.addTaperedPrism({
        botW: 0.13,
        botD: 0.18,
        topW: 0.13,
        topD: 0.26,
        h: 0.3,
        x: oh.x - 0.13,
        y: oh.y + 0.1,
        z: oh.z + 0.14,
        swatch: UNIT_SWATCH.trimMetal,
        bone: H_BONE.offhandL,
      });
      // Heavy runesmith warhammer on weaponR
      b.addFacetedCylinder({
        rBot: 0.036,
        rTop: 0.036,
        h: 0.88,
        sides: 6,
        x: wp.x,
        y: wp.y,
        z: wp.z + 0.26,
        rx: Math.PI * 0.5,
        swatch: UNIT_SWATCH.wood,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.34,
        botD: 0.24,
        topW: 0.28,
        topD: 0.22,
        h: 0.26,
        x: wp.x,
        y: wp.y,
        z: wp.z + 0.68,
        swatch: UNIT_SWATCH.weaponSteel,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.36,
        botD: 0.06,
        topW: 0.3,
        topD: 0.06,
        h: 0.14,
        x: wp.x,
        y: wp.y,
        z: wp.z + 0.79,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.weaponR,
      });
      break;
    case 'hero_bruiser':
      // Spiked warhelm + wide savage horns
      b.addFacetedCylinder({
        rBot: 0.24,
        rTop: 0.18,
        h: 0.22,
        sides: 6,
        y: hd.y + 0.34,
        swatch: UNIT_SWATCH.trimMetal,
        bone: H_BONE.head,
      });
      for (const side of [-1, 1] as const) {
        b.addFacetedCylinder({
          rBot: 0.075,
          rTop: 0.018,
          h: 0.34,
          sides: 6,
          x: side * 0.28,
          y: hd.y + 0.44,
          rz: side * -0.95,
          swatch: UNIT_SWATCH.hornBone,
          bone: H_BONE.head,
        });
      }
      // Double-bevelled ember greataxe
      b.addFacetedCylinder({
        rBot: 0.038,
        rTop: 0.038,
        h: 1.06,
        sides: 6,
        x: wp.x,
        y: wp.y,
        z: wp.z + 0.34,
        rx: Math.PI * 0.5,
        swatch: UNIT_SWATCH.wood,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.06,
        botD: 0.22,
        topW: 0.08,
        topD: 0.36,
        h: 0.54,
        x: wp.x,
        y: wp.y + 0.06,
        z: wp.z + 0.74,
        swatch: UNIT_SWATCH.weaponSteel,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.09,
        botD: 0.08,
        topW: 0.09,
        topD: 0.12,
        h: 0.44,
        x: wp.x,
        y: wp.y + 0.06,
        z: wp.z + 0.9,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.weaponR,
      });
      break;
    case 'hero_controller':
      // Wide-brimmed tilted arcane hat + glowing band
      b.addFacetedCylinder({
        rBot: 0.44,
        rTop: 0.38,
        h: 0.07,
        sides: 10,
        y: hd.y + 0.36,
        swatch: UNIT_SWATCH.cloth,
        bone: H_BONE.head,
      });
      b.addFacetedCylinder({
        rBot: 0.24,
        rTop: 0.23,
        h: 0.06,
        sides: 10,
        y: hd.y + 0.42,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.head,
      });
      b.addFacetedCylinder({
        rBot: 0.23,
        rTop: 0.03,
        h: 0.54,
        sides: 10,
        y: hd.y + 0.68,
        z: -0.05,
        rx: -0.22,
        swatch: UNIT_SWATCH.primaryArmor,
        bone: H_BONE.head,
      });
      // Floating crystal focus staff
      b.addFacetedCylinder({
        rBot: 0.032,
        rTop: 0.04,
        h: 1.38,
        sides: 6,
        x: wp.x,
        y: wp.y + 0.32,
        z: wp.z + 0.12,
        swatch: UNIT_SWATCH.wood,
        bone: H_BONE.weaponR,
      });
      b.addRing({
        radius: 0.14,
        tubeRadius: 0.025,
        radialSegs: 6,
        tubularSegs: 12,
        x: wp.x,
        y: wp.y + 1.08,
        z: wp.z + 0.12,
        rx: Math.PI * 0.5,
        swatch: UNIT_SWATCH.trimMetal,
        bone: H_BONE.weaponR,
      });
      b.addFacetedCylinder({
        rBot: 0.09,
        rTop: 0.015,
        h: 0.24,
        sides: 6,
        x: wp.x,
        y: wp.y + 1.12,
        z: wp.z + 0.12,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.weaponR,
      });
      break;
    case 'hero_marksman':
      // Sleek ranger hood + back arrow quiver
      b.addTaperedPrism({
        botW: 0.46,
        botD: 0.44,
        topW: 0.32,
        topD: 0.36,
        h: 0.22,
        y: hd.y + 0.34,
        z: -0.03,
        swatch: UNIT_SWATCH.cloth,
        bone: H_BONE.head,
      });
      b.addFacetedCylinder({
        rBot: 0.09,
        rTop: 0.11,
        h: 0.5,
        sides: 6,
        x: 0.14,
        y: HUMANOID_PIVOTS.spine.y + 0.26,
        z: -0.22,
        rz: -0.34,
        swatch: UNIT_SWATCH.wood,
        bone: H_BONE.spine,
      });
      // Recurved composite longbow
      b.addTaperedPrism({
        botW: 0.06,
        botD: 0.08,
        topW: 0.06,
        topD: 0.08,
        h: 0.46,
        x: wp.x,
        y: wp.y + 0.08,
        z: wp.z + 0.22,
        swatch: UNIT_SWATCH.wood,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.05,
        botD: 0.07,
        topW: 0.04,
        topD: 0.05,
        h: 0.34,
        x: wp.x,
        y: wp.y + 0.44,
        z: wp.z + 0.16,
        rx: -0.45,
        swatch: UNIT_SWATCH.hornBone,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.04,
        botD: 0.05,
        topW: 0.05,
        topD: 0.07,
        h: 0.34,
        x: wp.x,
        y: wp.y - 0.28,
        z: wp.z + 0.16,
        rx: 0.45,
        swatch: UNIT_SWATCH.hornBone,
        bone: H_BONE.weaponR,
      });
      break;
    case 'hero_assassin':
      // Shadowed cowl + pointed scarf collar
      b.addTaperedPrism({
        botW: 0.46,
        botD: 0.44,
        topW: 0.28,
        topD: 0.32,
        h: 0.24,
        y: hd.y + 0.34,
        z: -0.04,
        swatch: UNIT_SWATCH.primaryArmor,
        bone: H_BONE.head,
      });
      // Dual curved glowing shadow daggers
      b.addTaperedPrism({
        botW: 0.045,
        botD: 0.08,
        topW: 0.025,
        topD: 0.12,
        h: 0.52,
        x: wp.x,
        y: wp.y,
        z: wp.z + 0.26,
        rx: Math.PI * 0.48,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.weaponR,
      });
      b.addTaperedPrism({
        botW: 0.045,
        botD: 0.08,
        topW: 0.025,
        topD: 0.12,
        h: 0.52,
        x: oh.x,
        y: oh.y - 0.08,
        z: oh.z + 0.26,
        rx: Math.PI * 0.48,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.offhandL,
      });
      break;
    case 'hero_enchanter':
      // Floating gilded sun-halo + radiant crystal scepter
      b.addRing({
        radius: 0.28,
        tubeRadius: 0.036,
        radialSegs: 6,
        tubularSegs: 18,
        y: hd.y + 0.52,
        swatch: UNIT_SWATCH.trimMetal,
        bone: H_BONE.head,
      });
      b.addFacetedCylinder({
        rBot: 0.032,
        rTop: 0.036,
        h: 1.32,
        sides: 6,
        x: wp.x,
        y: wp.y + 0.3,
        z: wp.z + 0.12,
        swatch: UNIT_SWATCH.trimMetal,
        bone: H_BONE.weaponR,
      });
      b.addFacetedCylinder({
        rBot: 0.11,
        rTop: 0.015,
        h: 0.26,
        sides: 6,
        x: wp.x,
        y: wp.y + 1.06,
        z: wp.z + 0.12,
        swatch: UNIT_SWATCH.emissive,
        bone: H_BONE.weaponR,
      });
      break;
  }

  return b.buildMesh(`sw.hero.${key}`, true);
}
