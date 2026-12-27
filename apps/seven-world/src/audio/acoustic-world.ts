import type { Vec3Like } from '@ure/math';
import type { AudioOcclusionQuery, AudioReverbZone } from '@ure/audio';
import { ARENA_V1_BLUEPRINT } from '../data/map-blueprint';
import type { CompiledMap } from '../sim/map-compiler';

export type GroundSurfaceType = 'stone' | 'dirt' | 'grass' | 'wood' | 'water';

export interface AliveStructureOccluder {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly alive: boolean;
}

/**
 * Declares acoustic reverb zones directly from the single-source-of-truth MapBlueprint:
 * - Central stone bridge: tight crisp stone reflections
 * - North & South river shallows: open damp waterside echo
 * - Blue & Red highground fortresses: fortified stone chamber reflections
 * - Fallback outside zones: open canyon valley tail
 */
export function buildSevenWorldReverbZones(): AudioReverbZone[] {
  const bp = ARENA_V1_BLUEPRINT;
  const riverZ = 12;
  const baseX = Math.round((bp.baseStartX + bp.baseEndX) * 0.5);
  return [
    {
      id: 'zone_stone_bridge',
      preset: 'stone-bridge',
      x: 0,
      y: 0,
      z: 0,
      radius: bp.riverHalfLengthX + 1.5,
      blendWidth: 5,
      wetLevel: 0.24,
      priority: 2,
    },
    {
      id: 'zone_river_north',
      preset: 'waterside',
      x: 0,
      y: -1.4,
      z: -riverZ,
      radius: 12,
      blendWidth: 6,
      wetLevel: 0.3,
      priority: 2,
    },
    {
      id: 'zone_river_south',
      preset: 'waterside',
      x: 0,
      y: -1.4,
      z: riverZ,
      radius: 12,
      blendWidth: 6,
      wetLevel: 0.3,
      priority: 2,
    },
    {
      id: 'zone_blue_fortress',
      preset: 'chamber',
      x: -baseX,
      y: 2.4,
      z: 0,
      radius: 28,
      blendWidth: 8,
      wetLevel: 0.25,
      priority: 1,
    },
    {
      id: 'zone_red_fortress',
      preset: 'chamber',
      x: baseX,
      y: 2.4,
      z: 0,
      radius: 28,
      blendWidth: 8,
      wetLevel: 0.25,
      priority: 1,
    },
  ];
}

/**
 * Low-cost O(1) acoustic occlusion approximation tailored for Seven World:
 * - 4-point height ridge check between source and listener (e.g. river vs highground cliffs)
 * - Alive tower/crystal body obstruction check
 * - Subtle tactical brush dampening
 * Combat bus voices enforce a hard clarity floor inside `@ure/audio`.
 */
export function createSevenWorldOcclusionQuery(
  map: CompiledMap,
  getStructures: () => readonly AliveStructureOccluder[],
): AudioOcclusionQuery {
  const sampleTs = [0.22, 0.42, 0.62, 0.82];
  return (src: Vec3Like, listener: Vec3Like) => {
    const dx = listener.x - src.x;
    const dz = listener.z - src.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist < 2.2) return 0;

    let occlusion = 0;

    // 1. Terrain elevation ridge occlusion (riverbed behind cliff, highground lip, bridge parapet).
    for (let i = 0; i < sampleTs.length; i++) {
      const t = sampleTs[i] ?? 0.5;
      const sx = src.x + dx * t;
      const sz = src.z + dz * t;
      const lineY = src.y + (listener.y - src.y) * t;
      const terrainY = map.getHeightAt(sx, sz);
      const ridge = terrainY - lineY;
      if (ridge > 1.35) {
        occlusion = Math.max(occlusion, Math.min(0.65, (ridge - 1.0) * 0.26));
      } else if (map.getZoneAt(sx, sz) === 'void' && horizDist > 6) {
        occlusion = Math.max(occlusion, 0.24);
      }
      if (map.getBrushAt(sx, sz) !== null) {
        occlusion = Math.max(occlusion, 0.14);
      }
    }

    // 2. Alive large structure obstruction along XZ segment (ignore structures containing src/listener).
    const structs = getStructures();
    const segLenSq = dx * dx + dz * dz;
    if (segLenSq > 1e-3) {
      for (let i = 0; i < structs.length; i++) {
        const st = structs[i];
        if (!st || !st.alive) continue;
        const proj = ((st.x - src.x) * dx + (st.z - src.z) * dz) / segLenSq;
        if (proj <= 0.1 || proj >= 0.9) continue;
        const cx = src.x + dx * proj;
        const cz = src.z + dz * proj;
        const distSq = (st.x - cx) * (st.x - cx) + (st.z - cz) * (st.z - cz);
        const effR = st.radius + 0.85;
        if (distSq <= effR * effR) {
          occlusion += 0.26;
        }
      }
    }

    return Math.min(0.85, occlusion);
  };
}

/** Maps Seven World terrain zone, brush volume & wooden shop/gate decks to footstep material. */
export function detectGroundSurface(map: CompiledMap, x: number, z: number): GroundSurfaceType {
  if (map.getBrushAt(x, z) !== null) return 'grass';
  const bp = map.blueprint;
  for (let i = 0; i < bp.shopZones.length; i++) {
    const s = bp.shopZones[i];
    if (s && Math.hypot(x - s.stallX, z - s.stallZ) <= 5.5) return 'wood';
  }
  for (let i = 0; i < bp.fastTravelGates.length; i++) {
    const g = bp.fastTravelGates[i];
    if (g && Math.hypot(x - g.x, z - g.z) <= g.interactRadius + 1.2) return 'wood';
  }
  const zone = map.getZoneAt(x, z);
  if (zone === 'river') return 'water';
  if (zone === 'bridge' || zone === 'highground') return 'stone';
  return 'dirt';
}
