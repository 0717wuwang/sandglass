import { useDraggable } from '@dnd-kit/core';
import type { CSSProperties, KeyboardEvent } from 'react';
import { CircleAlert } from 'lucide-react';
import { scheduledAfterDue } from '../../domain/calendar';
import { canSpan, type Band } from '../../domain/taskDates';
import type { Task } from '../../domain/types';
import { dayLabel } from './useScheduleDrag';

export function EndGrip({ task }: { task: Task }) {
  if (task.done || !canSpan(task)) return null;
  return <span data-end-grip aria-hidden title="拖动调整计划结束日" onClick={e => e.stopPropagation()}
    className="absolute inset-y-0 right-0 flex w-3 cursor-ew-resize items-center justify-center rounded-r-[inherit] hover:bg-[var(--badge-bg)]">
    <span className="h-2.5 w-[3px] rounded-full bg-current opacity-40" />
  </span>;
}

export function PlanBand({ band, date, color, month, moving, open, onKey }: {
  band: Band; date: string; color: string; month?: boolean; moving: boolean;
  open: () => void; onKey: (e: KeyboardEvent) => void;
}) {
  const { task, first, last, days } = band;
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: 'span:' + date + ':' + task.id, disabled: task.done,
    data: { task, from: { date, start: null } },
  });
  const late = scheduledAfterDue(task, task.scheduledEndDate!);
  const label = task.title + '，' + dayLabel(task.scheduledDate!) + ' 至 ' + dayLabel(task.scheduledEndDate!) + (late ? '，晚于截止' : '');
  // 每段只绘制一次，跨过中间日格的内边距和分隔线。
  const gap = month ? 'var(--plan-gap)' : '9px';
  return <div ref={setNodeRef} {...attributes} {...listeners} data-drag-item data-plan-band
    id={'calendar-task-' + task.id + (first ? '' : '-' + date)} aria-label={label} title={label}
    onClick={open} onKeyDown={onKey}
    className="relative z-[2] flex h-full select-none items-center gap-1 truncate rounded-[var(--radius-sm)] pl-1.5 pr-3 text-[11px]"
    style={{ width: 'calc(' + days * 100 + '% + ' + (days - 1) + ' * ' + gap + ')', color: 'var(--ink-primary)',
      borderLeft: first ? '3px solid ' + color : undefined, background: 'color-mix(in srgb, ' + color + ' 18%, var(--bg-surface))',
      cursor: task.done ? 'pointer' : 'grab', opacity: moving || task.done ? 0.55 : 1, pointerEvents: moving ? 'none' : undefined } as CSSProperties}>
    {!first && '‹'}<span className={task.done ? 'truncate line-through' : 'truncate'}>{task.title}</span>
    {late && <CircleAlert size={11} className="shrink-0 text-[var(--danger)]" aria-label="晚于截止" />}
    {!last && <span className="ml-auto">›</span>}{last && <EndGrip task={task} />}
  </div>;
}
