import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { isPerfPreview, isStressPreview, isTauriRuntime } from '../data/repository';

export interface FontFamily { family: string; label: string }
export type FontSize = 'small' | 'standard' | 'larger' | 'large';
interface FontPreference { family: string; size: FontSize }

const KEY = 'sandglass.uiFont';
export const DEFAULT_FONT: FontPreference = { family: '', size: 'standard' };
export const useFontPreference = create<FontPreference>(() => DEFAULT_FONT);

// 原生枚举与本机存储走同一入口。字体名会置于 CSS 双引号内，不接受转义、控制符和隐藏字族。
function fontName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return name.length <= 128 && !/^[.@]|["\\;{}]|\p{C}/u.test(name) ? name : '';
}

export async function listSystemFonts(): Promise<FontFamily[]> {
  if (!isTauriRuntime()) return [];
  try {
    const fonts = new Map<string, FontFamily>();
    for (const item of await invoke<FontFamily[]>('list_system_fonts')) {
      const family = fontName(item.family);
      const key = family.toLowerCase();
      if (family && !fonts.has(key)) fonts.set(key, { family, label: fontName(item.label) || family });
    }
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    return [...fonts.values()].sort((a, b) => collator.compare(a.label, b.label));
  } catch {
    return [];
  }
}

function applyFont({ family, size }: FontPreference) {
  const root = document.documentElement;
  root.toggleAttribute('data-ui-font', !!family);
  if (family) root.style.setProperty('--font-ui', '"' + family + '", var(--font-sans)');
  else root.style.removeProperty('--font-ui');
  if (size === 'standard') delete root.dataset.uiSize;
  else root.dataset.uiSize = size;
  useFontPreference.setState({ family, size });
}

function restoreFont() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    const size = saved?.size;
    applyFont({
      family: fontName(saved?.family),
      size: size === 'small' || size === 'larger' || size === 'large' ? size : 'standard',
    });
  } catch {
    applyFont(DEFAULT_FONT);
  }
}

export function setFontPreference(value: FontPreference) {
  const next = { family: fontName(value.family), size: value.size };
  applyFont(next);
  if (isStressPreview() || isPerfPreview()) return;
  try {
    if (!next.family && next.size === 'standard') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 无法保存时，当前窗口仍可使用。
  }
}

/** 主窗口和快捷面板共用本机偏好。仅改根节点，不触发工作台存档。 */
export function installFontPreference() {
  if (isStressPreview() || isPerfPreview()) return;
  restoreFont();
  const sync = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) restoreFont();
  };
  window.addEventListener('storage', sync);
  return () => window.removeEventListener('storage', sync);
}
