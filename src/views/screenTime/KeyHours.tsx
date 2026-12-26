import { useMemo, type KeyboardEvent } from 'react';
import { ChartTooltip } from '../../components/ChartTooltip';
import { useChartTip } from '../../hooks/useChartTip';
import { todayIso, weekdayShort } from '../../utils/date';
import { number, type Scope, type Totals } from './model';

const hours = Array.from({ length: 24 }, (_, h) => h);
const time = (hour: number) => String(hour).padStart(2, '0') + ':00';

export function KeyHours({ days, scope, approximate, picked, setPicked }: {
  days: Totals['keyHours']; scope: Scope; approximate: boolean;
  picked?: number; setPicked: (hour: number | undefined) => void;
}) {
  const { ref, tip, show, hide } = useChartTip<number>();
  const daily = scope === 'day';
  const now = new Date();
  const today = todayIso(now);
  const hour = now.getHours();
  const cells = useMemo(() => days.flatMap(({ date, keys }) => {
    const label = date.slice(5) + ' ' + weekdayShort(date);
    return hours.map(h => {
      const count = keys[h] ?? 0;
      const future = !count && (date > today || (date === today && h > hour));
      const text = count ? (approximate ? '敲击约 ' : '敲击 ') + number(count) + ' 次' : future ? '还没到这个时段' : '暂无记录';
      const period = (daily ? '' : label + ' ') + time(h) + ' – ' + time(h + 1);
      return { count, future, text, period, label, h };
    });
  }), [days, daily, approximate, today, hour]);
  const peak = cells.reduce((best, cell, i) => cell.count > cells[best].count ? i : best, 0);
  const active = picked ?? peak;
  const current = cells[active];

  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (!e.key.startsWith('Arrow') || e.metaKey || e.ctrlKey || e.altKey) return;
    const stride = daily ? getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').length : 24;
    const step = { ArrowUp: -stride, ArrowDown: stride, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = active + step;
    const button = e.currentTarget.querySelector<HTMLButtonElement>('[data-slot="' + next + '"]');
    if (!button) return;
    hide();
    setPicked(next);
    button.focus();
  }

  // 悬停只更新浮层，不重复构建整月的格子。
  const grid = useMemo(() => cells.map(({ count, period, text, label, h, future }, i) => {
    const level = count ? Math.ceil(Math.sqrt(count / cells[peak].count) * 4) : 0;
    return <div className="device-hour-slot" key={i}>
      {!daily && h === 0 && <span className="device-hour-date">{label}</span>}
      {!daily && i < 24 && h % 3 === 0 && <span className="device-hour-tick">{time(h).slice(0, 2)}</span>}
      <button type="button" data-heat={level} data-slot={i} data-future={future || undefined}
        aria-label={period + ' · ' + text} aria-pressed={active === i} tabIndex={active === i ? 0 : -1}
        onMouseEnter={e => show(e, i)} onMouseLeave={hide} onClick={() => setPicked(i)}>
        {daily && <><span>{time(h)}</span><b className="num">{count ? number(count) : '—'}</b></>}
      </button>
    </div>;
  }), [cells, peak, active, daily, show, hide, setPicked]);

  return <>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
      <p aria-live="polite">{!daily && current.label + ' · '}{current.h} 时 · {current.text}</p>
      <div className="flex items-center gap-1 text-[var(--ink-muted)]">
        {picked !== undefined && <button type="button" className="sg-link mr-2" onClick={() => setPicked(undefined)}>回到峰值</button>}
        少{[0, 1, 2, 3, 4].map(n => <i key={n} className="size-3 rounded-[var(--radius-sm)]" style={{ background: 'var(--heat-' + n + ')' }}/>)}多
      </div>
    </div>
    <div ref={ref} className={'device-hours ' + scope} role="group" aria-label="全电脑敲击时段热力图" onKeyDown={navigate}>
      {grid}
      {tip && <ChartTooltip x={tip.x} y={tip.y} title={cells[tip.data].period}>{cells[tip.data].text}</ChartTooltip>}
    </div>
  </>;
}
