/**
 * Capability probe table: the reference demo (`#8R5SSE#587`, Babylon `IblShadowsRenderPipeline`)
 * decomposed into its parts, each marked with what URE can actually do today **without** engine
 * changes. Rendered from data so the HUD can never drift away from the list below.
 */

export type ProbeStatus = 'native' | 'approx' | 'missing';

export interface ProbeRow {
  readonly id: string;
  readonly title: string;
  readonly status: ProbeStatus;
  /** `true` when the reference demo contains this part; `false` for URE bonuses it lacks. */
  readonly inReference: boolean;
  readonly note: string;
  /** Clicking the row runs this probe-specific visibility toggle (seeing beats reading). */
  readonly action?: string | undefined;
}

export const PROBE_STATUS_LABEL: Readonly<Record<ProbeStatus, string>> = {
  native: '原生',
  approx: '近似',
  missing: '缺失',
};

export const PROBE_ROWS: readonly ProbeRow[] = [
  {
    id: 'gltf',
    title: 'glTF / KTX2 资产加载',
    status: 'native',
    inReference: true,
    note: '@ure/assets 可解析 GLB 和 KTX2 容器。本页使用程序化几何，未验证参考资产。',
  },
  {
    id: 'panel',
    title: '参数面板与实时调参',
    status: 'native',
    inReference: true,
    note: 'DOM HUD 滑杆，等价于 Babylon GUI 的 StackPanel + Slider；左侧面板即本项实测。',
  },
  {
    id: 'ground',
    title: '无限地面 / 天空盒地面投影',
    status: 'approx',
    inReference: true,
    note: '没有 BackgroundMaterial 的地面投影：改用 400m 大平面 + 体积远雾 + 与地面同色的地平线天空把接缝藏起来。',
  },
  {
    id: 'env',
    title: '环境光照明（IBL）',
    status: 'native',
    inReference: true,
    note: '基于真实 HDR 立方体与 Fdez-Agüera 多次散射补偿的 IBL，金属反射可见实景；可一键开关环境高光。',
    action: '开关环境高光',
  },
  {
    id: 'hdr',
    title: 'HDR 立方体环境光',
    status: 'native',
    inReference: true,
    note: '原生 rgba16f 6 面 GGX 预过滤立方体 + L2 SH + 高度相关 Smith BRDF LUT；WebGPU 自动走 Compute Shader 烘焙，WebGL2 自动回退 CPU LKG。',
    action: '切换 HDR 立方体 ↔ 解析回退',
  },
  {
    id: 'voxel',
    title: '体素 IBL 阴影',
    status: 'native',
    inReference: true,
    note: '原生 3D 纹理（WebGL2 TEXTURE_3D / WebGPU 3D r8unorm）+ CPU 保守体素化（48×32×48）+ 3 漫反射半球锥与 1 反射锥追踪，实时遮蔽漫反射与镜面 IBL。',
    action: '开关 3D 体素 IBL 方向遮蔽',
  },
  {
    id: 'ssibl',
    title: '屏幕空间 IBL 阴影追踪',
    status: 'missing',
    inReference: true,
    note: 'GTAO 只在屏幕空间统计 AO，不追踪 IBL 可见性，也没有 shadowRemanence 那种历史帧累积的阴影图。',
  },
  {
    id: 'csm',
    title: '平行光阴影（单图 / CSM）',
    status: 'native',
    inReference: false,
    note: '参考 demo 完全没有太阳阴影；本引擎单图与 2×2 Atlas CSM 都可用，接触阴影也已在位。',
    action: '切换 单图 ↔ 3 级 CSM',
  },
  {
    id: 'ssr',
    title: 'Hi-Z 时域 SSR',
    status: 'native',
    inReference: false,
    note: '地面能真实反射核心与铜环；参考 demo 的地面只能反射 HDR 贴图。',
    action: '开关 SSR',
  },
  {
    id: 'taa',
    title: 'TAA + CAS 锐化',
    status: 'native',
    inReference: false,
    note: '16× Halton 抖动 + YCoCg 方差裁剪，静止产品图的边缘与高光更干净。',
    action: '开关 TAA',
  },
];

/** `7 项参考特性 → 🟢 2 原生 · 🟡 2 近似 · 🔴 3 缺失`. */
export function formatVerdict(rows: readonly ProbeRow[]): string {
  const ref = rows.filter((row) => row.inReference);
  const count = (status: ProbeStatus): number => ref.filter((row) => row.status === status).length;
  return `参考 demo 的 ${ref.length} 个组成部分：🟢 ${count('native')} 原生 · 🟡 ${count('approx')} 近似 · 🔴 ${count('missing')} 缺失`;
}

export interface ProbePanelHandle {
  /** Dim + strike-through a row whose substitute feature has been switched off. */
  setShadowMode(mode: string): void;
  setOff(id: string, off: boolean): void;
}

export function mountProbePanel(
  listEl: HTMLElement,
  verdictEl: HTMLElement,
  rows: readonly ProbeRow[],
  onAction: (row: ProbeRow) => void,
): ProbePanelHandle {
  const items = new Map<string, HTMLElement>();
  const frag = document.createDocumentFragment();

  for (const row of rows) {
    const item = document.createElement('li');
    item.className = 'probe-item';
    item.dataset['status'] = row.status;
    item.dataset['id'] = row.id;
    if (row.action) {
      item.title = row.action;
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (!e.repeat) item.click();
      });
      item.addEventListener('click', () => onAction(row));
    } else {
      item.style.cursor = 'default';
    }

    const line = document.createElement('div');
    line.className = 'probe-line';

    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.dataset['status'] = row.status;
    chip.textContent = PROBE_STATUS_LABEL[row.status];

    const title = document.createElement('span');
    title.className = 'probe-title';
    title.textContent = row.title;

    line.append(chip, title);

    if (!row.inReference) {
      const bonus = document.createElement('span');
      bonus.className = 'probe-bonus';
      bonus.textContent = '参考 demo 无';
      line.append(bonus);
    }

    const note = document.createElement('p');
    note.className = 'probe-note';
    note.textContent = row.note;

    item.append(line, note);

    if (row.action) {
      const action = document.createElement('p');
      action.className = 'probe-action';
      action.textContent = `▸ ${row.action}`;
      item.append(action);
    }

    items.set(row.id, item);
    frag.append(item);
  }

  listEl.append(frag);
  verdictEl.textContent = formatVerdict(rows);

  return {
    setShadowMode(mode) {
      const label = items.get('csm')?.querySelector('.probe-action');
      if (label) label.textContent = '▸ ' + mode + ' · 点击切换阴影模式';
    },
    setOff: (id: string, off: boolean): void => {
      items.get(id)?.setAttribute('aria-pressed', String(!off));
      items.get(id)?.classList.toggle('is-off', off);
    },
  };
}
