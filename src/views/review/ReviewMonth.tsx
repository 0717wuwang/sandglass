import { useMemo } from 'react';
import { GradeBadge } from '../../components/Grade';
import { MoodIcon } from '../../components/Mood';
import { layerTitle, MOTIFS } from '../../domain/motifs';
import { reviewRange } from '../../domain/reviewRange';
import { dueSpend } from '../../domain/dueItems';
import { useTodayStats } from '../../hooks/useTodayStats';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort, getMonthGrid, shiftIso, shiftMonthIso } from '../../utils/date';
import { MonthLandscape } from './MonthLandscape';
import { RangeLayerCard } from './RangeLayerCard';
import '../../styles/month.css';
import './reviewMonth.css';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
/** 热力 4 档：到每日目标是最深一档 */
const HEAT = [12, 26, 42, 62];
const heat = (level: number) => `color-mix(in srgb, var(--heat-2) ${HEAT[level - 1]}%, var(--bg-surface))`;

/** 复盘 · 月：月历格子按专注时长上热力色，写时长、评级、心情；点一格进「日」 */
export function ReviewMonth({ first, today }: { first: string; today: string }) {
  const live = useTodayStats();
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const focusSessions = useSandglassStore((s) => s.focusSessions);
  const dailyReviews = useSandglassStore((s) => s.dailyReviews);
  const dayGrades = useSandglassStore((s) => s.dayGrades);
  const settings = useSandglassStore((s) => s.settings);
  const dueItems = useSandglassStore((s) => s.dueItems);
  const openReview = useSandglassStore((s) => s.openReview);
  const goal = Math.max(60, Math.round(settings.dailyGoalHours * 60));
  const end = shiftIso(shiftMonthIso(first, 1), -1);

  const range = useMemo(
    () => reviewRange({ projects, tasks, focusSessions, dailyReviews, dayGrades }, first, end, { start: shiftMonthIso(first, -1), end: shiftIso(first, -1) }, live),
    [dailyReviews, dayGrades, end, first, focusSessions, live, projects, tasks],
  );
  const days = new Map(range.days.map((d) => [d.date, d]));

  const focused = range.days.filter((d) => d.date <= today && d.minutes > 0);
  const achieved = focused.filter((d) => d.minutes >= goal).length;

  return (
    <div className="@container">
      <div className="grid items-start gap-4 @min-[804px]:grid-cols-[minmax(0,1fr)_minmax(270px,32%)]">
        <section className="sg-l1 sg-review-month min-w-0" aria-label="这个月" data-motion={settings.motion}>
          <div className="sg-month-sky">
            <MonthLandscape motif={settings.motif} />
            <div className="relative">
              <h2 className="sg-display text-lg">专注 <strong className="font-mono-num text-2xl">{focused.length}</strong> 天</h2>
              <p className="mt-1 text-xs text-[var(--ink-secondary)]">达标 {achieved} 天 · 每日目标 {goal / 60}h</p>
            </div>
          </div>
          <div className="px-3 pb-3">
            <div className="sg-month-weekdays text-[11.5px]">
              {WEEKDAYS.map((w) => <span key={w}>周{w}</span>)}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {getMonthGrid(first).map(({ date, inMonth }) => {
                const d = inMonth ? days.get(date) : undefined;
                const day = Number(date.slice(8));
                if (!d || date > today) {
                  return (
                    <div key={date} className="sg-review-cell" data-in-month={inMonth}>
                      <span className="sg-month-date font-mono-num text-xs">{day}</span>
                    </div>
                  );
                }
                const level = d.minutes <= 0 ? 0 : d.minutes >= goal ? 4 : 1 + Math.floor((d.minutes / goal) * 3);
                const title = [`${Number(date.slice(5, 7))} 月 ${day} 日 · 专注 ${d.minutes} 分钟`, ...d.strata.map((s) => `${s.label} · ${s.minutes} 分钟`)].join('\n');
                return (
                  <button key={date} type="button" onClick={() => openReview('day', date)}
                    title={title} aria-current={date === today ? 'date' : undefined}
                    className="sg-review-cell"
                    style={{ background: level ? heat(level) : 'var(--bg-surface)' }}>
                    <span className="flex items-center justify-between">
                      <span className="sg-month-date font-mono-num text-xs">
                        <span className="sr-only">{Number(date.slice(5, 7))} 月 </span>{day}<span className="sr-only"> 日</span>
                      </span>
                      {d.mood && <MoodIcon mood={d.mood} size={20} />}
                    </span>
                    <span className="mt-auto flex flex-wrap items-center justify-between gap-0.5">
                      {d.minutes > 0 && <span className="font-mono-num text-sm font-semibold">{formatHoursShort(d.minutes)}</span>}
                      {d.grade && <GradeBadge g={d.grade} size="sm" />}
                    </span>
                    {d.minutes > 0 && (
                      <span className="sg-month-meter">
                        <span style={{ width: `${Math.min(100, d.minutes / goal * 100)}%` }} />
                        {d.minutes >= goal && <span className="sr-only">已达标</span>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex items-center gap-1 text-[11px] text-[var(--ink-muted)]" aria-hidden="true">
              少
              {HEAT.map((_, i) => <i key={i} className="h-2.5 w-2.5 rounded-[2px] border border-[var(--hairline)]" style={{ background: heat(i + 1) }} />)}
              到每日目标
            </div>
          </div>
        </section>
        <RangeLayerCard title={layerTitle(MOTIFS[settings.motif], '本月')} code={first.slice(0, 7)} range={range} unit="月" spend={dueSpend(dueItems, first, end)} />
      </div>
    </div>
  );
}
