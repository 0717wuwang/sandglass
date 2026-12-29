import { useId, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { DayPicker, type DateRange } from 'react-day-picker';
import { CALENDAR, useDateDraft } from './useDateDraft';
import 'react-day-picker/style.css';
import { AnchoredPopover } from './AnchoredPopover';
import { daysFromToday, formatIsoDate, parseIsoDate, shiftIso, todayIso } from '../utils/date';

/*
 * 全应用统一的日期控件（2.9.1）：
 * - DateField：单个日期。框里直接打字（12-8、2026-12-08、明天…），点图标开日历，选填的有 × 清空。
 * - DateRangeField：成对的起止日期合成一个框，在同一张日历上先点开始再点截止。
 * - DatePickButton：只要日历的快捷入口（整理逾期的「某天」）。
 * 打错时框变红、下面一行说明原因，改对之前不交给外面；Esc 恢复原来的日期。
 */

const box = 'flex h-8 min-w-0 items-center gap-1 rounded-[var(--radius-md)] border pl-2.5 pr-1 text-xs transition-[border-color,box-shadow]';
const inputClass = 'font-mono-num min-w-0 bg-transparent text-xs text-[var(--ink-primary)] outline-none placeholder:text-[var(--ink-muted)]';
const iconBtn = 'shrink-0 rounded-[var(--radius-sm)] p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]';
const weekdayClass = 'shrink-0 text-[11px] text-[var(--ink-muted)]';
const errorClass = 'mt-1 text-[11px] leading-snug text-[var(--danger)]';

const boxStyle = (state: { error: boolean; open: boolean }) => ({
  background: 'var(--bg-field)',
  borderColor: state.error ? 'var(--danger)' : state.open ? 'var(--accent)' : 'var(--field-border)',
  boxShadow: state.error ? '0 0 0 3px var(--danger-soft)' : state.open ? '0 0 0 3px var(--accent-soft)' : undefined,
});

function CalendarFooter({ children }: { children: ReactNode }) {
  return <div className="mt-1.5 flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2 text-[11.5px] text-[var(--ink-muted)]">{children}</div>;
}
const footerLink = 'sg-link';

function CalendarButton({ label, open, onClick, reachable }: { reachable?: boolean; label: string; open: boolean; onClick: () => void }) {
  return (
    <button type="button" tabIndex={reachable ? 0 : -1} aria-label={`打开日历：${label}`} aria-expanded={open} title="选日期" onClick={onClick} className={iconBtn}>
      <CalendarDays size={13} aria-hidden="true" />
    </button>
  );
}

/** 单个日期 */
export function DateField({ value, onChange, label, required = false, id, autoFocus, shortcuts = false, className = 'w-[176px]' }: {
  value: string;
  onChange: (value: string) => void;
  /** 无障碍名称，也用在清空、日历按钮上 */
  label: string;
  /** 必填：没有 ×，清空会提示 */
  required?: boolean;
  shortcuts?: boolean;
  id?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => parseIsoDate(value || todayIso()));
  const field = useDateDraft(value, required, onChange);
  const close = () => setOpen(false);
  const pick = (v: string) => {
    setOpen(false);
    field.reset(v);
    if (v !== value) onChange(v);
  };

  return (
    <div className={`min-w-0 ${className}`}>
      <div ref={anchor} className={box} style={boxStyle({ error: !!field.error, open })}>
        <input {...field.input} id={id} autoFocus={autoFocus} aria-label={label} aria-describedby={field.error ? errorId : undefined} className={`${inputClass} w-full flex-1`} />
        {field.weekday && <span className={weekdayClass}>{field.weekday}</span>}
        {!required && field.input.value && (
          <button type="button" tabIndex={-1} aria-label={`清空${label}`} title="清空" onClick={() => pick('')} className={iconBtn}>
            <X size={12} aria-hidden="true" />
          </button>
        )}
        <CalendarButton reachable={shortcuts} label={label} open={open} onClick={() => {
          setMonth(parseIsoDate(value || todayIso()));
          setOpen(!open);
        }} />
      </div>
      {field.error && <p id={errorId} role="alert" className={errorClass}>{field.error}</p>}
      <AnchoredPopover anchor={anchor} open={open} onClose={close} avoidEdges={shortcuts}>
        <DayPicker {...CALENDAR} mode="single" selected={value ? parseIsoDate(value) : undefined} onSelect={(d) => d && pick(formatIsoDate(d))} month={month} onMonthChange={setMonth} />
        <CalendarFooter>
          <button type="button" className={footerLink} onClick={() => pick(todayIso())}>今天</button>
          {shortcuts && <>
            <button type="button" className={footerLink} onClick={() => pick(shiftIso(todayIso(), 1))}>明天</button>
            <button type="button" className={footerLink} onClick={() => pick(shiftIso(todayIso(), 7))}>一周后</button>
          </>}
          {!required && <button type="button" className={footerLink} onClick={() => pick('')}>清空</button>}
        </CalendarFooter>
      </AnchoredPopover>
    </div>
  );
}

/** 成对的起止日期：两个日期各自能打字，日历上先点开始、再点截止。起止颠倒的提示留给外面（各处已有自己的说法） */
export function DateRangeField({ from, to, onChange, labels, endOptional = false, invalid = false, describedBy, className = 'w-full' }: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  labels: [start: string, end: string];
  endOptional?: boolean;
  /** 外面判定起止颠倒时标红 */
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => parseIsoDate(from || todayIso()));
  const [picking, setPicking] = useState<DateRange | undefined>();
  const start = useDateDraft(from, true, (v) => onChange(v, to));
  const end = useDateDraft(to, !endOptional, (v) => onChange(from, v));
  const error = start.error ? `${labels[0]}：${start.error}` : end.error ? `${labels[1]}：${end.error}` : null;
  const days = from && to && to >= from ? daysFromToday(to, from) + 1 : 0;
  const close = () => setOpen(false);

  return (
    <div className={`min-w-0 ${className}`}>
      <div ref={anchor} className={box} style={boxStyle({ error: !!error || invalid, open })}>
        <input {...start.input} aria-label={labels[0]} aria-describedby={error ? errorId : describedBy} className={`${inputClass} w-[82px] shrink-0`} />
        <span className={`${weekdayClass} w-6`}>{start.weekday}</span>
        <span aria-hidden="true" className="shrink-0 px-1 text-[var(--ink-muted)]">→</span>
        <input {...end.input} placeholder={endOptional ? '可留空' : '年-月-日'} aria-label={labels[1]} aria-invalid={end.input['aria-invalid'] ?? (invalid || undefined)} aria-describedby={error ? errorId : describedBy}
          className={`${inputClass} w-[82px] shrink-0`} />
        <span className={`${weekdayClass} w-6`}>{end.weekday}</span>
        <span className="font-mono-num ml-auto shrink-0 pl-1 text-[11px] text-[var(--ink-muted)]">{days ? `${days} 天` : ''}</span>
        <CalendarButton label={`${labels[0]}和${labels[1]}`} open={open} onClick={() => {
          setPicking(from && to ? { from: parseIsoDate(from), to: parseIsoDate(to) } : undefined);
          setMonth(parseIsoDate(from || todayIso()));
          setOpen(!open);
        }} />
      </div>
      {error && <p id={errorId} role="alert" className={errorClass}>{error}</p>}
      <AnchoredPopover anchor={anchor} open={open} onClose={close}>
        {/* required：点已选中的单日不会取消选择，而是当作新的开始 */}
        <DayPicker {...CALENDAR} mode="range" required resetOnSelect selected={picking} month={month} onMonthChange={setMonth}
          onSelect={(range) => {
            setPicking(range);
            if (!range?.from || !range.to) return;
            setOpen(false);
            start.reset(formatIsoDate(range.from));
            end.reset(formatIsoDate(range.to));
            onChange(formatIsoDate(range.from), formatIsoDate(range.to));
          }} />
        <CalendarFooter>
          <span>{picking?.from && !picking.to ? `已选开始 ${formatIsoDate(picking.from).slice(5)}，再点${labels[1]}` : `先点${labels[0]}，再点${labels[1]}`}</span>
          {endOptional && to && <button type="button" className={`${footerLink} shrink-0`} onClick={() => { close(); end.reset(''); onChange(from, ''); }}>清空截止</button>}
        </CalendarFooter>
      </AnchoredPopover>
    </div>
  );
}

/** 只开日历的按钮：选一天就交给外面，早于 min 的日子不能选 */
export function DatePickButton({ onPick, min, label, className, children }: {
  onPick: (value: string) => void;
  min?: string;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button ref={anchor} type="button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)} className={className}>
        {children}
      </button>
      <AnchoredPopover anchor={anchor} open={open} onClose={close}>
        <DayPicker {...CALENDAR} mode="single" defaultMonth={parseIsoDate(min ?? todayIso())} disabled={min ? { before: parseIsoDate(min) } : undefined}
          onSelect={(d) => {
            if (!d) return;
            setOpen(false);
            onPick(formatIsoDate(d));
          }} />
      </AnchoredPopover>
    </>
  );
}
