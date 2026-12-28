import { EndGrip, PlanBand } from './PlanBand';
import { calendarOn, weekBands } from '../../domain/taskDates';
import { CalendarMarkLink } from './CalendarMarkLink';
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { DndContext, useDraggable } from '@dnd-kit/core';
import { CircleAlert, Flag } from 'lucide-react';
import { calendarTaskPath, calendarMarks, scheduledAfterDue, taskSlot } from '../../domain/calendar';
import { liveTasks } from '../../domain/projectStatus';
import type { Task } from '../../domain/types';
import { PageStatus } from '../../components/PageHeaderSlots';
import { useSandglassStore } from '../../store/useSandglassStore';
import { getMonthGrid, parseIsoDate, shiftIso, shiftMonthIso, todayIso } from '../../utils/date';
import '../../styles/month.css';
import './monthView.css';
import { MonthLoad } from './MonthLoad';
import { ScheduleToolbar } from './ScheduleToolbar';
import { dayLabel, hhmm, useScheduleDrag, type DragData } from './useScheduleDrag';

const CELLS = 42; // 固定 6 周，翻页时高度不跳
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const startOf = (t: Task) => taskSlot(t)?.start ?? Infinity;

/** 日历 · 月：6 × 7 日格，每格列当天排的任务；拖到另一天只改日期、保留时段（F6） */
export function MonthView({ tabs, panel, anchor, setAnchor, selectedDay, onPickDay }: {
  tabs: ReactNode;
  panel: ReactNode;
  anchor: string;
  setAnchor: (date: string) => void;
  selectedDay: string | null;
  onPickDay: (date: string | null, projectId?: string, phaseId?: string) => void;
}) {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);

  const motion = useSandglassStore((s) => s.settings.motion);
  const today = todayIso();
  const month = parseIsoDate(anchor);
  const cells = useMemo(() => {
    const grid = getMonthGrid(anchor);
    const last = grid[grid.length - 1].date;
    return [...grid, ...Array.from({ length: CELLS - grid.length }, (_, i) => ({ date: shiftIso(last, i + 1), inMonth: false }))];
  }, [anchor]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const marks = useMemo(() => calendarMarks(projects, today), [projects, today]);
  const byDate = useMemo(() => {
    const out = new Map<string, Task[]>();
    const live = liveTasks(tasks, projects);
    for (const { date } of cells) out.set(date, live.filter(t => calendarOn(t, date)));
    for (const list of out.values()) list.sort((a, b) => Number(a.done) - Number(b.done) || startOf(a) - startOf(b));
    return out;
  }, [projects, tasks, cells]);
  const bands = useMemo(() => {
    const live = liveTasks(tasks, projects);
    return Array.from({ length: 6 }, (_, i) => weekBands(live, cells.slice(i * 7, i * 7 + 7).map(c => c.date), 2)).flat();
  }, [projects, tasks, cells]);
  const load = cells.filter((c) => c.inMonth).map(({ date }) => ({
    date, tasks: byDate.get(date)?.length ?? 0, nodes: marks.get(date)?.length ?? 0,
  }));
  const inMonthCount = new Set(load.flatMap(day => byDate.get(day.date)?.map(t => t.id) ?? [])).size;

  const visible = (date: string) => date >= cells[0].date && date <= cells[CELLS - 1].date;
  const drag = useScheduleDrag({
    locate: (x, y) => {
      const cell = document.elementsFromPoint(x, y).find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.drop === 'day');
      return cell?.dataset.date ? { date: cell.dataset.date, start: null } : null;
    },
    step: (slot, key) => {
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
      return delta ? { ...slot, date: shiftIso(slot.date, delta) } : null;
    },
    toMove: (slot) => ({ kind: 'day', date: slot.date }),
    follow: (date) => {
      if (!visible(date)) setAnchor(date);
    },
    flip: (dir) => setAnchor(shiftMonthIso(`${anchor.slice(0, 7)}-01`, dir)),
  });
  const { moving, target } = drag;

  const open = (t: Task) => {
    if (!drag.justDropped()) openTaskDialog({ taskId: t.id });
  };

  return (
    <DndContext {...drag.dnd}>
      <PageStatus><span className="hidden min-[1120px]:inline">{`${month.getFullYear()} 年 ${month.getMonth() + 1} 月 · `}</span>排了 {inMonthCount} 项</PageStatus>
      <ScheduleToolbar
        unit="month"
        label={`${month.getFullYear()} 年 ${month.getMonth() + 1} 月`}
        flipDir={drag.flipDir}
        onFlip={(dir) => setAnchor(shiftMonthIso(`${anchor.slice(0, 7)}-01`, dir))}
        onToday={() => setAnchor(today)}
        tabs={tabs}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3">
        <div className="col-start-1 row-start-1 min-w-0 overflow-x-auto"><div className="min-w-[550px]">
        <div className="sg-l1 sg-planner" data-motion={motion}>
          <MonthLoad key={anchor.slice(0, 7)} days={load} selectedDay={selectedDay} onPickDay={onPickDay} />
          <div className="sg-month-weekdays text-[11.5px]">
            {WEEKDAYS.map((d) => <span key={d}>周{d}</span>)}
          </div>
          <div className="sg-planner-grid">
            {cells.map(({ date, inMonth }, index) => {
              const list = byDate.get(date) ?? [];
              const dayMarks = marks.get(date) ?? [];
              const room = dayMarks.length ? 2 : 3;
              const lanes = bands[index];
              const shown = drag.visibleTasks(list.filter(t => !t.scheduledEndDate), date, room - lanes.length);
              const more = list.length - shown.length - lanes.filter(Boolean).length + Math.max(0, dayMarks.length - 1);
              const isToday = date === today;
              const isTarget = moving && target?.date === date;
              const d = parseIsoDate(date);
              return (
                <div
                  key={date}
                  data-drop="day"
                  data-date={date}
                  className="sg-planner-cell"
                  aria-current={isToday ? 'date' : undefined}
                  data-in-month={inMonth} data-target={drag.inRange(date)} data-selected={selectedDay === date}
                >
                  <div className="mb-0.5 flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onPickDay(selectedDay === date ? null : date)}
                      id={'calendar-date-' + date} aria-pressed={selectedDay === date}
                      aria-label={`${dayLabel(date)}，查看这天的安排`}
                      className="sg-planner-date flex min-w-0 flex-1 items-center gap-1 rounded-[var(--radius-md)] text-xs"
                    >
                      <span className="sg-month-date font-mono-num">{!inMonth && d.getDate() === 1 ? `${d.getMonth() + 1}/1` : d.getDate()}</span>
                      {isToday && moving?.task.dueDate !== date && <span className="text-[10px] font-semibold text-[var(--accent-ink)]">今天</span>}
                      {moving?.task.dueDate === date && (
                        <span className="inline-flex items-center gap-0.5 text-[10px]"><Flag size={9} />截止</span>
                      )}
                    </button>
                    {more > 0 && (
                      <button type="button" onClick={() => onPickDay(date)} title={`查看${dayLabel(date)}的其余 ${more} 项`}
                        className="font-mono-num h-5 rounded-[var(--radius-sm)] bg-[var(--badge-bg)] px-1 text-[10.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]">
                        +{more}
                      </button>
                    )}
                  </div>
                  {Array.from(lanes, (band, lane) => <div key={lane} className="mt-0.5 h-[18px]">
                    {!!band?.days && <PlanBand band={band} date={date} month
                      color={projectById.get(band.task.projectId ?? '')?.color ?? 'var(--accent)'}
                      moving={moving?.task.id === band.task.id} open={() => open(band.task)}
                      onKey={e => {
                        if (e.key === 'Enter') openTaskDialog({ taskId: band.task.id });
                        if (e.key === ' ' && !band.task.done) { e.preventDefault(); drag.pickUp(band.task, {date, start:null}); }
                      }}/>}
                  </div>)}
                  {dayMarks[0] && (
                    <CalendarMarkLink mark={dayMarks[0]} project={projectById.get(dayMarks[0].projectId)!} onPhase={(p, m) => onPickDay(date, p, m)} />
                  )}
                  {shown.map((t) => (
                    <MonthChip
                      key={t.id}
                      task={t}
                      date={date}
                      color={projectById.get(t.projectId ?? '')?.color ?? 'var(--accent)'}
                      ghost={moving?.task.id === t.id}
                      onOpen={() => open(t)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          openTaskDialog({ taskId: t.id });
                        } else if (e.key === ' ' && !t.done) {
                          e.preventDefault();
                          drag.pickUp(t, { date, start: null });
                        }
                      }}
                    />
                  ))}
                  {isTarget && (
                    <div className="pointer-events-none absolute inset-x-1 bottom-1 z-10">
                      <ChipFace task={moving.task} color={projectById.get(moving.task.projectId ?? '')?.color ?? 'var(--accent)'} late={scheduledAfterDue(moving.task, date)} lifted />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        </div></div>
        {panel}
      </div>
      <div aria-live="polite" className="sr-only">{drag.live}</div>
    </DndContext>
  );
}

function ChipFace({ task, color, late, lifted, ghost }: { task: Task; color: string; late: boolean; lifted?: boolean; ghost?: boolean }) {
  const slot = taskSlot(task);
  return (
    <span
      className="sg-planner-task flex min-w-0 items-center gap-1 rounded-[var(--radius-sm)] text-[11px]"
      style={{
        '--project': color,
        background: lifted ? 'var(--bg-surface)' : undefined,
        boxShadow: lifted ? 'var(--shadow-float)' : undefined,
        outline: lifted ? '1.5px solid var(--accent)' : ghost ? '1.5px dashed var(--hairline-strong)' : undefined,
        padding: lifted ? '2px 6px' : undefined,
        color: ghost ? 'var(--ink-muted)' : task.done ? 'var(--ink-secondary)' : undefined,
      } as CSSProperties}
    >
      {!task.scheduledDate && <Flag size={9} className="shrink-0" style={{ color: 'var(--ink-muted)' }} aria-label="只有截止日" />}
      {slot && <span className="font-mono-num hidden shrink-0 text-[10px] @min-[112px]:inline" style={{ color: 'var(--ink-secondary)' }}>{hhmm(slot.start)}</span>}
      <span className={`truncate ${!task.scheduledStart ? "pr-2" : ""} ${task.done ? 'line-through' : ''}`}>{task.title}</span>
      {late && <CircleAlert size={10} className="shrink-0" style={{ color: 'var(--danger)' }} aria-label={`晚于截止 ${task.dueDate?.slice(5)}`} />}
    </span>
  );
}

function MonthChip({ task, date, color, ghost, onOpen, onKeyDown }: {
  task: Task;
  date: string;
  color: string;
  ghost: boolean;
  onOpen: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}) {
  const path = useSandglassStore((s) => calendarTaskPath(task, s.projects.find((p) => p.id === task.projectId)));
  const { attributes, listeners, setNodeRef } = useDraggable({ id: task.id, data: { task, from: { date, start: null } } satisfies DragData, disabled: task.done });
  const late = scheduledAfterDue(task, date);
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-drag-item
      title={task.scheduledStart ? task.scheduledStart + ' · ' + path : path}
      aria-label={`${task.title}，${dayLabel(date)}${late ? '，晚于截止' : ''}`}
      onClick={onOpen}
      id={'calendar-task-' + task.id}
      onKeyDown={onKeyDown}
      className="@container mt-0.5 min-w-0 rounded-[var(--radius-sm)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[0_0_0_1.5px_var(--accent)]"
      style={{ cursor: task.done ? 'pointer' : 'grab', position: 'relative' }}
    >
      <ChipFace task={task} color={color} late={late} ghost={ghost} />
      <EndGrip task={task} />
    </div>
  );
}
