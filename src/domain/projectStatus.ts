import type { Project, ProjectStatus, Task } from './types';
import { scheduledOn } from './taskDates';
import { isoDateOfTs, todayIso } from '../utils/date';

/**
 * 项目状态的行为规则集中在这里：
 * - 首页轨道 / 主视觉卫星 / 首页角标：只算推进中与阻塞
 * - 已完成 = 已归档：不再出现在今天要做、焦点任务、截止倒计时、新建任务默认项目等「往前推」的地方
 */
export const onHomeTracks = (status: ProjectStatus) => status === 'active' || status === 'blocked';
export const isArchived = (p: Pick<Project, 'status'>) => p.status === 'done';

export function canStartTaskFocus(task: Task, project?: Project): boolean {
  return !task.done && project?.status !== 'done';
}

export function archivedProjectIds(projects: Project[]): Set<string> {
  return new Set(projects.filter(isArchived).map((p) => p.id));
}

/** 任务是否属于已归档项目 */
export const inArchivedProject = (t: Pick<Task, 'projectId'>, archived: Set<string>) =>
  !!t.projectId && archived.has(t.projectId);

/** 新建任务的默认项目：优先推进中，其次阻塞 / 规划中，不选已归档 */
export function defaultProjectForNewTask(projects: Project[]): Project | null {
  return projects.find((p) => p.status === 'active') ?? projects.find((p) => !isArchived(p)) ?? null;
}

/** 去掉已归档项目里的任务：今天要做、焦点任务、统计分母、菜单栏面板都只看这些 */
export function liveTasks<T extends Pick<Task, 'projectId' | 'personalTodoLane'>>(tasks: T[], projects: Project[]): T[] {
  const archived = archivedProjectIds(projects);
  return tasks.filter((t) => !t.personalTodoLane && !inArchivedProject(t, archived));
}

/** 跟进日当天仍可等，从次日开始提醒。 */
export const needsFollowUp = (date: string | null | undefined, today: string) => !!date && date < today;

/** 「今天要做」：今日主推、逾期、今天截止、排在今天（首页列表、角标、完成率分母和本地 Agent 共用） */
export const isTodayTodo = (t: Pick<Task, 'done' | 'dueDate' | 'scheduledDate' | 'scheduledEndDate' | 'personalTodoLane' | 'isFocus' | 'waitingFor' | 'followUpDate'>, today: string) =>
  !t.personalTodoLane && !t.done && (t.isFocus || (!!t.dueDate && t.dueDate <= today) || scheduledOn(t, today) || (!!t.waitingFor && needsFollowUp(t.followUpDate, today)));

/** 收工要安排的：今天要做里没完成的，在等的只算到了跟进日的（首页「收工」旁的计数和收工弹窗共用） */
export const endDayPending = (tasks: Task[], projects: Project[], today: string) =>
  liveTasks(tasks, projects).filter((t) => isTodayTodo(t, today) && (!t.waitingFor || needsFollowUp(t.followUpDate, today)));

/**
 * 临时待办：随手记下、还没归入项目的事（菜单栏面板「记待办」、首页「今天要做」里都能记）。
 * 不进项目统计；完成的当天还看得见，14 天后读取时清掉。
 */
export function personalTodos<T extends Pick<Task, 'done' | 'projectId' | 'personalTodoLane' | 'completedAt' | 'createdAt'>>(
  tasks: T[],
  today: string,
): { pending: T[]; doneToday: T[] } {
  const mine = tasks.filter((t) => t.personalTodoLane && !t.projectId);
  return {
    pending: mine.filter((t) => !t.done).sort((a, b) => a.createdAt - b.createdAt),
    doneToday: mine.filter((t) => t.done && t.completedAt !== null && isoDateOfTs(t.completedAt) === today),
  };
}

/** 首页角标与「今天要做」标题上的数：今天要做的任务 + 没做完的临时待办 */
export function todayTodoCount(tasks: Task[], projects: Project[], today: string): number {
  const archived = archivedProjectIds(projects);
  return tasks.filter((t) => (isTodayTodo(t, today) && !inArchivedProject(t, archived)) || (t.personalTodoLane && !t.projectId && !t.done)).length;
}

/** 可处理的逾期。等待中保留截止日，提醒走跟进日。 */
export const isOverdue = (t: Pick<Task, 'done' | 'dueDate' | 'waitingFor'>, today: string) =>
  !t.waitingFor && !t.done && !!t.dueDate && t.dueDate < today;

/** 首页的清单和空闲时的推荐使用同一顺序。 */
export function compareTodayTasks(a: Task, b: Task, today: string) {
  const rank = (t: Task) => t.isFocus ? 0 : isOverdue(t, today) ? 1 : scheduledOn(t, today) ? 2 : 3;
  return rank(a) - rank(b) ||
    (a.scheduledStart ?? '99:99').localeCompare(b.scheduledStart ?? '99:99') ||
    (a.dueDate ?? '').localeCompare(b.dueDate ?? '');
}

/** 重点项目数量上限 */
export const MAX_PINNED = 3;

/**
 * 首页和计时共用目标。正在计时或本轮手选的任务可以是在等；上轮遗留的等待任务跳过。
 * 自动推荐跳过阻塞、暂缓和归档项目，暂缓仍保留今日主推。
 */
export function pickFocusTask(tasks: Task[], projects: Project[], timerTaskId: string | null = null, honorWaitingTarget = false): Task | null {
  if (timerTaskId) {
    const t = tasks.find((x) => x.id === timerTaskId);
    if (t && !t.personalTodoLane && (honorWaitingTarget || !t.waitingFor)) return t;
  }
  const byId = new Map(projects.map((p) => [p.id, p]));
  const live = tasks.filter((t) => {
    const project = byId.get(t.projectId ?? '');
    return !t.personalTodoLane && !t.done && !t.waitingFor && project?.status !== 'done' &&
      project?.status !== 'blocked' && (!project?.attentionPause || t.isFocus);
  });
  const today = todayIso();
  let next: Task | undefined;
  for (const task of live) {
    if (isTodayTodo(task, today) && (!next || compareTodayTasks(task, next, today) < 0)) next = task;
  }
  return (
    next ??
    live.find((t) => !t.projectId || byId.get(t.projectId)?.status === 'active') ??
    live[0] ??
    null
  );
}
