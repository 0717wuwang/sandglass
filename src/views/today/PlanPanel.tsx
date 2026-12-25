import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CalendarPlus, ChevronRight, Clock3, Play, RefreshCw, Star } from 'lucide-react';
import { DatePickButton } from '../../components/DateField';
import { MotifIcon } from '../../components/MotifIcon';
import { Segmented } from '../../components/Segmented';
import { TimeField } from '../../components/TimeField';
import { DAY_MINUTES, toHHMM, toMinutes } from '../../domain/calendar';
import { canPlan, planCalendar, planTaskIndex, sameSlot, timePlan, type PlanItem, type PlanMode } from '../../domain/timePlan';
import type { Task } from '../../domain/types';
import { timerIsActive } from '../../platform/timerService';
import { useSandglassStore } from '../../store/useSandglassStore';
import { shiftIso, todayIso } from '../../utils/date';
import './plan.css';

const presets = [15, 30, 45, 60, 120];
const store = useSandglassStore.getState;
const clock = () => { const now = new Date(); return now.getHours() * 60 + now.getMinutes(); };
const time = (min: number) => (min >= DAY_MINUTES ? '次日 ' : '') + toHHMM(min % DAY_MINUTES);
const color = (item: PlanItem) => item.project?.color || 'var(--accent)';
const openTask = (task: Task) => store().openTaskDialog({ taskId: task.id });

function estimate(t: Task) {
  if (!t.estimatedMinutes) return '未估时，先试一小段';
  const source = t.estimateSource === 'manual' ? '手填预估' : t.estimateSource === 'default' ? '默认预估' : '旧预估，来源未知';
  return `${source} ${t.estimatedMinutes} 分钟`;
}

function toggleStar(task: Task) {
  const { tasks, toggleTaskFocus, showToast } = store();
  const target = planTaskIndex(tasks).get(task.id);
  if (!target || target.done || target.projectId !== task.projectId || target.isFocus !== task.isFocus) return;
  void toggleTaskFocus(task.id);
  showToast(task.isFocus ? '已取消今日主推' : '已设为今日主推', {
    label: '撤销',
    run: () => {
      const current = planTaskIndex(store().tasks).get(task.id);
      if (current && current.projectId === task.projectId && !current.done && current.isFocus !== task.isFocus) void toggleTaskFocus(task.id);
      else showToast('任务状态已变化，未撤销');
    },
  });
}

function PlanRow({ item, start, expanded, toggle }: {
  item: PlanItem; start: number; expanded: boolean; toggle: () => void;
}) {
  const { task, project, waiters, reasons, minutes } = item;
  const resume = project?.resumeTaskId === task.id && project.resumeNote;
  const hint = waiters.length ? `完成后，${waiters.length} 项任务可继续`
    : resume || (!task.estimatedMinutes || task.estimateSource === 'default' ? '估时待确认，先试一段' : reasons.slice(0, 2).join(' · '));
  return <div className="plan-item">
    <button type="button" className="plan-row" aria-expanded={expanded} onClick={toggle}>
      <span className="font-mono-num">{time(start)}</span>
      <span className="min-w-0 border-l-[3px] pl-2.5" style={{ borderColor: color(item) }}>
        <strong className="block truncate text-[13px]" title={task.title}>{task.title}</strong>
        <span className="mt-1 block truncate text-[11px] text-[var(--ink-secondary)]">
          {project && project.title + ' · '}{hint}
        </span>
      </span>
      <span className="whitespace-nowrap"><b className="font-mono-num text-[16px]">{minutes}</b> 分钟</span>
      <ChevronRight size={14} className={expanded ? 'rotate-90' : ''}/>
    </button>
    {expanded && <div className="plan-detail">
      <p>{estimate(task)} · {reasons.join(' · ')}{task.dueDate && ' · 截止 ' + task.dueDate}</p>
      {resume && <p className="line-clamp-3">上次停在 · {resume}</p>}
      {task.notes && <p className="line-clamp-3 whitespace-pre-line">{task.notes.slice(0, 350)}</p>}
      {!!waiters.length && <div>完成后可继续 {waiters.map(w =>
        <button key={w.id} type="button" className="sg-link mr-1 text-left" onClick={() => openTask(w)}>「{w.title}」</button>)}</div>}
      <div className="plan-links">
        <button type="button" className="sg-link inline-flex items-center gap-1" onClick={() => toggleStar(task)}>
          <Star size={13} fill={task.isFocus ? 'currentColor' : 'none'}/>{task.isFocus ? '取消今日主推' : '设为今日主推'}
        </button>
        <button type="button" className="sg-link inline-flex items-center gap-1" onClick={() => openTask(task)}>
          查看任务<ArrowUpRight size={13}/>
        </button>
      </div>
    </div>}
  </div>;
}

function CalendarForm({ items, today, now, close }: { items: PlanItem[]; today: string; now: number; close: () => void }) {
  const tasks = useSandglassStore(s => s.tasks);
  const projects = useSandglassStore(s => s.projects);
  const [date, setDate] = useState(today);
  const [valid, setValid] = useState(true);
  const [start, setStart] = useState(() => toHHMM(Math.ceil(now / 5) * 5));
  const { slots, conflict, next, overflow } = planCalendar(tasks, projects, items, date, toMinutes(start));
  const past = date === today && toMinutes(start) < now;
  const changed = slots.some((slot, i) => !sameSlot(slot, items[i].task));
  const tomorrow = shiftIso(today, 1);
  return <div className="plan-detail">
    <div className="flex flex-wrap items-center gap-2">
      <DatePickButton onPick={setDate} min={today} label="选择排期日期" className="sg-link">
        {date === today ? '今天' : date === tomorrow ? '明天' : date} ▾
      </DatePickButton>
      <TimeField label="安排开始时间" onValidityChange={setValid} value={start} onChange={setStart} style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline-strong)' }}/>
      {valid && !!slots.length && <span className="font-mono-num">– {slots.at(-1)?.scheduledEnd}</span>}
    </div>
    {valid && slots.map((slot, i) => {
      const t = items[i].task;
      const move = !sameSlot(t, slot) && t.scheduledDate && (t.scheduledStart || t.scheduledDate !== date);
      return <div key={t.id}>
        <span className="font-mono-num">{slot.scheduledStart}–{slot.scheduledEnd}</span> {t.title}
        {move && <span>（原排期 {t.scheduledDate} {t.scheduledStart}{t.scheduledEnd && '–' + t.scheduledEnd} 将移到这里）</span>}
        {t.dueDate && date > t.dueDate && <span className="text-[var(--warning)]"> · 晚于截止日 {t.dueDate}</span>}
      </div>;
    })}
    <div role="status" className="text-[var(--warning)]">
      {!valid ? '时间无效，请输入 00:00 到 23:59 之间的时间' : past ? <>这个时间已过去。<button type="button" className="sg-link" onClick={() => setStart(toHHMM(now))}>从现在开始</button></>
        : overflow || conflict ? <>
          {overflow ? '当天剩余的时段放不下。' : conflict && `与「${conflict.task.title}」${toHHMM(conflict.start)}–${toHHMM(conflict.end)} 冲突。`}
          {next ? <button type="button" className="sg-link" onClick={() => setStart(next)}>改到 {next}</button>
            : <button type="button" className="sg-link" onClick={() => { setDate(shiftIso(date, 1)); setStart('09:00'); }}>试试次日 09:00</button>}
        </> : !changed ? '日历已有相同安排' : null}
    </div>
    <div className="plan-actions">
      <button type="button" className="sg-link" onClick={close}>取消</button>
      <button type="button" className="px-btn-primary" disabled={!valid || !!conflict || overflow || past || !changed}
        onClick={() => { if (store().schedulePlan(items, date, toMinutes(start))) close(); }}>确认排期</button>
    </div>
  </div>;
}

export function PlanPanel({ today }: { today: string }) {
  const tasks = useSandglassStore(s => s.tasks);
  const projects = useSandglassStore(s => s.projects);
  const sessions = useSandglassStore(s => s.focusSessions);
  const timer = useSandglassStore(s => s.timer);
  const motif = useSandglassStore(s => s.settings.motif);
  const showBudget = useSandglassStore(s => s.settings.showPlanBudget);
  const [now, setNow] = useState(clock);
  const [mode, setMode] = useState<PlanMode>('balance');
  const [preset, setPreset] = useState(45);
  const [custom, setCustom] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState('');
  const [calendar, setCalendar] = useState('');
  const budget = custom === null ? preset : Number(custom);
  const valid = Number.isInteger(budget) && budget >= 5 && budget <= 180;
  const selected = timer.targetSelected ? timer.taskId : null;
  const { items, risks, count } = useMemo(() => timePlan(tasks, projects, sessions, today, budget, mode, selected, offset),
    [tasks, projects, sessions, today, budget, mode, selected, offset]);
  useEffect(() => {
    const refresh = () => setNow(clock());
    const id = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(id); window.removeEventListener('focus', refresh); };
  }, []);
  const [first, second] = items;
  const active = timerIsActive(timer);
  const current = tasks.find(t => t.id === timer.taskId)?.title || timer.taskAtStart?.title || '自由专注';
  const total = items.reduce((sum, i) => sum + i.minutes, 0);
  const signature = items.map(i => i.task.id + '/' + i.minutes + '/' + i.task.updatedAt).join(',');
  const reset = () => { setOffset(0); setDetail(''); setCalendar(''); };
  const start = () => {
    const live = store();
    const target = planTaskIndex(live.tasks).get(first.task.id);
    if (!target || target.projectId !== first.task.projectId || target.updatedAt !== first.task.updatedAt || today !== todayIso() ||
        !canPlan(target, live.projects.find(p => p.id === target.projectId), today)) {
      live.showToast('任务已变化，请重新查看安排');
      return;
    }
    if (timerIsActive(live.timer) || live.timer.revision !== timer.revision) {
      live.showToast('计时器已变化，请检查当前专注');
      return;
    }
    void live.startFocus(target.id, 'pomodoro', first.minutes, timer.revision);
  };
  return <section className="plan-panel" aria-label="跨项目安排">
    {showBudget && <>
      <div className="plan-budget" role="group" aria-label="可用时间">
        <span className="inline-flex items-center gap-1"><Clock3 size={14}/>可用时间</span>
        {presets.map(n => <button key={n} type="button" aria-pressed={custom === null && preset === n}
          onClick={() => { reset(); setCustom(null); setPreset(n); }}>{n < 60 ? n + ' 分' : n / 60 + ' 小时'}</button>)}
        {custom === null ? <button type="button" onClick={() => { reset(); setCustom(String(preset)); }}>自定</button>
          : <input aria-label="自定分钟" inputMode="numeric" autoFocus onFocus={e => e.target.select()} value={custom}
            onChange={e => { if (/^\d{0,3}$/.test(e.target.value)) { reset(); setCustom(e.target.value); } }}
            onKeyDown={e => { if (e.key === 'Escape') setCustom(null); }}/>}
      </div>
      {custom !== null && <p role="status" className={valid ? 'pt-2' : 'pt-2 text-[var(--danger)]'}>自定时间为 5–180 分钟</p>}
    </>}
    {valid && (!first ? <p className="pt-3">今天没有合适的项目任务。可以给能推进的任务加星，或把临时待办归入项目。</p>
      : <>
        <div className="plan-heading">
          <MotifIcon motif={motif} size={48} className="shrink-0 text-[var(--accent)]"/>
          <div className="min-w-0 flex-1" aria-live="polite">
            <h3 className="sg-section-title flex">
              {second ? first.project && second.project && first.project !== second.project
                ? <>先做<span className="truncate">{first.project.title}</span>，再到<span className="truncate">{second.project.title}</span></>
                : '分两段推进'
                : <>专注<span className="truncate">{first.project?.title ?? '这一项'}</span> {first.minutes} 分钟</>}
            </h3>
            <p className="mt-1">{second ? first.waiters.length ? '先解除等待，第二项手动开始' : '先做第一项，第二项手动开始'
              : first.reasons.slice(0, 2).join(' · ')}</p>
          </div>
          <Segmented label="安排方式" value={mode} onChange={v => { reset(); setMode(v); }}
            options={[{ key: 'balance', label: '均衡推进' }, { key: 'deep', label: '深度专注' }]}/>
        </div>
        <div className="plan-strip" aria-hidden="true">
          {items.map(i => <span key={i.task.id} style={{ width: i.minutes / budget * 100 + '%', backgroundColor: color(i) }}/>)}
        </div>
        {calendar === signature ? <CalendarForm items={items} today={today} now={now} close={() => setCalendar('')}/>
          : <>
            <div className="plan-scale">
              <span className="font-mono-num">{time(now)}</span>
              <span className="truncate">{items.map(i => (i.project?.title || '任务') + ' ' + i.minutes + ' 分').join('　·　')}
                {total < budget && '　·　留白 ' + (budget - total) + ' 分'}</span>
              <span className="font-mono-num">{time(now + budget)}</span>
            </div>
            {items.map((item, i) => <PlanRow key={item.task.id} item={item} start={now + (i ? first.minutes : 0)}
              expanded={detail === item.task.id} toggle={() => setDetail(detail === item.task.id ? '' : item.task.id)}/>)}
            {!!risks.length && <div className="pt-2 text-[var(--ink-secondary)]">
              <button type="button" className="sg-link text-left" onClick={() => openTask(risks[0].task)}>「{risks[0].task.title}」</button>
              {risks[0].task.dueDate && risks[0].task.dueDate <= today && (risks[0].task.dueDate < today ? '已逾期，' : '今天截止，')}
              {risks[0].waiters.length ? `仍有 ${risks[0].waiters.length} 项在等` : '本次未安排'}
              {risks.length > 1 && `，另有 ${risks.length - 1} 项需留意`}
            </div>}
            {active && <p className="pt-2" role="status">{timer.running ? '正在专注' : '专注已暂停'} · {current}。请先结束这一轮。</p>}
            <div className="plan-actions">
              {count > 1 && <button type="button" className="sg-link mr-auto" onClick={() => { reset(); setOffset((offset + 1) % count); }}>
                <RefreshCw size={13}/>换一个</button>}
              <button type="button" className="px-btn" onClick={() => setCalendar(signature)}><CalendarPlus size={14}/>安排到日历</button>
              <button type="button" className="px-btn-primary" disabled={active} onClick={start}>
                <Play size={13}/>{second ? '先做' : '开始'} {first.minutes} 分钟</button>
            </div>
          </>}
      </>)}
  </section>;
}
