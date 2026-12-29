import { useRef, useState } from 'react';
import { CalendarDays, Clock, Flag } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { formatIsoDate, parseIsoDate, shiftIso, todayIso, weekdayShort } from '../utils/date';
import { shiftPlan } from '../domain/taskDates';
import { AnchoredPopover } from './AnchoredPopover';
import { CALENDAR, useDateDraft } from './useDateDraft';
import { DateField } from './DateField';
import { Segmented } from './Segmented';
import { TimeField } from './TimeField';

type Mode = 'day' | 'time' | 'range';
type Plan = { date: string; last: string; start: string; end: string };
const modes: { key: Mode; label: string }[] = [
  { key:'day', label:'单日' }, { key:'time', label:'指定时段' }, { key:'range', label:'跨日' },
];
const timeClass = 'font-mono-num w-[76px] rounded-[var(--radius-md)] border border-[var(--field-border)] bg-[var(--bg-field)] p-1.5 text-center text-xs';

export function TaskSchedule({ plan, due, canSpan, change, setDue, open, setOpen }: {
  plan: Plan; due: string; canSpan: boolean; change: (next: Plan) => void;
  setDue: (due: string) => void; open: boolean; setOpen: (open: boolean) => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<Mode | null>(null);
  const [first, setFirst] = useState('');
  const [month, setMonth] = useState(() => parseIsoDate(plan.date || todayIso()));
  const { date, start, end } = plan;
  const last = canSpan ? plan.last : '';
  const mode = open && selection ? selection : start || end ? 'time' : last ? 'range' : 'day';
  const today = todayIso();
  const close = () => { setFirst(''); setSelection(null); setOpen(false); };
  const move = (day: string) => change({
    date: day, last: shiftPlan({ scheduledDate: date, scheduledEndDate: last }, day || null) ?? '',
    start: day ? start : '', end: day ? end : '',
  });
  const field = useDateDraft(date, false, move);
  const selectMode = (key: Mode) => {
    setSelection(key);
    setFirst('');
    // 切换标签只切换控件。选定日期、选完两端或填好时段，才替换旧安排。
  };
  const select = (day: string) => {
    if (mode === 'range') {
      if (!first) { setFirst(day); return; }
      const [a,b] = [first,day].sort();
      change({date:a, last:a===b?'':b, start:'', end:''});
      field.reset(a);
      close();
    } else {
      field.reset(day);
      change({ date: day, last: '', start: mode === 'time' ? start : '', end: mode === 'time' ? end : '' });
      if (mode === 'day') close();
    }
  };
  const label = last ? '至 '+last.slice(5) : start ? start+(end ? '–'+end : '') : date ? weekdayShort(date) : '选择安排';
  const calendar = {
    ...CALENDAR, month, onMonthChange:setMonth,
    modifiers: due ? { deadline:parseIsoDate(due) } : undefined,
    modifiersClassNames: { deadline: 'sg-schedule-deadline' },
  };
  return <div className="space-y-1">
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]"><Clock size={13}/>安排</span>
      {due && (last || date) > due && <span className="ml-auto text-[var(--danger)]">晚于截止</span>}
      <div className="flex h-8 w-[230px] items-center gap-1 rounded-[var(--radius-md)] border border-[var(--field-border)] bg-[var(--bg-field)] pl-2.5">
        <input {...field.input} aria-label="排期日期" className="font-mono-num min-w-0 flex-1 bg-transparent text-xs"/>
        <button type="button" ref={anchor} className="flex h-full shrink-0 items-center gap-1.5 px-2 text-[11px] text-[var(--accent-ink)]"
          aria-expanded={open} aria-label={'安排 · '+label} onClick={() => {
            if (open) close();
            else { setFirst(''); setSelection(null); setMonth(parseIsoDate(date || today)); setOpen(true); }
          }}>{label}<CalendarDays size={14}/></button>
      </div>
    </div>
    {field.error && <p role="alert" className="text-right text-[var(--danger)]">{field.error}</p>}
    <AnchoredPopover open={open} onClose={close} anchor={anchor} label="安排日期与时段" avoidEdges width={266}>
      <div className="space-y-2 px-1 text-xs">
        <Segmented value={mode} options={canSpan ? modes : modes.slice(0,2)} onChange={selectMode} label="安排方式"/>
        {mode === 'range' ? <DayPicker {...calendar} mode="range"
          selected={first ? {from:parseIsoDate(first)} : date ? { from:parseIsoDate(date), to:last ? parseIsoDate(last) : undefined } : undefined}
          onDayClick={d => select(formatIsoDate(d))} />
          : <DayPicker {...calendar} mode="single" selected={date ? parseIsoDate(date) : undefined} onDayClick={d => select(formatIsoDate(d))}/>}
        {mode === 'range' && <p className="text-[var(--ink-muted)]">{first ? first+' 起，选择另一端' : '依次选择开始和结束日期'}</p>}
        {mode === 'time' && <div className="flex items-center justify-between gap-2">
          <Clock size={14}/>
          <TimeField label="开始时间" value={start} allowEmpty className={timeClass}
            onChange={v => change({date:date || (v ? today : ''), last:'', start:v, end:v ? end : ''})}/>
          至
          <TimeField label="结束时间" value={end} allowEmpty className={timeClass}
            onChange={v => change({...plan, last:'', end:v})}/>
        </div>}
        <div className="flex gap-3 border-t border-[var(--hairline)] pt-2">
          <button type="button" className="mr-auto text-[var(--ink-muted)]" onClick={() => { field.reset(''); move(''); close(); }}>清除安排</button>
          {['今天','明天'].map((name,i) => <button type="button" key={name} className="sg-link" aria-label={'安排到'+name}
            onClick={() => {const d=shiftIso(today,i);setMonth(parseIsoDate(d));select(d)}}>{name}</button>)}
        </div>
      </div>
    </AnchoredPopover>
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]"><Flag size={13}/>截止</span>
      <DateField label="截止日期" value={due} onChange={setDue} shortcuts className="w-[230px]"/>
    </div>
  </div>;
}
