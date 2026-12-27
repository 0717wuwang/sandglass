import { useEffect, useMemo, useState } from 'react';
import { isStressPreview } from '../../data/repository';
import { loadDevice, useDevice, type DeviceDay } from '../../platform/screenTime';
import { useSandglassStore } from '../../store/useSandglassStore';
import { todayIso } from '../../utils/date';
import { dateList, summarize, type Scope } from './model';
import { compareScreen, previousDates, screenHistory } from './compare';
import { previewDeviceDays } from './previewData';

export function useDeviceData(scope: Scope, date: string, endDay = 0) {
  const prefs = useDevice(s => s.prefs);
  const revision = useDevice(s => s.revision);
  const sessions = useSandglassStore(s => s.focusSessions);
  const stress = isStressPreview();
  const dates = useMemo(() => dateList(scope, date, endDay), [scope, date, endDay]);
  const [result, setResult] = useState<{ id: string[]; prefs: typeof prefs; revision: number; days?: DeviceDay[] }>();
  useEffect(() => {
    if (stress || !prefs.enabled) return;
    let live = true;
    let timer: number | undefined;
    async function read() {
      window.clearTimeout(timer);
      try {
        const days = await loadDevice(dates, prefs);
        if (live) setResult({ id: dates, prefs, revision, days });
      } catch {
        if (live) setResult({ id: dates, prefs, revision });
      }
      if (live && !prefs.paused && dates.includes(todayIso())) timer = window.setTimeout(read, 15000);
    }
    void read();
    window.addEventListener('focus', read);
    return () => { live = false; window.clearTimeout(timer); window.removeEventListener('focus', read); };
  }, [dates, prefs, revision, stress]);
  const current = result?.id === dates && result.prefs === prefs && result.revision === revision ? result : undefined;
  const days = useMemo(() => (stress ? previewDeviceDays(dates) : current?.days), [stress, dates, current]);
  const data = useMemo(() => days && summarize(days, sessions), [days, sessions]);
  return { dates, days, data, failed: !stress && !!current && !current.days };
}

// Only the overview needs a second range. History is stable across the live 15s refreshes.
export function useScreenComparison(scope: Scope, first: string, days: DeviceDay[] | undefined, enabled: boolean) {
  const prefs = useDevice(s => s.prefs);
  const revision = useDevice(s => s.revision);
  const stress = isStressPreview();
  const range = useMemo(() => enabled ? previousDates(scope, first) : null, [enabled, first, scope]);
  const [result, setResult] = useState<{ range: string[]; revision: number; history?: ReturnType<typeof screenHistory> }>();
  useEffect(() => {
    if (!range) return;
    let live = true;
    const read = stress ? Promise.resolve(previewDeviceDays(range)) : loadDevice(range, prefs);
    read.then(days => { if (live) setResult({ range, revision, history: screenHistory(days) }); },
      () => { if (live) setResult({ range, revision }); });
    return () => { live = false; };
  }, [range, prefs, revision, stress]);
  return useMemo(() => {
    if (!days || !result || result.range !== range || result.revision !== revision) return;
    return result.history ? compareScreen(scope, days, result.history, new Date())
      : { text: '未能读取上期记录', basis: '', available: false };
  }, [days, range, result, scope, revision]);
}
