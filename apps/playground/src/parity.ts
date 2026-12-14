import { hologramControls } from './parity-hologram';
import { dissolveControls } from './parity-dissolve';
import { scatterControls } from './parity-scatter';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import type { IRenderBackend } from '@ure/renderer-core';
import { WebGL2Backend } from '@ure/renderer-webgl2';
import { openWebGpuSession } from '@ure/renderer-webgpu';
import { particleControls } from './parity-particles';
import { ribbonControls } from './parity-ribbon';
import { createOpticsScene } from './parity-optics';
import { createTerrainScene, surfaceSamples } from './parity-terrain';
import { createMeshScene, meshSamples } from './parity-mesh';
import { dynamicsControls } from './parity-dynamics';
import { drawScene, checkMarkers } from './parity-scene';

const mode = new URLSearchParams(location.search).get('mode');
const selected = mode === 'gl' || mode === 'gpu' ? mode : 'both';
function find<T extends Element>(selector: string, root: ParentNode = document): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error('Missing ' + selector);
  return element;
}
const mesh = find<HTMLInputElement>('#mesh');
const dynamics = dynamicsControls(find);
const optics = find<HTMLInputElement>('#optics');
const particles = particleControls(find);
const beams = ribbonControls(find);
optics.checked =
  particles.particleFx.checked ||
  beams.ribbon.checked ||
  new URLSearchParams(location.search).get('scene') === 'optics';
const effects = find<HTMLInputElement>('#effects');
const portal = find<HTMLInputElement>('#portal'),
  portalRim = find<HTMLInputElement>('#portalRim'),
  portalWarp = find<HTMLInputElement>('#portalWarp');
portal.checked = new URLSearchParams(location.search).get('scene') === 'portal';
effects.checked = portal.checked || new URLSearchParams(location.search).get('scene') === 'effects';
const ocean = find<HTMLInputElement>('#ocean');
const cascade = find<HTMLInputElement>('#cascade');
cascade.checked = new URLSearchParams(location.search).get('scene') === 'waterfall';
ocean.checked = cascade.checked || new URLSearchParams(location.search).get('scene') === 'ocean';
const ssr = find<HTMLInputElement>('#ssr');
ssr.checked = new URLSearchParams(location.search).get('scene') === 'ssr';
const decals = find<HTMLInputElement>('#decals');
const fogScene = new URLSearchParams(location.search).get('scene') === 'fog';
if (fogScene)
  for (const id of ['contact', 'fog', 'localMist', 'fogShadow'])
    find<HTMLInputElement>('#' + id).checked = true;
const hiz = find<HTMLInputElement>('#hiz');
hiz.checked = new URLSearchParams(location.search).get('scene') === 'hiz';
const surfaceDebug = find<HTMLInputElement>('#surface');
surfaceDebug.checked = new URLSearchParams(location.search).get('scene') === 'surface';
decals.checked =
  fogScene ||
  ssr.checked ||
  hiz.checked ||
  surfaceDebug.checked ||
  new URLSearchParams(location.search).get('scene') === 'decals';
if (effects.checked || ocean.checked || decals.checked) optics.checked = true;
const pool = find<HTMLInputElement>('#pool'),
  waves = find<HTMLInputElement>('#waves'),
  absorb = find<HTMLInputElement>('#absorb'),
  foam = find<HTMLInputElement>('#foam'),
  shield = find<HTMLInputElement>('#shield'),
  seam = find<HTMLInputElement>('#seam'),
  heat = find<HTMLInputElement>('#heat'),
  shock = find<HTMLInputElement>('#shock'),
  phase = find<HTMLInputElement>('#phase'),
  reduced = find<HTMLInputElement>('#reduced');
if (portal.checked) pool.checked = shield.checked = heat.checked = shock.checked = false;
const glass = find<HTMLInputElement>('#glass'),
  frost = find<HTMLInputElement>('#frost'),
  dispersion = find<HTMLInputElement>('#dispersion'),
  mist = find<HTMLInputElement>('#mist'),
  soft = find<HTMLInputElement>('#soft'),
  ortho = find<HTMLInputElement>('#ortho'),
  half = find<HTMLInputElement>('#half'),
  fallback = find<HTMLInputElement>('#fallback');
if (particles.particleFx.checked || beams.ribbon.checked) glass.checked = mist.checked = false;
const swapProbes = find<HTMLInputElement>('#swapProbes'),
  probes = find<HTMLInputElement>('#probes'),
  rebake = find<HTMLInputElement>('#rebake'),
  skyOcclusion = find<HTMLInputElement>('#skyOcclusion');
probes.checked = new URLSearchParams(location.search).get('scene') === 'gi';
function probeOptions() {
  return {
    swapProbes: swapProbes.checked,
    probes: probes.checked,
    rebake: rebake.checked,
    skyOcclusion: skyOcclusion.checked,
  };
}
const terrain = find<HTMLInputElement>('#terrain');
terrain.checked = new URLSearchParams(location.search).get('scene') === 'terrain';
const projectionControls = hologramControls(find);
const erosion = dissolveControls(find);
const scatter = scatterControls(find);
const meshPom = find<HTMLInputElement>('#meshPom'),
  fixedUv = find<HTMLInputElement>('#fixedUv'),
  noCavity = find<HTMLInputElement>('#noCavity'),
  noMicroShadow = find<HTMLInputElement>('#noMicroShadow'),
  flatRelief = find<HTMLInputElement>('#flatRelief'),
  wetStone = find<HTMLInputElement>('#wetStone'),
  tiledRelief = find<HTMLInputElement>('#tiledRelief');
const gradient = find<HTMLInputElement>('#gradient'),
  rim = find<HTMLInputElement>('#rim'),
  highlight = find<HTMLInputElement>('#highlight'),
  coat = find<HTMLInputElement>('#coat'),
  propMaps = find<HTMLInputElement>('#propMaps'),
  triplanar = find<HTMLInputElement>('#triplanar');
if (new URLSearchParams(location.search).get('scene') === 'parallax')
  meshPom.checked = propMaps.checked = true;
if (new URLSearchParams(location.search).get('scene') === 'stylized')
  gradient.checked = rim.checked = coat.checked = propMaps.checked = triplanar.checked = true;
const relief = find<HTMLInputElement>('#relief'),
  mips = find<HTMLInputElement>('#mips'),
  sky = find<HTMLInputElement>('#sky'),
  clouds = find<HTMLInputElement>('#clouds'),
  ambient = find<HTMLInputElement>('#ambient'),
  horizon = find<HTMLInputElement>('#horizon');
const post = find<HTMLInputElement>('#post'),
  bloom = find<HTMLInputElement>('#bloom'),
  fxaa = find<HTMLInputElement>('#fxaa'),
  grade = find<HTMLInputElement>('#grade'),
  lens = find<HTMLInputElement>('#lens'),
  reinhard = find<HTMLInputElement>('#reinhard');
const ao = find<HTMLInputElement>('#ao');
ao.checked = new URLSearchParams(location.search).get('scene') === 'gtao';
const dof = find<HTMLInputElement>('#dof'),
  farFocus = find<HTMLInputElement>('#farFocus'),
  dofOrtho = find<HTMLInputElement>('#dofOrtho');
dof.checked = new URLSearchParams(location.search).get('scene') === 'dof';
const taa = find<HTMLInputElement>('#taa'),
  cas = find<HTMLInputElement>('#cas'),
  motionVectors = find<HTMLInputElement>('#motionVectors'),
  panTaa = find<HTMLInputElement>('#panTaa');
taa.checked = new URLSearchParams(location.search).get('scene') === 'taa';
post.checked =
  dof.checked ||
  taa.checked ||
  ao.checked ||
  new URLSearchParams(location.search).get('scene') === 'post';
horizon.checked = post.checked || new URLSearchParams(location.search).get('scene') === 'sky';
if (horizon.checked) terrain.checked = true;
const biome = find<HTMLInputElement>('#biome');
const contrast = find<HTMLInputElement>('#contrast'),
  cliffs = find<HTMLInputElement>('#cliffs'),
  normals = find<HTMLInputElement>('#normals'),
  pom = find<HTMLInputElement>('#pom');
const texture = find<HTMLInputElement>('#texture');
const lit = find<HTMLInputElement>('#lit');
const polish = find<HTMLInputElement>('#polish');
const shift = find<HTMLInputElement>('#shift'),
  bend = find<HTMLInputElement>('#bend'),
  batchShadow = find<HTMLInputElement>('#batchShadow'),
  skinShadow = find<HTMLInputElement>('#skinShadow');
const extra = find<HTMLInputElement>('#extra');
const points = find<HTMLInputElement>('#points'),
  spot = find<HTMLInputElement>('#spot'),
  shadow = find<HTMLInputElement>('#shadow'),
  pcf = find<HTMLInputElement>('#pcf'),
  csm = find<HTMLInputElement>('#csm');
function updateGuide() {
  const dynamicsGuide = dynamics.update(mesh.checked && !optics.checked && !terrain.checked);
  const showDynamics = !!dynamicsGuide;
  find<HTMLElement>('#optics-option').hidden = !mesh.checked || showDynamics;
  const showOptics = mesh.checked && optics.checked;
  find<HTMLElement>('#decals-option').hidden = !showOptics || effects.checked || ocean.checked;
  find<HTMLElement>('#decals-controls').hidden = !showOptics || !decals.checked;
  find<HTMLElement>('#ocean-option').hidden = !showOptics || effects.checked || decals.checked;
  find<HTMLElement>('#ocean-controls').hidden = !showOptics || !ocean.checked;
  find<HTMLElement>('#effects-option').hidden = !showOptics || ocean.checked || decals.checked;
  find<HTMLElement>('#effects-controls').hidden = !showOptics || !effects.checked;
  find<HTMLElement>('#optics-controls').hidden =
    !showOptics || effects.checked || ocean.checked || decals.checked;
  waves.disabled = absorb.disabled = !pool.checked;
  foam.disabled = !pool.checked || reduced.checked;
  seam.disabled = !shield.checked || reduced.checked;
  portalRim.disabled = portalWarp.disabled = !portal.checked;
  phase.disabled = !portal.checked && !heat.checked && !pool.checked && !shield.checked;
  find<HTMLElement>('#gi-controls').hidden = !mesh.checked || optics.checked || showDynamics;
  swapProbes.disabled = rebake.disabled = skyOcclusion.disabled = !probes.checked;
  find<HTMLElement>('#terrain-option').hidden = !mesh.checked || optics.checked || showDynamics;
  particles.update(fallback.checked);
  beams.update(fallback.checked);
  soft.disabled = !mist.checked || fallback.checked;
  frost.disabled = half.disabled = !glass.checked || fallback.checked;
  dispersion.disabled = !glass.checked || half.checked || fallback.checked;
  find<HTMLElement>('#terrain-controls').hidden =
    !mesh.checked || !terrain.checked || optics.checked;
  const hideMeshControls = !mesh.checked || terrain.checked || optics.checked || showDynamics;
  find<HTMLElement>('#material-controls').hidden = hideMeshControls;
  find<HTMLElement>('#line-controls').hidden = mesh.checked;
  find<HTMLElement>('#motion-controls').hidden = hideMeshControls;
  batchShadow.disabled = skinShadow.disabled = !lit.checked || !shadow.checked;
  find<HTMLInputElement>('#terrainSurface').disabled = !post.checked;
  dof.disabled = taa.disabled = !post.checked;
  farFocus.disabled = dofOrtho.disabled = dof.disabled || !dof.checked;
  cas.disabled = motionVectors.disabled = panTaa.disabled = taa.disabled || !taa.checked;
  ao.disabled = !post.checked || find<HTMLInputElement>('#terrainSurface').checked;
  find<HTMLElement>('#ao-controls').hidden = ao.disabled || !ao.checked;
  grade.disabled =
    lens.disabled =
    reinhard.disabled =
    bloom.disabled =
    fxaa.disabled =
      !post.checked;
  fxaa.disabled = !post.checked || taa.checked;
  find<HTMLInputElement>('#submerged').disabled = !find<HTMLInputElement>('#dive').checked;
  find<HTMLInputElement>('#rapid').disabled = find<HTMLInputElement>('#spray').disabled =
    !cascade.checked;
  find<HTMLInputElement>('#pulse').disabled = !find<HTMLInputElement>('#wake').checked;
  clouds.disabled = !sky.checked;
  projectionControls.update(lit.checked);
  erosion.update(lit, shadow);
  scatter.update(lit.checked);
  meshPom.disabled = !lit.checked;
  fixedUv.disabled =
    noCavity.disabled =
    noMicroShadow.disabled =
    flatRelief.disabled =
    wetStone.disabled =
    tiledRelief.disabled =
      !lit.checked || !meshPom.checked || (triplanar.checked && propMaps.checked);
  triplanar.disabled = !lit.checked || !propMaps.checked;
  gradient.disabled =
    rim.disabled =
    highlight.disabled =
    coat.disabled =
    propMaps.disabled =
    relief.disabled =
    polish.disabled =
      !lit.checked;
  extra.disabled = points.disabled = spot.disabled = shadow.disabled = !lit.checked;
  pcf.disabled = csm.disabled = !lit.checked || !shadow.checked;
  surfaceDebug.disabled = hiz.checked;
  find<HTMLElement>('#ssr-controls').hidden = !ssr.checked;
  find<HTMLElement>('#stamp-controls').hidden = ssr.checked;
  if (showDynamics) {
    find('#guide').textContent = dynamicsGuide;
    return;
  }
  find('#guide').textContent =
    showOptics && decals.checked
      ? ssr.checked
        ? '观察发光立柱在地面的倒影。开启湿石板后切换积水分布，对照局部反射与表面亮度。'
        : hiz.checked
          ? '四个象限从左上到右下依次显示深度第 0 至 3 级。切换投影和台阶检查遮挡。'
          : find<HTMLInputElement>('#fog').checked
            ? '观察柱脚接触阴影与台阶后的雾。切换「仅散射」可单独检查光束和局部雾。'
            : surfaceDebug.checked
              ? '左侧显示世界法线，右侧绿色表示光滑度，紫色表示反射权重。观察焦痕和水洼。'
              : '上排为纹理、符文、焦痕、裂纹和水洼，下排为冲击环、冰霜、移动、选中和方向指示。观察符文跨台阶的投影与立柱对选中环的遮挡。'
      : showOptics && ocean.checked
        ? '观察浅滩泡沫、波峰与海床焦散。潜入水下后可开关水下合成，检查水面透光范围和远处雾化。'
        : showOptics && effects.checked
          ? '左侧观察护盾与立柱的相交高亮，前景观察水深、泡沫和焦散。右侧热浪和冲击波应被立柱遮挡。半分辨率折射不采样场景深度。'
          : showOptics
            ? '左侧观察棋盘折射、色散和前景遮挡，右侧观察雾粒子与立柱交界。软粒子会请求全分辨率深度，关闭深度淡出可测半分辨率折射。'
            : mesh.checked && terrain.checked
              ? !ao.disabled && ao.checked
                ? '观察岩壁底部和地形凹陷。切换「仅遮蔽」查看灰度结果，深色表示遮蔽更强。'
                : horizon.checked
                  ? '观察日轮、云层和山脊边缘。切换 HDR 后处理后，可分别对照泛光、抗锯齿、调色与镜头效果。'
                  : '观察坡面岩层和前景石板。切换高度混合、投影、法线和视差，比较两个后端的接缝与凹凸细节。'
              : mesh.checked
                ? '上方 11 个彩色方块共用一次实例绘制，下方金色网格由两个关节驱动。切换姿态和投影，检查墙面上的阴影。'
                : '同一正交相机与线框。关闭深度测试后，右下应出现红色色块。';
}
updateGuide();
const controls = find<HTMLElement>('nav');
controls.addEventListener('change', updateGuide);
const wire = find<HTMLInputElement>('#wire');
const depth = find<HTMLInputElement>('#depth');
for (const link of document.querySelectorAll('nav a')) {
  if (link.getAttribute('href') === '?mode=' + selected) link.setAttribute('aria-current', 'page');
}
find<HTMLButtonElement>('button').onclick = () => location.reload();

const difference = find<HTMLElement>('#difference');
function compare() {
  difference.textContent = '';
  if (!mesh.checked || selected !== 'both') return;
  const [a, b] = document.querySelectorAll<HTMLElement>('article[data-state="pass"]');
  if (!a?.dataset.samples || !b?.dataset.samples) return;
  const reference = a.dataset.samples.split(',').map(Number);
  const candidate = b.dataset.samples.split(',').map(Number);
  const error = Math.max(...reference.map((v, i) => Math.abs(v - (candidate[i] ?? NaN))));
  difference.style.color = error <= 10 ? '#65e2c0' : '#ff927d';
  difference.textContent =
    '18 个采样点 · RGB 最大通道差 ' +
    error +
    ' / 255 · ' +
    (error <= 10 ? '在容差内' : '超过容差 10');
}
async function mount(name: 'WebGPU' | 'WebGL2') {
  const panel = document.createElement('article');
  panel.innerHTML = '<div><strong></strong><output>初始化中</output></div><canvas></canvas><p></p>';
  find('strong', panel).textContent = name;
  find('main').append(panel);
  const output = find('output', panel);
  const details = find('p', panel);
  const image = find<HTMLCanvasElement>('canvas', panel);
  const surface = document.createElement('canvas');
  const ctx = image.getContext('2d', { willReadFrequently: true });
  let failed = false;
  function fail(reason: unknown) {
    if (failed) return;
    failed = true;
    panel.dataset.state = 'fail';
    compare();
    output.textContent = '未通过';
    details.textContent = reason instanceof Error ? reason.message : String(reason);
  }
  const timeout = setTimeout(() => fail('初始化或首帧验证超时，请检查浏览器的图形支持。'), 12000);
  try {
    if (!ctx) throw new Error('无法创建回读画布');
    const session = name === 'WebGPU' ? await openWebGpuSession(surface, fail) : null;
    if (failed) {
      session?.dispose();
      return;
    }
    const backend: IRenderBackend =
      session?.backend ??
      new WebGL2Backend({
        canvas: surface,
        contextAttributes: { antialias: false, alpha: false, depth: true },
      });
    backend.onContextLost(() => fail('图形设备已丢失，请重新检测。'));
    let scene: ReturnType<typeof createMeshScene> | undefined;
    let dynamicScene: ReturnType<typeof dynamics.create> | undefined;
    let optical: ReturnType<typeof createOpticsScene> | undefined;
    let ridge: ReturnType<typeof createTerrainScene> | undefined;
    let busy = false;
    let dirty = false;
    function frame() {
      if (!ctx) return;
      if (!scene && !dynamicScene) backend.initialize(new CapabilityRegistry());
      if (mesh.checked && dynamics.enabled) {
        if (!dynamicScene) {
          scene?.dispose();
          scene = undefined;
          optical?.dispose();
          optical = undefined;
          ridge?.dispose();
          ridge = undefined;
          dynamicScene = dynamics.create(backend);
        }
      } else if (!scene) {
        dynamicScene?.dispose();
        dynamicScene = undefined;
        scene = createMeshScene(backend);
      }
      const viewport = computeViewportMetrics(
        {
          logicalWidth: image.clientWidth,
          logicalHeight: image.clientHeight,
          devicePixelRatio: globalThis.devicePixelRatio,
        },
        QUALITY_PRESETS.balanced,
      );
      const { physicalWidth: w, physicalHeight: h } = viewport;
      if (surface.width !== w || surface.height !== h) {
        surface.width = w;
        surface.height = h;
      }
      image.width = w;
      image.height = h;
      if (dynamicScene) {
        dynamicScene.draw(viewport);
      } else if (mesh.checked && optics.checked) {
        ridge?.dispose();
        ridge = undefined;
        optical ??= createOpticsScene(backend);
        if (decals.checked && ssr.checked)
          optical.reflections(
            viewport,
            find<HTMLInputElement>('#reflect').checked,
            find<HTMLInputElement>('#only').checked,
            find<HTMLInputElement>('#accelerate').checked,
            find<HTMLInputElement>('#traceHalf').checked,
            find<HTMLInputElement>('#gloss').checked,
            find<HTMLInputElement>('#panMirror').checked,
            find<HTMLInputElement>('#rain').checked,
            find<HTMLInputElement>('#patchy').checked,
          );
        else if (decals.checked)
          optical.decals(viewport, {
            contact: find<HTMLInputElement>('#contact').checked,
            stampAo: find<HTMLInputElement>('#stampAo').checked,
            fog: find<HTMLInputElement>('#fog').checked,
            fogOnly: find<HTMLInputElement>('#fogOnly').checked,
            localMist: find<HTMLInputElement>('#localMist').checked,
            analytic: find<HTMLInputElement>('#analytic').checked,
            fogShadow: find<HTMLInputElement>('#fogShadow').checked,
            fogCsm: find<HTMLInputElement>('#fogCsm').checked,
            hiz: hiz.checked,
            surface: surfaceDebug.checked,
            wet: find<HTMLInputElement>('#wet').checked,
            smooth: find<HTMLInputElement>('#smooth').checked,
            stampTexture: find<HTMLInputElement>('#stampTexture').checked,
            marks: find<HTMLInputElement>('#marks').checked,
            indicators: find<HTMLInputElement>('#indicators').checked,
            stepBlock: find<HTMLInputElement>('#stepBlock').checked,
            decalTime: find<HTMLInputElement>('#decalTime').checked,
            decalFade: find<HTMLInputElement>('#decalFade').checked,
            decalOrtho: find<HTMLInputElement>('#decalOrtho').checked,
          });
        else if (ocean.checked)
          optical.ocean(viewport, {
            seaSurface: find<HTMLInputElement>('#seaSurface').checked,
            cascade: find<HTMLInputElement>('#cascade').checked,
            rapid: find<HTMLInputElement>('#rapid').checked,
            spray: find<HTMLInputElement>('#spray').checked,
            veil: find<HTMLInputElement>('#veil').checked,
            pulse: find<HTMLInputElement>('#pulse').checked,
            wake: find<HTMLInputElement>('#wake').checked,
            swell: find<HTMLInputElement>('#swell').checked,
            ripples: find<HTMLInputElement>('#ripples').checked,
            whitecaps: find<HTMLInputElement>('#whitecaps').checked,
            shoreline: find<HTMLInputElement>('#shoreline').checked,
            caustics: find<HTMLInputElement>('#caustics').checked,
            reflection: find<HTMLInputElement>('#reflection').checked,
            advance: find<HTMLInputElement>('#advance').checked,
            dive: find<HTMLInputElement>('#dive').checked,
            submerged: find<HTMLInputElement>('#submerged').checked,
          });
        else if (effects.checked)
          optical.effects(viewport, {
            pool: pool.checked,
            waves: waves.checked,
            absorb: absorb.checked,
            foam: foam.checked,
            portal: portal.checked,
            portalRim: portalRim.checked,
            portalWarp: portalWarp.checked,
            shield: shield.checked,
            seam: seam.checked,
            heat: heat.checked,
            shock: shock.checked,
            phase: phase.checked,
            reduced: reduced.checked,
          });
        else
          optical.draw(viewport, {
            glass: glass.checked,
            frost: frost.checked,
            dispersion: dispersion.checked,
            ...particles.read(),
            ...beams.read(),
            mist: mist.checked,
            soft: soft.checked,
            ortho: ortho.checked,
            half: half.checked,
            fallback: fallback.checked,
          });
      } else if (mesh.checked && terrain.checked) {
        optical?.dispose();
        optical = undefined;
        ridge ??= createTerrainScene(backend);
        ridge.draw(
          viewport,
          {
            fogMask: find<HTMLInputElement>('#fogMask').checked,
            contrast: contrast.checked,
            cliffs: cliffs.checked,
            normals: normals.checked,
            pom: pom.checked,
            biome: biome.checked,
            mips: mips.checked,
            horizon: horizon.checked,
            sky: sky.checked,
            clouds: clouds.checked,
            ambient: ambient.checked,
          },
          {
            ...probeOptions(),
            dof: dof.checked,
            farFocus: farFocus.checked,
            dofOrtho: dofOrtho.checked,
            taa: taa.checked,
            cas: cas.checked,
            motion: motionVectors.checked,
            pan: panTaa.checked,
            ao: ao.checked,
            aoOnly: find<HTMLInputElement>('#aoOnly').checked,
            multibounce: find<HTMLInputElement>('#multibounce').checked,
            terrainSurface: find<HTMLInputElement>('#terrainSurface').checked,
            aoRadius: find<HTMLInputElement>('#aoRadius').checked,
            enabled: post.checked,
            bloom: bloom.checked,
            fxaa: fxaa.checked,
            grade: grade.checked,
            lens: lens.checked,
            reinhard: reinhard.checked,
          },
        );
      } else if (mesh.checked && scene)
        scene.draw(viewport, texture.checked, lit.checked, polish.checked, {
          ...probeOptions(),
          ...projectionControls.read(),
          ...erosion.read(),
          ...scatter.read(),
          meshPom: meshPom.checked,
          fixedUv: fixedUv.checked,
          noCavity: noCavity.checked,
          noMicroShadow: noMicroShadow.checked,
          flatRelief: flatRelief.checked,
          wetStone: wetStone.checked,
          tiledRelief: tiledRelief.checked,
          gradient: gradient.checked,
          rim: rim.checked,
          highlight: highlight.checked,
          coat: coat.checked,
          propMaps: propMaps.checked,
          triplanar: triplanar.checked,
          relief: relief.checked,
          shift: shift.checked,
          bend: bend.checked,
          batchShadow: batchShadow.checked,
          skinShadow: skinShadow.checked,
          extra: extra.checked,
          points: points.checked,
          spot: spot.checked,
          shadow: shadow.checked,
          pcf: pcf.checked,
          csm: csm.checked,
        });
      else drawScene(backend, viewport, wire.checked, depth.checked);
      ctx.drawImage(surface, 0, 0);
      if (mesh.checked)
        panel.dataset.samples = (
          dynamicScene ||
          terrain.checked ||
          optics.checked ||
          (lit.checked && (erosion.dissolve.checked || projectionControls.hologram.checked))
            ? surfaceSamples(ctx)
            : meshSamples(ctx, texture.checked)
        ).join(',');
      else {
        delete panel.dataset.samples;
        checkMarkers(ctx, depth.checked, wire.checked);
      }
      details.textContent = [w + ' × ' + h, backend.clipDepth, session?.adapter]
        .filter(Boolean)
        .join('  ·  ');
    }
    async function render() {
      if (failed) return;
      if (busy) {
        dirty = true;
        return;
      }
      busy = true;
      panel.dataset.state = 'pending';
      compare();
      output.textContent = '检测中';
      try {
        if (session) await session.validate(frame);
        else frame();
        if (!failed) {
          output.textContent = mesh.checked ? '18 / 18 通过' : '5 / 5 通过';
          panel.dataset.state = 'pass';
          compare();
        }
      } catch (err) {
        fail(err);
      } finally {
        clearTimeout(timeout);
        busy = false;
        if (dirty) {
          dirty = false;
          void render();
        }
      }
    }
    const observer = new ResizeObserver(() => void render());
    observer.observe(image);
    controls.addEventListener('change', render);
    globalThis.addEventListener('pagehide', (event) => {
      if (event.persisted) return;
      observer.disconnect();
      controls.removeEventListener('change', render);
      optical?.dispose();
      ridge?.dispose();
      dynamicScene?.dispose();
      scene?.dispose();
      if (session) session.dispose();
      else backend.dispose();
    });
    await render();
  } catch (err) {
    clearTimeout(timeout);
    fail(err);
  }
}

if (selected !== 'gpu') void mount('WebGL2');
if (selected !== 'gl') void mount('WebGPU');
