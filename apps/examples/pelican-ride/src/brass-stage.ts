import { escapement } from './escapement';
import { OrbitGravity } from './orbit-gravity';
import { createOrbitSky, createPassage } from './orbit';
import { createShip } from './orbit-ship';
import { createOrbitBird } from './orbit-bird';
import { Flyby } from './flyby';
import { ease } from './rock-route';
import { createAsphalt } from './asphalt';
import { createHeadland } from './headland';
import { createBay, createSpray } from './coast';
import { createCoastBike } from './coast-bike';
import { createCoastBird } from './coast-bird';
import { createCoastWorks } from './coast-works';

import type { OrthographicCamera } from '@ure/camera';
import { Matrix4 } from '@ure/math';
import type {
  ForwardRenderer,
  InstancedMeshBatch,
  PointLightData,
  RenderSubmissionItem,
} from '@ure/renderer-core';
import { Workshop } from './workshop';
import { BirdFeathers } from './bird-feathers';
import { createBrassBike } from './brass-bike';
import { createBrassBird } from './brass-bird';
import { createBrassWorks } from './brass-works';
import { createBrassEffects } from './brass-effects';
import { BrassRoute } from './brass-route';
import { createHall } from './landscape';
import { SpriteSheet, type Sprite } from './sprites';
import type { RideMotion } from './motion';

export function createBrassStage(
  renderer: ForwardRenderer,
  signal: AbortSignal,
  density: number,
  light: PointLightData,
) {
  const shop = new Workshop(density === 2 ? 12 : 20);
  const brassFeathers = new BirdFeathers(renderer, 'brass', density);
  const bike = createBrassBike(shop),
    bird = createBrassBird(shop, brassFeathers),
    works = createBrassWorks(shop);
  const solids = shop.upload(renderer);
  const clock = new Workshop(12, 'escapement');
  const wind = escapement(clock);
  const gears = clock.upload(renderer);
  for (const obj of gears) obj.material.castShadow = false;
  const coast = new Workshop(density === 2 ? 12 : 20, 'coast');
  const coastFeathers = new BirdFeathers(renderer, 'coast', density);
  const roadBike = createCoastBike(coast),
    roadBird = createCoastBird(coast, coastFeathers),
    bridge = createCoastWorks(coast);
  const road = coast.upload(renderer);
  const shore = createHeadland(renderer, density);
  const asphalt = createAsphalt(renderer);
  const night = new SpriteSheet(renderer, signal, 'night', density, -50);
  const gravity = new OrbitGravity();
  const sky = createOrbitSky(night, renderer.environment, gravity);
  for (const sprite of night.items) sprite.material.depthTest = true;
  const craft = new Workshop(density === 2 ? 12 : 20, 'orbit');
  const ship = createShip(craft);
  const crew = new Workshop(density === 2 ? 12 : 20, 'pilot');
  const pilot = createOrbitBird(crew, craft);
  const vehicle = craft.upload(renderer);
  const birdParts = crew.upload(renderer);
  const flight = new Flyby();
  const debris = new Workshop(12, 'debris');
  const fragments = gravity.createFragments(debris);
  const rocks = debris.upload(renderer);
  const gates = new SpriteSheet(renderer, signal, 'gate', density, 900);
  const passage = createPassage(gates);
  const sea = new SpriteSheet(renderer, signal, 'sea', density, -50);
  const bay = createBay(sea, renderer.environment);
  for (const item of sea.items) item.material.depthTest = true;
  const city = new SpriteSheet(renderer, signal, 'city', density, -50);
  const hall = createHall(city, true);
  for (const item of city.items) item.material.depthTest = true;
  const effects = new SpriteSheet(renderer, signal, 'steam', density, 500);
  const vapour = createBrassEffects(effects);
  const spray = createSpray(effects);
  const route = new BrassRoute();
  const layer = new Matrix4();
  const target = { x: 0, y: 0, z: 0 };
  const plane = (depth: number, ca: number, sa: number, cp: number, sp: number) => {
    layer.set(
      ca,
      -sa * sp,
      sa * cp,
      305 - 305 * ca - 560 * sa * sp + depth * sa * cp,
      0,
      cp,
      sp,
      -560 + 560 * cp + depth * sp,
      -sa,
      -ca * sp,
      ca * cp,
      305 * sa - 560 * ca * sp + depth * ca * cp,
      0,
      0,
      0,
      1,
    );
  };

  const frame: RenderSubmissionItem[] = [];
  const winged: InstancedMeshBatch[] = [];
  return {
    get feathers(): readonly InstancedMeshBatch[] {
      return winged;
    },
    leaveOrbit() {
      gravity.leave();
    },
    load: () => Promise.all([city.load(), night.load(), gates.load(), sea.load(), effects.load()]),
    refresh() {
      city.refresh();
      night.refresh();
      gates.refresh();
      sea.refresh();
      shore.refresh();
      asphalt.refresh();
      effects.refresh();
      brassFeathers.refresh(renderer);
      coastFeathers.refresh(renderer);
      for (const item of [
        ...solids,
        ...gears,
        ...shore.models,
        ...road,
        ...vehicle,
        ...birdParts,
        ...rocks,
      ]) {
        const handle = renderer.getMeshHandle(item.mesh.id);
        const palette = renderer.getTextureHandle(item.material.id);
        if (!handle || !palette) throw Error('蒸汽模型未恢复');
        item.mesh = handle;
        item.material.baseColorTexture = palette;
        const finish = renderer.getTextureHandle(item.material.id + '-finish');
        const glow = renderer.getTextureHandle(item.material.id + '-glow');
        if (!finish || !glow) throw Error('材质贴图未恢复');
        item.material.metallicRoughnessTexture = finish;
        item.material.emissiveTexture = glow;
      }
    },
    reveal(sprites: Sprite[], time: number, x: number, y: number, w: number, h: number) {
      passage(time, x - w / 2, -y - h / 2, w, h);
      for (const sprite of gates.items) if (sprite.material.baseColor.a > 0) sprites.push(sprite);
    },
    draw(
      camera: OrthographicCamera,
      ride: RideMotion,
      time: number,
      left: number,
      top: number,
      width: number,
      height: number,
      ink: readonly Sprite[],
      pose: number,
      end: number,
      header = 0,
    ) {
      route.sample(time, left, width);
      const push = route.push * Math.min(0.85, Math.max(0, width / 535 - 1));
      const h = height / (1 + push),
        w = width / (1 + push);
      const x = 377 + (left - 377) / (1 + push);
      const y = 560 + (top - 560) / (1 + push);
      const ca = Math.cos(route.yaw),
        sa = Math.sin(route.yaw),
        cp = Math.cos(route.pitch),
        sp = Math.sin(route.pitch);
      const dx = x + w / 2 - 305,
        dy = 560 - y - h / 2;
      target.x = 305 + ca * dx - sa * sp * dy;
      target.y = -560 + cp * dy;
      target.z = -sa * dx - ca * sp * dy;
      camera
        .setOrthoSize(h / 2)
        .setPosition(target.x + 5000 * sa * cp, target.y + 5000 * sp, target.z + 5000 * ca * cp)
        .lookAt(target);
      // City paintings stay behind the depth-tested bridge as the camera orbits the contact line.
      renderer.environment.sun.intensity = 2.65 - 1.48 * route.shade;
      const coastal = time >= 42;
      const orbit = time >= 57;
      winged.length = 0;
      if (orbit) {
        ship(ride);
        pilot(ride, time);
        const lens = sky(ride, time, left, top, width, height, flight, header);
        const cx = left + width * lens.centerX,
          cy = top + height * lens.centerY;
        fragments(cx, cy, lens.radius * height);
        flight.pose(time, ride.seconds, cx, cy, lens.radius * height, width, gravity.x, gravity.y);
        plane(0, ca, sa, cp, sp);
        {
          const offsetX = cx - 305,
            offsetY = 560 - cy;
          const depth = -170;
          light.position.set(
            305 + ca * offsetX - sa * sp * offsetY + depth * sa * cp,
            -560 + cp * offsetY + depth * sp,
            -sa * offsetX - ca * sp * offsetY + depth * ca * cp,
          );
          light.range = Math.max(width, 1100);
          light.intensity = 100000 + flight.tide * 980000;
        }
        for (const obj of vehicle) obj.worldMatrix.premultiply(flight.hull).premultiply(layer);
        for (const obj of birdParts) obj.worldMatrix.premultiply(flight.pilot).premultiply(layer);
      } else if (coastal) {
        if (time > 56) ride.landFeet(0);
        roadBike(ride);
        if (time > 56) ride.landFeet(ease(time, 56.17, 56.92));
        roadBird(ride, time);
        winged.push(coastFeathers.current);
        bridge(ride, w, time);
        const horizon = bay(ride, left, top, width, height, time);
        shore.sample(time, ride.seconds, left, top, width, height, route.yaw, route.pitch, horizon);
      } else {
        bike(ride);
        bird(ride, time);
        winged.push(brassFeathers.current);
        works(ride, w);
        hall(ride, left, top, width, height);
        wind(left, top, width, height, ride.distance);
      }
      vapour(ride, route, top, height, time, left, width);
      spray(ride, left, top, width, height, time);
      let count = 0;
      if (coastal && !orbit) {
        for (const obj of shore.models) frame[count++] = obj;
        frame[count++] = shore.sea;
        asphalt.update(ride.distance);
        frame[count++] = asphalt.item;
      }
      if (!coastal) {
        plane(-640, ca, sa, cp, sp);
        for (const obj of gears) {
          obj.worldMatrix.premultiply(layer);
          frame[count++] = obj;
        }
      }
      if (orbit) {
        plane(-200, ca, sa, cp, sp);
        for (const obj of rocks) {
          obj.worldMatrix.premultiply(layer);
          frame[count++] = obj;
        }
        for (const obj of birdParts) frame[count++] = obj;
      }
      for (const obj of orbit ? vehicle : coastal ? road : solids) frame[count++] = obj;
      plane(-3500, ca, sa, cp, sp);
      for (const sprite of orbit ? night.items : coastal ? sea.items : city.items) {
        sprite.worldMatrix.premultiply(layer);
        frame[count++] = sprite;
      }
      for (const sprite of ink) {
        if (sprite.renderOrder >= pose && sprite.renderOrder < end) {
          if (route.edge > 305) frame[count++] = sprite;
          continue;
        }
        // During the wipe the road is level and the scroll layers are axis-aligned.
        const e = sprite.worldMatrix.elements;
        const span = e[0] ?? 0;
        const start = (e[12] ?? 0) - span / 2;
        if (start >= route.edge) continue;
        if (start + span > route.edge) {
          const remain = route.edge - start;
          e[0] = remain;
          e[12] = start + remain / 2;

          sprite.crop(remain / span);
        }
        frame[count++] = sprite;
      }
      plane(1250, ca, sa, cp, sp);
      for (const sprite of effects.items) {
        if (sprite.material.baseColor.a <= 0) continue;
        sprite.worldMatrix.premultiply(layer);
        frame[count++] = sprite;
      }
      if (time >= 56) {
        passage(time, left, top, width, height);
        for (const sprite of gates.items) {
          if (sprite.material.baseColor.a <= 0) continue;
          sprite.worldMatrix.premultiply(layer);
          frame[count++] = sprite;
        }
      }
      frame.length = count;
      return frame;
    },
  };
}
