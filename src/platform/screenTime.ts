import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { isPerfPreview, isStressPreview, isTauriRuntime } from '../data/repository';
import { todayIso } from '../utils/date';

const preview = () => isStressPreview() || isPerfPreview();
const PREF = 'sandglass.device.settings';
const INPUT = 'sandglass.device.input.';
export const macCounts = () => isTauriRuntime() && navigator.userAgent.includes('Macintosh');
export const windowsCounts = () => isTauriRuntime() && navigator.userAgent.includes('Windows NT');
export const systemCounts = () => macCounts() || windowsCounts();
export const macInputPermissionHint = '请检查「系统设置 → 隐私与安全性 → 输入监控」。若更新后开关已打开仍检测失败，请用「−」移除流沙，再用「+」重新添加当前版本，重启流沙后点「重新检测」。';
export const inputHint = (keymap = false) => !systemCounts() ? '浏览器预览无法读取电脑的键鼠统计。'
  : keymap ? '键位与常用快捷键按天汇总，敲击总量按小时统计。两者记录范围不同，次数可能有差异。'
  : macCounts() ? '敲击只读系统总数，可在记录设置中单独开启「键位与常用快捷键」。'
  : 'Windows 按键盘状态变化总数估算敲击次数，包含修饰键。可在记录设置中单独开启「键位与常用快捷键」。';
const inputOff = { keys: false, keymap: false, clicks: false, scroll: false, travel: false };
export const defaults = {
  enabled: false, paused: false, screen: true, ...inputOff,
  home: false, review: false, due: true,
};
export type DevicePrefs = typeof defaults;
const hasMouse = (p: DevicePrefs) => p.clicks || p.scroll || p.travel;
export const hasInput = (p: DevicePrefs) => p.keys || p.keymap || hasMouse(p);
function sanitize(p: DevicePrefs) {
  if (!p.enabled || !systemCounts()) Object.assign(p, inputOff);
}
function preferences(): DevicePrefs {
  const result = { ...defaults };
  try {
    const raw = JSON.parse(preview() ? '{}' : localStorage.getItem(PREF) || '{}');
    for (const k of Object.keys(result) as (keyof DevicePrefs)[]) {
      if (typeof raw?.[k] === 'boolean') result[k] = raw[k];
    }
  } catch { /* 不可读时保持关闭 */ }
  sanitize(result);
  return result;
}
export const useDevice = create<{
  prefs: DevicePrefs; revision: number; error: string; nativeError: string; busy: boolean; verifying: boolean; notice: string;
  keymapGranted?: boolean;
  keymapCheckedOn?: string;
  range?: { date: string; scope: 'day' | 'week' | 'month' };
}>(() => ({ prefs: preferences(), revision: 0, error: '', nativeError: '', busy: false, verifying: false, notice: '' }));

export type Counter = Record<string, number>;
export interface NativeDay {
  apps: Record<number, Counter>;
  keys: number[];
  clicks: number[];
  scroll?: number[];
  travel?: number[];
  keyHeat?: Counter;
  combos?: Counter;
  mouseUnavailable?: boolean;
  keyboardUnavailable?: boolean;
  keymapUnavailable?: boolean;
}

// Beta 1 的窗口内记录只在历史区域按需读取，绝不并入全电脑总量。
export function legacyInput(dates: string[]) {
  if (preview()) return;
  const heat: Counter = Object.create(null), combos: Counter = Object.create(null);
  let keys = 0, clicks = 0;
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  const hours = (v: unknown): v is number[] => Array.isArray(v) && v.length === 24 && v.every(count);
  const valid = (v: unknown): v is Counter => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(count);
  try {
    for (const date of dates) {
      const stored = localStorage.getItem(INPUT + date);
      if (!stored) continue;
      const data: Record<string, unknown> = JSON.parse(stored);
      if (!hours(data?.keys) || !hours(data?.clicks) || !valid(data?.heat) || !valid(data?.combos)) return 'invalid';
      for (const n of data.keys) keys += n;
      for (const n of data.clicks) clicks += n;
      for (const [k, n] of Object.entries(data.heat)) heat[k] = (heat[k] ?? 0) + n;
      for (const [k, n] of Object.entries(data.combos)) combos[k] = (combos[k] ?? 0) + n;
    }
  } catch { return 'invalid'; }
  if (keys || clicks || Object.keys(heat).length || Object.keys(combos).length) return { keys, clicks, heat, combos };
}

function configure(p: DevicePrefs, authorize = false) {
  return invoke<boolean>('screen_configure', {
    options: { screen: p.enabled && p.screen, keys: p.keys, keymap: p.keymap, clicks: p.clicks, scroll: p.scroll, travel: p.travel, paused: p.paused },
    authorize,
  });
}

export async function checkKeymapPermission(request = false, openSettings = false): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const checkedOn = todayIso();
  try {
    const granted = await invoke<boolean>('screen_keymap_permission', { request, openSettings });
    useDevice.setState(s => ({ keymapGranted: granted, keymapCheckedOn: checkedOn, revision: s.revision + 1 }));
    return !!granted;
  } catch {
    useDevice.setState({ keymapGranted: undefined, keymapCheckedOn: undefined });
    return false;
  }
}

export function startDevice() {
  // Startup never requests authentication. Native code checks its own saved consent.
  if (useDevice.getState().prefs.enabled && isTauriRuntime()) void setDevice({});
}

export async function setDevice(patch: Partial<DevicePrefs>) {
  const { prefs, busy } = useDevice.getState();
  if (busy) return;
  const next = { ...prefs, ...patch };
  if (!next.enabled) next.paused = false;
  sanitize(next);
  const authorize = windowsCounts()
    ? (next.keys && !prefs.keys) || (next.keymap && !prefs.keymap) || (hasMouse(next) && !hasMouse(prefs))
    : hasInput(next) && !hasInput(prefs);
  const enablingKeymap = next.keymap && !prefs.keymap;
  useDevice.setState({ busy: true, verifying: authorize, notice: '', error: '' });
  try {
    if (isTauriRuntime() && (prefs.enabled || next.enabled)) {
      try {
        const approved = await configure(next, authorize);
        useDevice.setState({ nativeError: '' });
        if (hasInput(next) && approved !== true) {
          if (authorize) {
            useDevice.setState({ notice: macCounts() ? '未完成系统验证，键鼠统计保持关闭' : '未确认授权，保留原有统计设置' });
            return;
          }
          Object.assign(next, inputOff);
          useDevice.setState({ notice: '本机授权已失效，请重新开启统计项。' });
        }
      } catch (e) {
        if (authorize) {
          useDevice.setState({ notice: typeof e === 'string' ? e : '系统验证不可用，键鼠统计未开启' });
          return;
        }
        useDevice.setState({ nativeError: '无法确认系统记录状态，请退出并重新打开流沙' });
      }
    }
    try {
      if (!preview()) localStorage.setItem(PREF, JSON.stringify(next));
    } catch {
      try {
        localStorage.removeItem(PREF);
        useDevice.setState({ error: '设置保存失败，已关闭统计' });
      } catch {
        useDevice.setState({ error: '无法更改本机设置，本次已停止，请在重启后重新检查记录开关' });
      }
      Object.assign(next, inputOff, { enabled: false, paused: false });
      if (isTauriRuntime()) {
        try { await configure(next); }
        catch { useDevice.setState({ nativeError: '无法确认停止状态，请退出流沙' }); }
      }
    }
    useDevice.setState({ prefs: next });
    if (next.keymap && macCounts()) {
      void checkKeymapPermission(enablingKeymap, false);
    } else if (!next.keymap) {
      useDevice.setState({ keymapGranted: undefined, keymapCheckedOn: undefined });
    }
  } finally { useDevice.setState({ busy: false, verifying: false }); }
}

export async function clearDevice() {
  try {
    if (!preview()) for (const k of Object.keys(localStorage)) if (k.startsWith(INPUT)) localStorage.removeItem(k);
    if (isTauriRuntime()) await invoke('screen_clear');
    useDevice.setState({ error: '' });
  } finally { useDevice.setState(s => ({ revision: s.revision + 1 })); }
}

export async function loadDevice(dates: string[], prefs: DevicePrefs) {
  const counts = systemCounts();
  const native = prefs.enabled && isTauriRuntime() && (prefs.screen || (counts && hasInput(prefs)))
    ? await invoke<Record<string, NativeDay>>('screen_read', { start: dates[0], end: dates.at(-1) }) : {};
  return dates.map(date => {
    const day = native[date];
    return {
      date, apps: prefs.screen ? day?.apps ?? {} : {},
      keys: counts && prefs.keys ? day?.keys ?? [] : [],
      clicks: counts && prefs.clicks ? day?.clicks ?? [] : [],
      scroll: counts && prefs.scroll ? day?.scroll ?? [] : [],
      travel: counts && prefs.travel ? day?.travel ?? [] : [],
      keyHeat: counts && prefs.keymap ? day?.keyHeat ?? {} : {},
      combos: counts && prefs.keymap ? day?.combos ?? {} : {},
      mouseUnavailable: !!day?.mouseUnavailable,
      keyboardUnavailable: prefs.keys && !!day?.keyboardUnavailable,
      keymapUnavailable: prefs.keymap && !!day?.keymapUnavailable,
    };
  });
}
export type DeviceDay = Awaited<ReturnType<typeof loadDevice>>[number];
