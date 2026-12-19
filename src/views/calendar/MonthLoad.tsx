import { useState } from 'react';
import { dayLabel } from './useScheduleDrag';

/** 月历上方的排期概览。整条只有一个 Tab 停靠点，左右键逐日读数。 */
export function MonthLoad({ days, selectedDay, onPickDay }: {
  days: { date: string; tasks: number; nodes: number }[];
  selectedDay: string | null;
  onPickDay: (date: string | null) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const peak = days.reduce((a, b) => a.tasks + a.nodes >= b.tasks + b.nodes ? a : b);
  const max = peak.tasks + peak.nodes;
  const current = days.find((d) => d.date === (focus ?? selectedDay));
  const active = days.find((d) => d.date === hover) ?? current;
  const shown = active ?? peak;
  return (
    <div className="sg-month-load" role="group" aria-label="本月日程分布">
      <svg aria-hidden className="sg-schedule-flag" viewBox="0 0 20 20" width="40" height="40" shapeRendering="crispEdges">
        <path fill="var(--ink-secondary)" d="M12 1h1v9h-1z" />
        <path fill="var(--accent)" d="M13 2h6v1h-1v1h-1v1h1v1h1v1h-6z" />
        <path fill="var(--heat-2)" d="M1 15h4v4H1zM7 12h4v7H7zM13 10h4v9h-4z" />
        <path fill="var(--accent)" d="M1 15h4v1H1zM7 12h4v1H7zM13 10h4v1h-4zM4 16h1v3H4zM10 13h1v6h-1zM16 11h1v8h-1z" />
        <path fill="var(--progress)" d="M3 7h1v1h1v1H4v1H3V9H2V8h1zM7 4h1v1H7z" />
      </svg>
      <div className="sg-load-key shrink-0">
        <div className="text-xs font-semibold">
          {active || max ? `${Number(shown.date.slice(8))} 日${active ? '' : '最多'} · ${shown.tasks + shown.nodes} 项` : '本月暂无安排'}
        </div>
        <div className="mt-1 flex gap-2 text-[11px] text-[var(--ink-secondary)]">
          <span><i className="sg-load-tasks" />任务 {shown.tasks}</span>
          <span><i className="sg-load-nodes" />节点 {shown.nodes}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1" onPointerLeave={() => setHover(null)}>
        {days.map(({ date, tasks, nodes }, i) => (
          <button key={date} type="button" aria-label={`${dayLabel(date)}，${tasks} 项任务，${nodes} 个节点`} aria-pressed={date === selectedDay}
            tabIndex={date === (current ?? peak).date ? 0 : -1} data-highlight={date === shown.date && !!(active || max)}
            onPointerEnter={() => setHover(date)}
            onFocus={() => setFocus(date)} onBlur={() => setFocus(null)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              setHover(null);
              const next = e.key === 'ArrowLeft' ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling;
              if (next instanceof HTMLButtonElement) next.focus();
            }}
            onClick={() => onPickDay(date === selectedDay ? null : date)}>
            <span className="sg-load-bar" style={{ height: tasks + nodes ? Math.max(4, 27 * (tasks + nodes) / max) : 2 }}>
              {nodes > 0 && <i className="sg-load-nodes" style={{ flex: nodes }} />}
              {tasks > 0 && <i className="sg-load-tasks" style={{ flex: tasks }} />}
            </span>
            <span className="font-mono-num text-[10px]">{!i || (i + 1) % 5 === 0 || date === shown.date ? i + 1 : ''}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
