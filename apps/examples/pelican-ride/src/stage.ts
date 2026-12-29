import { createBrassStage } from './brass-stage';
import { createScroll, createForeground } from './scroll';
import { ease } from './rock-route';
import { OrthographicCamera } from '@ure/camera';
import type { EngineContext } from '@ure/core';
import { RENDERER_TOKEN, createPointLight } from '@ure/renderer-core/pipeline';
import { getSkySeascape, setSkySeascape, setSkySingularity } from '@ure/renderer-core/experimental';
import { createLandscape } from './landscape';
import { createRider } from './rider';
import { RideMotion, type Era } from './motion';
import { SpriteSheet } from './sprites';
import { RockRoute } from './rock-route';

export async function createStage(ctx: EngineContext, signal: AbortSignal) {
  const renderer = ctx.resolve(RENDERER_TOKEN);
  const env = renderer.environment;
  env.sky.enabled = false;
  env.shadows.enabled = false;
  env.postProcess.enabled = false;
  env.postProcess.toneMapping = 'none';
  env.postProcess.exposure = 1;

  const lamp = createPointLight(
    { x: 0, y: -242, z: -74 },
    { r: 1, g: 0.47, b: 0.12, a: 1 },
    38000,
    550,
  );
  const rim = createPointLight({ x: 0, y: 0, z: 0 }, { r: 1, g: 0.7, b: 0.3, a: 1 }, 160000, 820);
  env.pointLights.push(lamp, rim);
  env.shadows.target.set(305, -350, 0);
  env.shadows.orthoExtent = 785;
  env.shadows.far = 2600;
  env.shadows.bias = 0.00029;
  env.shadows.normalBias = 1.25;
  const seaLight = { x: 0.72, y: 0.95, z: -0.22 },
    hallLight = { x: -0.72, y: 0.86, z: 0.45 },
    spaceLight = { x: 0.55, y: 0.82, z: 0.35 };
  const groundLight = env.ambient.groundColor;
  const baseline = { ...groundLight };
  const bounce = { r: 0.11, g: 0.35, b: 0.42 };
  const sunlight = env.sun.color;
  const daylight = { ...sunlight };
  const amber = { r: 1, g: 0.9, b: 0.75 };
  const camera = new OrthographicCamera();
  camera.setClipDepth(renderer.backend.clipDepth);
  const density = ctx.getQualityProfile().tier === 'balanced' ? 2 : 3;
  const route = new RockRoute();
  function scene(era: Era) {
    const sheet = new SpriteSheet(renderer, signal, era, density);
    const background = createLandscape(sheet, era, route);
    const start = sheet.items.length;
    const scroll = era === 'rock' ? createScroll(sheet) : null;
    const pose = sheet.items.length;
    const rider = createRider(sheet, era);
    const end = sheet.items.length;
    const foreground = era === 'rock' ? createForeground(sheet) : null;
    return { sheet, background, rider, start, scroll, pose, end, foreground };
  }
  const current = scene('rock');
  const steam = createBrassStage(renderer, signal, density, rim);
  env.ambient.intensity = 0.78;
  env.sun.intensity = 2.65;
  camera.setClipPlanes(0.1, 12000);
  const opening = RideMotion.story('rock');
  const empty: never[] = [];
  await Promise.all([current.sheet.load(), steam.load()]);
  signal.throwIfAborted();
  let dirty = true;
  const off = renderer.backend.onContextRestored(() => {
    current.sheet.refresh();
    steam.refresh();
    dirty = true;
  });
  const target = { x: 0, y: 0, z: 0 };
  return {
    dispose: off,
    lost: () => renderer.backend.isContextLost,
    invalidate() {
      dirty = true;
    },
    draw(ride: RideMotion, brass: RideMotion, coast: RideMotion, time: number) {
      if (!dirty || renderer.backend.isContextLost) return;
      const vp = ctx.getViewport();

      if (Math.abs(time - 75) < 1e-9) time = 75;
      const finale = time >= 75;
      const clock = time;
      if (finale) {
        opening.preRoll(time - 76, ride.rpm);
        time = 0;
        ride = opening;
      }
      // Snap fractional crank accumulation at the two opaque handovers.
      if (Math.abs(time - 42) < 1e-9) time = 42;
      if (Math.abs(time - 57) < 1e-9) time = 57;
      const atSea = time >= 42 && time < 57;
      const inOrbit = time >= 57;
      env.sky.enabled = atSea || inOrbit;
      const steamEra = time >= 28 && time < 42;
      const physical = time >= 28;
      lamp.enabled = steamEra;
      lamp.position.x = 1080 - ((brass.distance + 55) % 1440) + 55;
      rim.enabled = physical;
      rim.range = 820;
      rim.position.set(steamEra ? 590 : 620, atSea ? -130 : -200, -212);
      rim.color.g = steamEra ? 0.45 : atSea ? 0.86 : 0.35;
      rim.color.b = steamEra ? 0.11 : atSea ? 0.62 : 0.09;
      rim.intensity = steamEra ? 320000 : atSea ? 195000 : 280000;
      env.shadows.enabled = physical;
      const post = env.postProcess;
      post.paperSketch = 1 - ease(time, 11.75, 14);
      post.enabled =
        post.paperSketch > 0 || (physical && ctx.getQualityProfile().postProcessEnabled);
      post.bloomEnabled = physical && ctx.getQualityProfile().postProcessEnabled;
      post.fxaaEnabled = physical && ctx.getQualityProfile().postProcessEnabled;
      post.toneMapping = 'none';
      post.exposure = steamEra ? 0.91 : atSea ? 1.01 : 1;
      post.vignette = steamEra ? 0.38 : atSea ? 0.16 : 0.25;
      post.bloomThreshold = steamEra ? 0.76 : 1.03;
      post.bloomIntensity = steamEra ? 0.34 : atSea ? 0.21 : 0.32;
      post.contrast = steamEra ? 1.012 : 1.0;
      post.saturation = steamEra ? 1.01 : 1.02;
      Object.assign(env.sun.direction, atSea ? seaLight : steamEra ? hallLight : spaceLight);
      if (!inOrbit) {
        steam.leaveOrbit();
        setSkySingularity(env.sky, undefined);
      }
      const heat = ease(time, 60, 69) * 0.48 + ease(time, 70, 74) * 0.52;
      amber.g = 0.96 - 0.46 * heat;
      amber.b = 0.9 - 0.69 * heat;
      Object.assign(sunlight, inOrbit ? amber : daylight);
      env.sky.cloudsEnabled = atSea;
      env.sky.cloudTime = coast.seconds;
      env.sky.cloudShadowStrength = atSea ? 0.17 : 0;
      if (!atSea) setSkySeascape(env.sky, undefined);
      env.ambient.intensity = atSea ? 0.65 : steamEra ? 0.62 : 0.68;
      Object.assign(groundLight, atSea ? bounce : baseline);
      const wide = vp.safeWidth / vp.safeHeight;
      const compact = vp.safeWidth <= 760 && vp.safeHeight > 540;
      const ink = ease(time, 12, 14) * (1 - ease(time, 28, 30.5));
      const ground =
        vp.safeHeight *
        ((compact ? 0.73 : 0.77) -
          0.066 * ink -
          0.115 * ease(time, 45, 51) +
          0.095 * ease(time, 56, 59));
      // Reserve the two-row header on phones, including the crest at full extension.
      const headroom =
        compact && vp.safeWidth < 520 ? 142 : wide < 1.35 && vp.safeHeight > 540 ? 80 : 44;
      const scale =
        Math.min(
          vp.safeHeight / (wide > 1.9 || compact ? 850 : 765),
          vp.safeWidth / 605,
          Math.max(1, ground - headroom) / 542,
        ) /
        (1 + 0.185 * ink + 0.1 * ease(time, 46, 52) + 0.14 * ease(time, 59, 64));
      const height = vp.logicalHeight / scale,
        width = vp.logicalWidth / scale;
      const ratio = Math.max(0, Math.min(1, (wide - 0.82) / 0.9));
      const left = 305 - (vp.safeArea.left + vp.safeWidth * (0.49 - 0.127 * ratio)) / scale;
      const top = 560 - (vp.safeArea.top + ground) / scale;
      if (time >= 28) {
        camera.applyViewport(vp);
        const header = (vp.safeArea.top + (compact ? 138 : 60)) / vp.logicalHeight;
        const frame = steam.draw(
          camera,
          time >= 42 ? coast : brass,
          time,
          left,
          top,
          width,
          height,
          empty,
          0,
          0,
          header,
        );
        // Keep the disc below chapter navigation even as the camera rises.
        const sea = getSkySeascape(env.sky);
        if (sea) {
          const topLimit = header + 0.04;
          sea.sunHeight = Math.min(sea.sunHeight, Math.max(0.075, sea.horizon - topLimit));
        }
        renderer.renderFrame(
          camera.getViewSnapshot(),
          vp,
          frame,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          steam.feathers,
        );
        dirty = false;
        return;
      }
      for (const item of current.sheet.items) item.restoreCrop();
      route.sample(ride);
      const focus = ride.era === 'rock' ? route.closeUp : 0;
      const zoom = 1 + focus * Math.min(0.09, Math.max(0, width / 505 - 1));
      const viewHeight = height / zoom;
      const viewWidth = (width * viewHeight) / height;
      const centerX = left + width / 2;
      const centerY = top + height / 2;
      const panX = focus * (308 - centerX);
      // Pull back around the tread so both contact points stay above the controls.
      const panY = (560 - centerY) * (1 - 1 / zoom);
      const marginX = (width - viewWidth) / 2,
        marginY = (height - viewHeight) / 2;
      target.x = centerX + Math.max(-marginX, Math.min(panX, marginX));
      target.y = -centerY - Math.max(-marginY, Math.min(panY, marginY));
      camera
        .setOrthoSize(viewHeight / 2)
        .setPosition(target.x, target.y, 5)
        .lookAt(target)
        .applyViewport(vp);
      if (ink < 1) current.background(ride, left, top, width, height);
      current.rider(ride, ink, Math.max(0, ride.travelTime - 14));
      if (ink > 0) {
        current.scroll?.(ride, left, top, width, height, ink, current.end);
        current.foreground?.(ride, left, top, width, height, ink);
      }
      const sprites = current.sheet.submit(
        ink === 1 ? current.start : 0,
        current.start,
        ink === 0 ? current.pose : current.start,
        ink === 0 ? current.end : current.sheet.items.length,
      );
      const frame =
        time > 26
          ? steam.draw(
              camera,
              brass,
              time,
              left,
              top,
              width,
              height,
              sprites,
              current.pose,
              current.end,
            )
          : sprites;
      if (finale) steam.reveal(sprites, clock, target.x, target.y, viewWidth, viewHeight);
      renderer.renderFrame(
        camera.getViewSnapshot(),
        vp,
        frame,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        time > 26 ? steam.feathers : [],
      );
      dirty = false;
    },
  };
}
