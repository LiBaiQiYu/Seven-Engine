import { type EcsWorld, type EntityId, defineComponent } from '@ure/ecs';
import type { IPhysicsWorld } from '@ure/physics';
import type { Material } from '@ure/renderer-core';

export const BeaconSensorComp = defineComponent<{
  readonly triggerBodyId: string;
  insideCount: number;
  totalEnters: number;
  flashTimer: number;
}>('PlaygroundBeaconSensor');

export const TrackedUnitComp = defineComponent<{
  readonly bodyId: string;
  inBeacon: boolean;
}>('PlaygroundTrackedUnit');

export interface EcsShowcaseStats {
  readonly entityCount: number;
  readonly insideBeacon: number;
  readonly totalTriggerEnters: number;
}

/**
 * Decoupled Playground `@ure/ecs` showcase wiring `PhysicsWorld.getTriggerEvents()`
 * into an ECS `fixedUpdate` system without coupling `@ure/ecs` to Physics/Renderer.
 */
export class EcsShowcaseAdapter {
  private readonly beaconEntity: EntityId;

  public constructor(
    private readonly ecs: EcsWorld,
    physics: IPhysicsWorld,
    beaconBodyId: string,
    beaconMaterial: Material,
    onBeaconEnter: () => void,
  ) {
    this.beaconEntity = ecs.createEntity();
    ecs.setComponent(this.beaconEntity, BeaconSensorComp, {
      triggerBodyId: beaconBodyId,
      insideCount: 0,
      totalEnters: 0,
      flashTimer: 0,
    });

    ecs.addSystem({
      name: 'playground-beacon-trigger',
      phase: 'fixedUpdate',
      priority: 10,
      execute: (world, dt) => {
        const triggerEvents = physics.getTriggerEvents();
        world.forEach1(BeaconSensorComp, (_e, sensor) => {
          for (let i = 0; i < triggerEvents.length; i++) {
            const ev = triggerEvents[i];
            if (!ev) continue;
            const involvesBeacon =
              ev.bodyA.id === sensor.triggerBodyId || ev.bodyB.id === sensor.triggerBodyId;
            if (!involvesBeacon) continue;
            if (ev.phase === 'enter') {
              sensor.insideCount++;
              sensor.totalEnters++;
              sensor.flashTimer = 0.45;
              onBeaconEnter();
            } else if (ev.phase === 'exit') {
              sensor.insideCount = Math.max(0, sensor.insideCount - 1);
            }
          }

          if (sensor.flashTimer > 0) {
            sensor.flashTimer = Math.max(0, sensor.flashTimer - dt);
          }
          const glow = sensor.insideCount > 0 ? 0.65 : 0.12 + sensor.flashTimer * 1.4;
          beaconMaterial.emissiveColor.set(0.08 * glow, 0.85 * glow, 1.0 * glow, 1);
        });
      },
    });
  }

  public registerBodyEntity(bodyId: string): EntityId {
    const e = this.ecs.createEntity();
    this.ecs.setComponent(e, TrackedUnitComp, { bodyId, inBeacon: false });
    return e;
  }

  public unregisterBodyEntity(entity: EntityId): void {
    this.ecs.destroyEntity(entity);
  }

  public getStats(): EcsShowcaseStats {
    const sensor = this.ecs.getComponent(this.beaconEntity, BeaconSensorComp);
    return {
      entityCount: this.ecs.entityCount,
      insideBeacon: sensor?.insideCount ?? 0,
      totalTriggerEnters: sensor?.totalEnters ?? 0,
    };
  }
}
