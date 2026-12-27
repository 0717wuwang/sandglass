import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PageStatus } from '../../components/PageHeaderSlots';
import { Segmented } from '../../components/Segmented';
import { Select } from '../../components/Select';
import { useToday } from '../../hooks/useToday';
import { useSandglassStore } from '../../store/useSandglassStore';
import { CN_WEEKDAYS, formatFriendlyDate, parseIsoDate, shiftIso, shiftMonthIso } from '../../utils/date';
import { weekStartOf } from '../../utils/weeklyReport';
import { DeviceSummary } from '../../components/DeviceSummary';
import { ReviewDay } from './ReviewDay';
import { ReviewMonth } from './ReviewMonth';
import { ReviewWeek } from './ReviewWeek';

type Scope = 'day' | 'week' | 'month';
const END_DAYS = CN_WEEKDAYS.map((day, i) => ({ value: String(i), label: day + '截止', hint: CN_WEEKDAYS[(i + 1) % 7] + '起' }));
const SCOPES: Array<{ key: Scope; label: string }> = [{ key: 'day', label: '日' }, { key: 'week', label: '周' }, { key: 'month', label: '月' }];
const STEP = { day: ['前一天', '后一天'], week: ['上一周', '下一周'], month: ['上个月', '下个月'] } as const;

const md = (iso: string) => { const d = parseIsoDate(iso); return `${d.getMonth() + 1} 月 ${d.getDate()} 日`; };
const weekText = (start: string) => {
  const end = shiftIso(start, 6);
  return start.slice(5, 7) === end.slice(5, 7) ? `${md(start)} – ${Number(end.slice(8))} 日` : `${md(start)} – ${md(end)}`;
};

/** 翻页：往前不限，往后到今天为止；翻到的日子比今天晚时停在今天 */
function period(scope: Scope, date: string, today: string, endDay: number) {
  const min = (iso: string) => (iso > today ? today : iso);
  if (scope === 'day') {
    const tag = date === today ? ' · 今天' : date === shiftIso(today, -1) ? ' · 昨天' : '';
    return { status: formatFriendlyDate(date), label: formatFriendlyDate(date) + tag, prev: shiftIso(date, -1), next: date < today ? shiftIso(date, 1) : null };
  }
  if (scope === 'week') {
    const start = weekStartOf(date, endDay);
    const thisWeek = weekStartOf(today, endDay);
    const tag = start === thisWeek ? ' · 本周' : start === shiftIso(thisWeek, -7) ? ' · 上周' : '';
    return { status: weekText(start), label: weekText(start) + tag, prev: shiftIso(date, -7), next: start < thisWeek ? min(shiftIso(date, 7)) : null };
  }
  const text = `${date.slice(0, 4)} 年 ${Number(date.slice(5, 7))} 月`;
  return { status: text, label: text, prev: shiftMonthIso(date, -1), next: date.slice(0, 7) < today.slice(0, 7) ? min(shiftMonthIso(date, 1)) : null };
}

/** 复盘页签：日 / 周 / 月切换和翻页，可以回看、补写过去任意一天 */
export function ReviewPeriod() {
  const today = useToday();
  const scope = useSandglassStore((s) => s.reviewScope);
  const date = useSandglassStore((s) => s.reviewDate) ?? today;
  const openReview = useSandglassStore((s) => s.openReview);
  const endDay = useSandglassStore(s => s.settings.weeklyReportEndDay);
  const updateSettings = useSandglassStore(s => s.updateSettings);
  const p = period(scope, date, today, endDay);
  const nav = 'grid h-7 w-7 place-items-center rounded-[var(--radius-sm)] border border-[var(--hairline-strong)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <>
      <PageStatus>{p.status}</PageStatus>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented label="复盘范围" value={scope} options={SCOPES} onChange={(s) => openReview(s, date)} />
        <div className="flex items-center gap-2">
          <button type="button" aria-label={STEP[scope][0]} className={nav} onClick={() => openReview(scope, p.prev)}><ChevronLeft size={14} /></button>
          <b className="num min-w-[9em] text-center text-[13.5px] font-semibold text-[var(--ink-primary)]">{p.label}</b>
          <button type="button" aria-label={STEP[scope][1]} className={nav} disabled={!p.next} onClick={() => p.next && openReview(scope, p.next)}><ChevronRight size={14} /></button>
        </div>
        {scope === 'week' && <Select ariaLabel="周报截止日" variant="chip" value={String(endDay)} options={END_DAYS}
          onChange={value => void updateSettings({ weeklyReportEndDay: Number(value) })} />}
      </div>
      <DeviceSummary place="review" date={date} scope={scope} />
      {scope === 'day' ? <ReviewDay key={date} date={date} isToday={date === today} />
        : scope === 'week' ? <ReviewWeek start={weekStartOf(date, endDay)} today={today} />
        : <ReviewMonth first={`${date.slice(0, 8)}01`} today={today} />}
    </>
  );
}
