import { sameSlot } from '../../domain/timePlan';
import { useDraggable } from '@dnd-kit/core';
import { CircleAlert, Flag } from 'lucide-react';
import type { CSSProperties } from 'react';
import { calendarDay, calendarRank, calendarTaskPath, scheduledAfterDue } from '../../domain/calendar';
import { canSpan, scheduledOn, weekBands, type Band } from '../../domain/taskDates';
import type { Project, Task } from '../../domain/types';
import { daysFromToday, shiftIso, weekdayShort } from '../../utils/date';
import { useSandglassStore } from '../../store/useSandglassStore';
import { CalendarMarkLink } from './CalendarMarkLink';
import { dayLabel, type useScheduleDrag } from './useScheduleDrag';

type Drag = ReturnType<typeof useScheduleDrag>;
type Day = ReturnType<typeof calendarDay>;

function PlanBand({ task, band, date, project, week, drag, today }: {
  task: Task; band?: Band; date: string; project?: Project; week: boolean; drag: Drag; today: string;
}) {
  const planned = scheduledOn(task, date);
  const marker = !planned && !!task.scheduledDate;
  const draggable = !task.done && !marker;
  const adjustable = draggable && planned && canSpan(task);
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: `day:${date}:${task.id}`, disabled: !draggable,
    data: { task, from: { date, start: null } },
  });
  const open = () => {
    if (!drag.justDropped()) useSandglassStore.getState().openTaskDialog({ taskId: task.id });
  };
  const days = band?.days ?? 1;
  const lastDate = shiftIso(date, days - 1);
  const flag = !task.done && task.dueDate && task.dueDate >= date && task.dueDate <= lastDate;
  // 旗帜落在跨日条中间时，为它留出独立空隙，标题在旗帜前截断。
  const flagAt = flag && task.dueDate !== lastDate
    ? (daysFromToday(task.dueDate!, date) + 1) * 100 / days : null;
  const late = planned && scheduledAfterDue(task, task.scheduledEndDate ?? date);
  const moving = planned && task.id === drag.preview?.id;
  const label = band ? dayLabel(task.scheduledDate!) + ' 至 ' + dayLabel(task.scheduledEndDate!)
    : dayLabel(date) + (week && planned ? ' 未定时' : '');
  const endLabel = !planned ? (marker ? '截止' : '仅截止') : flag ? '当天截止' : '';
  const text = label + (endLabel ? '，' + (band ? task.dueDate + ' 截止' : endLabel) : '') + (late ? '，晚于截止' : '');
  const edge = moving ? drag.moving?.edge : null;
  return <div ref={setNodeRef} {...attributes} {...listeners} aria-disabled={undefined}
    data-plan-id={planned ? task.id : undefined} data-first={date} data-last={lastDate}
    data-drag-item={draggable || undefined} data-plan-band={!!band || undefined} data-preview={moving}
    id={marker ? undefined : 'calendar-task-' + task.id + (band && !band.first ? '-' + date : '')}
    aria-label={marker ? `截止：${task.title}，${label}` : `${task.title}，${text}`}
    title={calendarTaskPath(task, project) + ' · ' + text + (marker ? ' · 点击修改截止' : '')}
    className="sg-plan-item" data-overdue={!!flag && !task.done && task.dueDate! < today} data-done={task.done} data-adjustable={adjustable}
    style={{ '--project': project?.color ?? 'var(--accent)', '--days': days } as CSSProperties}
    onBlur={task.id === drag.keepVisible ? drag.releaseFocus : undefined}
    onClick={open} onKeyDown={e => {
      if (e.key === 'Enter' || (e.key === ' ' && !draggable)) { e.preventDefault(); open(); }
      else if (e.key === ' ') { e.preventDefault(); drag.pickUp(task, { date, start: null }); }
    }}>
    {adjustable && (!band || band.first) && <span data-start-grip data-active={edge === 'start'} title="拖动调整开始日" aria-hidden onClick={e => e.stopPropagation()} />}
    {!planned && !task.done ? <Flag size={11} className="shrink-0" /> : !band ? <i /> : !band.first && '‹'}
    {planned && task.scheduledStart && <span className="font-mono-num text-[10px]">{task.scheduledStart}</span>}
    <span className="min-w-0 truncate" style={flagAt ? { maxWidth: `max(0px, calc(${flagAt}% - 44px))` } : undefined}>{task.title}</span>
    {!planned && <span className="sg-due-label">{endLabel}</span>}
    {planned && flag && <Flag className="sg-plan-flag" size={11} aria-label={task.dueDate + ' 截止'}
      style={flagAt ? { position: 'absolute', left: `calc(${flagAt}% - 15px)` } : undefined} />}
    {late && <CircleAlert size={12} className="ml-auto shrink-0 text-[var(--danger)]" aria-label={`晚于截止 ${task.dueDate}`} />}
    {band && !band.last && <span className="ml-auto">›</span>}
    {adjustable && (!band || band.last) && <span data-end-grip data-active={edge === 'end'} title="拖动调整结束日" aria-hidden onClick={e => e.stopPropagation()} />}
  </div>;
}

/** 两种视图按同一行高先铺连续条，再填空位。跨周只在各段起始格绘制。 */
export function PlanWeek({ days, tasks, projects, today, drag, selectedDay, onPickDay, month, limit }: {
  days: Day[]; tasks: Task[]; projects: Map<string, Project>; today: string; drag: Drag;
  selectedDay: string | null; onPickDay: (date: string | null) => void; month?: string; limit: number;
}) {
  const pinned = drag.preview && drag.moving && !sameSlot(drag.preview, drag.moving.task)
    ? drag.preview.id : drag.keepVisible;
  const rowsByDay = days.map(({ date, deadlines, planned }) => {
    const singles = planned.filter(t => !t.scheduledEndDate && (month || !t.scheduledStart));
    const entries = [...deadlines, ...singles];
    const rank = (t: typeof entries[number]) => {
      if (!('kind' in t) && !t.done && t.id === pinned && scheduledOn(t, date)) return -1;
      return calendarRank(t, date, today);
    };
    entries.sort((a,b) => rank(a)-rank(b));
    const capacity = entries.length && rank(entries[0]) < 4 ? Math.min(2, limit - 1) : limit;
    const reserved = entries.filter(t => 'kind' in t || !t.done).length;
    return { entries, capacity, reserved };
  });
  const bands = weekBands(tasks, days.map(d => d.date), rowsByDay.map(d => d.capacity), pinned, {
    limit, reserved: rowsByDay.map(d => d.reserved),
  });
  return days.map(({ date, planned }, i) => {
    const slots = bands[i];
    const { entries } = rowsByDay[i];
    let cursor = 0;
    const rows = Array.from({ length: limit }, (_, j) => {
      const band = slots[j];
      if (band && !band.days) return null;
      const item = band?.task ?? entries[cursor++];
      if (!item) return null;
      const project = projects.get(item.projectId ?? '');
      if ('kind' in item) return <CalendarMarkLink key={`${item.projectId}:${item.kind}:${item.id}`} mark={item} project={project!} />;
      return <PlanBand key={item.id} task={item} date={date} project={project} band={band} today={today} week={!month} drag={drag} />;
    });
    const hidden = entries.slice(cursor).concat(planned.filter(t => t.scheduledEndDate && !slots.some(b => b?.task === t)));
    const hiddenDue = hidden.filter(x => 'kind' in x || (!x.done && x.dueDate === date)).length;
    const selected = selectedDay === date;
    const isToday = today === date;
    const num = Number(date.slice(-2));
    const inMonth = !month || date.startsWith(month);
    return <div key={date} data-drop={month ? 'day' : 'untimed'} data-date={date}
      className="sg-planner-cell" aria-current={isToday ? 'date' : undefined} data-in-month={inMonth}
      data-target={!!drag.preview && scheduledOn(drag.preview, date)} data-selected={selected}>
      <div className="sg-day-head">
        <button type="button" onClick={() => onPickDay(selected ? null : date)} id={'calendar-date-'+date}
          aria-pressed={selected} aria-label={`${dayLabel(date)}，查看这天的安排`} className="sg-planner-date">
          {!month && weekdayShort(date)} <span className="sg-month-date font-mono-num">{!inMonth && num===1 ? Number(date.slice(5,7))+'/1' : num}</span>
          {isToday && <span className="sg-today-label">今天</span>}
        </button>
        {hidden.length > 0 && <button type="button" className="sg-day-more" onClick={() => onPickDay(date)}
          title={`另 ${hidden.length} 项，含 ${hiddenDue} 个期限`}>+{hidden.length}
          {!!hiddenDue && <span>含 <Flag size={10} />{hiddenDue}</span>}</button>}
      </div>
      {rows.map((item,j) => <div className="sg-day-line" key={j}>{item}</div>)}
      <button tabIndex={-1} aria-label={dayLabel(date)+' 当天安排'} type="button" className="sg-day-space" onClick={() => onPickDay(date)} />
    </div>
  });
}
