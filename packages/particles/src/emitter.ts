import { SeededRandom, Vector3, clamp } from '@ure/math';
import { sampleCurlNoise3D } from './curl-noise';
import {
  DEFAULT_COLOR_CURVE,
  DEFAULT_SIZE_CURVE,
  evaluateColorCurve,
  evaluateScalarCurve,
} from './curves';
import { type SpawnSampleOut, sampleEmitterShape } from './spawn-shape';
import {
  type ColorStop,
  type EmitterShape,
  PARTICLE_INSTANCE_FLOATS,
  type ParticleBillboardMode,
  type ParticleBlendMode,
  type ParticleCollisionFn,
  type ParticleEmitterConfig,
  type ParticleExternalForceFn,
  type ParticleShadingMode,
  type ScalarStop,
} from './types';

/**
 * Zero-GC Structure-of-Arrays (SoA) CPU particle emitter with Swap-and-Pop compaction,
 * deterministic seeded RNG, lifetime curves, sprite-sheet animation, collision bounce,
 * and contiguous GPU instance buffer packing (`12 floats / particle`, ADR-0009).
 */
export class ParticleEmitter {
  public readonly id: string;
  public readonly capacity: number;
  public readonly position: Vector3;
  public readonly velocityDirection: Vector3;
  public readonly acceleration: Vector3;
  public readonly instanceBuffer: Float32Array;
  /** Contiguous per-particle 3D world velocity `[vx, vy, vz]` for GPU velocity-stretched billboards. */
  public readonly velocityBuffer: Float32Array;

  public shape: EmitterShape;
  public emissionRate: number;
  public minLifetime: number;
  public maxLifetime: number;
  public minSpeed: number;
  public maxSpeed: number;
  public velocitySpread: number;
  public drag: number;
  public minSize: number;
  public maxSize: number;
  public minScaleX: number;
  public maxScaleX: number;
  public minScaleY: number;
  public maxScaleY: number;
  public minAngularVelocity: number;
  public maxAngularVelocity: number;
  public colorOverLifetime: readonly ColorStop[];
  public sizeOverLifetime: readonly ScalarStop[];
  public scaleXOverLifetime: readonly ScalarStop[] | null;
  public scaleYOverLifetime: readonly ScalarStop[] | null;
  public textureTilesX: number;
  public textureTilesY: number;
  public textureAnimCycles: number;
  public blendMode: ParticleBlendMode;
  public billboardMode: ParticleBillboardMode;
  public shadingMode: ParticleShadingMode;
  public stretchFactor: number;
  public curlNoiseStrength: number;
  public curlNoiseFrequency: number;
  public curlNoiseSpeed: number;
  public collisionPlaneY: number | null;
  public collisionFn: ParticleCollisionFn | null;
  public externalForceFn: ParticleExternalForceFn | null;
  public bounceRestitution: number;
  public bounceFriction: number;
  public enabled: boolean;

  private readonly posX: Float32Array;
  private readonly posY: Float32Array;
  private readonly posZ: Float32Array;
  private readonly velX: Float32Array;
  private readonly velY: Float32Array;
  private readonly velZ: Float32Array;
  private readonly age: Float32Array;
  private readonly lifetime: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly baseScaleX: Float32Array;
  private readonly baseScaleY: Float32Array;
  private readonly normals: Float32Array;
  private readonly rotation: Float32Array;
  private readonly angularVel: Float32Array;

  private readonly rng: SeededRandom;
  private readonly scratchExtAcc = new Vector3();
  private readonly scratchCurl = new Vector3();
  private readonly scratchSpawn: SpawnSampleOut = {
    ox: 0,
    oy: 0,
    oz: 0,
    dirX: 0,
    dirY: 1,
    dirZ: 0,
  };
  private _activeCount = 0;
  private emissionAccumulator = 0;
  private simClock = 0;

  public constructor(config: ParticleEmitterConfig) {
    this.id = config.id;
    this.capacity = Math.max(1, Math.floor(config.maxParticles ?? 512));
    this.position = new Vector3().copy(config.position ?? Vector3.ZERO);
    this.velocityDirection = new Vector3().copy(config.velocityDirection ?? Vector3.UP).normalize();
    this.acceleration = new Vector3().copy(config.acceleration ?? { x: 0, y: -3.2, z: 0 });
    this.shape = config.shape ?? { kind: 'cone', radius: 0.25, angle: 0.45 };
    this.emissionRate = Math.max(0, config.emissionRate ?? 60);
    this.minLifetime = Math.max(0.05, config.minLifetime ?? 0.8);
    this.maxLifetime = Math.max(this.minLifetime, config.maxLifetime ?? 1.8);
    this.minSpeed = config.minSpeed ?? 1.6;
    this.maxSpeed = Math.max(this.minSpeed, config.maxSpeed ?? 3.6);
    this.velocitySpread = Math.max(0, config.velocitySpread ?? 0.5);
    this.drag = Math.max(0, config.drag ?? 0.35);
    this.minSize = Math.max(0.01, config.minSize ?? 0.14);
    this.maxSize = Math.max(this.minSize, config.maxSize ?? 0.3);
    this.minScaleX = Math.max(0.01, config.minScaleX ?? 1);
    this.maxScaleX = Math.max(this.minScaleX, config.maxScaleX ?? this.minScaleX);
    this.minScaleY = Math.max(0.01, config.minScaleY ?? 1);
    this.maxScaleY = Math.max(this.minScaleY, config.maxScaleY ?? this.minScaleY);
    this.minAngularVelocity = config.minAngularVelocity ?? -1.5;
    this.maxAngularVelocity = config.maxAngularVelocity ?? 1.5;
    this.colorOverLifetime = config.colorOverLifetime ?? DEFAULT_COLOR_CURVE;
    this.sizeOverLifetime = config.sizeOverLifetime ?? DEFAULT_SIZE_CURVE;
    this.scaleXOverLifetime = config.scaleXOverLifetime ?? null;
    this.scaleYOverLifetime = config.scaleYOverLifetime ?? null;
    this.textureTilesX = Math.max(1, Math.floor(config.textureTilesX ?? 1));
    this.textureTilesY = Math.max(1, Math.floor(config.textureTilesY ?? 1));
    this.textureAnimCycles = Math.max(0.01, config.textureAnimCycles ?? 1);
    this.blendMode = config.blendMode ?? 'additive';
    this.billboardMode = config.billboardMode ?? 'camera';
    this.shadingMode = config.shadingMode ?? 'standard';
    this.stretchFactor = clamp(config.stretchFactor ?? 0.18, 0, 2);
    this.curlNoiseStrength = Math.max(0, config.curlNoiseStrength ?? 0);
    this.curlNoiseFrequency = Math.max(0.05, config.curlNoiseFrequency ?? 1.2);
    this.curlNoiseSpeed = Math.max(0, config.curlNoiseSpeed ?? 1.0);
    this.collisionPlaneY = config.collisionPlaneY === undefined ? null : config.collisionPlaneY;
    this.collisionFn = config.collisionFn ?? null;
    this.externalForceFn = config.externalForceFn ?? null;
    this.bounceRestitution = clamp(config.bounceRestitution ?? 0.45, 0, 1);
    this.bounceFriction = clamp(config.bounceFriction ?? 0.78, 0, 1);
    this.enabled = config.enabled ?? true;
    this.rng = new SeededRandom(config.seed ?? 2026);

    const cap = this.capacity;
    this.posX = new Float32Array(cap);
    this.posY = new Float32Array(cap);
    this.posZ = new Float32Array(cap);
    this.velX = new Float32Array(cap);
    this.velY = new Float32Array(cap);
    this.velZ = new Float32Array(cap);
    this.age = new Float32Array(cap);
    this.lifetime = new Float32Array(cap);
    this.baseSize = new Float32Array(cap);
    this.baseScaleX = new Float32Array(cap);
    this.baseScaleY = new Float32Array(cap);
    this.normals = new Float32Array(cap * 3);
    this.rotation = new Float32Array(cap);
    this.angularVel = new Float32Array(cap);
    this.instanceBuffer = new Float32Array(cap * PARTICLE_INSTANCE_FLOATS);
    this.velocityBuffer = new Float32Array(cap * 3);

    if (config.prewarmSeconds && config.prewarmSeconds > 0) {
      this.prewarm(config.prewarmSeconds, config.prewarmStep);
    }
  }

  public get activeCount(): number {
    return this._activeCount;
  }

  /** Zero-copy view into the currently active packed GPU instance floats. */
  public getActiveInstanceSlice(): Float32Array {
    return this.instanceBuffer.subarray(0, this._activeCount * PARTICLE_INSTANCE_FLOATS);
  }

  /** Zero-copy view into the currently active 3D velocity buffer (`3 floats / particle`). */
  public getActiveVelocitySlice(): Float32Array {
    return this.velocityBuffer.subarray(0, this._activeCount * 3);
  }

  public clear(): void {
    this._activeCount = 0;
    this.emissionAccumulator = 0;
  }

  /** Immediately spawn `count` particles up to `maxAllowed` budget. */
  public burst(count: number, maxAllowed: number = this.capacity): number {
    const limit = Math.min(this.capacity, Math.max(0, Math.floor(maxAllowed)));
    let spawned = 0;
    for (let i = 0; i < count && this._activeCount < limit; i++) {
      this.spawnSingle();
      spawned++;
    }
    if (spawned > 0) this.packInstances();
    return spawned;
  }

  /** Deterministically advance simulation in fixed steps so frame 1 starts in steady state. */
  public prewarm(
    durationSeconds: number,
    stepSeconds: number = 1 / 30,
    maxAllowed: number = this.capacity,
  ): void {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
    const step = clamp(Number.isFinite(stepSeconds) ? stepSeconds : 1 / 30, 1 / 240, 0.1);
    const budget = Math.min(this.capacity, Math.max(0, Math.floor(maxAllowed)));
    let remaining = durationSeconds;
    while (remaining > 1e-6) {
      const dt = Math.min(step, remaining);
      this.stepSimulation(dt, budget);
      remaining -= dt;
    }
    this.packInstances();
  }

  /** Advance particle simulation by `deltaTime` seconds and update packed GPU `instanceBuffer`. */
  public update(deltaTime: number, maxAllowed: number = this.capacity): void {
    const dt = Math.max(0, Math.min(deltaTime, 0.1));
    const budget = Math.min(this.capacity, Math.max(0, Math.floor(maxAllowed)));
    this.stepSimulation(dt, budget);
    this.packInstances();
  }

  private stepSimulation(dt: number, budget: number): void {
    this.simClock += dt;

    // 1. Spawn new particles continuously if enabled
    if (this.enabled && this.emissionRate > 0 && dt > 0) {
      this.emissionAccumulator += this.emissionRate * dt;
      const toSpawn = Math.floor(this.emissionAccumulator);
      if (toSpawn > 0) {
        this.emissionAccumulator -= toSpawn;
        for (let i = 0; i < toSpawn && this._activeCount < budget; i++) {
          this.spawnSingle();
        }
      }
    }

    // Trim if mobile quality budget shrank dynamically
    if (this._activeCount > budget) {
      this._activeCount = budget;
    }

    const dragFactor = Math.exp(-this.drag * dt);
    const ax = this.acceleration.x;
    const ay = this.acceleration.y;
    const az = this.acceleration.z;

    // 2. Integrate live particles & Swap-and-Pop expired ones
    let i = 0;
    while (i < this._activeCount) {
      const nextAge = (this.age[i] ?? 0) + dt;
      const life = this.lifetime[i] ?? 1;
      if (nextAge >= life) {
        this.swapRemove(i);
        continue;
      }

      this.age[i] = nextAge;
      const curPx = this.posX[i] ?? 0;
      const curPy = this.posY[i] ?? 0;
      const curPz = this.posZ[i] ?? 0;
      const curVx = this.velX[i] ?? 0;
      const curVy = this.velY[i] ?? 0;
      const curVz = this.velZ[i] ?? 0;

      let totalAx = ax;
      let totalAy = ay;
      let totalAz = az;
      if (this.curlNoiseStrength > 0.001) {
        sampleCurlNoise3D(
          curPx,
          curPy,
          curPz,
          this.curlNoiseFrequency,
          this.simClock * this.curlNoiseSpeed,
          this.scratchCurl,
        );
        totalAx += this.scratchCurl.x * this.curlNoiseStrength;
        totalAy += this.scratchCurl.y * this.curlNoiseStrength;
        totalAz += this.scratchCurl.z * this.curlNoiseStrength;
      }
      if (this.externalForceFn) {
        this.scratchExtAcc.set(0, 0, 0);
        this.externalForceFn(curPx, curPy, curPz, curVx, curVy, curVz, this.scratchExtAcc);
        totalAx += this.scratchExtAcc.x;
        totalAy += this.scratchExtAcc.y;
        totalAz += this.scratchExtAcc.z;
      }

      let vx = (curVx + totalAx * dt) * dragFactor;
      let vy = (curVy + totalAy * dt) * dragFactor;
      let vz = (curVz + totalAz * dt) * dragFactor;

      const px = curPx + vx * dt;
      let py = curPy + vy * dt;
      const pz = curPz + vz * dt;

      // Basic plane or custom surface height collision with bounce & friction
      const groundY = this.collisionFn ? this.collisionFn(px, py, pz) : this.collisionPlaneY;
      if (groundY !== null && py < groundY) {
        py = groundY;
        if (vy < 0) {
          vy = -vy * this.bounceRestitution;
          vx *= this.bounceFriction;
          vz *= this.bounceFriction;
        }
      }

      this.posX[i] = px;
      this.posY[i] = py;
      this.posZ[i] = pz;
      this.velX[i] = vx;
      this.velY[i] = vy;
      this.velZ[i] = vz;
      this.rotation[i] = (this.rotation[i] ?? 0) + (this.angularVel[i] ?? 0) * dt;
      i++;
    }
  }

  private packInstances(): void {
    const totalFrames = this.textureTilesX * this.textureTilesY;
    const stretched = this.billboardMode === 'stretched';
    const encodeLifeInFrame = totalFrames <= 1 && this.shadingMode !== 'standard';
    const out = this.instanceBuffer;
    const velOut = this.velocityBuffer;

    for (let i = 0; i < this._activeCount; i++) {
      const life = Math.max(1e-5, this.lifetime[i] ?? 1);
      const t = clamp((this.age[i] ?? 0) / life, 0, 1);
      const dst = i * PARTICLE_INSTANCE_FLOATS;
      const vx = this.velX[i] ?? 0;
      const vy = this.velY[i] ?? 0;
      const vz = this.velZ[i] ?? 0;

      out[dst] = this.posX[i] ?? 0;
      out[dst + 1] = this.posY[i] ?? 0;
      out[dst + 2] = this.posZ[i] ?? 0;
      out[dst + 3] = (this.baseSize[i] ?? 0.2) * evaluateScalarCurve(this.sizeOverLifetime, t);

      evaluateColorCurve(this.colorOverLifetime, t, out, dst + 4);

      out[dst + 8] = this.rotation[i] ?? 0;
      out[dst + 9] = encodeLifeInFrame
        ? t
        : totalFrames > 1
          ? Math.floor(t * this.textureAnimCycles * totalFrames) % totalFrames
          : 0;

      const sx =
        (this.baseScaleX[i] ?? 1) *
        (this.scaleXOverLifetime ? evaluateScalarCurve(this.scaleXOverLifetime, t) : 1);
      const sy =
        (this.baseScaleY[i] ?? 1) *
        (this.scaleYOverLifetime ? evaluateScalarCurve(this.scaleYOverLifetime, t) : 1);
      if (stretched) {
        const spd = Math.hypot(vx, vy, vz);
        out[dst + 10] = 0.36 * sx;
        out[dst + 11] = clamp(1 + spd * (0.35 + this.stretchFactor * 1.4), 1, 5.2) * sy;
      } else {
        out[dst + 10] = sx;
        out[dst + 11] = sy;
      }

      const vDst = i * 3;
      if (this.billboardMode === 'aligned') {
        velOut[vDst] = this.normals[vDst] ?? 0;
        velOut[vDst + 1] = this.normals[vDst + 1] ?? 1;
        velOut[vDst + 2] = this.normals[vDst + 2] ?? 0;
      } else {
        velOut[vDst] = vx;
        velOut[vDst + 1] = vy;
        velOut[vDst + 2] = vz;
      }
    }
  }

  private spawnSingle(): void {
    const idx = this._activeCount++;
    const sample = this.scratchSpawn;
    sampleEmitterShape(
      this.shape,
      this.rng,
      this.velocityDirection.x,
      this.velocityDirection.y,
      this.velocityDirection.z,
      sample,
    );
    let dirX = sample.dirX;
    let dirY = sample.dirY;
    let dirZ = sample.dirZ;

    if (this.velocitySpread > 0) {
      dirX += this.rng.nextRange(-this.velocitySpread, this.velocitySpread);
      dirY += this.rng.nextRange(-this.velocitySpread * 0.5, this.velocitySpread * 0.5);
      dirZ += this.rng.nextRange(-this.velocitySpread, this.velocitySpread);
    }
    const len = Math.hypot(dirX, dirY, dirZ);
    const invLen = len > 1e-6 ? 1 / len : 1;
    const speed = this.rng.nextRange(this.minSpeed, this.maxSpeed);

    this.posX[idx] = this.position.x + sample.ox;
    this.posY[idx] = this.position.y + sample.oy;
    this.posZ[idx] = this.position.z + sample.oz;
    const nDst = idx * 3;
    const nLen = Math.hypot(sample.dirX, sample.dirY, sample.dirZ);
    const invN = nLen > 1e-6 ? 1 / nLen : 1;
    this.normals[nDst] = sample.dirX * invN;
    this.normals[nDst + 1] = sample.dirY * invN;
    this.normals[nDst + 2] = sample.dirZ * invN;
    this.velX[idx] = dirX * invLen * speed;
    this.velY[idx] = dirY * invLen * speed;
    this.velZ[idx] = dirZ * invLen * speed;
    this.age[idx] = 0;
    this.lifetime[idx] = this.rng.nextRange(this.minLifetime, this.maxLifetime);
    this.baseSize[idx] = this.rng.nextRange(this.minSize, this.maxSize);
    this.baseScaleX[idx] = this.rng.nextRange(this.minScaleX, this.maxScaleX);
    this.baseScaleY[idx] = this.rng.nextRange(this.minScaleY, this.maxScaleY);
    this.rotation[idx] = this.rng.nextRange(0, Math.PI * 2);
    this.angularVel[idx] = this.rng.nextRange(this.minAngularVelocity, this.maxAngularVelocity);
  }

  private swapRemove(index: number): void {
    const last = --this._activeCount;
    if (index === last) return;
    this.posX[index] = this.posX[last] ?? 0;
    this.posY[index] = this.posY[last] ?? 0;
    this.posZ[index] = this.posZ[last] ?? 0;
    this.velX[index] = this.velX[last] ?? 0;
    this.velY[index] = this.velY[last] ?? 0;
    this.velZ[index] = this.velZ[last] ?? 0;
    this.age[index] = this.age[last] ?? 0;
    this.lifetime[index] = this.lifetime[last] ?? 1;
    this.baseSize[index] = this.baseSize[last] ?? 0.2;
    this.baseScaleX[index] = this.baseScaleX[last] ?? 1;
    this.baseScaleY[index] = this.baseScaleY[last] ?? 1;
    this.normals.copyWithin(index * 3, last * 3, last * 3 + 3);
    this.rotation[index] = this.rotation[last] ?? 0;
    this.angularVel[index] = this.angularVel[last] ?? 0;
  }
}
