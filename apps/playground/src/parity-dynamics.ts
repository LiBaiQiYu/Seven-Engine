import type { ViewportMetrics } from '@ure/core';
import type { IRenderBackend } from '@ure/renderer-core';
import { createClothScene } from './parity-cloth';
import { createGrassScene } from './parity-grass';
import { createTreeScene } from './parity-trees';

export function dynamicsControls(find: <T extends Element>(selector: string) => T) {
  const input = (id: string) => find<HTMLInputElement>('#' + id);
  const cloth = input('cloth'),
    trees = input('trees');
  const selected = new URLSearchParams(location.search).get('scene');
  const grass = input('grass');
  grass.checked = selected === 'grass';
  cloth.checked = selected === 'cloth';
  trees.checked = selected === 'trees';
  const clothWind = input('clothWind'),
    clothLater = input('clothLater');
  const clothShadow = input('clothShadow'),
    clothCsm = input('clothCsm');
  const wind = input('treeWind'),
    time = input('treeTime'),
    pulse = input('treePulse');
  const pair = input('treePair'),
    still = input('treeStill');
  const shadow = input('treeShadow'),
    csm = input('treeCsm');
  return {
    get enabled() {
      return grass.checked || cloth.checked || trees.checked;
    },
    update(available: boolean) {
      find<HTMLElement>('#trees-option').hidden = !available || cloth.checked || grass.checked;
      find<HTMLElement>('#grass-option').hidden = !available || cloth.checked || trees.checked;
      find<HTMLElement>('#grass-controls').hidden = !available || !grass.checked;
      find<HTMLElement>('#cloth-option').hidden = !available || trees.checked || grass.checked;
      find<HTMLElement>('#cloth-controls').hidden = !available || !cloth.checked;
      find<HTMLElement>('#trees-controls').hidden = !available || !trees.checked;
      input('grassDrift').disabled = !input('grassCloud').checked;
      input('grassTime').disabled = input('grassPulse').disabled = !input('grassWind').checked;
      input('grassCsm').disabled = !input('grassShadow').checked;
      clothLater.disabled = !clothWind.checked;
      clothCsm.disabled = !clothShadow.checked;
      time.disabled = pulse.disabled = still.disabled = !wind.checked;
      pair.disabled = !wind.checked || still.checked;
      input('treeDrift').disabled = !input('treeCloud').checked;
      csm.disabled = !shadow.checked;
      if (!available) return '';
      if (grass.checked)
        return '切换风场、踩踏和阵风，观察草叶的弯曲与透光。石柱投影可切换单图和级联阴影。';
      if (trees.checked)
        return '左侧橡树单独绘制，右侧两棵松树共用实例批次。推进风动、叠加局部阵风，观察树冠和背板投影。';
      return cloth.checked
        ? '布料顶边固定。开关风场或推进风动，观察下摆、褶皱与墙面投影，再切换单图和级联阴影。'
        : '';
    },
    create(backend: IRenderBackend) {
      if (grass.checked) return createGrassScene(backend, (name) => input('grass' + name).checked);
      if (trees.checked) {
        const scene = createTreeScene(backend);
        return {
          draw: (vp: ViewportMetrics) =>
            scene.draw(
              vp,
              wind.checked,
              time.checked,
              pulse.checked,
              pair.checked,
              still.checked,
              shadow.checked,
              csm.checked,
              input('treeCloud').checked,
              input('treeDrift').checked,
            ),
          dispose: scene.dispose,
        };
      }
      const scene = createClothScene(backend);
      return {
        draw: (vp: ViewportMetrics) =>
          scene.draw(
            vp,
            clothWind.checked,
            clothLater.checked,
            clothShadow.checked,
            clothCsm.checked,
          ),
        dispose: scene.dispose,
      };
    },
  };
}
