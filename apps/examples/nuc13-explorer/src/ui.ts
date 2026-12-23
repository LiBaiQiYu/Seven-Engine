import { CAMERAS, PART_BY_ID, PARTS, STATES } from './data';

const CAT_NAME: Readonly<Record<string, string>> = {
  frame: '内部框架',
  shell: '外壳',
  core: '核心模块',
  cooling: '散热系统',
  power: '供电模组',
  storage: '存储 / 其他',
};
const CAT_ORDER = ['shell', 'core', 'cooling', 'power', 'storage', 'frame'] as const;

export interface AppState {
  stateId: number;
  camId: string;
  out: string[];
  explode: boolean;
  isolate: string[] | null;
  selected: string | null;
  hover: string | null;
  mode: 'product' | 'engineer';
  speed: number;
  airflow: boolean;
  xray: boolean;
  dof: boolean;
  backend: string;
  iblBackend: string;
}

export interface UIActions {
  setMode(mode: 'product' | 'engineer'): void;
  setCamera(id: string): void;
  setState(id: number): void;
  toggleOut(id: string): void;
  select(id: string | null): void;
  isolate(ids: string[] | null): void;
  setExplode(on: boolean): void;
  resetView(): void;
  setSpeed(v: number): void;
  setAirflow(v: boolean): void;
  setXray(v: boolean): void;
  setDof(v: boolean): void;
  switchBackend(target: 'webgpu' | 'webgl2'): void;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | ((e: Event) => void)> | null,
  ...kids: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v === undefined) continue;
      if (k === 'class' && typeof v === 'string') e.className = v;
      else if (k === 'text' && typeof v === 'string') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (typeof v === 'string') e.setAttribute(k, v);
    }
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
}

type DrawerTab = 'states' | 'cams' | 'parts';

export function createUI(host: HTMLElement, app: UIActions): { refresh(s: AppState): void } {
  const ui = h('div', { id: 'ui' });

  /* ---------- floating top HUD header ---------- */
  const backendGpu = h('button', { onclick: () => app.switchBackend('webgpu'), text: 'WebGPU' });
  const backendGl2 = h('button', { onclick: () => app.switchBackend('webgl2'), text: 'WebGL2' });
  const modeProduct = h('button', {
    class: 'on',
    onclick: () => app.setMode('product'),
    text: '影棚',
  });
  const modeEngineer = h('button', { onclick: () => app.setMode('engineer'), text: '工程' });
  const iblPill = h('span', { class: 'hud-pill', text: 'COMPUTE IBL' });
  const collapseBtn = h('button', {
    id: 'collapse',
    class: 'hud-icon-btn',
    title: '收起 / 展开悬浮面板',
    text: 'HUD',
    onclick: () => ui.classList.toggle('folded'),
  });

  const topbar = h(
    'header',
    { id: 'topbar' },
    h(
      'div',
      { class: 'glass hud-brand' },
      h(
        'div',
        { class: 'brand-title' },
        h('span', { class: 'status-dot' }),
        h('b', { text: 'INTEL NUC 13 EXTREME' }),
        h('span', { class: 'brand-tag', text: 'RAPTOR CANYON' }),
      ),
      h(
        'div',
        { class: 'brand-sub' },
        h('span', { text: 'Seven Engine 双后端 3D 拆解' }),
        h('span', { class: 'sep', text: '·' }),
        h('span', { class: 'credit-inline', text: '模型设计来源于 MiniMax M4 模型实现' }),
      ),
    ),
    h(
      'div',
      { class: 'glass hud-controls' },
      iblPill,
      h('div', { class: 'seg', title: '切换渲染后端' }, backendGpu, backendGl2),
      h('div', { class: 'seg', title: '切换视觉模式' }, modeProduct, modeEngineer),
      collapseBtn,
    ),
  );

  /* ---------- floating airflow legend (shown only when airflow active) ---------- */
  const airflowHud = h(
    'div',
    { id: 'airflow-legend', class: 'glass' },
    h('span', { class: 'af-dot cool' }),
    h('span', { text: '冷空气进风' }),
    h('span', { class: 'af-bar' }),
    h('span', { text: '热空气排出' }),
    h('span', { class: 'af-dot warm' }),
    h('span', { class: 'af-note', text: '示意风道 · 非 CFD' }),
  );

  /* ---------- floating left glass drawer (tabbed) ---------- */
  let activeTab: DrawerTab = 'states';
  const tabBtns = new Map<DrawerTab, HTMLButtonElement>();
  const tabPanes = new Map<DrawerTab, HTMLDivElement>();
  const tabsHeader = h('div', { class: 'drawer-tabs' });

  const setTab = (tab: DrawerTab): void => {
    activeTab = tab;
    for (const [k, btn] of tabBtns) btn.classList.toggle('on', k === tab);
    for (const [k, pane] of tabPanes) pane.classList.toggle('active', k === tab);
  };

  for (const [id, label] of [
    ['states', '拆解 · 10'],
    ['cams', '机位 · 11'],
    ['parts', '部件 · 19'],
  ] as const) {
    const btn = h('button', {
      class: id === activeTab ? 'tab on' : 'tab',
      text: label,
      onclick: () => setTab(id),
    });
    tabBtns.set(id, btn);
    tabsHeader.append(btn);
  }

  // Tab 1: States
  const stateBtns = new Map<number, HTMLButtonElement>();
  const statesGrid = h('div', { class: 'grid2' });
  for (const s of STATES) {
    const b = h(
      'button',
      { class: 'st', onclick: () => app.setState(s.id), title: s.desc },
      h('i', { text: String(s.id).padStart(2, '0') }),
      h('span', { text: s.name }),
    );
    stateBtns.set(s.id, b);
    statesGrid.append(b);
  }
  const stateDesc = h('div', { class: 'state-desc' });
  const statesPane = h('div', { class: 'pane active' }, statesGrid, stateDesc);
  tabPanes.set('states', statesPane);

  // Tab 2: Cameras
  const camBtns = new Map<string, HTMLButtonElement>();
  const camsGrid = h('div', { class: 'chips' });
  for (const c of CAMERAS) {
    if (c.extra) continue;
    const b = h('button', { class: 'chip', onclick: () => app.setCamera(c.id), text: c.name });
    camBtns.set(c.id, b);
    camsGrid.append(b);
  }
  const camsPane = h(
    'div',
    { class: 'pane' },
    h('div', { class: 'pane-cap', text: '预设机位视角' }),
    camsGrid,
    h(
      'div',
      { class: 'pane-tip' },
      h('b', { text: '操作提示' }),
      h('p', { text: '左键拖拽旋转 · 滚轮缩放 · 右键或 Shift+拖拽平移 · 双指捏合缩放' }),
    ),
  );
  tabPanes.set('cams', camsPane);

  // Tab 3: Parts
  const partRows = new Map<string, { row: HTMLDivElement; out: HTMLButtonElement }>();
  const partsList = h('div', { class: 'parts' });
  for (const cat of CAT_ORDER) {
    const list = PARTS.filter((p) => p.cat === cat);
    if (!list.length) continue;
    partsList.append(h('div', { class: 'cat', text: CAT_NAME[cat] ?? cat }));
    for (const p of list) {
      const out = h('button', {
        class: 'mini',
        title: p.fixed ? '基准部件不可拆卸' : '拆下 / 装回',
        text: p.fixed ? 'LOCK' : '拆',
      });
      out.addEventListener('click', (e) => {
        e.stopPropagation();
        app.toggleOut(p.id);
      });
      const row = h(
        'div',
        { class: 'row', onclick: () => app.select(p.id) },
        h('span', { class: 'nm', text: p.name }),
        p.schematic || p.note ? h('em', { text: '示意' }) : null,
        out,
      );
      partRows.set(p.id, { row, out });
      partsList.append(row);
    }
  }
  const partsPane = h('div', { class: 'pane' }, partsList);
  tabPanes.set('parts', partsPane);

  const left = h(
    'aside',
    { id: 'left', class: 'glass corner-hud' },
    tabsHeader,
    h('div', { class: 'drawer-body' }, statesPane, camsPane, partsPane),
  );

  /* ---------- floating right inspector card (auto-sizing) ---------- */
  const infoBody = h('div', { class: 'inspector-body' });
  const infoEl = h('aside', { id: 'right', class: 'glass corner-hud' }, infoBody);
  const setInfo = (id: string | null): void => {
    infoBody.replaceChildren();
    const p = id ? PART_BY_ID[id] : undefined;
    if (!p) {
      infoBody.append(
        h(
          'div',
          { class: 'empty' },
          h('div', { class: 'kick', text: 'INSPECTOR · STANDBY' }),
          h('b', { text: '点击部件检视结构' }),
          h('p', { text: '在 3D 场景直接点选，或在左侧「部件」列表中查看规格与单独隔离。' }),
          h(
            'div',
            { class: 'credit-box' },
            h('span', { class: 'credit-label', text: 'MODEL DESIGN SOURCE' }),
            h('span', { text: '模型设计来源于 MiniMax M4 模型实现' }),
          ),
        ),
      );
      return;
    }
    const kids: Node[] = [
      h('div', { class: 'kick', text: CAT_NAME[p.cat] ?? p.cat }),
      h('h2', { text: p.name }),
      h('div', { class: 'en', text: p.en }),
      h('p', { class: 'desc', text: p.desc }),
    ];
    if (p.specs.length) {
      const dl = h('dl', null);
      for (const [k, v] of p.specs) dl.append(h('dt', { text: k }), h('dd', { text: v }));
      kids.push(h('h4', { text: '规格参数' }), dl);
    }
    if (p.note) kids.push(h('p', { class: 'note' }, h('b', { text: '示意 · ' }), p.note));
    if (p.fixed)
      kids.push(h('p', { class: 'note fixed-note', text: '安装基准件，拆解时保持锁定。' }));
    if (!p.fixed) {
      kids.push(
        h(
          'div',
          { class: 'actions' },
          h('button', {
            class: 'primary',
            onclick: () => app.toggleOut(p.id),
            text: '拆下 / 装回',
          }),
          h('button', { onclick: () => app.isolate([p.id]), text: '隔离单看' }),
          h('button', { onclick: () => app.isolate(null), text: '显示全部' }),
        ),
      );
    }
    infoBody.append(...kids);
  };
  setInfo(null);

  /* ---------- floating bottom glass dock ---------- */
  const speed = h('input', {
    type: 'range',
    min: '0',
    max: '100',
    value: '0',
    oninput: () => app.setSpeed(Number(speed.value) / 100),
  });
  const speedVal = h('span', { class: 'val', text: 'STOP' });

  const makeToggle = (label: string, onClick: (next: boolean) => void) => {
    let checked = false;
    const btn = h(
      'button',
      {
        class: 'dock-toggle',
        onclick: () => {
          checked = !checked;
          onClick(checked);
        },
      },
      h('span', { class: 'led' }),
      h('span', { text: label }),
    );
    return {
      btn,
      sync(v: boolean) {
        checked = v;
        btn.classList.toggle('on', v);
      },
    };
  };
  const tAir = makeToggle('气流', (v) => app.setAirflow(v));
  const tXray = makeToggle('X-RAY', (v) => app.setXray(v));
  const tDof = makeToggle('景深', (v) => app.setDof(v));
  const tExp = makeToggle('爆炸图', (v) => app.setExplode(v));

  const bottom = h(
    'footer',
    { id: 'bottombar', class: 'glass' },
    h('label', { class: 'slider' }, h('span', { class: 'lbl', text: 'RPM' }), speed, speedVal),
    h('span', { class: 'dock-div' }),
    h('div', { class: 'dock-group' }, tAir.btn, tXray.btn, tDof.btn, tExp.btn),
    h('span', { class: 'dock-div' }),
    h(
      'div',
      { class: 'dock-group' },
      h('button', { onclick: () => app.resetView(), text: '复位' }),
      h('button', { class: 'primary', onclick: () => app.setState(1), text: '完整装配' }),
    ),
  );

  ui.append(topbar, airflowHud, left, infoEl, bottom);
  host.append(ui);

  function refresh(s: AppState): void {
    for (const [id, b] of stateBtns) b.classList.toggle('on', s.stateId === id);
    const st = STATES.find((x) => x.id === s.stateId);
    stateDesc.textContent = st ? st.desc : '自由拆解组合状态';
    for (const [id, b] of camBtns) b.classList.toggle('on', s.camId === id);
    for (const [id, o] of partRows) {
      const fixed = Boolean(PART_BY_ID[id]?.fixed);
      const isOut = s.out.includes(id);
      o.row.classList.toggle('sel', s.selected === id);
      o.row.classList.toggle('out', isOut);
      o.out.textContent = fixed ? 'LOCK' : isOut ? '装' : '拆';
      o.out.classList.toggle('fixed', fixed);
    }
    modeProduct.classList.toggle('on', s.mode === 'product');
    modeEngineer.classList.toggle('on', s.mode === 'engineer');
    backendGpu.classList.toggle('on', s.backend === 'webgpu');
    backendGl2.classList.toggle('on', s.backend === 'webgl2');
    iblPill.textContent =
      s.iblBackend === 'pending'
        ? 'IBL…'
        : s.iblBackend === 'webgpu-compute'
          ? 'GPU COMPUTE IBL'
          : s.iblBackend === 'failed'
            ? 'IBL FALLBACK'
            : 'CPU IBL';
    iblPill.classList.toggle('gpu', s.iblBackend === 'webgpu-compute');
    tAir.sync(s.airflow);
    tXray.sync(s.xray);
    tDof.sync(s.dof);
    tExp.sync(s.explode);
    airflowHud.classList.toggle('show', s.airflow);
    if (Number(speed.value) !== Math.round(s.speed * 100)) {
      speed.value = String(Math.round(s.speed * 100));
    }
    speedVal.textContent = s.speed <= 0.001 ? 'STOP' : `${Math.round(s.speed * 100)}%`;
    setInfo(s.selected);
  }

  return { refresh };
}
