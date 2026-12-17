import './style.css';
import { radio, defaults } from './radio';
import { setup, type RadioBackendMode } from './views';

function element<E extends HTMLElement = HTMLElement>(selector: string) {
  const value = document.querySelector<E>(selector);
  if (!value) throw Error('Missing ' + selector);
  return value;
}
const stage = element('main');
const status = element<HTMLElement>('#status');
const input = (id: string) => element<HTMLInputElement>('#' + id);
const seven = element<HTMLCanvasElement>('#seven');
const three = element<HTMLCanvasElement>('#three');
function viewport() {
  const rect = (stage.className === 'seven' ? seven : three).getBoundingClientRect();
  return {
    logicalWidth: Math.max(1, Math.round(rect.width)),
    logicalHeight: Math.max(1, Math.round(rect.height)),
    devicePixelRatio: Math.min(devicePixelRatio, 2),
  };
}
async function start() {
  const parts = radio(),
    s = { ...defaults };
  const queryBackend = new URLSearchParams(location.search).get('backend');
  const backendMode: RadioBackendMode =
    queryBackend === 'webgpu' || queryBackend === 'auto' ? queryBackend : 'webgl2';
  let draw = () => {};
  const view = await setup(seven, three, parts, viewport(), {
    backend: backendMode,
    onStatusChange(ev) {
      if (ev.state === 'lost' || ev.state === 'recovering') {
        status.textContent = `${ev.backendId.toUpperCase()} 上下文恢复中…`;
      } else if (ev.state === 'failed') {
        status.textContent = '图形上下文恢复失败，请刷新页面';
      } else if (ev.state === 'ready') {
        status.textContent = '';
        draw();
      }
    },
  });
  const count = parts.reduce((n, p) => n + p.geometry.getAttribute('position').count / 3, 0);
  let pending = 0;
  draw = function requestDraw() {
    if (!pending)
      pending = requestAnimationFrame(() => {
        pending = 0;
        view.render(s, input('studio').checked, stage.className);
      });
  };
  function resize() {
    const vp = view.resize(viewport());
    element('#res').textContent =
      vp.physicalWidth + ' × ' + vp.physicalHeight + ' · ' + count.toLocaleString() + ' △';
    draw();
  }
  function update() {
    s.shadow = input('shadow').checked;
    element('#note').textContent = input('studio').checked
      ? '环境对照 · A 使用 RoomEnvironment 预过滤贴图，B 使用解析反射。两者间接光模型不同。'
      : '基础对照 · 相同网格、相机、方向光和半球漫反射。关闭环境镜面反射、色调映射与抗锯齿。';
    draw();
  }
  const sliders = [
    ['light', '光源角度', -150, 150, 1],
    ['power', '主光强度', 0, 5, 0.1],
    ['fill', '环境亮度', 0, 1, 0.01],
    ['rough', '外壳粗糙度', 0.06, 1, 0.01],
  ] as const;
  const resets: (() => void)[] = [];
  for (const [key, label, min, max, step] of sliders) {
    const row = document.createElement('label'),
      range = document.createElement('input'),
      out = document.createElement('output');
    row.textContent = label;
    range.type = 'range';
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);
    range.setAttribute('aria-label', label);
    const sync = () => {
      range.value = String(s[key]);
      out.textContent = key === 'light' ? s[key] + '°' : s[key].toFixed(2);
    };
    range.oninput = () => {
      s[key] = range.valueAsNumber;
      sync();
      draw();
    };
    sync();
    resets.push(sync);
    row.append(out, range);
    element('#sliders').append(row);
  }
  input('studio').onchange = input('shadow').onchange = update;
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-mode]');
  for (const button of buttons)
    button.onclick = () => {
      stage.className = button.dataset.mode ?? 'pair';
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
      resize();
    };
  const split = input('split');
  split.oninput = () => stage.style.setProperty('--cut', split.value + '%');
  element<HTMLButtonElement>('#reset').onclick = () => {
    Object.assign(s, defaults);
    input('shadow').checked = true;
    input('studio').checked = false;
    split.value = '50';
    stage.style.setProperty('--cut', '50%');
    for (const reset of resets) reset();
    update();
  };
  for (const canvas of [three, seven]) {
    let x = 0,
      y = 0;
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      x = e.clientX;
      y = e.clientY;
    };
    canvas.onpointermove = (e) => {
      if (!canvas.hasPointerCapture(e.pointerId)) return;
      s.yaw -= (e.clientX - x) * 0.38;
      s.elevation = Math.max(6, Math.min(75, s.elevation + (e.clientY - y) * 0.3));
      x = e.clientX;
      y = e.clientY;
      draw();
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      s.zoom = Math.max(0.68, Math.min(1.65, s.zoom * Math.exp(-e.deltaY * 0.001)));
      draw();
    };
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  window.addEventListener('resize', resize);
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      observer.disconnect();
      cancelAnimationFrame(pending);
      view.dispose();
    }
  });
  update();
  resize();
  view.render(s, false, stage.className);
  status.textContent = '';
}
void start().catch((error) => {
  status.textContent = String(error);
  console.error(error);
});
