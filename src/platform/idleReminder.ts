import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import type { TimerSnapshot } from '../domain/types';
import { desktopBridge } from './desktop';

const preference = 'sg.focusIdleReminder';
export type IdleChoice = 'keep' | 'deduct' | 'distract';
export const useIdleReminder = create(() => ({ enabled: false, busy: false, error: '' }));

export async function setIdleReminder(enabled: boolean) {
  const current = useIdleReminder.getState();
  if (!desktopBridge.isDesktop() || current.busy || current.enabled === enabled) return;
  useIdleReminder.setState({ busy: true, error: '' });
  try {
    await invoke('timer_watch_idle', { enabled });
    useIdleReminder.setState({ enabled });
    try {
      if (enabled) localStorage.setItem(preference, '1');
      else localStorage.removeItem(preference);
    } catch {
      useIdleReminder.setState({ error: '本次设置已生效，重启后请重新检查' });
    }
  } catch {
    useIdleReminder.setState({ error: '未能更改空闲提醒，请重试' });
  } finally {
    useIdleReminder.setState({ busy: false });
  }
}

export function restoreIdleReminder() {
  if (!desktopBridge.isDesktop()) return;
  try {
    if (localStorage.getItem(preference) === '1') void setIdleReminder(true);
  } catch {
    useIdleReminder.setState({ error: '无法读取本机空闲提醒设置' });
  }
}

export function reviewRunningIdle(startedAt: number, seconds: number, choice: IdleChoice) {
  return invoke<TimerSnapshot>('timer_review_idle', { startedAt, seconds, choice });
}
