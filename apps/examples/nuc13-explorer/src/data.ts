// Part registry, disassembly states, camera presets and airflow paths.
// 模型设计来源于 minimax M4 模型实现。
// All geometry coordinates are model millimetres: x 0 (side A) .. 129 (side B), y 0 (bottom) .. 318 (top),
// z 0 (rear) .. 337 (front). World transform mirrors X so the rear view matches the real unit:
// world x = -(model x - 64.5), world y = model y - 159, world z = model z - 168.5.

export type PartCategory = 'frame' | 'shell' | 'core' | 'cooling' | 'power' | 'storage';
export type BoxBounds = readonly [number, number, number, number, number, number];
export type Vec3Tuple = readonly [number, number, number];

export interface PartDef {
  readonly id: string;
  readonly name: string;
  readonly en: string;
  readonly cat: PartCategory;
  readonly fixed?: boolean;
  readonly shell?: boolean;
  readonly schematic?: boolean;
  readonly ghost?: boolean;
  readonly carrier?: 'ce' | 'gpu';
  readonly parent?: string;
  readonly desc: string;
  readonly specs: readonly (readonly [string, string])[];
  readonly note?: string;
  readonly out?: readonly Vec3Tuple[];
  readonly explode?: Vec3Tuple;
  readonly requires?: readonly string[];
  readonly linked?: readonly string[];
  readonly boxes: readonly BoxBounds[];
}

export interface StateDef {
  readonly id: number;
  readonly name: string;
  readonly desc: string;
  readonly out: readonly string[];
  readonly cam?: string;
  readonly select?: string;
  readonly isolate?: readonly string[];
  readonly explode?: boolean;
}

export interface CameraPreset {
  readonly id: string;
  readonly name: string;
  readonly az: number;
  readonly el: number;
  readonly dist: number;
  readonly target?: Vec3Tuple;
  readonly extra?: boolean;
}

export interface AirflowPathDef {
  readonly id: string;
  readonly name: string;
  readonly weight: number;
  readonly pts: readonly Vec3Tuple[];
}

export const PARTS: readonly PartDef[] = [
  {
    id: 'frame',
    name: '内部框架',
    en: 'Internal frame',
    cat: 'frame',
    fixed: true,
    schematic: true,
    desc: '冲压钣金内框：上下边框圈、前立柱、背板导轨、风扇安装板和电源托架。它是所有模块的安装基准，拆解时保持不动。',
    specs: [
      ['结构', '上下边框圈 + 前立柱 + 导轨'],
      ['风扇安装板', '2 × Ø114 mm 开孔（侧 B 前部）'],
      ['电源托架', '上舱后部'],
    ],
    boxes: [
      [1.2, 127.8, 314.4, 316.8, 1.2, 15],
      [1.2, 15, 314.4, 316.8, 15, 333],
      [114, 127.8, 314.4, 316.8, 15, 333],
      [15, 114, 314.4, 316.8, 331, 333],
      [15, 17, 314.4, 316.8, 314, 331],
      [112, 114, 314.4, 316.8, 314, 331],
      [1.2, 127.8, 1.2, 3.6, 1.2, 333],
      [1.2, 15.2, 3.6, 314.4, 319, 333],
      [113.8, 127.8, 3.6, 314.4, 319, 333],
      [1.2, 15.2, 3.6, 314.4, 329.6, 331.8],
      [113.8, 127.8, 3.6, 314.4, 329.6, 331.8],
      [15.2, 113.8, 3.6, 15, 329.6, 331.8],
      [15.2, 113.8, 303, 314.4, 329.6, 331.8],
      [16, 18, 152.4, 159, 1.2, 329.6],
      [82, 84, 152.4, 159, 1.2, 329.6],
      [98.6, 100, 45, 305, 168, 296],
      [63.5, 127.8, 195.6, 197, 1.2, 128],
      [63.5, 65, 197, 298, 1.2, 2.8],
    ],
  },
  {
    id: 'sideA',
    name: '侧板 A（Compute Element / 显卡侧）',
    en: 'Side panel A',
    cat: 'shell',
    shell: true,
    desc: '45° 菱形格栅 + 细六角网孔的侧板。格栅周期约 70 mm，四角被边框裁成三角形；内层为六角网孔板。冷空气主要从这一侧进入机箱。',
    specs: [
      ['尺寸', '337 × 318 mm'],
      ['格栅', '45° 菱形，周期 70 mm'],
      ['网孔', '六角孔，间距约 2.4 mm'],
    ],
    out: [[-70, 0, 0]],
    explode: [-340, 0, 0],
    boxes: [[0, 1.2, 1.2, 316.8, 1.2, 333]],
  },
  {
    id: 'sideB',
    name: '侧板 B（电源 / 风扇侧）',
    en: 'Side panel B',
    cat: 'shell',
    shell: true,
    desc: '与侧板 A 对称的格栅侧板。两个 120 mm 机箱风扇和电源风扇都朝这一侧排风。',
    specs: [
      ['尺寸', '337 × 318 mm'],
      ['格栅', '45° 菱形，周期 70 mm'],
      ['网孔', '六角孔，间距约 2.4 mm'],
    ],
    out: [[70, 0, 0]],
    explode: [300, 0, 0],
    boxes: [[127.8, 129, 1.2, 316.8, 1.2, 333]],
  },
  {
    id: 'top',
    name: '顶部格栅面板',
    en: 'Top lattice panel',
    cat: 'shell',
    shell: true,
    desc: '顶面格栅面板：菱形格栅 + 细六角网孔，后缘约 33 mm 为实心边，前端留出前置 I/O 盖板的开口。由后面板顶部的一颗手拧螺丝固定。',
    specs: [
      ['尺寸', '129 × 331 mm'],
      ['格栅', '菱形，周期 56.6 × 70 mm'],
      ['网孔', '六角孔，间距约 2.4 mm'],
      ['固定', '后部手拧螺丝 ×1'],
    ],
    note: '顶面格栅的周期与开口尺寸依据产品照片估算，为示意。',
    out: [[0, 70, 0]],
    explode: [0, 90, 0],
    boxes: [
      [0, 129, 316.8, 318, 1.4, 312.6],
      [0, 129, 316.8, 318, 330.2, 332.6],
      [0, 7.4, 316.8, 318, 312.6, 330.2],
      [121.6, 129, 316.8, 318, 312.6, 330.2],
    ],
  },
  {
    id: 'bottom',
    name: '底部网板',
    en: 'Bottom mesh panel',
    cat: 'shell',
    shell: true,
    desc: '整块六角网孔底板，四角带橡胶脚垫。拆下时整机自动抬高，避免底板穿过地面。',
    specs: [
      ['尺寸', '129 × 331 mm'],
      ['网孔', '六角孔，间距约 2.4 mm'],
      ['脚垫', '橡胶 ×4'],
    ],
    note: '底板样式未在参考照片中确认，按网孔板处理，为示意。',
    out: [[0, -45, 0]],
    explode: [0, -70, 0],
    boxes: [[0, 129, -2.2, 1.2, 1.4, 332.6]],
  },
  {
    id: 'front',
    name: '前面板',
    en: 'Front panel',
    cat: 'shell',
    shell: true,
    desc: '素面深色前面板，上面没有任何接口：电源键和前置接口都在顶面靠前的位置。右上角（靠近侧板 A）贴 Intel Core 贴纸。',
    specs: [
      ['尺寸', '129 × 318 mm'],
      ['接口', '无（前置 I/O 在顶面）'],
    ],
    out: [[0, 0, 90]],
    explode: [0, 0, 130],
    boxes: [[0, 129, 0, 318, 333, 337]],
  },
  {
    id: 'frontIO',
    name: '前置 I/O 模块（顶面靠前）',
    en: 'Front I/O module',
    cat: 'core',
    fixed: true,
    desc: '前置接口不在前面板上，而是位于机箱顶面靠前的一条横向区域，开口朝上。从侧板 A 到侧板 B 依次是：带环形指示灯的电源键、USB-C、2 个 USB-A 和 3.5 mm 音频孔。I/O 板水平固定在内框顶部。',
    specs: [
      ['位置', '顶面靠前，跨越机身宽度'],
      ['电源键', '环形指示灯'],
      ['USB-C', '1 × USB 3.2 Gen2x2'],
      ['USB-A', '2 × USB 3.2 Gen1'],
      ['音频', '3.5 mm 耳机孔'],
    ],
    boxes: [
      [7.4, 121.6, 316.8, 318, 312.6, 330.2],
      [17, 112, 304.8, 306.4, 313, 328],
      [22, 33, 306.4, 315.2, 315.9, 326.9],
      [40.9, 50.1, 309.6, 317.6, 319.7, 323.1],
      [57.2, 70.8, 306.6, 317.6, 318.25, 324.55],
      [75.7, 89.3, 306.6, 317.6, 318.25, 324.55],
      [96.1, 102.9, 306.4, 317.6, 318, 324.8],
    ],
  },
  {
    id: 'rear',
    name: '后面板',
    en: 'Rear panel',
    cat: 'shell',
    shell: true,
    desc: '后面板开有 Compute Element I/O 开口、电源开口、三条显卡挡板槽和左侧散热槽。顶部手拧螺丝固定顶板。',
    specs: [
      ['CE I/O 开口', '44.5 × 116 mm'],
      ['电源开口', '63.5 × 100 mm'],
      ['显卡槽', '3 条'],
      ['固定', '顶部手拧螺丝'],
    ],
    out: [[0, 0, -90]],
    explode: [0, 0, -130],
    requires: ['antennas'],
    boxes: [
      [0, 129, 0, 318, -0.8, 1.2],
      [1.2, 127.8, 158.4, 168, 1.2, 2.8],
      [46.3, 63.5, 168, 298, 1.2, 2.6],
    ],
  },
  {
    id: 'backplane',
    name: '背板（水平主板）',
    en: 'Backplane board',
    cat: 'core',
    fixed: true,
    desc: '一块水平放置的 PCB，把机箱分成上下两个舱：上舱是 Compute Element 和电源，下舱是显卡和硬盘位。Compute Element 从上方插入，显卡从下方倒装插入。',
    specs: [
      ['Compute Element 插槽', '金手指直插，无独立数据线'],
      ['显卡插槽', 'PCIe x16 Gen5'],
      ['供电', '12VO 主供电接口'],
      ['其他', '前置 I/O、风扇、SATA 接口'],
    ],
    boxes: [
      [18, 82, 159, 160.6, 6, 330],
      [43.6, 50.4, 160.6, 168.6, 78, 282],
      [69.6, 76.4, 150.6, 159, 14, 103],
      [69.6, 76.4, 150.6, 158, 103, 109],
      [54, 68, 160.6, 172, 244, 262],
      [52, 62, 160.6, 167, 300, 312],
      [70, 78, 160.6, 165, 186, 196],
      [70, 78, 160.6, 165, 206, 216],
      [74, 80, 154, 159, 140, 152],
      [74, 80, 154, 159, 158, 170],
      [57.4, 73.6, 160.6, 166.6, 227.4, 238.6],
    ],
  },
  {
    id: 'ceBoard',
    name: 'Compute Element（主板模块）',
    en: 'Compute Element',
    cat: 'core',
    carrier: 'ce',
    desc: '独立的计算模块：主板、LGA1700 处理器、两条 DDR5 SO-DIMM 插槽、M.2 插槽和后置 I/O。底部金手指直接插入背板，模块化插拔，不需要任何独立数据线。',
    specs: [
      ['处理器', '13 代 Intel Core i9-13900K（LGA1700）'],
      ['内存', '2 × DDR5 SO-DIMM，最高 64 GB'],
      ['M.2 #1', 'CPU 直连，2280，PCIe 4.0 x4'],
      ['M.2 #2 / #3', 'PCH，2242/2280，PCIe 4.0 或 SATA'],
      ['网络', '2.5GbE + 10GbE，Wi-Fi 6E'],
      ['显示', 'HDMI 2.1 TMDS + 2 × Thunderbolt 4'],
      ['USB', '后置 6 × USB 3.2 Gen2 Type-A'],
    ],
    note: 'M.2 #2 / #3 的具体位置、内存与 SSD 型号为示意。',
    out: [
      [0, 12, 0],
      [-150, 12, 0],
    ],
    explode: [-140, 0, 0],
    requires: ['sideA'],
    boxes: [
      [46.2, 47.8, 168, 288, 10, 312],
      [46.35, 47.65, 162, 168.2, 80, 280],
      [42.2, 46.2, 208, 253, 178, 223],
      [40, 42.2, 212, 249, 182, 219],
      [43, 46.2, 204, 257, 174, 227],
      [16.2, 45.2, 200, 270, 62, 70],
      [16.2, 45.2, 200, 270, 76, 84],
      [41.4, 46.2, 176, 258, 90, 112],
      [47.8, 51.4, 181, 233, 118, 200],
      [47.8, 51.4, 248, 272, 22, 52],
      [30.2, 46.2, 172, 196, 56, 86],
      [40.8, 46.2, 262, 282, 150, 238],
      [1.8, 46.3, 170, 286, 1.2, 3],
      [3, 46, 168, 286, 1.15, 16.2],
      [6, 50, 168, 288, 3, 56],
    ],
  },
  {
    id: 'ceCooler',
    name: 'Compute Element 散热器',
    en: 'Compute Element cooler',
    cat: 'cooling',
    carrier: 'ce',
    parent: 'ceBoard',
    desc: '鼓风机 + 鳍片组 + 4 根热管。鳍片垂直于模块长轴堆叠，空气从侧板 A 被鼓风机吸入，经顶部风道进入鳍片组。',
    specs: [
      ['鼓风机', '离心式，蜗壳带圆形进风口'],
      ['鳍片', '约 32 片，间距 2 mm'],
      ['热管', '4 根铜热管 + 冷头'],
      ['进风', '侧板 A'],
    ],
    note: '风道走向依据拆机照片的鼓风机出口位置推断，为示意。',
    out: [[-110, 0, 0]],
    explode: [-90, 0, 0],
    requires: ['sideA'],
    boxes: [
      [8, 44, 174, 270, 246, 310],
      [7, 45, 270, 284, 244, 312],
      [7, 8, 170, 284, 244, 312],
      [8, 36, 184, 280, 148, 244],
      [9, 35, 268, 284, 196, 246],
      [36, 40, 210, 254, 180, 224],
      [36, 40, 216, 250, 224, 308],
    ],
  },
  {
    id: 'gpuBoard',
    name: '独立显卡（PCB 与挡板）',
    en: 'Graphics card',
    cat: 'core',
    carrier: 'gpu',
    schematic: true,
    desc: '套件本身不含显卡，机箱提供三槽空间和 PCIe x16 Gen5 插槽。此处为通用三槽三风扇显卡的示意模型：挡板、3 个 DisplayPort + 1 个 HDMI、3 个 8-pin 供电接口。',
    specs: [
      ['插槽', 'PCIe x16 Gen5（背板）'],
      ['空间', '三槽，最长约 313 mm'],
      ['供电', '3 × 8-pin（6+2）或 12VHPWR'],
      ['功耗', '官方支持约 450 W'],
    ],
    note: '整张显卡为示意模型，不代表任何具体型号。',
    out: [
      [0, -12, 0],
      [-150, -12, 0],
    ],
    explode: [-140, 0, 0],
    requires: ['sideA'],
    boxes: [
      [20.5, 75, 28, 158, 1.2, 3.4],
      [21, 39, 37, 109, 1.15, 11.15],
      [73.2, 74.8, 30, 151, 8, 316],
      [73.35, 74.65, 151, 158, 14, 103],
      [75, 77.2, 30, 151, 6, 317],
      [72, 73.2, 70, 110, 110, 150],
      [71.8, 73.2, 60, 120, 112, 155],
      [68.2, 73.2, 38, 48, 60, 214],
      [69, 73, 29.85, 40, 92, 156],
    ],
  },
  {
    id: 'gpuCooler',
    name: '显卡散热器',
    en: 'Graphics card cooler',
    cat: 'cooling',
    carrier: 'gpu',
    parent: 'gpuBoard',
    schematic: true,
    desc: '三风扇散热器：导风罩、3 个轴流风扇、约 126 片铝鳍片、3 根热管和铜底。风扇从侧板 A 抽风，空气穿过鳍片后从显卡上下边缘排出。',
    specs: [
      ['风扇', '3 × 轴流风扇（独立叶片几何）'],
      ['鳍片', '约 126 片，间距 2.4 mm'],
      ['热管', '3 根'],
      ['厚度', '三槽'],
    ],
    note: '散热器外形为示意。',
    out: [[-110, 0, 0]],
    explode: [-90, 0, 0],
    requires: ['sideA'],
    boxes: [
      [21.2, 30, 32, 148, 4, 317],
      [22.6, 30, 44, 136, 14.5, 306.5],
      [32, 68, 34, 146, 10, 312],
      [68, 72, 60, 120, 60, 200],
      [62, 68, 67, 113, 20, 300],
    ],
  },
  {
    id: 'psu',
    name: '750 W SFX 12VO 电源',
    en: 'Power supply',
    cat: 'power',
    desc: '内置 750 W 80+ Gold SFX 12VO 全模组电源。侧 B 面是带同心环线网罩的风扇，后部为蜂窝排风网、AC 插座和翘板开关。',
    specs: [
      ['功率', '750 W，80 PLUS Gold'],
      ['规格', 'SFX 12VO，全模组'],
      ['尺寸', '125 × 100 × 63.5 mm'],
      ['接口', '模组接口 2 行 × 3（示意布局）'],
    ],
    note: '模组接口的排列与风扇网罩细节为示意。',
    out: [[150, 0, 0]],
    explode: [120, 0, 0],
    requires: ['sideB'],
    boxes: [
      [63.5, 127, 198, 298, 2.8, 127.8],
      [64.7, 108, 199.2, 296.8, 4, 126.6],
      [68, 118, 206, 292, 126.6, 129.4],
      [105, 125, 250, 272, 2.3, 3.3],
      [108, 122, 222, 240, 1.9, 3.2],
    ],
  },
  {
    id: 'fanTop',
    name: '上部 120 mm 机箱风扇',
    en: 'Upper case fan',
    cat: 'cooling',
    desc: '上舱的 120 mm 风扇：把 Compute Element 散热器排出的热空气从侧板 B 抽出。出风侧可见支撑筋和铭牌。',
    specs: [
      ['规格', '120 × 120 × 25 mm'],
      ['风向', '侧 A → 侧 B'],
      ['叶片', '7 片（独立几何）'],
    ],
    out: [[150, 0, 0]],
    explode: [120, 0, 0],
    requires: ['sideB'],
    boxes: [[100, 125, 179, 299, 172, 292]],
  },
  {
    id: 'fanBottom',
    name: '下部 120 mm 机箱风扇',
    en: 'Lower case fan',
    cat: 'cooling',
    desc: '下舱的 120 mm 风扇：把显卡排出的热空气从侧板 B 抽出。',
    specs: [
      ['规格', '120 × 120 × 25 mm'],
      ['风向', '侧 A → 侧 B'],
      ['叶片', '7 片（独立几何）'],
    ],
    out: [[150, 0, 0]],
    explode: [120, 0, 0],
    requires: ['sideB'],
    boxes: [[100, 125, 51, 171, 172, 292]],
  },
  {
    id: 'driveCage',
    name: '硬盘位（3.5" + 2.5"）',
    en: 'Drive cage',
    cat: 'storage',
    schematic: true,
    desc: '下舱后部的硬盘位，可装一块 3.5" 硬盘和一块 2.5" SSD，通过背板上的 SATA 接口连接。',
    specs: [
      ['3.5" 位', '1 个'],
      ['2.5" 位', '1 个'],
      ['接口', '背板 SATA'],
    ],
    note: '托架结构与硬盘型号为示意。',
    out: [[150, 0, 0]],
    explode: [120, 0, 0],
    requires: ['sideB'],
    boxes: [
      [85, 127, 171, 173, 4, 161],
      [85, 127, 41, 43, 4, 161],
      [85, 127, 41, 173, 4, 5.5],
      [125.8, 127, 41, 173, 4, 161],
      [98.5, 125.1, 55, 156.6, 12, 160.6],
      [87, 95, 58, 132, 10, 114],
    ],
  },
  {
    id: 'cables',
    name: '内部线束',
    en: 'Internal cabling',
    cat: 'power',
    schematic: true,
    ghost: true,
    desc: '电源到背板和显卡的供电线、前置 I/O 线、两根风扇线和两根 SATA 线。线束全部绕开硬件实体，不穿过任何部件。',
    specs: [
      ['供电', '背板 12VO + 显卡 3 × 8-pin'],
      ['信号', '前置 I/O、风扇 ×2、SATA ×2'],
    ],
    note: '走线路径为示意。',
    linked: ['psu', 'gpuBoard', 'fanTop', 'fanBottom', 'driveCage', 'frontIO'],
    boxes: [],
  },
  {
    id: 'antennas',
    name: 'Wi-Fi 天线',
    en: 'Wi-Fi antennas',
    cat: 'storage',
    desc: '两根外置天线，拧在 Compute Element 后置 I/O 的 SMA 接口上。',
    specs: [
      ['数量', '2'],
      ['接口', 'SMA'],
      ['无线', 'Wi-Fi 6E AX1690'],
    ],
    out: [[0, 0, -170]],
    explode: [0, 0, -190],
    boxes: [
      [3.4, 12.6, 265, 340, -152, 1.15],
      [3.4, 12.6, 181, 256, -152, 1.15],
    ],
  },
];

export const PART_BY_ID: Readonly<Record<string, PartDef>> = Object.fromEntries(
  PARTS.map((p) => [p.id, p]),
);

export const STATES: readonly StateDef[] = [
  { id: 1, name: '完整机箱', desc: '所有部件装配到位。', out: [], cam: 'frontR' },
  {
    id: 2,
    name: '移除侧面板',
    desc: '拆下两块格栅侧板，露出上下两个舱。',
    out: ['sideA', 'sideB'],
    cam: 'right',
  },
  {
    id: 3,
    name: '移除顶部面板',
    desc: '松开后面板顶部手拧螺丝后取下顶板。',
    out: ['top'],
    cam: 'top',
  },
  {
    id: 4,
    name: '展示内部框架',
    desc: '拆下四块外板，保留前面板和后面板，观察内框与全部模块。',
    out: ['sideA', 'sideB', 'top', 'bottom'],
    cam: 'interior',
  },
  {
    id: 5,
    name: '显示完整 Compute Element',
    desc: '拆下侧板 A，Compute Element 完整可见。',
    out: ['sideA'],
    select: 'ceBoard',
    cam: 'ce',
  },
  {
    id: 6,
    name: '将 Compute Element 从主板上抽出',
    desc: '先向上拔出金手指，再从侧板 A 方向移出。',
    out: ['sideA', 'ceBoard'],
    select: 'ceBoard',
    cam: 'ceOut',
  },
  {
    id: 7,
    name: '将独立显卡从 PCIe 插槽中移出',
    desc: '先向下退出插槽，再从侧板 A 方向移出。',
    out: ['sideA', 'gpuBoard'],
    select: 'gpuBoard',
    cam: 'gpuOut',
  },
  {
    id: 8,
    name: '展示电源模块',
    desc: '拆下侧板 B 并抽出电源。',
    out: ['sideB', 'psu'],
    select: 'psu',
    cam: 'psuOut',
  },
  {
    id: 9,
    name: '单独查看散热系统',
    desc: '只显示两个机箱风扇、Compute Element 散热器和显卡散热器。',
    out: [],
    isolate: ['fanTop', 'fanBottom', 'ceCooler', 'gpuCooler'],
    cam: 'cooling',
  },
  {
    id: 10,
    name: '完整爆炸拆解视图',
    desc: '所有部件沿拆卸方向移出并展开。',
    out: [],
    explode: true,
    cam: 'explode',
  },
];

export const CAMERAS: readonly CameraPreset[] = [
  { id: 'front', name: '正面', az: 0, el: 4, dist: 980 },
  { id: 'frontL', name: '左前方 45°', az: -45, el: 10, dist: 1020 },
  { id: 'frontR', name: '右前方 45°', az: 45, el: 10, dist: 1020 },
  { id: 'left', name: '左侧', az: -90, el: 4, dist: 980 },
  { id: 'right', name: '右侧', az: 90, el: 4, dist: 980 },
  { id: 'top', name: '顶部', az: 0, el: 88, dist: 1020 },
  { id: 'rear', name: '背部', az: 180, el: 4, dist: 980 },
  { id: 'interior', name: '内部结构', az: 38, el: 24, dist: 900, target: [0, 10, 0] },
  { id: 'ce', name: 'Compute Element 特写', az: 72, el: 12, dist: 720, target: [38, 62, -8] },
  { id: 'gpu', name: '显卡与 PCIe 插槽特写', az: 58, el: 6, dist: 700, target: [12, -36, -50] },
  { id: 'psu', name: '电源与散热系统特写', az: -62, el: 16, dist: 760, target: [-38, 78, -60] },
  {
    id: 'ceOut',
    name: 'Compute Element 抽出',
    az: 68,
    el: 12,
    dist: 800,
    target: [112, 60, -8],
    extra: true,
  },
  {
    id: 'gpuOut',
    name: '显卡移出',
    az: 60,
    el: 6,
    dist: 800,
    target: [118, -62, -10],
    extra: true,
  },
  {
    id: 'psuOut',
    name: '电源抽出',
    az: -64,
    el: 16,
    dist: 820,
    target: [-160, 84, -95],
    extra: true,
  },
  { id: 'explode', name: '爆炸视图', az: 32, el: 20, dist: 1750, target: [0, 55, 20], extra: true },
  { id: 'cooling', name: '散热系统', az: 52, el: 22, dist: 950, target: [0, 0, 0], extra: true },
];

export const AIRFLOW: readonly AirflowPathDef[] = [
  {
    id: 'ce',
    name: 'Compute Element 散热通道',
    weight: 1,
    pts: [
      [0, 226, 188],
      [12, 232, 196],
      [24, 244, 204],
      [24, 270, 222],
      [24, 277, 256],
      [26, 277, 292],
      [26, 232, 294],
      [26, 170, 293],
      [50, 164, 296],
      [88, 164, 290],
      [99, 205, 250],
      [112, 239, 232],
      [129, 239, 232],
    ],
  },
  {
    id: 'gpuTop',
    name: '显卡上缘排风通道',
    weight: 1,
    pts: [
      [0, 92, 160],
      [22, 90, 160.5],
      [42, 92, 160],
      [52, 124, 160],
      [52, 150, 112],
      [62, 152, 124],
      [88, 152, 150],
      [99, 122, 200],
      [112, 111, 232],
      [129, 111, 232],
    ],
  },
  {
    id: 'gpuBottom',
    name: '显卡下缘排风通道',
    weight: 1,
    pts: [
      [0, 88, 262],
      [22, 90, 260.5],
      [42, 88, 260],
      [52, 62, 258],
      [52, 31, 256],
      [62, 26, 246],
      [86, 26, 222],
      [99, 84, 206],
      [112, 111, 232],
      [129, 111, 232],
    ],
  },
  {
    id: 'psu',
    name: '电源风道',
    weight: 0.7,
    pts: [
      [129, 248, 65],
      [118, 248, 65],
      [96, 248, 62],
      [82, 250, 40],
      [78, 250, 3],
      [78, 250, -24],
    ],
  },
];
