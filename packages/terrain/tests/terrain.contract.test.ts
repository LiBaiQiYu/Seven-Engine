import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { TERRAIN_TOKEN, Terrain, TerrainModule, generateProceduralHeightmap } from '@ure/terrain';

describe('Contract: @ure/terrain TerrainModule isolation & Engine lifecycle', () => {
  it('registers TERRAIN_TOKEN cleanly and keeps concurrent Engine instances isolated', async () => {
    const makeEngine = async (seed: number) => {
      const hm = generateProceduralHeightmap({
        cellsX: 16,
        cellsZ: 16,
        worldWidth: 16,
        worldDepth: 16,
        seed,
      });
      const terrain = new Terrain({ id: `t-${seed}`, heightmap: hm, chunkCells: 8 });
      const engine = new Engine({
        config: { logLevel: LogLevel.Silent },
        clock: new ManualClock(0),
      });
      engine.registerModule(new TerrainModule(terrain));
      await engine.initialize();
      return engine;
    };

    const e1 = await makeEngine(11);
    const e2 = await makeEngine(77);

    const t1 = e1.resolve(TERRAIN_TOKEN);
    const t2 = e2.resolve(TERRAIN_TOKEN);
    expect(t1.id).toBe('t-11');
    expect(t2.id).toBe('t-77');
    expect(t1.getHeightAt(2.3, -1.7)).not.toBeCloseTo(t2.getHeightAt(2.3, -1.7), 3);

    t1.update({ x: 0, y: 5, z: 0 });
    expect(t1.getStats().loadedChunks).toBe(4);

    e1.dispose();
    e2.dispose();
    expect(t1.getStats().loadedChunks).toBe(0);
  });
});
