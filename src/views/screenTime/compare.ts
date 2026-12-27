import type { DeviceDay } from '../../platform/screenTime';
import { formatTimeHHMM, shiftIso, todayIso } from '../../utils/date';
import { dateList, duration, sum, type Scope } from './model';

export function previousDates(scope: Scope, first: string) {
  // The day before the start belongs to the previous calendar period.
  return dateList(scope, shiftIso(first, -1));
}

type ScreenDay = Pick<DeviceDay, 'date' | 'apps'>;

// Retain only cumulative screen seconds, never the prior month's application records.
export function screenHistory(days: ScreenDay[]) {
  return days.map(day => {
    const elapsed = new Uint32Array(1441);
    for (const [minute, counts] of Object.entries(day.apps)) elapsed[+minute + 1] = sum(Object.values(counts));
    for (let i = 1; i <= 1440; i++) elapsed[i] += elapsed[i - 1];
    return elapsed;
  });
}

export function compareScreen(scope: Scope, current: ScreenDay[], previous: ReturnType<typeof screenHistory>, now: Date) {
  const today = todayIso(now);
  const reference = { day: '昨天', week: '上周', month: '上月' }[scope];
  const cutoff = now.getHours() * 60 + now.getMinutes();
  const end = Math.min(current.filter(d => d.date <= today).length, previous.length);
  let pairs = 0, delta = 0;
  for (let i = 0; i < end; i++) {
    // Compare complete minutes, excluding the open minute on both sides.
    const before = current[i].date === today ? cutoff : 1440;
    const b = previous[i][before];
    if (!b) continue;
    let a = 0;
    for (const [minute, counts] of Object.entries(current[i].apps)) {
      if (+minute < before) a += sum(Object.values(counts));
    }
    if (!a) continue;
    pairs++;
    delta += a - b;
  }
  if (!pairs) return { text: '暂无可对比的同期记录', basis: '', available: false };
  const basis = [];
  if (scope === 'month' && current.length !== previous.length) basis.push('前 ' + end + ' 天');
  if (pairs < end) basis.push('仅比较双方有记录的 ' + pairs + ' 天');
  if (current[end - 1].date === today) basis.push('截至 ' + formatTimeHHMM(+now));
  const period = reference + (scope === 'day' ? '' : '同期');
  const text = delta === 0 ? '与' + period + '持平'
    : '比' + period + (delta > 0 ? '多 ' : '少 ') + duration(Math.abs(delta));
  return { text, basis: basis.join(' · ') };
}
