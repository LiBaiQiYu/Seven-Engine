export type EraId = 0 | 1 | 2 | 3 | 4;

export type DimensionMode = '2D' | '2.5D' | '3D';

export interface EraDefinition {
  readonly id: EraId;
  readonly yearLabel: string;
  readonly name: string;
  readonly englishName: string;
  readonly dimension: DimensionMode;
  readonly dimensionDetail: string;
  readonly bikeTitle: string;
  readonly storyTitle: string;
  readonly storyText: string;
  readonly accentHex: string;
  readonly durationSec: number;
  readonly clearColor: readonly [number, number, number, number];
  readonly sunDirection: readonly [number, number, number];
  readonly sunColor: readonly [number, number, number];
  readonly sunIntensity: number;
  readonly ambientSky: readonly [number, number, number];
  readonly ambientGround: readonly [number, number, number];
  readonly skyEnabled: boolean;
  readonly cloudsEnabled: boolean;
  readonly fogEnabled: boolean;
  readonly fogColor: readonly [number, number, number];
  readonly fogDensity: number;
  readonly bloomIntensity: number;
  readonly bloomThreshold: number;
  readonly exposure: number;
  readonly blackHoleBaseScale: number;
  readonly blackHolePos: readonly [number, number, number];
}

export const ERAS: readonly EraDefinition[] = [
  {
    id: 0,
    yearLabel: 'BC 10,000',
    name: '远古岩画纪',
    englishName: 'Prehistoric Mural',
    dimension: '2D',
    dimensionDetail: '正交平面 · 手绘漫画精灵 · 零 Z 景深',
    bikeTitle: '原木石轮单车',
    storyTitle: '第一纪 · 石轮初转',
    storyText:
      '洪荒岩壁之上，一只戴着兽皮发带的鹈鹕蹬动两枚沉重石轮。在二维正交平面里，它向地平线尽头微微搏动的时空黑洞裂隙骑去。',
    accentHex: '#F59E0B',
    durationSec: 12,
    clearColor: [0.16, 0.11, 0.08, 1],
    sunDirection: [0.3, -0.8, -0.4],
    sunColor: [1.0, 0.88, 0.72],
    sunIntensity: 1.6,
    ambientSky: [0.42, 0.34, 0.26],
    ambientGround: [0.22, 0.16, 0.12],
    skyEnabled: false,
    cloudsEnabled: false,
    fogEnabled: false,
    fogColor: [0.22, 0.16, 0.12],
    fogDensity: 0,
    bloomIntensity: 0.32,
    bloomThreshold: 1.05,
    exposure: 1.05,
    blackHoleBaseScale: 0.34,
    blackHolePos: [7.4, 0.65, 1.4],
  },
  {
    id: 1,
    yearLabel: 'AD 1088',
    name: '墨韵长卷纪',
    englishName: 'Ink & Paper Scroll',
    dimension: '2.5D',
    dimensionDetail: '正交多层视差 · 纸艺立牌 · 深度叠层与飘瓣粒子',
    bikeTitle: '朱漆竹木飞轮车',
    storyTitle: '第二纪 · 穿卷入画',
    storyText:
      '跃出奇点裂隙，扁平世界舒展为多 Z 层叠的 2.5D 纸艺水墨长卷。鹈鹕踏着悬灯竹轮掠过青绿长桥，远山、云带与近景芦苇以真实视差交错流逝。',
    accentHex: '#10B981',
    durationSec: 12,
    clearColor: [0.06, 0.12, 0.13, 1],
    sunDirection: [0.25, -0.78, -0.5],
    sunColor: [1.0, 0.94, 0.82],
    sunIntensity: 1.8,
    ambientSky: [0.34, 0.44, 0.42],
    ambientGround: [0.14, 0.2, 0.18],
    skyEnabled: false,
    cloudsEnabled: false,
    fogEnabled: false,
    fogColor: [0.12, 0.2, 0.2],
    fogDensity: 0,
    bloomIntensity: 0.42,
    bloomThreshold: 0.95,
    exposure: 1.08,
    blackHoleBaseScale: 0.44,
    blackHolePos: [7.2, 0.9, 2.2],
  },
  {
    id: 2,
    yearLabel: 'AD 1889',
    name: '蒸汽发条纪',
    englishName: 'Clockwork Steam',
    dimension: '3D',
    dimensionDetail: '透视三维觉醒 · PBR 黄铜金属 · CSM 软阴影与蒸汽粒子',
    bikeTitle: '维多利亚黄铜高轮车',
    storyTitle: '第三纪 · 维度苏醒',
    storyText:
      '黑洞潮汐将二维画卷彻底拉伸进三维透视空间！鹈鹕戴上黄铜护目镜，化作立体 PBR 实体，骑乘巨型高轮发条车驰过暮色钢铁齿轮桥。',
    accentHex: '#FB923C',
    durationSec: 13,
    clearColor: [0.15, 0.1, 0.08, 1],
    sunDirection: [-0.55, -0.42, -0.72],
    sunColor: [1.0, 0.72, 0.42],
    sunIntensity: 2.35,
    ambientSky: [0.36, 0.24, 0.18],
    ambientGround: [0.14, 0.09, 0.07],
    skyEnabled: true,
    cloudsEnabled: true,
    fogEnabled: false,
    fogColor: [0.32, 0.2, 0.14],
    fogDensity: 0.002,
    bloomIntensity: 0.34,
    bloomThreshold: 1.05,
    exposure: 0.96,
    blackHoleBaseScale: 0.62,
    blackHolePos: [14.5, 4.4, -3.5],
  },
  {
    id: 3,
    yearLabel: 'AD 2026',
    name: '蔚蓝海岸纪',
    englishName: 'Coastal Highway',
    dimension: '3D',
    dimensionDetail: '全 3D 实时生态 · Gerstner 海浪水体 · 动态天空与体积云',
    bikeTitle: '碳纤竞速公路单车',
    storyTitle: '第四纪 · 逐浪追风',
    storyText:
      '穿越百年的蒸汽烟幕，海风迎面扑来。鹈鹕架起墨镜伏身冲刺，在 Gerstner 动态海浪与体积云影之间，沿蔚蓝跨海大桥加速冲向地平线上的时空门户。',
    accentHex: '#38BDF8',
    durationSec: 13,
    clearColor: [0.35, 0.68, 0.92, 1],
    sunDirection: [0.45, -0.62, -0.64],
    sunColor: [1.0, 0.96, 0.88],
    sunIntensity: 2.8,
    ambientSky: [0.38, 0.62, 0.88],
    ambientGround: [0.12, 0.24, 0.36],
    skyEnabled: true,
    cloudsEnabled: true,
    fogEnabled: false,
    fogColor: [0.58, 0.78, 0.92],
    fogDensity: 0.001,
    bloomIntensity: 0.3,
    bloomThreshold: 1.12,
    exposure: 0.98,
    blackHoleBaseScale: 0.78,
    blackHolePos: [15.0, 4.8, -3.2],
  },
  {
    id: 4,
    yearLabel: 'AD 3099',
    name: '星环奇点纪',
    englishName: 'Singularity Future',
    dimension: '3D',
    dimensionDetail: '电影级 HDR 夜景 · 相对论史瓦西黑洞引力透镜 · SingularityField 物理牵引',
    bikeTitle: '反重力霓虹光轮机车',
    storyTitle: '终纪 · 跃入卡冈图雅',
    storyText:
      '抵达星际霓虹长廊的终点，巨型相对论黑洞悬浮在深空中央：黑洞阴影、极细光子环与多普勒吸积盘剧烈弯曲星光，物理奇点场牵引环绕碎片高速旋转——下一秒，再次开启时空闭环！',
    accentHex: '#A855F7',
    durationSec: 16,
    clearColor: [0.012, 0.018, 0.048, 1],
    sunDirection: [-0.35, -0.68, -0.64],
    sunColor: [0.76, 0.84, 1.0],
    sunIntensity: 2.0,
    ambientSky: [0.1, 0.14, 0.28],
    ambientGround: [0.04, 0.05, 0.12],
    skyEnabled: false,
    cloudsEnabled: false,
    fogEnabled: false,
    fogColor: [0.02, 0.03, 0.08],
    fogDensity: 0.0,
    bloomIntensity: 0.62,
    bloomThreshold: 0.82,
    exposure: 1.06,
    blackHoleBaseScale: 1.25,
    blackHolePos: [9.5, 4.2, -2.0],
  },
] as const;
