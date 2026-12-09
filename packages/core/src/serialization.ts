/**
 * Simulation state serialization contracts (URE-TD-001 §20.3).
 * Enables deterministic snapshots, replay, and future multiplayer state synchronization.
 */

export interface Serializable<TState> {
  serialize(): TState;
  deserialize(state: TState): void;
}

export interface SimulationSnapshot<TState> {
  readonly tick: number;
  readonly simulationTime: number;
  readonly state: TState;
}

export function createSimulationSnapshot<TState>(
  tick: number,
  simulationTime: number,
  state: TState,
): SimulationSnapshot<TState> {
  return { tick, simulationTime, state };
}
