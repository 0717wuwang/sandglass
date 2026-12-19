import type { ReactNode } from 'react';
import { GradeBadge } from '../../components/Grade';
import { MoodIcon } from '../../components/Mood';
import type { RangeStratum, ReviewRange } from '../../domain/reviewRange';
import { roundCny } from '../../domain/dueItems';
import { formatHoursShort } from '../../utils/date';

/** 按项目分色的一条；scale 是满格的分钟数 */
export function StrataBar({ strata, scale, className, track }: { strata: RangeStratum[]; scale: number; className: string; track: string }) {
  return (
    <span aria-hidden="true" className={`flex overflow-hidden ${className}`} style={{ background: track }}>
      {strata.map((s) => <span key={s.projectId ?? 'general'} style={{ width: `${(s.minutes / Math.max(1, scale)) * 100}%`, background: s.color }} />)}
    </span>
  );
}

function Row({ label, value, foot, children }: { label: string; value?: ReactNode; foot?: string; children?: ReactNode }) {
  return (
    <div className="border-t border-[color-mix(in_srgb,var(--ink-on-dark)_15%,transparent)] py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-[var(--ink-on-dark-muted)]">{label}</span>
        {value !== undefined && <span className="font-mono-num text-base font-semibold">{value}</span>}
      </div>
      {foot && <div className="mt-0.5 text-right text-[11.5px] text-[var(--ink-on-dark-muted)]">{foot}</div>}
      {children}
    </div>
  );
}

const countDelta = (now: number, before: number, unit: string) =>
  now === before ? `和上${unit}一样` : `比上${unit} ${now > before ? '+' : '−'}${Math.abs(now - before)}`;

/** 复盘 · 周 / 月右侧的深色沙层卡：合计、和上一段比、按项目分色、评级和心情各几天；月卡最后是到期事项实际付了多少（F8） */
export function RangeLayerCard({ title, code, range, unit, spend }: {
  title: string;
  code: string;
  range: ReviewRange;
  unit: '周' | '月';
  spend?: { cny: number; count: number };
}) {
  const delta = range.focusMinutes - range.prevFocusMinutes;
  return (
    <aside aria-label={title} className="min-w-0 rounded-[var(--radius-lg)] bg-[var(--bg-chamber)] px-5 py-4 text-[var(--ink-on-dark)] shadow-[var(--shadow-chamber)]">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="sg-display text-lg">{title}</h2>
        <span className="font-mono-num text-[11px] text-[var(--ink-on-dark-accent)]">{code}</span>
      </div>
      <Row label="专注" value={formatHoursShort(range.focusMinutes)} foot={[
        range.prevFocusMinutes ? `比上${unit} ${delta >= 0 ? '+' : '−'}${formatHoursShort(Math.abs(delta))}` : `上${unit}没有专注记录`,
        range.manualMinutes ? `含补记 ${formatHoursShort(range.manualMinutes)}` : '',
      ].filter(Boolean).join(' · ')} />
      <Row label="完成" value={`${range.completed} 项`} foot={countDelta(range.completed, range.prevCompleted, unit)} />
      <Row label="推进的项目" value={range.projectCount}>
        {range.projects.length > 0 && (
          <>
            <StrataBar strata={range.projects} scale={range.focusMinutes} className="mt-2 h-1.5 gap-0.5 rounded-[var(--radius-bar)]" track="transparent" />
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--ink-on-dark-muted)]">
              {range.projects.map((s) => (
                <span key={s.projectId ?? 'general'} className="inline-flex min-w-0 items-center gap-1">
                  <i className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-dot)]" style={{ background: s.color }} />
                  <span className="break-words">{s.label}</span>
                </span>
              ))}
            </div>
          </>
        )}
      </Row>
      <Row label="交付验收" value={range.delivered} foot={`上${unit} ${range.prevDelivered}`} />
      <Row label="评级">
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px]">
          {range.gradeDays.length ? range.gradeDays.map(({ grade, days }) => (
            <span key={grade ?? 'rest'} className="font-mono-num inline-flex items-center gap-1">
              <GradeBadge g={{ grade }} onDark size="sm" />{days}
            </span>
          )) : <span className="text-[var(--ink-on-dark-muted)]">这段时间没有评级记录</span>}
        </div>
      </Row>
      <Row label="心情">
        <div className="mt-2 flex flex-wrap gap-3">
          {range.moodDays.map((days, i) => (
            <span key={i} className="font-mono-num inline-flex items-center gap-1 text-[11.5px]" style={{ color: days ? undefined : 'var(--ink-on-dark-muted)' }}>
              <span style={{ opacity: days ? 1 : 0.5 }}><MoodIcon mood={i + 1} size={16} onDark /></span>{days}
            </span>
          ))}
        </div>
      </Row>
      {spend && spend.count > 0 && <Row label="到期支出" value={`约 ${roundCny(spend.cny)}`} foot={`${spend.count} 笔`} />}
    </aside>
  );
}
