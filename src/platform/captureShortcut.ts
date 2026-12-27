import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { desktopBridge } from './desktop';

const preference = 'sg.captureShortcut';
export const useCaptureShortcut = create(() => ({ enabled: false, busy: false, error: '' }));

export async function setCaptureShortcut(enabled: boolean) {
  const state = useCaptureShortcut.getState();
  if (!desktopBridge.isDesktop() || state.busy || state.enabled === enabled) return;
  useCaptureShortcut.setState({ busy: true, error: '' });
  try {
    await invoke('set_capture_shortcut', { enabled });
    useCaptureShortcut.setState({ enabled });
  } catch {
    useCaptureShortcut.setState({ error: enabled
      ? '快捷键可能已被占用，仍可从托盘图标打开快捷面板'
      : '未能关闭快捷键，请重试' });
  } finally {
    try {
      if (useCaptureShortcut.getState().enabled) localStorage.setItem(preference, '1');
      else localStorage.removeItem(preference);
    } catch {
      useCaptureShortcut.setState({ error: '无法保存快捷键设置，重启后请重新检查' });
    }
    useCaptureShortcut.setState({ busy: false });
  }
}

export function restoreCaptureShortcut() {
  if (!desktopBridge.isDesktop()) return;
  try {
    if (localStorage.getItem(preference) === '1') void setCaptureShortcut(true);
  } catch {
    useCaptureShortcut.setState({ error: '无法读取本机快捷键设置' });
  }
}
