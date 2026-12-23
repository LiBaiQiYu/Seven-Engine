// The settings: a HUD card of switches and sliders (and a few workbench buttons),
// behind its own button top right. Values are remembered per viewer (localStorage, best effort).
// Labels are bilingual and update in place when the HUD language switches.

import { bi, pickText, type Lang, type Localized } from '../i18n';

export type Setting =
  | {
      kind: 'toggle';
      key: string;
      label: Localized;
      value: boolean;
      set(v: boolean): void;
    }
  | {
      kind: 'range';
      key: string;
      label: Localized;
      value: number;
      min: number;
      max: number;
      step: number;
      set(v: number): void;
    }
  | {
      kind: 'select';
      key: string;
      label: Localized;
      value: string;
      options: string[];
      set(v: string): void;
    }
  | { kind: 'action'; label: Localized; key?: string; run(): void }
  | { kind: 'heading'; label: Localized };

type Value = number | boolean | string;

const STORE = 'ure-feather-bird-settings';

const SETTINGS_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>';

function load(): Record<string, Value> {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, Value>) : {};
  } catch {
    return {};
  }
}

function save(v: Record<string, Value>): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(v));
  } catch {
    /* private mode: fine */
  }
}

/**
 * overrides: values that win over the stored ones for this visit (URL flags such as ?still).
 * They are not saved unless the control itself is touched.
 */
export function createSettings(
  items: Setting[],
  overrides: Record<string, Value> = {},
  initialLang: Lang = 'zh-CN',
): {
  button: HTMLButtonElement;
  panel: HTMLDivElement;
  open(on: boolean): void;
  isOpen(): boolean;
  setLanguage(lang: Lang): void;
} {
  const stored = load();
  const values: Record<string, Value> = {};
  const labelUpdaters: ((lang: Lang) => void)[] = [];

  const mutateText = (
    el: HTMLElement,
    text: Localized,
    apply: (value: string) => void = (value) => {
      el.textContent = value;
    },
  ): void => {
    apply(pickText(text, initialLang));
    labelUpdaters.push((lang) => apply(pickText(text, lang)));
  };

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'set-btn';
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = SETTINGS_ICON;
  mutateText(button, bi('设置', 'Settings'), (value) => button.setAttribute('aria-label', value));

  const panel = document.createElement('div');
  panel.className = 'settings';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  mutateText(panel, bi('设置', 'Settings'), (value) => panel.setAttribute('aria-label', value));
  const head = document.createElement('div');
  head.className = 'set-head';
  const title = document.createElement('b');
  mutateText(title, bi('设置', 'Settings'));
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'set-close';
  mutateText(close, bi('关闭设置', 'Close settings'), (value) =>
    close.setAttribute('aria-label', value),
  );
  close.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8"/></svg>';
  close.addEventListener('click', () => open(false));
  head.append(title, close);
  const body = document.createElement('div');
  body.className = 'set-body';
  panel.append(head, body);
  let acts: HTMLElement | null = null;

  function bind<T extends Value>(
    key: string,
    def: T,
    valid: (v: Value) => boolean,
    el: HTMLElement,
    event: string,
    read: () => T,
    write: (v: T) => void,
    set: (v: T) => void,
  ): void {
    const keep = key in stored && valid(stored[key] as Value) ? (stored[key] as T) : def;
    const v = key in overrides ? (overrides[key] as T) : keep;
    values[key] = keep;
    write(v);
    set(v);
    el.addEventListener(event, () => {
      const nv = read();
      values[key] = nv;
      set(nv);
      save(values);
    });
  }

  for (const it of items) {
    if (it.kind !== 'action') acts = null;
    if (it.kind === 'heading') {
      const h = document.createElement('h5');
      mutateText(h, it.label);
      body.append(h);
      continue;
    }
    if (it.kind === 'action') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'act';
      const label = document.createElement('span');
      label.className = 'act-label';
      mutateText(label, it.label);
      b.append(label);
      if (it.key) {
        const k = document.createElement('kbd');
        k.textContent = it.key;
        b.append(k);
      }
      b.addEventListener('click', () => it.run());
      if (!acts) {
        acts = document.createElement('div');
        acts.className = 'acts';
        body.append(acts);
      }
      acts.append(b);
      continue;
    }
    const row = document.createElement('label');
    row.className = `row ${it.kind}`;
    const name = document.createElement('span');
    name.className = 'row-name';
    const label = document.createElement('span');
    label.className = 'row-label';
    mutateText(label, it.label);
    name.append(label);
    if (it.kind === 'select') {
      const sel = document.createElement('select');
      for (const o of it.options) sel.append(new Option(o, o));
      bind(
        it.key,
        it.value,
        (v) => typeof v === 'string' && it.options.includes(v),
        sel,
        'change',
        () => sel.value,
        (v) => (sel.value = v),
        it.set,
      );
      row.append(name, sel);
    } else {
      const input = document.createElement('input');
      if (it.kind === 'toggle') {
        input.type = 'checkbox';
        bind(
          it.key,
          it.value,
          (v) => typeof v === 'boolean',
          input,
          'change',
          () => input.checked,
          (v) => (input.checked = v),
          it.set,
        );
      } else {
        input.type = 'range';
        input.min = String(it.min);
        input.max = String(it.max);
        input.step = String(it.step);
        const out = document.createElement('output');
        const digits = Math.max(0, -Math.floor(Math.log10(it.step) + 1e-9));
        const show = (v: number) => {
          out.textContent = v.toFixed(digits);
          input.style.setProperty('--p', `${((v - it.min) / (it.max - it.min)) * 100}%`);
        };
        bind(
          it.key,
          it.value,
          (v) => typeof v === 'number',
          input,
          'input',
          () => Number(input.value),
          (v) => (input.value = String(v)),
          (v) => {
            show(v);
            it.set(v);
          },
        );
        name.append(out);
      }
      row.append(name, input);
    }
    body.append(row);
  }

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'reset';
  mutateText(reset, bi('恢复默认', 'Reset defaults'));
  reset.addEventListener('click', () => {
    save({});
    location.reload();
  });
  const rows = body.querySelectorAll('.row');
  const last = rows[rows.length - 1];
  if (last) last.after(reset);
  else body.prepend(reset);

  function open(on: boolean): void {
    panel.hidden = !on;
    button.classList.toggle('on', on);
    button.setAttribute('aria-expanded', String(on));
  }
  button.addEventListener('pointerdown', (e) => e.stopPropagation());
  button.addEventListener('click', () => open(panel.hidden));
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  panel.addEventListener('pointerup', (e) => e.stopPropagation());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') open(false);
  });
  document.body.append(button, panel);
  return {
    button,
    panel,
    open,
    isOpen: () => !panel.hidden,
    setLanguage(lang: Lang): void {
      for (const update of labelUpdaters) update(lang);
    },
  };
}
