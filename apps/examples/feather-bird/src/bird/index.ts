import { Matrix4, Vector3 } from '@ure/math';
import type { Mesh } from '@ure/geometry';
import type { TextureDesc, TextureHandle } from '@ure/renderer-core/contract';
import type { Material } from '@ure/renderer-core/material';
import { createFeatherMaterial, getFeatherParams } from '@ure/renderer-core/experimental';
import { buildPlumageGeometry } from './plumage-geometry';
import { buildParts, type PartEntry } from './parts';
import { createSolver, Pose, type Solver } from './pose';
import { buildRig, type Rig, type Side } from './rig';
import { MOUNTAIN_GEM, type Species } from './species';
import { paletteMatrices, PALETTES } from './palettes';
import { applyMat4Point } from '../mathx';
import { Mind, type Layer } from './motion/mind';
import { PostureLayer } from './motion/posture';
import { BreathLayer } from './motion/breath';
import { GazeLayer } from './motion/gaze';
import { BlinkLayer } from './motion/blink';
import { RuffleLayer, type RuffleKind } from './motion/ruffle';
import { TailLayer } from './motion/tail';
import { WingLayer } from './motion/wings';
import { StartleLayer } from './motion/startle';
import { ForageLayer } from './motion/forage';
import { MouthLayer } from './motion/mouth';
import { HopLayer, type Ground } from './motion/hop';
import { FleeLayer } from './motion/flee';
import { PreenLayer } from './motion/preen';
import { createWingBlur } from './wingBlur';
import { createEyeTextureDesc } from './eye-texture';
import type { BirdMeshEntry, Food, PerchFrame } from './types';
import { clamp } from './util';

export type { BirdMeshEntry, Food, PerchFrame } from './types';

export interface BirdHandle {
  species: Species;
  rig: Rig;
  pose: Pose;
  mind: Mind;
  layers: Layer[];
  featherMaterial: Material;
  parts: PartEntry[];
  feathers: { contour: Mesh; flight: Mesh; fuzz: Mesh };
  /** Every mesh + material the bird draws (feathers first, then hard parts and wing blur). */
  entries: BirdMeshEntry[];
  /** Wing blur texture descriptor; the stage uploads it and calls attachWingBlurTexture. */
  readonly wingBlurTexture: TextureDesc;
  attachWingBlurTexture(handle: TextureHandle): void;
  readonly eyeTexture: TextureDesc;
  attachEyeTexture(handle: TextureHandle): void;
  /** World-space root (grip point on the perch); mutated by hop/flee layers. */
  readonly rootPosition: Vector3;
  readonly visible: boolean;
  layer<T extends Layer>(name: string): T;
  headPosition(out: Vector3): Vector3;
  bonePosition(name: string, out: Vector3): Vector3;
  billTip(out: Vector3): Vector3;
  /** Perch frame lookup and allowed x span. */
  setPerch(at: (x: number, out: PerchFrame) => PerchFrame | null, range: [number, number]): void;
  /** World-space matrix of the bird's root after the last update (translation * rider offset). */
  worldMatrix(out?: Matrix4): Matrix4;
  update(dt: number, riderOffset?: Vector3): void;
  setAttention(target: Vector3 | null): void;
  setFood(items: ReadonlyArray<Food>): void;
  onPick: ((id: number) => void) | null;
  onSwallow: ((id: number) => void) | null;
  startle(strength?: number): void;
  ruffle(kind?: RuffleKind, amount?: number): void;
  preen(side?: Side): boolean;
  readonly preening: boolean;
  sing(seconds?: number): boolean;
  lick(amount?: number, count?: number): boolean;
  readonly singing: boolean;
  hopTo(x: number): boolean;
  hopBy(dx: number): boolean;
  flee(): boolean;
  readonly fleeing: boolean;
  readonly away: boolean;
  readonly perched: boolean;
  readonly busy: boolean;
  setPalette(index: number): void;
  changePalette(): number;
  readonly paletteIndex: number;
  onPose: ((pose: Pose, mind: Mind) => void) | null;
  dispose(): void;
}

export interface BirdOptions {
  species?: Species;
  seed?: number;
}

export function createBird(options: BirdOptions = {}): BirdHandle {
  const species = options.species ?? MOUNTAIN_GEM;
  const rig = buildRig(species);
  const plumageGeo = buildPlumageGeometry(rig);
  const featherMaterial = createFeatherMaterial({
    id: 'bird.plumage.mat',
    feather: {},
    castShadow: true,
    receiveShadow: true,
    doubleSided: true,
  });
  const feather = getFeatherParams(featherMaterial);
  if (!feather) throw new Error('feather material missing params');
  const parts = buildParts(rig);
  const pose = new Pose();
  const solve: Solver = createSolver(rig, feather);
  const mind = new Mind(species, options.seed ?? species.seed);
  const layers: Layer[] = [];
  const headRest = rig.rest.head?.worldPos.clone() ?? new Vector3(0, 0.88, 0.05);
  const rootPosition = new Vector3(0, 0, 0);
  const rootProxy = { position: rootPosition, visible: true };
  const ground: Ground = {
    root: rootProxy,
    at: null,
    range: [0, 0],
    restRadius: species.legs.perchRadius,
  };
  const startleLayer = new StartleLayer(mind);
  const hop = new HopLayer(mind, ground);
  let handleRef: BirdHandle | null = null;
  const forage = new ForageLayer(
    mind,
    solve,
    headRest,
    (id) => handleRef?.onPick?.(id),
    (id) => handleRef?.onSwallow?.(id),
    hop,
  );
  const mouth = new MouthLayer(mind);
  const ruffle = new RuffleLayer(mind);
  const tail = new TailLayer(mind);
  const wingBlur = createWingBlur(rig);
  const fleeLayer = new FleeLayer(mind, rootProxy, hop, ruffle, tail, wingBlur);
  const wingLayer = new WingLayer(mind);
  const preen = new PreenLayer(mind, rig, solve.billReach);
  mouth.blocked = () => fleeLayer.active || hop.busy || preen.active;
  const busy = (): boolean => mouth.blocked() || forage.state !== 'idle';
  preen.blocked = () => fleeLayer.active || hop.busy || mind.eating || forage.state !== 'idle';
  preen.onDone = (m) => {
    wingLayer.shuffle(m);
    if (m.rng() < 0.5) ruffle.trigger(m, 'puff', 0.35);
  };
  layers.push(
    new PostureLayer(mind),
    new BreathLayer(),
    new GazeLayer(mind),
    new BlinkLayer(mind),
    ruffle,
    tail,
    wingLayer,
    forage,
    mouth,
    preen,
    hop,
    startleLayer,
    fleeLayer,
  );

  const localAttention = new Vector3();
  const lastWorld = new Matrix4();
  let attention: Vector3 | null = null;
  let food: ReadonlyArray<Food> = [];
  const foodPool: { id: number; pos: Vector3; vel: Vector3 }[] = [];
  const headIndex = rig.index('head');

  // --- palette transition ------------------------------------------------------
  let paletteIndex = 0;
  let paletteT = 1;
  let paletteDelay = 0;
  const paletteFrom = new Float32Array(36);
  const paletteTo = new Float32Array(36);
  const paletteCurrent = (): Float32Array => feather.palette;
  const copyMatricesInto = (dst: Float32Array, mats: ReturnType<typeof paletteMatrices>) => {
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m) continue;
      for (let e = 0; e < 9; e++) dst[i * 9 + e] = m.elements[e] ?? 0;
    }
  };
  const setPalette = (index: number): void => {
    const next = clamp(Math.round(index), 0, PALETTES.length - 1);
    const pal = PALETTES[next];
    if (!pal) return;
    paletteIndex = next;
    const mats = paletteMatrices(pal);
    const cur = paletteCurrent();
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (m) cur.set(m.elements, i * 9);
    }
    paletteFrom.set(cur);
    paletteTo.set(cur);
    paletteT = 1;
  };
  const changePalette = (): number => {
    const next = (paletteIndex + 1) % PALETTES.length;
    const pal = PALETTES[next];
    if (!pal) return paletteIndex;
    paletteIndex = next;
    ruffle.trigger(mind, 'throat', 0.25);
    paletteFrom.set(paletteCurrent());
    copyMatricesInto(paletteTo, paletteMatrices(pal));
    paletteDelay = 0.05;
    paletteT = 0;
    return paletteIndex;
  };
  const updatePalette = (dt: number): void => {
    if (paletteT >= 1 || dt <= 0) return;
    if (paletteDelay > 0) {
      paletteDelay -= dt;
      return;
    }
    paletteT = Math.min(1, paletteT + dt / 0.55);
    const t = Math.max(0, Math.min(1, paletteT));
    const k = t * t * (3 - 2 * t);
    const cur = paletteCurrent();
    for (let i = 0; i < cur.length; i++) {
      const a = paletteFrom[i] ?? 0;
      cur[i] = a + ((paletteTo[i] ?? a) - a) * k;
    }
  };
  setPalette(0);

  const handle: BirdHandle = {
    species,
    rig,
    pose,
    mind,
    layers,
    featherMaterial,
    parts: parts.entries,
    feathers: {
      contour: plumageGeo.contour,
      flight: plumageGeo.flight,
      fuzz: plumageGeo.fuzz,
    },
    entries: [
      { mesh: plumageGeo.contour, material: featherMaterial, castShadow: true },
      { mesh: plumageGeo.flight, material: featherMaterial, castShadow: true },
      { mesh: plumageGeo.fuzz, material: featherMaterial, castShadow: false },
      ...parts.entries,
      ...wingBlur.entries,
    ],
    wingBlurTexture: wingBlur.textureDesc,
    attachWingBlurTexture(tex: TextureHandle): void {
      wingBlur.attachTexture(tex);
    },
    eyeTexture: createEyeTextureDesc(),
    attachEyeTexture(tex: TextureHandle): void {
      const eyePart = parts.entries.find((p) => p.material.id === 'bird.eye.mat');
      if (eyePart) eyePart.material.baseColorTexture = tex;
    },
    rootPosition,
    get visible() {
      return rootProxy.visible;
    },
    layer<T extends Layer>(name: string): T {
      const l = layers.find((x) => x.name === name);
      if (!l) throw new Error(`no layer ${name}`);
      return l as T;
    },
    bonePosition(name: string, out: Vector3): Vector3 {
      const idx = rig.index(name);
      const wm = idx >= 0 ? rig.worldMatrices[idx] : undefined;
      if (!wm) return out.set(0, 0, 0);
      const e = wm.elements;
      out.set(e[12] ?? 0, e[13] ?? 0, e[14] ?? 0);
      return applyMat4Point(out, lastWorld, out);
    },
    headPosition(out: Vector3): Vector3 {
      const wm = rig.worldMatrices[headIndex];
      if (!wm) return out.set(0, 0, 0);
      const e = wm.elements;
      out.set(e[12] ?? 0, e[13] ?? 0, e[14] ?? 0);
      return applyMat4Point(out, lastWorld, out);
    },
    billTip(out: Vector3): Vector3 {
      return applyMat4Point(solve.carry, lastWorld, out);
    },
    setPerch(at: (x: number, out: PerchFrame) => PerchFrame | null, range: [number, number]): void {
      ground.at = at;
      ground.range = range;
      hop.reseat();
    },
    worldMatrix(out = new Matrix4()): Matrix4 {
      return out.copy(lastWorld);
    },
    update(dt: number, riderOffset?: Vector3): void {
      const step = clamp(dt, 0, 0.05);
      const ox = riderOffset?.x ?? 0;
      const oy = riderOffset?.y ?? 0;
      const oz = riderOffset?.z ?? 0;
      // Maps into root-local space using where the root was at the start of the frame.
      const px = rootPosition.x + ox;
      const py = rootPosition.y + oy;
      const pz = rootPosition.z + oz;
      if (attention) localAttention.copy(attention).sub({ x: px, y: py, z: pz });
      mind.attention = attention ? localAttention : null;
      mind.food.length = 0;
      // (off the perch or preening it is not feeding)
      if (!fleeLayer.active && !preen.active) {
        for (let i = 0; i < food.length; i++) {
          const item = food[i];
          if (!item) continue;
          const f = (foodPool[i] ??= { id: 0, pos: new Vector3(), vel: new Vector3() });
          f.id = item.id;
          f.pos.copy(item.position).sub({ x: px, y: py, z: pz });
          f.vel.copy(item.velocity);
          mind.food.push(f);
        }
      }
      mind.step(step, headRest);
      pose.reset();
      for (const l of layers) l.update(mind, pose);
      handle.onPose?.(pose, mind);
      updatePalette(step);
      solve(pose);
      rig.updateMatrices();
      lastWorld.makeTranslation(rootPosition.x + ox, rootPosition.y + oy, rootPosition.z + oz);
    },
    setAttention(target: Vector3 | null): void {
      attention = target ? target.clone() : null;
      mind.attention = attention;
    },
    setFood(items: ReadonlyArray<Food>): void {
      food = items;
    },
    onPick: null,
    onSwallow: null,
    startle(strength = 1): void {
      if (fleeLayer.active) return;
      const s = clamp(strength, 0, 1);
      startleLayer.fire(s);
      mind.excite(0.18 * s);
      if (strength >= 0.9 && !mind.quiet && mind.rng() < 0.22) fleeLayer.start();
    },
    ruffle(kind?: RuffleKind, amount?: number): void {
      ruffle.trigger(mind, kind, amount);
    },
    preen(side?: Side): boolean {
      return preen.start(mind, side);
    },
    get preening(): boolean {
      return preen.active;
    },
    sing(seconds?: number): boolean {
      if (busy()) return false;
      mouth.sing(mind, seconds);
      return true;
    },
    lick(amount?: number, count?: number): boolean {
      if (busy()) return false;
      mouth.lick(mind, amount, count);
      return true;
    },
    get singing(): boolean {
      return mouth.singing;
    },
    hopTo(x: number): boolean {
      return !busy() && hop.go(mind, x);
    },
    hopBy(dx: number): boolean {
      return handle.hopTo(hop.x + dx);
    },
    flee(): boolean {
      return fleeLayer.start();
    },
    get fleeing(): boolean {
      return fleeLayer.active;
    },
    get away(): boolean {
      return fleeLayer.gone;
    },
    get perched(): boolean {
      return fleeLayer.perched;
    },
    get busy(): boolean {
      return busy();
    },
    setPalette,
    changePalette,
    get paletteIndex(): number {
      return paletteIndex;
    },
    onPose: null,
    dispose(): void {
      // GPU resources are owned and disposed by the host renderer (stage).
    },
  };
  handleRef = handle;
  handle.update(0);
  return handle;
}
