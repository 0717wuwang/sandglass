import type { FocusSession } from '../../domain/types';
import type { Counter, DeviceDay } from '../../platform/screenTime';
import { getMonthGrid, getWeekDates, parseIsoDate } from '../../utils/date';

export type Scope = 'day' | 'week' | 'month';
export const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
export const number = (n: number) => n.toLocaleString('en-US');
export const travelMeters = (units: number) => units * 0.0254 / 96;
export function distance(units: number) {
  const m = travelMeters(units);
  if (m < 0.01) return m ? '< 1 cm' : '0 m';
  if (m < 1) return Math.round(m * 100) + ' cm';
  return m < 1000 ? Number(m.toFixed(1)) + ' m' : Number((m / 1000).toFixed(2)) + ' km';
}
export function duration(seconds: number) {
  if (seconds < 60) return seconds + ' 秒';
  const m = Math.floor(seconds / 60);
  return (m >= 60 ? Math.floor(m / 60) + ' 小时' : '') + (m % 60 ? (m >= 60 ? ' ' : '') + m % 60 + ' 分' : '');
}
export function dateList(scope: Scope, date: string, endDay = 0) {
  if (scope === 'week') return getWeekDates(date, endDay);
  if (scope === 'month') return getMonthGrid(date).filter(d => d.inMonth).map(d => d.date);
  return [date];
}
function add(map: Counter, k: string, n: number) { map[k] = (map[k] ?? 0) + n; }
const counter = (): Counter => Object.create(null);
const bin = (label: string) => ({ label, seconds: 0, keys: 0, clicks: 0, scroll: 0, travel: 0, apps: counter() });
export function summarize(days: DeviceDay[], sessions: FocusSession[]) {
  const apps = counter();
  const projectFocus = counter();
  const keyHeat = counter();
  const combos = counter();
  const hourly = days.length === 1;
  const bins = hourly ? Array.from({ length: 24 }, (_, i) => bin(i + ' 时')) : days.map(d => bin(d.date.slice(5)));
  let screenDays = 0, focus = 0, overlap = 0;
  for (const [i, day] of days.entries()) {
    const start = parseIsoDate(day.date);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1).getTime();
    const intervals = sessions.filter(f => f.startedAt < end && f.endedAt > +start);
    for (const f of intervals) {
      const length = f.endedAt - f.startedAt;
      if (length <= 0) continue;
      const fraction = (Math.min(f.endedAt, end) - Math.max(f.startedAt, +start)) / length;
      const elapsed = Math.round(f.durationMinutes * 60 * fraction);
      focus += elapsed;
      if (f.projectId && elapsed) add(projectFocus, f.projectId, elapsed);
    }
    if (Object.keys(day.apps).length) screenDays++;
    for (const [slot, counts] of Object.entries(day.apps)) {
      const minute = Number(slot);
      const b = bins[hourly ? Math.floor(minute / 60) : i];
      if (!b) continue;
      const seconds = sum(Object.values(counts));
      b.seconds += seconds;
      const t = new Date(start).setHours(0, minute, 0, 0);
      const active = intervals.some(f => f.source !== 'manual' && f.startedAt < t + 60000 && f.endedAt > t);
      if (active) overlap += seconds;
      for (const [app, n] of Object.entries(counts)) {
        add(apps, app, n);
        add(b.apps, app, n);
      }
    }
    day.keys.forEach((n, h) => { bins[hourly ? h : i].keys += n; });
    day.clicks.forEach((n, h) => { bins[hourly ? h : i].clicks += n; });
    day.scroll.forEach((n, h) => { bins[hourly ? h : i].scroll += n; });
    day.travel.forEach((n, h) => { bins[hourly ? h : i].travel += n; });
    for (const [code, n] of Object.entries(day.keyHeat ?? {})) add(keyHeat, code, n);
    for (const [code, n] of Object.entries(day.combos ?? {})) add(combos, code, n);
  }
  return {
    bins, apps: Object.entries(apps).sort((a, b) => b[1] - a[1]), screenDays, focus, projectFocus,
    keyHours: days.map(({ date, keys }) => ({ date, keys })),
    keyHeat, combos,
    overlap: Math.min(focus, overlap), seconds: sum(bins.map(b => b.seconds)),
    keys: sum(bins.map(b => b.keys)), clicks: sum(bins.map(b => b.clicks)), scroll: sum(bins.map(b => b.scroll)),
    travel: sum(bins.map(b => b.travel)),
    mouseUnavailable: days.some(d => d.mouseUnavailable),
    keyboardUnavailable: days.some(d => d.keyboardUnavailable),
    keymapUnavailable: days.some(d => d.keymapUnavailable),
  };
}
export type Totals = ReturnType<typeof summarize>;

export function timeStory(n: number) {
  if (!n) return '这段时间还没有留下足迹';
  const turns = Math.floor(n / 1800), rest = Math.floor(n % 1800 / 60);
  if (n < 60) return '第一把沙刚刚落下';
  if (!turns) return '半小时的沙漏，还剩' + (n > 1740 ? ' ' + (1800 - n) + ' 秒' : '约 ' + Math.round((1800 - n) / 60) + ' 分钟');
  return '半小时的沙漏，流完了 ' + turns + ' 轮' + (rest ? '，还多 ' + rest + ' 分钟' : '');
}
export function clickStory(n: number) {
  if (!n) return '画布还空着';
  if (n < 256) return '一格一点，点亮了第一张小画布的 ' + n + ' 格';
  return '点击一次亮一格，能填满 ' + number(Math.floor(n / 256)) + ' 张 16 × 16 的画布';
}
