// Minimal bilingual (zh-CN / en) helpers shared by the HUD and settings panel.

export type Lang = 'zh-CN' | 'en';

export interface BilingualText {
  readonly zh: string;
  readonly en: string;
}

export type Localized = string | BilingualText;

export const LANG_STORE = 'ure-feather-bird-lang';

export function bi(zh: string, en: string): BilingualText {
  return { zh, en };
}

export function pickText(text: Localized, lang: Lang): string {
  if (typeof text === 'string') return text;
  return lang === 'en' ? text.en : text.zh;
}

export function normalizeLang(value: string | null | undefined): Lang | null {
  if (value === 'en' || value === 'EN') return 'en';
  if (value === 'zh' || value === 'zh-CN' || value === 'ZH') return 'zh-CN';
  return null;
}

/** Query `?lang=en|zh` wins, then persisted choice in localStorage, then Chinese. */
export function readInitialLang(params?: URLSearchParams): Lang {
  const fromQuery = normalizeLang(params?.get('lang'));
  if (fromQuery) return fromQuery;
  try {
    return normalizeLang(localStorage.getItem(LANG_STORE)) ?? 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}

export function persistLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_STORE, lang);
  } catch {
    /* private mode: fine */
  }
}

export function applyDocumentLang(lang: Lang): void {
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
}

export const UI_TEXT = {
  title: bi(
    '12 · Feather · 程序化全羽毛蜂鸟 · Seven Engine',
    '12 · Feather · Procedural Hummingbird · Seven Engine',
  ),
  loading: bi('初始化场景…', 'Initializing scene…'),
  geometry: bi('生成羽毛几何…', 'Building feather geometry…'),
  branch: bi('载入栖枝模型…', 'Loading perch branch…'),
  shaders: bi('预热着色管线…', 'Warming shaders…'),
  reveal: bi('正在显影…', 'Revealing scene…'),
  mute: bi('关闭声音', 'Mute audio'),
  unmute: bi('开启声音', 'Enable audio'),
  hideUi: bi('隐藏界面 / 全屏', 'Hide UI / Fullscreen'),
  showUi: bi('显示界面 / 退出全屏', 'Show UI / Exit fullscreen'),
} as const;

/** Apply `data-zh-title` / `data-en-title` (or `-aria`) pairs to live attributes. */
export function applyLocalizedAttributes(lang: Lang, root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-zh-title]').forEach((node) => {
    const value = lang === 'en' ? node.dataset.enTitle : node.dataset.zhTitle;
    if (value) node.title = value;
  });
  root.querySelectorAll<HTMLElement>('[data-zh-aria]').forEach((node) => {
    const value = lang === 'en' ? node.dataset.enAria : node.dataset.zhAria;
    if (value) node.setAttribute('aria-label', value);
  });
}
