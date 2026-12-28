import type { CSSProperties } from 'react';
import { ArrowRight, CalendarClock, Link2Off } from 'lucide-react';
import type { Move, SchedulePlan } from '../domain/schedule';
import { daysFromToday, shiftIso } from '../utils/date';
import { Mark } from './DeliveryMaterial';
import './schedule.css';

export function ScheduleChart({ plan, toggle }: { plan: SchedulePlan; toggle: (id: string) => void }) {
  const origin = plan.rows[0];
  const addedFrom = shiftIso(origin.end!, 1);
  const growthStart = origin.nextStart && origin.nextStart > addedFrom ? origin.nextStart : addedFrom;
  const rows: Move[] = [...plan.rows, ...plan.context.map(row => ({ ...row, nextStart: row.start, nextEnd: row.end }))];
  const dates = rows.flatMap(r => [r.start, r.end, r.nextStart, r.nextEnd]).filter((d): d is string => !!d).sort();
  const first = dates[0], last = dates[dates.length - 1];
  const days = daysFromToday(last, first) + 1;
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const fmt = (s: string) => s.slice(sameMonth ? 8 : sameYear ? 5 : 0);
  const span = (a: string | null, b: string | null) => {
    if (a && b && a > b) return `排期 ${fmt(a)} · 截止 ${fmt(b)}`;
    return a && b && a !== b ? fmt(a) + '–' + fmt(b) : a || b ? fmt((b || a)!) : '无日期';
  };
  const scale = 100 / days;
  const pos = (d: string) => daysFromToday(d, first) * scale;
  const ticks = Math.min(days, sameMonth ? 18 : sameYear ? 8 : 4);
  const range = (start: string | null, end: string | null): CSSProperties => {
    const left = pos((start || end)!);
    return { left: left + '%', width: pos((end || start)!) - left + scale + '%' };
  };
  // 排期晚于截止时是两个独立的日期，不能画成一段倒序工期。
  const bar = (className: string, start: string | null, end: string | null) =>
    start && end && start > end ? <>
      <i className={className} style={range(end, end)} />
      <i className={className} style={range(start, start)} />
    </> : <i className={className} style={range(start, end)} />;
  return <div className="sg-shift">
    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-xs">
      <strong>顺延预览</strong>
      <div className="flex items-center gap-2 text-[var(--ink-muted)]">
        <i className="w-4 border-t border-dashed" />原排期
        <i className="h-2 w-4 bg-[var(--accent)]" />调整后
        <i className="h-2 w-4 bg-[var(--hairline-strong)]" />不变
      </div>
    </div>
    <div style={{ '--marker': pos(origin.nextEnd!) + scale + '%', '--step': 100 / ticks + '%' } as CSSProperties}>
      <div className="shift-line bg-[var(--bg-elevated)] text-[11px] text-[var(--ink-muted)]">
        <div className="px-2.5 py-2">{sameMonth ? first.slice(0, 7) : sameYear ? first.slice(0, 4) + ' 年' : '日期'}</div>
        <div className="shift-axis font-mono-num">
          {Array.from({ length: ticks }, (_, i) => {
            const day = shiftIso(first, Math.floor(days * i / ticks));
            return <span key={day} className={day === origin.nextEnd ? 'bg-[var(--accent)] text-[var(--on-accent)]' : ''}>{fmt(day)}</span>;
          })}
        </div>
      </div>
      {rows.map(row => {
        const current = row === origin, active = plan.moves.has(row.key);
        const checked = active && !current;
        const canPick = !current && !!row.via && !row.reason;
        const why = plan.skipped.get(row.key) ?? (!active ? (row.via ? '' : origin.links.includes(row.key) ? '本次不动' : '未关联') : '');
        const other = row.project && row.project.id !== origin.project?.id && (row.target.milestoneId || row.target.taskId);
        const label = <>
          {current ? <CalendarClock size={16} className="shrink-0 text-[var(--accent)]" /> :
            canPick ? <Mark checked={checked} /> : <Link2Off size={16} className="shrink-0 text-[var(--ink-muted)]" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <strong className="block text-[13px]">{row.name}</strong>
            {other && <span className="block text-[11px] text-[var(--ink-muted)]">{row.project?.title}</span>}
            <span className="font-mono-num mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-[var(--ink-muted)]">
              {span(row.start, row.end)}
              {active && <><ArrowRight size={12} /><b className="text-[var(--ink-primary)]">{span(row.nextStart, row.nextEnd)}</b></>}
              {why && <span>· {why}</span>}
            </span>
            {row.via && row.via !== origin.name && row.via !== '后续阶段' &&
              <span className="block text-[11px] text-[var(--ink-muted)]">跟随 {row.via}</span>}
          </span>
        </>;
        return <div key={row.key} className={'shift-line' + (current ? ' shift-origin' : '')}
          style={{ '--series': row.project?.color || 'var(--accent)' } as CSSProperties}>
          {canPick ? <button type="button" className="shift-label" role="checkbox" aria-checked={checked}
            aria-label={`本次顺延${other ? row.project?.title + ' · ' : ''}${row.name}`}
            onClick={() => toggle(row.key)}>{label}</button> : <div className="shift-label">{label}</div>}
          <div className="shift-track" aria-hidden="true">
            {(row.start || row.end) && bar(active ? 'shift-old' : 'shift-still', row.start, row.end)}
            {active && <>
              {row.start && row.nextStart && row.nextStart > row.start &&
                <i className="shift-arrow" style={{ left: pos(row.start) + '%', width: pos(row.nextStart) - pos(row.start) + '%' }} />}
              {bar('shift-new', row.nextStart, row.nextEnd)}
              {current && row.nextEnd && growthStart <= row.nextEnd && <i className="shift-growth" style={range(growthStart, row.nextEnd)} />}
            </>}
          </div>
        </div>;
      })}
    </div>
  </div>;
}
