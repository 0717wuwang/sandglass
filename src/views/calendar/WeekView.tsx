import { useToday } from '../../hooks/useToday';
import { PlanWeek } from './PlanBand';
import './monthView.css';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DndContext, useDraggable } from '@dnd-kit/core';
import { CircleAlert, Flag } from 'lucide-react';
import {
  calendarTaskPath,
  calendarMarks,
  calendarDay,
  clampSlotStart,
  DAY_MINUTES,
  layoutDayBlocks,
  plannedMinutes,
  scheduledAfterDue,
  SNAP_MINUTES,
  snapMinutes,
  taskSlot,
} from '../../domain/calendar';
import { liveTasks } from '../../domain/projectStatus';
import { scheduleAfterMove } from '../../domain/reschedule';
import type { Task } from '../../domain/types';
import { useSessionScroll } from '../../hooks/useSessionState';
import { PageStatus } from '../../components/PageHeaderSlots';
import { useSandglassStore } from '../../store/useSandglassStore';
import { getWeekDates, parseIsoDate, shiftIso, weekdayShort } from '../../utils/date';
import { ScheduleToolbar } from './ScheduleToolbar';
import { dayLabel, hhmm, useScheduleDrag, type DragData, type Slot } from './useScheduleDrag';

const PH = 40; // 每小时多高
const BLOCK_TOP_INSET = 1; // 时间块和网格线之间的像素间距
const GUTTER = 48;
const SCROLL_TO_HOUR = 8; // 打开时从 8:00 看起
const VISIBLE_HOURS = 14; // 默认看到 8:00–22:00，上下滚能看全天
const UNTIMED_LIMIT = 3;
const COLS = `${GUTTER}px repeat(7, minmax(0, 1fr))`;

const lengthOf = (t: Task) => {
  const s = taskSlot(t);
  return s ? s.end - s.start : plannedMinutes(t);
};
const blockHeight = (minutes: number) => Math.max(7, (minutes / 60) * PH - 3);
const minutesNow = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

function weekLabel(dates: string[], today: string) {
  const a = parseIsoDate(dates[0]);
  const b = parseIsoDate(dates[6]);
  const end = a.getMonth() === b.getMonth() ? `${b.getDate()} 日` : `${b.getMonth() + 1} 月 ${b.getDate()} 日`;
  return `${a.getMonth() + 1} 月 ${a.getDate()} 日 – ${end}${dates.includes(today) ? ' · 本周' : ''}`;
}

/** 日历 · 周：7 列时间网格，上面一条「未定时」。拖时间块改日期和时段，拖下边缘改结束时间（F6） */
export function WeekView({ tabs, panel, anchor, setAnchor, selectedDay, onPickDay }: {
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
  const updateTask = useSandglassStore((s) => s.updateTask);
  const showToast = useSandglassStore((s) => s.showToast);

  const today = useToday();
  const dates = useMemo(() => getWeekDates(anchor), [anchor]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const live = useMemo(() => liveTasks(tasks, projects), [tasks, projects]);
  const marks = useMemo(() => calendarMarks(projects, today), [projects, today]);

  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useSessionScroll('calendar.hours', SCROLL_TO_HOUR * PH - 8);
  const previewRef = useRef<HTMLDivElement>(null);
  const [resize, setResize] = useState<{ task: Task; date: string; y: number; start: number; from: number; end: number } | null>(null);
  const resizedAt = useRef(0);

  const drag = useScheduleDrag({
    locate: (x, y, m) => {
      const hits = document.elementsFromPoint(x, y);
      const cell = hits.find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.drop === 'untimed');
      if (cell?.dataset.date) return { date: cell.dataset.date, start: null };
      const grid = gridRef.current;
      if (!grid || !hits.includes(grid)) return null;
      const r = grid.getBoundingClientRect();
      const col = Math.min(6, Math.max(0, Math.floor((x - r.left) / (r.width / 7))));
      // 时间块跟着按住的位置走；从「未定时」拖进来的，块顶对着指针
      const top = y - r.top - (m.from.start === null ? 0 : m.grabY + BLOCK_TOP_INSET);
      const minutes = (top / PH) * 60;
      if (m.from.start !== null && Math.abs(minutes - m.from.start) < SNAP_MINUTES / 2) return { date: dates[col], start: m.from.start };
      return { date: dates[col], start: clampSlotStart(snapMinutes(minutes), lengthOf(m.task)) };
    },
    step: (slot, key, m) => {
      if (key === 'ArrowLeft' || key === 'ArrowRight') return { ...slot, date: shiftIso(slot.date, key === 'ArrowLeft' ? -1 : 1) };
      if ((key === 'ArrowUp' || key === 'ArrowDown') && slot.start !== null) {
        const down = key === 'ArrowDown';
        const start = clampSlotStart(slot.start + (down ? SNAP_MINUTES : -SNAP_MINUTES), lengthOf(m.task));
        return { ...slot, start: down ? Math.max(slot.start, start) : start };
      }
      return null;
    },
    toMove: (slot) => (slot.start === null ? { kind: 'untimed', date: slot.date } : { kind: 'slot', date: slot.date, start: slot.start }),
    follow: (date) => {
      if (!dates.includes(date)) setAnchor(date);
    },
    flip: (dir) => setAnchor(shiftIso(dates[0], dir * 7)),
  });
  const { moving, target } = drag;
  const projected = drag.preview ? live.map(t => t.id === drag.preview!.id ? drag.preview! : t) : live;
  const days = dates.map(date => {
    const day = calendarDay(projected, date, marks.get(date) ?? [], today);
    const timed = day.planned.flatMap(task => {
      const slot = taskSlot(task);
      return slot && task !== drag.preview ? [{ task, ...slot }] : [];
    });
    return { ...day, timed, layout: layoutDayBlocks(timed.map(b => ({ id: b.task.id, start: b.start, end: b.end }))) };
  });
  const total = new Set(days.flatMap(d => d.planned.map(t => t.id))).size;
  const deadlines = days.reduce((n, d) => n + d.nodes, 0);
  const movingId = moving?.task.id;
  const targetCol = target ? dates.indexOf(target.date) : -1;
  const timedTarget = target && target.start !== null && targetCol >= 0 ? { ...target, start: target.start } : null;

  const previewSlot = moving && timedTarget ? taskSlot({
    ...moving.task, ...scheduleAfterMove(moving.task, { kind: 'slot', date: timedTarget.date, start: timedTarget.start }),
  }) : null;

  useEffect(() => {
    if (moving?.via === 'keyboard') previewRef.current?.scrollIntoView({ block: 'nearest' });
  }, [moving, target]);

  const open = (t: Task) => {
    if (drag.justDropped() || Date.now() - resizedAt.current < 300) return;
    openTaskDialog({ taskId: t.id });
  };
  const keyDown = (e: React.KeyboardEvent, t: Task, from: Slot) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      openTaskDialog({ taskId: t.id });
    } else if (e.key === ' ' && !t.done) {
      e.preventDefault();
      drag.pickUp(t, from);
    }
  };

  const resizeMove = (e: React.PointerEvent) => {
    if (!resize) return;
    const dy = ((e.clientY - resize.y) / PH) * 60;
    // 纵向位移未超过吸附阈值时保留原结束时间，避免横向轻触就改写时间
    const end = Math.abs(dy) < SNAP_MINUTES / 2
      ? resize.from
      : Math.min(DAY_MINUTES - 1, Math.max(resize.start + SNAP_MINUTES, snapMinutes(resize.from + dy)));
    if (end !== resize.end) setResize({ ...resize, end });
  };
  const resizeEnd = () => {
    if (!resize) return;
    setResize(null);
    resizedAt.current = Date.now();
    if (resize.end === resize.from) return;
    void updateTask(resize.task.id, scheduleAfterMove(resize.task, { kind: 'end', end: resize.end }));
    showToast(`「${resize.task.title}」改到 ${dayLabel(resize.date)} ${hhmm(resize.start)}–${hhmm(resize.end)}`);
  };

  const hourLabels = Array.from({ length: 23 }, (_, i) => i + 1).filter((h) => !timedTarget || Math.abs(h * 60 - timedTarget.start) > 12);

  return (
    <DndContext {...drag.dnd}>
      <PageStatus>{`${dates[0].slice(5)} → ${dates[6].slice(5)} · ${dates.includes(today) ? '本周' : ''}排了 ${total} 项 · 期限 ${deadlines} 个`}</PageStatus>
      <ScheduleToolbar
        unit="week" summary={drag.summary}
        label={weekLabel(dates, today)}
        flipDir={drag.flipDir}
        onFlip={(dir) => setAnchor(shiftIso(dates[0], dir * 7))}
        onToday={() => setAnchor(today)}
        tabs={tabs}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3">
        <div className="col-start-1 row-start-1 min-w-0 overflow-x-auto"><div className="min-w-[550px]">
        <div
          className="w-full min-w-0 flex-1 overflow-hidden rounded-[var(--radius-lg)]"
          style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline-strong)', boxShadow: 'var(--shadow-card)' }}
        >
          <div className="sg-week-top grid" style={{ gridTemplateColumns: COLS }}>
            <div className="self-center text-center text-[11px] text-[var(--ink-muted)]">全天<br />期限</div>
            <PlanWeek days={days} tasks={projected} projects={projectById} limit={UNTIMED_LIMIT}
              today={today} drag={drag} selectedDay={selectedDay} onPickDay={onPickDay} />
          </div>

          {/* 时间网格 */}
          <div ref={scrollRef} className="overflow-y-auto" style={{ maxHeight: VISIBLE_HOURS * PH }}>
            <div className="relative grid" style={{ gridTemplateColumns: `${GUTTER}px minmax(0, 1fr)`, height: 24 * PH }}>
              <div className="relative">
                {hourLabels.map((h) => (
                  <span key={h} className="font-mono-num absolute right-1.5 text-[10px]" style={{ top: h * PH - 7, color: 'var(--ink-muted)' }}>
                    {h}:00
                  </span>
                ))}
                {timedTarget && (
                  <span
                    className="font-mono-num absolute right-1 z-10 rounded-[var(--radius-sm)] px-1 text-[10px] font-semibold"
                    style={{ top: (timedTarget.start / 60) * PH - 7, background: 'var(--accent)', color: 'var(--on-accent)' }}
                  >
                    {hhmm(timedTarget.start)}
                  </span>
                )}
              </div>
              <div ref={gridRef} className="relative grid grid-cols-7">
                {days.map(({ date, timed, layout }, i) => (
                  <div
                    key={date}
                    className="relative"
                    style={{
                      borderLeft: '1px solid var(--hairline)',
                      backgroundColor: targetCol === i && timedTarget
                        ? 'color-mix(in srgb, var(--accent) 7%, transparent)'
                        : date === today ? 'color-mix(in srgb, var(--accent) 5%, transparent)' : undefined,
                      backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${PH - 1}px, var(--hairline) ${PH - 1}px ${PH}px)`,
                    }}
                  >
                    {timed.map(({ task, start, end }) => {
                      const lane = layout.get(task.id) ?? { col: 0, cols: 1 };
                      const resizing = resize?.task.id === task.id;
                      return (
                        <WeekBlock
                          key={task.id}
                          task={task}
                          date={date}
                          start={start}
                          end={resizing ? resize.end : end}
                          lane={lane}
                          color={projectById.get(task.projectId ?? '')?.color ?? 'var(--accent)'}
                          ghost={movingId === task.id}
                          resizing={resizing}
                          onOpen={() => open(task)}
                          onKeyDown={(e) => keyDown(e, task, { date, start })}
                          resizeHandlers={{
                            onPointerDown: (e) => {
                              e.stopPropagation();
                              e.currentTarget.setPointerCapture(e.pointerId);
                              setResize({ task, date, y: e.clientY, start, from: end, end });
                            },
                            onPointerMove: resizeMove,
                            onPointerUp: resizeEnd,
                            onPointerCancel: () => setResize(null),
                            onClick: (e) => e.stopPropagation(),
                          }}
                        />
                      );
                    })}
                    {date === today && (
                      <div className="pointer-events-none absolute inset-x-0 z-10 h-[1.5px]" style={{ top: (minutesNow() / 60) * PH, background: 'var(--accent)' }} />
                    )}
                    {timedTarget && previewSlot && targetCol === i && moving && (
                      <>
                        <div className="pointer-events-none absolute inset-x-0 z-10 border-t-[1.5px] border-dashed" style={{ top: (timedTarget.start / 60) * PH, borderColor: 'var(--accent)' }} />
                        <div
                          ref={previewRef}
                          className="pointer-events-none absolute left-[3px] right-[3px] z-20"
                          style={{ top: (timedTarget.start / 60) * PH + BLOCK_TOP_INSET, height: blockHeight(previewSlot.end - previewSlot.start) }}
                        >
                          <BlockFace
                            task={moving.task}
                            due={moving.task.dueDate === date}
                            label={`${weekdayShort(date)} ${hhmm(timedTarget.start)}–${hhmm(previewSlot.end)}`}
                            height={blockHeight(previewSlot.end - previewSlot.start)}
                            color={projectById.get(moving.task.projectId ?? '')?.color ?? 'var(--accent)'}
                            late={scheduledAfterDue(moving.task, date)}
                            lifted
                          />
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        </div></div>
        {panel}
      </div>
      <div aria-live="polite" className="sr-only">{drag.live}</div>
    </DndContext>
  );
}

/** 时间块的样子：网格里的块、拖着的预览共用 */
function BlockFace({ task, label, due, height, color, late, lifted, ghost, resizing }: {
  task: Task;
  label: string;
  due?: boolean;
  height: number;
  color: string;
  late: boolean;
  lifted?: boolean;
  ghost?: boolean;
  resizing?: boolean;
}) {
  const accent = lifted || resizing;
  const compact = height < (late ? 54 : 34);
  return (
    <div
      className={`h-full overflow-hidden rounded-[var(--radius-sm)] pl-1.5 ${due ? 'pr-4' : 'pr-1'} text-[11px] leading-[1.35] ${compact ? 'flex items-center gap-1' : 'py-1'}`}
      style={ghost
        ? { border: '1.5px dashed var(--hairline-strong)', color: 'var(--ink-muted)' }
        : {
            background: `color-mix(in srgb, ${color} 13%, var(--bg-surface))`,
            border: `1px solid color-mix(in srgb, ${color} 35%, transparent)`,
            borderLeft: `2.5px solid ${color}`,
            boxShadow: lifted ? 'var(--shadow-float)' : 'var(--shadow-btn)',
            outline: accent ? '1.5px solid var(--accent)' : undefined,
            opacity: task.done ? 0.5 : 1,
          }}
    >
      {due && <Flag size={11} className="absolute right-0.5 top-0.5" aria-label="当天截止" />}
      {late && compact && <CircleAlert size={Math.min(12, height - 2)} className="shrink-0 text-[var(--danger)]"
        aria-label={`晚于截止 ${task.dueDate?.slice(5)}`} />}
      {compact ? (
        <div className="truncate">
          <span className="font-mono-num mr-1 text-[10px]" style={{ color: accent ? 'var(--accent-ink)' : 'var(--ink-muted)', fontWeight: accent ? 700 : 400 }}>{lifted || resizing ? label : label.slice(0,5)}</span>
          <span className={task.done ? 'line-through' : ''}>{task.title}</span>
        </div>
      ) : (
        <>
          <div className="font-mono-num truncate text-[10px]" style={{ color: accent ? 'var(--accent-ink)' : 'var(--ink-muted)', fontWeight: accent ? 700 : 400 }}>{label}</div>
          <div className={`break-words ${task.done ? 'line-through' : ''}`} style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: Math.max(1, Math.floor((height - 26 - (late ? 18 : 0)) / 15)), overflow: 'hidden' }}>
            {task.title}
          </div>
        </>
      )}
      {late && !compact && (
        <span className="mt-0.5 inline-flex rounded-[var(--radius-sm)] px-1 text-[10px] font-semibold" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
          晚于截止 {task.dueDate?.slice(5)}
        </span>
      )}
    </div>
  );
}

function WeekBlock({ task, date, start, end, lane, color, ghost, resizing, onOpen, onKeyDown, resizeHandlers }: {
  task: Task;
  date: string;
  start: number;
  end: number;
  lane: { col: number; cols: number };
  color: string;
  ghost: boolean;
  resizing: boolean;
  onOpen: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  resizeHandlers: React.HTMLAttributes<HTMLSpanElement>;
}) {
  const path = useSandglassStore((s) => calendarTaskPath(task, s.projects.find((p) => p.id === task.projectId)));
  const { attributes, listeners, setNodeRef } = useDraggable({ id: task.id, data: { task, from: { date, start } } satisfies DragData, disabled: task.done });
  const height = blockHeight(end - start);
  const late = scheduledAfterDue(task, date);
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-drag-item
      title={late ? `${path} · 晚于截止 ${task.dueDate?.slice(5)}` : path}
      aria-label={`${task.title}，${dayLabel(date)} ${hhmm(start)}–${hhmm(end)}${late ? '，晚于截止' : ''}`}
      onClick={onOpen}
      id={'calendar-task-' + task.id}
      onKeyDown={onKeyDown}
      className="group absolute rounded-[var(--radius-sm)] outline-none focus-visible:shadow-[0_0_0_2px_var(--bg-surface),0_0_0_3.5px_var(--accent)]"
      style={{
        top: (start / 60) * PH + BLOCK_TOP_INSET,
        height,
        left: `calc(${(lane.col / lane.cols) * 100}% + 3px)`,
        width: `calc(${100 / lane.cols}% - 6px)`,
        cursor: task.done ? 'pointer' : 'grab',
        zIndex: resizing ? 20 : undefined,
      }}
    >
      <BlockFace
        task={task}
        due={!task.done && task.dueDate === date}
        label={`${hhmm(start)}–${hhmm(end)}`}
        height={height}
        color={color}
        late={late}
        ghost={ghost}
        resizing={resizing}
      />
      {!task.done && !ghost && start < DAY_MINUTES - 1 && (
        <span {...resizeHandlers} aria-hidden className="absolute inset-x-0 bottom-0 flex h-2 max-h-[45%] cursor-ns-resize items-end justify-center pb-0.5">
          <span
            className={`h-[3px] w-5 rounded-full ${resizing ? '' : 'opacity-0 group-hover:opacity-100'}`}
            style={{ background: resizing ? 'var(--accent)' : 'var(--hairline-strong)' }}
          />
        </span>
      )}
      {resizing && (
        <span className="pointer-events-none absolute -bottom-5 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-[var(--radius-sm)] px-1.5 text-[10px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}>
          共 {formatLength(end - start)}
        </span>
      )}
    </div>
  );
}

const formatLength = (minutes: number) =>
  minutes < 60 ? `${minutes} 分钟` : minutes % 60 ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分` : `${minutes / 60} 小时`;
