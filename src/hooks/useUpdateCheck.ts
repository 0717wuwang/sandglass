import { isWindows } from '../platform/system';
import { useEffect } from 'react';
import { create } from 'zustand';
import { desktopBridge } from '../platform/desktop';
import {
  fetchLatestRelease, installRelease, restartAfterUpdate, shouldAutoCheck, skippedVersion,
  supportsAppUpdate, type UpdateCheckResult, type UpdateInfo,
} from '../platform/updateService';
import { useSandglassStore } from '../store/useSandglassStore';

type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'installing' | 'failed' | 'installed' | 'restarting';

interface UpdateState {
  banner: UpdateInfo | null;
  last: UpdateCheckResult | null;
  phase: UpdatePhase;
  progress: number;
  error: string;
  check: (manual: boolean) => Promise<void>;
  install: () => Promise<void>;
  restart: () => Promise<void>;
  dismiss: () => void;
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  banner: null,
  last: null,
  phase: 'idle',
  progress: 0,
  error: '',
  check: async (manual) => {
    if (isWindows) return;
    const retry = manual && get().phase === 'failed';
    if (get().phase !== 'idle' && !retry) return;
    set({ phase: 'checking', error: '' });
    const last = await fetchLatestRelease();
    if (retry && last.status === 'error') {
      set({ phase: 'failed', error: last.message });
      return;
    }
    const banner = last.status === 'available' && (manual || skippedVersion() !== last.info.version) ? last.info : null;
    set({ phase: 'idle', last, banner });
    // 只有明确点了「检查并更新」才接着下载。启动检查仍然只提示。
    if (manual && banner?.canInstall) await get().install();
  },
  install: async () => {
    const { phase, last } = get();
    if (phase !== 'idle' || last?.status !== 'available' || !last.info.canInstall) return;
    set({ phase: 'downloading', progress: 0, error: '', banner: last.info });
    try {
      await installRelease(last.info.version, (progress) => {
        if (get().phase === 'downloading') set({ progress, phase: progress === 100 ? 'installing' : 'downloading' });
      });
      set({ phase: 'installed' });
    } catch (err) {
      set({ phase: 'failed', error: typeof err === 'string' ? err : '更新失败，请稍后重试' });
    }
  },
  restart: async () => {
    if (get().phase !== 'installed') return;
    const app = useSandglassStore.getState();
    if (app.taskDialog.open || app.confirmDialog || app.deliveryCheck || app.phaseSlip) {
      set({ error: '请先完成当前编辑，再重启流沙' });
      return;
    }
    set({ phase: 'restarting', error: '' });
    try {
      await app.flushPersist(true);
    } catch {
      set({ phase: 'installed', error: '修改尚未保存，已取消重启。请先重试保存' });
      return;
    }
    try {
      await restartAfterUpdate();
    } catch (err) {
      set({ phase: 'installed', error: typeof err === 'string' ? err : '请退出流沙，再重新打开' });
    }
  },
  dismiss: () => set({ banner: null }),
}));

/** 主窗口专用：启动后静默查一次（至多每 20 小时一次），只在桌面端 */
export function useUpdateCheck(active: boolean) {
  const enabled = useSandglassStore((s) => s.settings.autoCheckUpdates);
  useEffect(() => {
    if (isWindows || !active || !enabled || !desktopBridge.isDesktop() || !shouldAutoCheck()) return;
    const handle = window.setTimeout(() => {
      if (shouldAutoCheck()) void useUpdateStore.getState().check(false);
    }, 8000);
    return () => window.clearTimeout(handle);
  }, [active, enabled]);
}

export function useUpdateStatusText() {
  const { phase, last, progress, error } = useUpdateStore();
  if (error) return error;
  if (phase === 'checking') return '正在检查…';
  if (phase === 'downloading') return progress ? `正在下载更新 · ${progress}%` : '正在下载更新…';
  if (phase === 'installing') return '签名已验证，正在安装，请勿退出';
  if (phase === 'installed') return '更新已安装，下次启动时生效';
  if (phase === 'restarting') return '正在保存并重启…';
  if (!last) return supportsAppUpdate() ? '点击后自动下载并安装正式版，重启时间由你决定' : '检查 GitHub 上的正式版本';
  if (last.status === 'available') return last.info.canInstall
    ? `有新版本 ${last.info.version}，安装完成后可自行选择重启时间`
    : `有新版本 ${last.info.version}，请下载并覆盖安装`;
  if (last.status === 'latest') return '已经是最新版本';
  return last.message;
}
