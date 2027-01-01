import type { Mesh } from '@ure/geometry';
import { SkinnedMeshBuilder } from './stylized-mesh-builder';
import { UNIT_SWATCH, type UnitPaletteSpec } from './unit-palette-atlas';
import { H_BONE, HUMANOID_PIVOTS, type VatMinionArchetype } from './unit-skeleton';

export function getFactionUnitPaletteSpec(
  team: 'blue' | 'red',
  superUnit = false,
): UnitPaletteSpec {
  if (team === 'blue') {
    return {
      skin: { hex: 0xe6bc96, roughness: 0.72, metallic: 0, pattern: 'skin' },
      primaryArmor: {
        hex: superUnit ? 0x1d4ed8 : 0x2b6fd8,
        roughness: 0.4,
        metallic: 0.36,
        pattern: 'plate',
      },
      trimMetal: {
        hex: superUnit ? 0xeab308 : 0xd0d9e6,
        roughness: 0.28,
        metallic: 0.82,
        pattern: 'plate',
      },
      darkLeather: { hex: 0x243040, roughness: 0.82, metallic: 0.06, pattern: 'plain' },
      weaponSteel: { hex: 0xdbe6f2, roughness: 0.2, metallic: 0.9, pattern: 'plate' },
      wood: { hex: 0x7c5838, roughness: 0.88, metallic: 0, pattern: 'wood' },
      cloth: {
        hex: superUnit ? 0x1e3a8a : 0x265c9a,
        roughness: 0.86,
        metallic: 0,
        pattern: 'cloth',
      },
      emissive: {
        hex: superUnit ? 0xfde047 : 0x7be8ff,
        roughness: 0.2,
        metallic: 0.1,
        emissiveHex: superUnit ? 0xfacc15 : 0x38bdf8,
        emissiveGain: superUnit ? 1.55 : 1.4,
        pattern: 'glow',
      },
      hornBone: { hex: 0xe2dac8, roughness: 0.7, metallic: 0.04, pattern: 'plain' },
      accent: { hex: 0x60a5fa, roughness: 0.36, metallic: 0.5, pattern: 'plate' },
    };
  }
  return {
    skin: { hex: 0xc2b2ac, roughness: 0.74, metallic: 0, pattern: 'skin' },
    primaryArmor: {
      hex: superUnit ? 0x991b1b : 0xb42327,
      roughness: 0.42,
      metallic: 0.34,
      pattern: 'plate',
    },
    trimMetal: {
      hex: superUnit ? 0x6e4e3a : 0x3c363e,
      roughness: 0.34,
      metallic: 0.78,
      pattern: 'plate',
    },
    darkLeather: { hex: 0x231d21, roughness: 0.82, metallic: 0.08, pattern: 'plain' },
    weaponSteel: { hex: 0x949ba8, roughness: 0.26, metallic: 0.86, pattern: 'plate' },
    wood: { hex: 0x453028, roughness: 0.9, metallic: 0, pattern: 'wood' },
    cloth: { hex: 0x6b1822, roughness: 0.88, metallic: 0, pattern: 'cloth' },
    emissive: {
      hex: superUnit ? 0xfdba74 : 0xff6b4a,
      roughness: 0.2,
      metallic: 0.1,
      emissiveHex: superUnit ? 0xf97316 : 0xf43f5e,
      emissiveGain: superUnit ? 1.6 : 1.45,
      pattern: 'glow',
    },
    hornBone: { hex: 0xbcb0a4, roughness: 0.72, metallic: 0.04, pattern: 'plain' },
    accent: { hex: 0xd97706, roughness: 0.36, metallic: 0.5, pattern: 'plate' },
  };
}

export function buildMinionVatMesh(archetype: VatMinionArchetype): Mesh {
  const b = new SkinnedMeshBuilder();
  const sp = HUMANOID_PIVOTS.spine;
  const hd = HUMANOID_PIVOTS.head;
  const aL = HUMANOID_PIVOTS.armL;
  const aR = HUMANOID_PIVOTS.armR;
  const wp = HUMANOID_PIVOTS.weaponR;
  const oh = HUMANOID_PIVOTS.offhandL;
  const isSuper = archetype === 'minion_super';
  const isRanged = archetype === 'minion_ranged';

  // Pelvis + torso
  b.addTaperedPrism({
    botW: isSuper ? 0.5 : 0.42,
    botD: isSuper ? 0.32 : 0.26,
    topW: isSuper ? 0.48 : 0.4,
    topD: isSuper ? 0.3 : 0.24,
    h: 0.16,
    y: HUMANOID_PIVOTS.pelvis.y + 0.04,
    swatch: UNIT_SWATCH.darkLeather,
    bone: H_BONE.pelvis,
  });
  b.addTaperedPrism({
    botW: isSuper ? 0.46 : 0.36,
    botD: isSuper ? 0.3 : 0.24,
    topW: isSuper ? 0.64 : 0.48,
    topD: isSuper ? 0.38 : 0.28,
    h: 0.42,
    y: sp.y + 0.2,
    swatch: isRanged ? UNIT_SWATCH.cloth : UNIT_SWATCH.primaryArmor,
    bone: H_BONE.pelvis,
    topBone: H_BONE.spine,
    topBoneWeight: 0.9,
  });

  // Legs or flared mage robe
  if (isRanged) {
    b.addFacetedCylinder({
      rBot: 0.4,
      rTop: 0.23,
      h: 0.54,
      sides: 7,
      y: 0.29,
      swatch: UNIT_SWATCH.cloth,
      bone: H_BONE.pelvis,
      capBot: false,
    });
  } else {
    for (const side of [-1, 1] as const) {
      const lx = side < 0 ? HUMANOID_PIVOTS.legL.x : HUMANOID_PIVOTS.legR.x;
      const lb = side < 0 ? H_BONE.legL : H_BONE.legR;
      b.addTaperedPrism({
        botW: 0.16,
        botD: 0.16,
        topW: 0.2,
        topD: 0.2,
        h: 0.38,
        x: lx,
        y: 0.35,
        swatch: UNIT_SWATCH.darkLeather,
        bone: lb,
      });
      b.addTaperedPrism({
        botW: 0.2,
        botD: 0.29,
        topW: 0.17,
        topD: 0.2,
        h: 0.16,
        x: lx,
        y: 0.08,
        z: 0.04,
        swatch: UNIT_SWATCH.primaryArmor,
        bone: lb,
      });
    }
  }

  // Arms + pauldrons
  for (const side of [-1, 1] as const) {
    const sx = side < 0 ? aL.x : aR.x;
    const ab = side < 0 ? H_BONE.armL : H_BONE.armR;
    b.addTaperedPrism({
      botW: isSuper ? 0.32 : 0.22,
      botD: isSuper ? 0.36 : 0.26,
      topW: isSuper ? 0.2 : 0.14,
      topD: isSuper ? 0.28 : 0.2,
      h: isSuper ? 0.2 : 0.13,
      x: sx + side * 0.03,
      y: sp.y + 0.37,
      rz: side * -0.25,
      swatch: isSuper ? UNIT_SWATCH.trimMetal : UNIT_SWATCH.primaryArmor,
      bone: ab,
    });
    b.addTaperedPrism({
      botW: 0.15,
      botD: 0.15,
      topW: 0.18,
      topD: 0.18,
      h: 0.44,
      x: sx,
      y: aL.y - 0.23,
      swatch: isRanged ? UNIT_SWATCH.cloth : UNIT_SWATCH.darkLeather,
      bone: ab,
    });
  }

  // Head + eyes
  b.addFacetedCylinder({
    rBot: 0.17,
    rTop: 0.2,
    h: 0.32,
    sides: 7,
    y: hd.y + 0.17,
    swatch: UNIT_SWATCH.skin,
    bone: H_BONE.head,
  });
  for (const side of [-1, 1] as const) {
    b.addTaperedPrism({
      botW: 0.08,
      botD: 0.05,
      topW: 0.075,
      topD: 0.04,
      h: 0.055,
      x: side * 0.08,
      y: hd.y + 0.19,
      z: 0.18,
      swatch: UNIT_SWATCH.emissive,
      bone: H_BONE.head,
    });
  }

  if (isRanged) {
    // Pointed acolyte hat + rune wand
    b.addFacetedCylinder({
      rBot: 0.42,
      rTop: 0.36,
      h: 0.06,
      sides: 8,
      y: hd.y + 0.35,
      swatch: UNIT_SWATCH.primaryArmor,
      bone: H_BONE.head,
    });
    b.addFacetedCylinder({
      rBot: 0.22,
      rTop: 0.03,
      h: 0.48,
      sides: 8,
      y: hd.y + 0.62,
      z: -0.04,
      rx: -0.2,
      swatch: UNIT_SWATCH.primaryArmor,
      bone: H_BONE.head,
    });
    b.addFacetedCylinder({
      rBot: 0.032,
      rTop: 0.032,
      h: 0.68,
      sides: 6,
      x: wp.x,
      y: wp.y + 0.08,
      z: wp.z + 0.22,
      rx: Math.PI * 0.42,
      swatch: UNIT_SWATCH.wood,
      bone: H_BONE.weaponR,
    });
    b.addFacetedCylinder({
      rBot: 0.09,
      rTop: 0.02,
      h: 0.18,
      sides: 5,
      x: wp.x,
      y: wp.y + 0.2,
      z: wp.z + 0.54,
      rx: Math.PI * 0.42,
      swatch: UNIT_SWATCH.emissive,
      bone: H_BONE.weaponR,
    });
  } else if (isSuper) {
    // Horned dreadplate helm + cape + tower shield + glowing axe
    b.addFacetedCylinder({
      rBot: 0.25,
      rTop: 0.19,
      h: 0.22,
      sides: 7,
      y: hd.y + 0.34,
      swatch: UNIT_SWATCH.trimMetal,
      bone: H_BONE.head,
    });
    for (const side of [-1, 1] as const) {
      b.addFacetedCylinder({
        rBot: 0.07,
        rTop: 0.015,
        h: 0.3,
        sides: 5,
        x: side * 0.26,
        y: hd.y + 0.45,
        rz: side * -0.7,
        swatch: UNIT_SWATCH.hornBone,
        bone: H_BONE.head,
      });
    }
    b.addTaperedPrism({
      botW: 0.62,
      botD: 0.04,
      topW: 0.46,
      topD: 0.045,
      h: 0.72,
      y: HUMANOID_PIVOTS.cape.y - 0.34,
      z: HUMANOID_PIVOTS.cape.z - 0.06,
      rx: 0.14,
      swatch: UNIT_SWATCH.cloth,
      bone: H_BONE.cape,
    });
    b.addTaperedPrism({
      botW: 0.12,
      botD: 0.42,
      topW: 0.12,
      topD: 0.58,
      h: 0.74,
      x: oh.x - 0.12,
      y: oh.y + 0.04,
      z: oh.z + 0.16,
      swatch: UNIT_SWATCH.trimMetal,
      bone: H_BONE.offhandL,
    });
    b.addFacetedCylinder({
      rBot: 0.036,
      rTop: 0.036,
      h: 0.96,
      sides: 6,
      x: wp.x,
      y: wp.y,
      z: wp.z + 0.3,
      rx: Math.PI * 0.5,
      swatch: UNIT_SWATCH.wood,
      bone: H_BONE.weaponR,
    });
    b.addTaperedPrism({
      botW: 0.06,
      botD: 0.24,
      topW: 0.08,
      topD: 0.38,
      h: 0.46,
      x: wp.x,
      y: wp.y + 0.06,
      z: wp.z + 0.72,
      swatch: UNIT_SWATCH.emissive,
      bone: H_BONE.weaponR,
    });
  } else {
    // Crested footman helm + heater shield + broadsword
    b.addFacetedCylinder({
      rBot: 0.23,
      rTop: 0.18,
      h: 0.19,
      sides: 7,
      y: hd.y + 0.32,
      swatch: UNIT_SWATCH.trimMetal,
      bone: H_BONE.head,
    });
    b.addTaperedPrism({
      botW: 0.06,
      botD: 0.3,
      topW: 0.04,
      topD: 0.22,
      h: 0.15,
      y: hd.y + 0.46,
      swatch: UNIT_SWATCH.accent,
      bone: H_BONE.head,
    });
    b.addTaperedPrism({
      botW: 0.1,
      botD: 0.28,
      topW: 0.1,
      topD: 0.44,
      h: 0.56,
      x: oh.x - 0.11,
      y: oh.y,
      z: oh.z + 0.14,
      swatch: UNIT_SWATCH.wood,
      bone: H_BONE.offhandL,
    });
    b.addTaperedPrism({
      botW: 0.12,
      botD: 0.16,
      topW: 0.12,
      topD: 0.2,
      h: 0.18,
      x: oh.x - 0.12,
      y: oh.y + 0.04,
      z: oh.z + 0.14,
      swatch: UNIT_SWATCH.trimMetal,
      bone: H_BONE.offhandL,
    });
    b.addTaperedPrism({
      botW: 0.18,
      botD: 0.06,
      topW: 0.18,
      topD: 0.06,
      h: 0.06,
      x: wp.x,
      y: wp.y,
      z: wp.z + 0.12,
      swatch: UNIT_SWATCH.trimMetal,
      bone: H_BONE.weaponR,
    });
    b.addTaperedPrism({
      botW: 0.045,
      botD: 0.09,
      topW: 0.025,
      topD: 0.05,
      h: 0.62,
      x: wp.x,
      y: wp.y,
      z: wp.z + 0.44,
      rx: Math.PI * 0.5,
      swatch: UNIT_SWATCH.weaponSteel,
      bone: H_BONE.weaponR,
    });
  }

  return b.buildMesh(`sw.minion.${archetype}`, true);
}

/** Sculpted siege cannon cart: iron-rimmed spoked wheels, timber chassis, banded mortar & pennant. */
export function buildSculptedSiegeCartMesh(id: string): Mesh {
  const b = new SkinnedMeshBuilder();
  // Tapered timber chassis bed & iron side rails
  b.addTaperedPrism({
    botW: 0.96,
    botD: 1.24,
    topW: 0.84,
    topD: 1.12,
    h: 0.28,
    y: 0.46,
    swatch: UNIT_SWATCH.wood,
    bone: 0,
  });
  b.addTaperedPrism({
    botW: 1.02,
    botD: 1.3,
    topW: 1.02,
    topD: 1.3,
    h: 0.08,
    y: 0.34,
    swatch: UNIT_SWATCH.darkLeather,
    bone: 0,
  });
  for (const side of [-1, 1] as const) {
    b.addTaperedPrism({
      botW: 0.1,
      botD: 1.08,
      topW: 0.08,
      topD: 0.9,
      h: 0.2,
      x: side * 0.4,
      y: 0.66,
      swatch: UNIT_SWATCH.primaryArmor,
      bone: 0,
    });
  }
  // 4 iron-rimmed wheels with timber hubs
  for (const wx of [-0.56, 0.56] as const) {
    for (const wz of [-0.38, 0.38] as const) {
      b.addRing({
        radius: 0.23,
        tubeRadius: 0.045,
        radialSegs: 6,
        tubularSegs: 12,
        x: wx,
        y: 0.27,
        z: wz,
        rz: Math.PI * 0.5,
        swatch: UNIT_SWATCH.trimMetal,
        bone: 0,
      });
      b.addFacetedCylinder({
        rBot: 0.08,
        rTop: 0.08,
        h: 0.12,
        sides: 6,
        x: wx,
        y: 0.27,
        z: wz,
        rz: Math.PI * 0.5,
        swatch: UNIT_SWATCH.wood,
        bone: 0,
      });
      b.addTaperedPrism({
        botW: 0.04,
        botD: 0.42,
        topW: 0.04,
        topD: 0.42,
        h: 0.04,
        x: wx,
        y: 0.27,
        z: wz,
        swatch: UNIT_SWATCH.wood,
        bone: 0,
      });
      b.addTaperedPrism({
        botW: 0.04,
        botD: 0.04,
        topW: 0.04,
        topD: 0.04,
        h: 0.42,
        x: wx,
        y: 0.27,
        z: wz,
        swatch: UNIT_SWATCH.wood,
        bone: 0,
      });
    }
  }
  // Banded iron mortar barrel tilted upward + glowing breech rune
  b.addFacetedCylinder({
    rBot: 0.28,
    rTop: 0.19,
    h: 1.12,
    sides: 8,
    y: 0.86,
    z: 0.24,
    rx: Math.PI * 0.4,
    swatch: UNIT_SWATCH.weaponSteel,
    bone: 0,
  });
  b.addRing({
    radius: 0.25,
    tubeRadius: 0.036,
    radialSegs: 6,
    tubularSegs: 12,
    y: 0.8,
    z: 0.06,
    rx: Math.PI * 0.4,
    swatch: UNIT_SWATCH.trimMetal,
    bone: 0,
  });
  b.addRing({
    radius: 0.21,
    tubeRadius: 0.034,
    radialSegs: 6,
    tubularSegs: 12,
    y: 0.99,
    z: 0.62,
    rx: Math.PI * 0.4,
    swatch: UNIT_SWATCH.trimMetal,
    bone: 0,
  });
  b.addFacetedCylinder({
    rBot: 0.11,
    rTop: 0.08,
    h: 0.12,
    sides: 6,
    y: 0.72,
    z: -0.26,
    rx: Math.PI * 0.4,
    swatch: UNIT_SWATCH.emissive,
    bone: 0,
  });
  // Rear faction pennant pole
  b.addFacetedCylinder({
    rBot: 0.028,
    rTop: 0.02,
    h: 1.18,
    sides: 5,
    x: -0.36,
    y: 1.16,
    z: -0.5,
    swatch: UNIT_SWATCH.trimMetal,
    bone: 0,
  });
  b.addTaperedPrism({
    botW: 0.04,
    botD: 0.44,
    topW: 0.04,
    topD: 0.56,
    h: 0.28,
    x: -0.36,
    y: 1.54,
    z: -0.74,
    swatch: UNIT_SWATCH.primaryArmor,
    bone: 0,
  });
  return b.buildMesh(id, false);
}

/** Faceted floating void crystal elemental for Enigma Eidolons. */
export function buildSculptedEidolonMesh(id: string): Mesh {
  const b = new SkinnedMeshBuilder();
  b.addFacetedCylinder({
    rBot: 0.04,
    rTop: 0.26,
    h: 0.52,
    sides: 6,
    y: 0.36,
    swatch: UNIT_SWATCH.cloth,
    bone: 0,
  });
  b.addTaperedPrism({
    botW: 0.26,
    botD: 0.22,
    topW: 0.44,
    topD: 0.28,
    h: 0.42,
    y: 0.8,
    swatch: UNIT_SWATCH.primaryArmor,
    bone: 0,
  });
  b.addFacetedCylinder({
    rBot: 0.16,
    rTop: 0.05,
    h: 0.28,
    sides: 6,
    y: 1.16,
    swatch: UNIT_SWATCH.accent,
    bone: 0,
  });
  for (const side of [-1, 1] as const) {
    b.addTaperedPrism({
      botW: 0.08,
      botD: 0.05,
      topW: 0.07,
      topD: 0.04,
      h: 0.06,
      x: side * 0.08,
      y: 1.08,
      z: 0.14,
      swatch: UNIT_SWATCH.emissive,
      bone: 0,
    });
    b.addFacetedCylinder({
      rBot: 0.13,
      rTop: 0.03,
      h: 0.34,
      sides: 5,
      x: side * 0.34,
      y: 0.92,
      rz: side * -0.5,
      swatch: UNIT_SWATCH.emissive,
      bone: 0,
    });
  }
  return b.buildMesh(id, false);
}

/** Sculpted training dummy with chamfered plinth, straw core, and iron target ring. */
export function buildSculptedDummyMesh(id: string): Mesh {
  const b = new SkinnedMeshBuilder();
  b.addFacetedCylinder({
    rBot: 0.48,
    rTop: 0.42,
    h: 0.14,
    sides: 8,
    y: 0.07,
    swatch: UNIT_SWATCH.wood,
    bone: 0,
  });
  b.addFacetedCylinder({
    rBot: 0.1,
    rTop: 0.09,
    h: 1.48,
    sides: 6,
    y: 0.8,
    swatch: UNIT_SWATCH.wood,
    bone: 0,
  });
  b.addTaperedPrism({
    botW: 0.32,
    botD: 0.28,
    topW: 0.46,
    topD: 0.34,
    h: 0.62,
    y: 1.05,
    swatch: UNIT_SWATCH.hornBone,
    bone: 0,
  });
  b.addTaperedPrism({
    botW: 1.16,
    botD: 0.16,
    topW: 1.1,
    topD: 0.14,
    h: 0.16,
    y: 1.18,
    swatch: UNIT_SWATCH.wood,
    bone: 0,
  });
  b.addFacetedCylinder({
    rBot: 0.22,
    rTop: 0.19,
    h: 0.36,
    sides: 7,
    y: 1.62,
    swatch: UNIT_SWATCH.trimMetal,
    bone: 0,
  });
  b.addRing({
    radius: 0.25,
    tubeRadius: 0.035,
    radialSegs: 6,
    tubularSegs: 12,
    y: 1.05,
    z: 0.18,
    rx: Math.PI * 0.5,
    swatch: UNIT_SWATCH.accent,
    bone: 0,
  });
  return b.buildMesh(id, false);
}
