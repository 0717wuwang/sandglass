import { useEffect } from 'react';
import { backupService } from '../platform/backupService';
import { snapshotForBackup } from '../store/persistence';
import { useSandglassStore } from '../store/useSandglassStore';

/**
 * 主窗口专用：每天第一次打开（或跨过午夜）时给当前数据存一份每日备份。
 * 存的是「当天开始时」的状态——误删了今天的东西，可以从这份找回。
 */
export function useAutoBackup(active: boolean, today: string) {
  useEffect(() => {
    if (!active) return;
    // 稍等首屏与引导落定再写盘，不和启动抢 IO
    const handle = window.setTimeout(() => {
      const s = useSandglassStore.getState();
      if (!s.settings.onboarded) return;
      void snapshotForBackup(useSandglassStore.getState).then(data => backupService.ensureDaily(data, today)).catch(() => {});
    }, 3000);
    return () => window.clearTimeout(handle);
  }, [active, today]);
}
