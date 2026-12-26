import { useEffect, useMemo, useState } from 'react';
import { isStressPreview } from '../../data/repository';
import { loadDevice, useDevice, type DeviceDay } from '../../platform/screenTime';
import { useSandglassStore } from '../../store/useSandglassStore';
import { todayIso } from '../../utils/date';
import { dateList, summarize, type Scope } from './model';
import { previewDeviceDays } from './previewData';

export function useDeviceData(scope: Scope, date: string) {
  const prefs = useDevice(s => s.prefs);
  const revision = useDevice(s => s.revision);
  const sessions = useSandglassStore(s => s.focusSessions);
  const stress = isStressPreview();
  const dates = useMemo(() => dateList(scope, date), [scope, date]);
  const [result, setResult] = useState<{ id: string[]; prefs: typeof prefs; days?: DeviceDay[] }>();
  useEffect(() => {
    if (stress || !prefs.enabled) return;
    let live = true;
    let timer: number | undefined;
    async function read() {
      window.clearTimeout(timer);
      try {
        const days = await loadDevice(dates, prefs);
        if (live) setResult({ id: dates, prefs, days });
      } catch {
        if (live) setResult({ id: dates, prefs });
      }
      if (live && !prefs.paused && dates.includes(todayIso())) timer = window.setTimeout(read, 15000);
    }
    void read();
    window.addEventListener('focus', read);
    return () => { live = false; window.clearTimeout(timer); window.removeEventListener('focus', read); };
  }, [dates, prefs, revision, stress]);
  const current = result?.id === dates && result.prefs === prefs ? result : undefined;
  const days = useMemo(() => (stress ? previewDeviceDays(dates) : current?.days), [stress, dates, current]);
  const data = useMemo(() => days && summarize(days, sessions), [days, sessions]);
  return { dates, data, failed: !stress && !!current && !current.days };
}
