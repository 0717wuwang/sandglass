/**
 * 改期的纯函数：逾期任务整理、阶段延期（后续阶段一起顺延）、阶段收尾（剩余任务移走）。
 * store 只负责调用它们并保存，规则都在这里，方便测试。
 */
import { daysFromToday, shiftIso } from '../utils/date';
import { isTodayTodo, needsFollowUp } from './projectStatus';
import { scheduledOn } from './taskDates';
import { sortPhases } from './phase';
import type { Milestone, Project, Task } from './types';
import { clampSlotStart, DAY_MINUTES, plannedMinutes, SNAP_MINUTES, taskSlot, toHHMM } from './calendar';

export function deferCountAfter(task: Pick<Task, 'dueDate' | 'deferCount'>, dueDate: string | null): number {
  return task.dueDate && dueDate && dueDate > task.dueDate ? task.deferCount + 1 : task.deferCount;
}

/** 日历里拖一下改排期（F6）：只动排期，不动截止日 */
export type ScheduleMove =
  /** 月视图：换一天，原来的时段保留 */
  | { kind: 'day'; date: string }
  /** 周视图网格：换日期和开始时间，时长不变；原来没时段的按「预估」 */
  | { kind: 'slot'; date: string; start: number }
  /** 拖回「未定时」：保留这一天，去掉时段 */
  | { kind: 'untimed'; date: string }
  /** 拉下边缘：只改结束时间，至少 15 分钟 */
  | { kind: 'end'; end: number };

export function scheduleAfterMove(
  task: Pick<Task, 'scheduledDate' | 'dueDate' | 'scheduledStart' | 'scheduledEnd' | 'estimatedMinutes'>,
  move: ScheduleMove,
): Pick<Task, 'scheduledDate' | 'scheduledStart' | 'scheduledEnd'> {
  const keep = { scheduledDate: task.scheduledDate ?? task.dueDate, scheduledStart: task.scheduledStart, scheduledEnd: task.scheduledEnd };
  const slot = taskSlot(task);
  switch (move.kind) {
    case 'day':
      return { ...keep, scheduledDate: move.date };
    case 'untimed':
      return { scheduledDate: move.date, scheduledStart: null, scheduledEnd: null };
    case 'slot': {
      if (slot?.start === move.start) return { ...keep, scheduledDate: move.date };
      const length = slot ? slot.end - slot.start : plannedMinutes(task);
      // 结束到 24:00 就停住，不跨到第二天
      const start = clampSlotStart(move.start, length);
      return { scheduledDate: move.date, scheduledStart: toHHMM(start), scheduledEnd: toHHMM(start + length) };
    }
    case 'end':
      if (!slot) return keep;
      return { ...keep, scheduledEnd: toHHMM(Math.min(DAY_MINUTES, Math.max(slot.start + SNAP_MINUTES, move.end))) };
  }
}

/** 把一批任务的截止日改到 dueDate（null = 去掉截止日）；往后挪才记一次「顺延」 */
export function rescheduleTaskList(tasks: Task[], ids: string[], dueDate: string | null, now = Date.now()): Task[] {
  const pick = new Set(ids);
  return tasks.map((t) => {
    if (!pick.has(t.id)) return t;
    return { ...t, dueDate, deferCount: deferCountAfter(t, dueDate), updatedAt: now };
  });
}

/** 收工时同一批里可混合排期与截止任务；依照点击时的最新任务逐项判断。 */
export function arrangeEndOfDay(tasks: Task[], ids: Set<string>, today: string, action: 'tomorrow' | 'clear' | 'defer', now = Date.now()): Task[] {
  const tomorrow = shiftIso(today, 1);
  return tasks.map((t) => {
    if (!ids.has(t.id) || !isTodayTodo(t, today)) return t;
    if (t.waitingFor) {
      return action === 'tomorrow' && needsFollowUp(t.followUpDate, today)
        ? { ...t, followUpDate: tomorrow, updatedAt: now } : t;
    }
    if (action !== 'tomorrow') {
      if (!t.dueDate || t.dueDate > today) return t;
      const dueDate = action === 'defer' ? tomorrow : null;
      return { ...t, dueDate, deferCount: deferCountAfter(t, dueDate), updatedAt: now };
    }
    if (scheduledOn(t, tomorrow) || (t.scheduledDate && t.scheduledDate > tomorrow)) return t;
    if (t.scheduledEndDate) {
      return { ...t, scheduledEndDate: tomorrow, updatedAt: now };
    }
    return { ...t, scheduledDate: tomorrow, updatedAt: now };
  });
}

export interface PhaseSlipPlan {
  /** 改完之后的阶段（已排序） */
  milestones: Milestone[];
  /** 截止日往后挪了几天（可以为负） */
  delta: number;
  /** 跟着顺延的后续阶段 */
  shifted: Milestone[];
  /** 改完后最晚的阶段截止日 */
  lastEnd: string | null;
}

/**
 * 阶段延期：把 milestoneId 的截止日改到 newEnd。
 * cascade 时，排在它后面、还没完成的阶段整体（起止一起）顺延同样的天数。
 */
export function planPhaseSlip(project: Project, milestoneId: string, newEnd: string, cascade: boolean): PhaseSlipPlan {
  const target = project.milestones.find((m) => m.id === milestoneId);
  if (!target) return { milestones: project.milestones, delta: 0, shifted: [], lastEnd: null };
  const delta = daysFromToday(newEnd, target.date);
  const idx = project.milestones.indexOf(target);
  const shiftedIds = new Set(
    cascade && delta !== 0 ? project.milestones.slice(idx + 1).filter((m) => !m.done).map((m) => m.id) : [],
  );
  const milestones = sortPhases(
    project.milestones.map((m) => {
      if (m.id === milestoneId) return { ...m, date: newEnd, startDate: m.startDate > newEnd ? newEnd : m.startDate };
      if (shiftedIds.has(m.id)) return { ...m, startDate: shiftIso(m.startDate, delta), date: shiftIso(m.date, delta) };
      return m;
    }),
  );
  const lastEnd = milestones.reduce<string | null>((acc, m) => (!acc || m.date > acc ? m.date : acc), null);
  return { milestones, delta, shifted: milestones.filter((m) => shiftedIds.has(m.id)), lastEnd };
}

export function deadlineAfterSlip(deadline: string | null, lastEnd: string | null, extend: boolean): string | null {
  return extend && deadline && lastEnd && lastEnd > deadline ? lastEnd : deadline;
}

/**
 * 阶段收尾：标为完成，本阶段没做完的任务移到 moveTo（null = 留在本阶段）。
 * 返回新的项目与任务列表，以及移走了几个任务。
 */
export function closePhase(
  project: Project,
  tasks: Task[],
  milestoneId: string,
  moveTo: string | null,
  now = Date.now(),
): { project: Project; tasks: Task[]; moved: number } {
  const valid = moveTo && moveTo !== milestoneId && project.milestones.some((m) => m.id === moveTo && !m.done) ? moveTo : null;
  let moved = 0;
  const nextTasks = valid
    ? tasks.map((t) => {
        if (t.projectId !== project.id || t.milestoneId !== milestoneId || t.done) return t;
        moved += 1;
        return { ...t, milestoneId: valid, updatedAt: now };
      })
    : tasks;
  return {
    project: {
      ...project,
      milestones: project.milestones.map((m) => (m.id === milestoneId ? { ...m, done: true } : m)),
      updatedAt: now,
    },
    tasks: nextTasks,
    moved,
  };
}
