import type { PersonalTodoLane, Task, TaskBoardStatus } from './types';
import { shiftPlan, validEndDate } from './taskDates';
import { patchWaiters, releaseWaiters } from './waiting';
import { deferCountAfter } from './reschedule';
import { daysFromToday, shiftIso, shiftMonthIso, todayIso } from '../utils/date';

export const uid = (prefix = 'id'): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `${prefix}-${crypto.randomUUID().slice(0, 8)}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export interface NewTaskInput {
  title: string;
  notes?: string;
  projectId?: string | null;
  personalTodoLane?: PersonalTodoLane;
  milestoneId?: string | null;
  deliverableId?: string | null;
  boardStatus?: TaskBoardStatus;
  isFocus?: boolean;
  waitingOn?: Task['waitingOn'];
  waitingFor?: string | null;
  followUpDate?: string | null;
  dueDate?: string | null;
  scheduledDate?: string | null;
  scheduledEndDate?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  estimatedMinutes?: number;
  estimateSource?: Task['estimateSource'];
  priority?: Task['priority'];
  recurrence?: Task['recurrence'];
  subtasks?: Task['subtasks'];
}

export function buildTask(input: NewTaskInput, id: string, now: number): Task {
  const boardStatus: TaskBoardStatus = input.boardStatus ?? (input.isFocus ? 'doing' : 'todo');
  const done = boardStatus === 'done';
  const waitingFor = input.waitingFor?.trim() || null;
  return {
    id,
    title: input.title.trim(),
    notes: input.notes?.trim() ?? '',
    projectId: input.projectId ?? null,
    ...(input.personalTodoLane && !input.projectId ? { personalTodoLane: input.personalTodoLane } : {}),
    milestoneId: input.milestoneId ?? null,
    deliverableId: input.deliverableId ?? null,
    boardStatus,
    done,
    // 默认不进入「今日焦点」、不设截止日，避免今日 x/y 的分母随所有新任务膨胀
    isFocus: input.isFocus ?? false,
    waitingOn: waitingFor ? input.waitingOn ?? null : null,
    waitingFor,
    followUpDate: waitingFor ? input.followUpDate || null : null,
    priority: input.priority ?? 'medium',
    dueDate: input.dueDate !== undefined ? input.dueDate : null,
    scheduledDate: input.scheduledDate ?? null,
    ...(input.scheduledEndDate && { scheduledEndDate: validEndDate(input) }),
    scheduledStart: input.scheduledStart ?? null,
    scheduledEnd: input.scheduledEnd ?? null,
    estimatedMinutes: input.estimatedMinutes ?? 30,
    estimateSource: input.estimateSource ?? (input.estimatedMinutes != null ? 'manual' : 'default'),
    actualMinutes: 0,
    deferCount: 0,
    subtasks: input.subtasks ?? [],
    recurrence: input.recurrence ?? 'none',
    isQuickWin: false,
    completedAt: done ? now : null,
    createdAt: now,
    updatedAt: now,
  };
}

/** 从原排期推进至今天之后的第一期，不补建过去的任务。 */
export function nextRecurrenceDate(baseIso: string, rule: Task['recurrence'], today = todayIso()): string | null {
  if (rule === 'daily' || rule === 'weekly') {
    const days = rule === 'daily' ? 1 : 7;
    const periods = Math.max(1, Math.floor(daysFromToday(today, baseIso) / days) + 1);
    return shiftIso(baseIso, periods * days);
  }
  if (rule !== 'monthly') return null;
  // 月末逐月截短，降至 28 日后即可直接跳到目标月份。
  let next = shiftMonthIso(baseIso, 1);
  while (next <= today && next.slice(-2) > '28') next = shiftMonthIso(next, 1);
  if (next > today) return next;
  const [year, month, day] = next.split('-').map(Number);
  const [y, m, d] = today.split('-').map(Number);
  return shiftMonthIso(next, (y - year) * 12 + m - month + (day <= d ? 1 : 0));
}

/**
 * 任务状态变更的唯一入口：统一处理 done / boardStatus / completedAt，
 * 并在重复任务每一期第一次完成时生成下一期（重开再完成不再生成）。勾选、拖拽、弹窗、专注结束都走这里。
 */
export function applyTaskPatch(
  tasks: Task[],
  id: string,
  patch: Partial<Task>,
  now = Date.now(),
  nextTaskId?: string,
): { tasks: Task[]; newlyDone: boolean; released: Task[] } {
  const target = tasks.find((t) => t.id === id);
  if (!target) return { tasks, newlyDone: false, released: [] };
  const merged: Task = { ...target, ...patch, updatedAt: now };
  if (merged.projectId && merged.personalTodoLane) merged.personalTodoLane = null;
  if (patch.scheduledDate !== undefined && patch.scheduledEndDate === undefined && target.scheduledEndDate)
    merged.scheduledEndDate = shiftPlan(target, merged.scheduledDate);
  if (merged.scheduledEndDate) merged.scheduledEndDate = validEndDate(merged);
  if (patch.dueDate !== undefined) merged.deferCount = deferCountAfter(target, patch.dueDate);
  if (patch.boardStatus !== undefined) {
    merged.done = patch.boardStatus === 'done';
  } else if (patch.done !== undefined) {
    merged.boardStatus = patch.done ? 'done' : target.boardStatus === 'done' ? 'doing' : target.boardStatus;
  }
  if (patch.waitingFor !== undefined) merged.waitingFor = patch.waitingFor?.trim() || null;
  if (!merged.waitingFor) {
    merged.followUpDate = null;
    merged.waitingOn = null;
  }
  merged.completedAt = merged.done ? target.completedAt ?? now : null;
  const newlyDone = merged.done && !target.done;

  const spawned: Task[] = [];
  if (newlyDone && merged.recurrence !== 'none' && !target.spawnedNext) {
    const today = todayIso(new Date(now));
    // 只有排期的任务沿用原周期，不凭完成日期补造截止日。两者都没填时仍从今天起算。
    const rolled = merged.scheduledDate ? nextRecurrenceDate(merged.scheduledDate, merged.recurrence, today) : null;
    const nextDue = !merged.dueDate && rolled ? null : nextRecurrenceDate(merged.dueDate ?? today, merged.recurrence, today);
    if (nextDue || rolled) {
      merged.spawnedNext = true;
      spawned.push({
        ...merged,
        id: nextTaskId ?? uid('task'),
        boardStatus: 'todo',
        done: false,
        isFocus: false,
        waitingOn: null,
        waitingFor: null,
        followUpDate: null,
        spawnedNext: false,
        fromStep: undefined,
        completedAt: null,
        dueDate: nextDue,
        scheduledDate: nextDue && rolled && rolled > nextDue ? nextDue : rolled,
        actualMinutes: 0,
        deferCount: 0,
        subtasks: merged.subtasks.map((st) => ({ ...st, done: false })),
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  let updated = [...spawned, ...tasks.map(t => t.id === id ? merged : t)];
  const released = newlyDone ? releaseWaiters('task', id, updated, target.projectId ?? undefined) : [];
  updated = patchWaiters(updated, released, now);
  if (merged.projectId !== target.projectId || merged.title !== target.title) {
    updated = updated.map(t => t.waitingOn?.kind === 'task' && t.waitingOn.id === id
      ? { ...t, waitingFor: merged.title, waitingOn: merged.projectId ? { ...t.waitingOn, projectId: merged.projectId } : null, updatedAt: now } : t);
  }
  return {
    tasks: updated, released: released.filter(t => !t.done), newlyDone,
  };
}

/** 当时排在前面的步骤中，只计仍留在原处的项。旧版没有前序记录，沿用原下标。 */
export function stepPosition(rows: (Task | { id: string })[], link: NonNullable<Task['fromStep']>) {
  if (!link.preceding) return link.index;
  const preceding = new Set(link.preceding);
  return rows.filter(r => preceding.has(('boardStatus' in r ? r.fromStep?.stepId : r.id) ?? '')).length;
}
