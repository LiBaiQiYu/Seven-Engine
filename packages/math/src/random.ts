/**
 * Deterministic 32-bit PRNG (Mulberry32) for reproducible simulation, procedural
 * generation, and testing (URE-TD-001 §20.3, ADR-0001).
 *
 * State is completely instance-local (zero global mutable singleton).
 */
export class SeededRandom {
  private state: number;

  public constructor(seed: number = 0x6d2b79f5) {
    this.state = seed >>> 0;
  }

  /** Return current internal 32-bit unsigned seed state for snapshot serialization. */
  public getState(): number {
    return this.state;
  }

  /** Restore internal 32-bit unsigned seed state from a serialized snapshot. */
  public setState(state: number): this {
    this.state = state >>> 0;
    return this;
  }

  /** Create an independent copy at the exact current state. */
  public clone(): SeededRandom {
    return new SeededRandom(this.state);
  }

  /** Next unsigned 32-bit integer in `[0, 0xFFFFFFFF]`. */
  public nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Next floating-point number uniformly distributed in `[0, 1)`. */
  public nextFloat(): number {
    return this.nextUint32() / 0x100000000;
  }

  /** Next floating-point number uniformly distributed in `[min, max)`. */
  public nextRange(min: number, max: number): number {
    return min + (max - min) * this.nextFloat();
  }

  /** Next integer uniformly distributed in inclusive `[min, max]`. */
  public nextInt(min: number, max: number): number {
    const low = Math.ceil(min);
    const high = Math.floor(max);
    if (high <= low) {
      return low;
    }
    return low + Math.floor(this.nextFloat() * (high - low + 1));
  }

  /** Next boolean with given `trueProbability` in `[0, 1]`. */
  public nextBool(trueProbability: number = 0.5): boolean {
    return this.nextFloat() < trueProbability;
  }

  /** Next sign: `-1` or `1`. */
  public nextSign(): -1 | 1 {
    return this.nextFloat() < 0.5 ? -1 : 1;
  }
}
