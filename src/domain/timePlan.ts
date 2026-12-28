import type { FocusSession, Project, Task } from './types';
import { compareTodayTasks, isTodayTodo } from './projectStatus';
import { indexWaits, taskWaitKey } from './waiting';
import { calendarDate, DAY_MINUTES, taskSlot, toHHMM } from './calendar';
import { parseIsoDate, shiftIso } from '../utils/date';

export type PlanMode = 'balance' | 'deep';
export interface PlanItem {
  task: Task;
  project?: Project;
  waiters: Task[];
  reasons: string[];
  minutes: number;
}

// 老备份可能带有重复 ID。详情、计时和主推只接收 ID，有歧义时不代选。
export function planTaskIndex(tasks: Task[]) {
  const index = new Map<string, Task | null>();
  for (const t of tasks) index.set(t.id, index.has(t.id) ? null : t);
  return index;
}

export function canPlan(t: Task, p: Project | undefined, today: string) {
  return isTodayTodo(t, today) && !t.waitingFor && !t.waitingOn && (!t.projectId || !!p) &&
    p?.status !== 'blocked' && p?.status !== 'done' && !p?.attentionPause;
}

// 时间是本次投入的上限。旧数据只供参考，未估时的任务先试一小段。
function allocation(t: Task, budget: number) {
  const hasEstimate = Number.isInteger(t.estimatedMinutes) && t.estimatedMinutes > 0 && t.estimateSource !== 'default';
  return Math.min(budget, hasEstimate ? t.estimatedMinutes : 15);
}

export function timePlan(tasks: Task[], projects: Project[], sessions: FocusSession[], today: string,
  budget: number, mode: PlanMode, selected: string | null, offset = 0) {
  const byProject = new Map(projects.map(p => [p.id, p]));
  const waits = indexWaits(projects, tasks);
  const unique = planTaskIndex(tasks);
  const since = parseIsoDate(shiftIso(today, -6)).getTime();
  const invested = new Set(sessions.filter(s => s.endedAt >= since && s.durationMinutes > 0).map(s => s.projectId));
  const candidates = tasks.flatMap(task => {
    const project = byProject.get(task.projectId ?? '');
    if (unique.get(task.id) !== task || !canPlan(task, project, today)) return [];
    const waiters = waits.get(taskWaitKey(task))?.waiters.flatMap(n => n.kind === 'task' && unique.get(n.item.id) ? [n.item] : []) ?? [];
    const reasons: string[] = [];
    let score = 0;
    if (selected === task.id) { score += 200; reasons.push('已选为下一轮专注'); }
    if (task.isFocus) { score += 55; reasons.push('今日主推'); }
    if (task.dueDate && task.dueDate <= today) {
      score += task.dueDate < today ? 42 : 30;
      reasons.push(task.dueDate < today ? '已逾期' : '今天截止');
    }
    if (waiters.length) { score += 12; reasons.push(`有 ${waiters.length} 项任务在等`); }
    if (project?.resumeTaskId === task.id) { score += 14; reasons.push('上次停在这里'); }
    if (project?.pinned) {
      score += 10;
      reasons.push('重点项目');
      if (!invested.has(project.id)) { score += 5; reasons.push('近 7 天没有专注记录'); }
    }
    if (task.priority === 'high') { score += 8; reasons.push('高优先级'); }
    if (task.boardStatus === 'doing') { score += 4; reasons.push('正在推进'); }
    if (mode === 'deep' && task.estimatedMinutes >= budget && task.estimateSource !== 'default') score += 12;
    if (!reasons.length) reasons.push('已排在今天');
    return [{ task, project, waiters, reasons, score, minutes: allocation(task, budget) }];
  }).sort((a, b) => b.score - a.score || compareTodayTasks(a.task, b.task, today));
  const items: PlanItem[] = [];
  if (candidates.length && budget >= 5 && budget <= 180 && Number.isInteger(budget)) {
    // 只给有明确估时、影响后续或即将到期的短任务让路。手选目标始终排第一。
    const primary = candidates[0];
    const lead = mode === 'balance' && selected !== primary.task.id && candidates.find(c =>
      c !== primary && c.task.estimateSource === 'manual' && c.task.estimatedMinutes > 0 &&
      c.minutes <= Math.min(15, budget - 5) && c.minutes < primary.minutes &&
      (c.waiters.length || (c.task.dueDate && c.task.dueDate <= today)));
    // 「换一个」依次给出其他开头，首项不能和刚才相同。
    const index = offset % candidates.length;
    const first = !index && lead;
    const main = index && lead ? candidates.filter(c => c !== lead)[index - 1] : candidates[index];
    if (first) items.push(first);
    const minutes = allocation(main.task, budget - (first ? first.minutes : 0));
    items.push({ ...main, minutes });
    // 有余量才接第二件。切换项目要有收益，避免为凑满时间切走。
    if (mode === 'balance' && !first && !index && budget - minutes >= 5) {
      const next = candidates.filter(c => c !== main && (c.task.projectId === main.task.projectId ||
        c.task.isFocus || c.waiters.length || (c.task.dueDate && c.task.dueDate <= today) || c.project?.pinned))
        .sort((a, b) => (b.score + (b.project === main.project ? 10 : 0)) - (a.score + (a.project === main.project ? 10 : 0)))[0];
      if (next) items.push({ ...next, minutes: allocation(next.task, budget - minutes) });
    }
  }
  const risks = candidates.filter(c => !items.some(i => i.task.id === c.task.id) &&
    (c.waiters.length || (c.task.dueDate && c.task.dueDate <= today)));
  return { items, risks, count: candidates.length };
}

export type PlanSlot = Pick<Task, 'id' | 'projectId' | 'scheduledDate' | 'scheduledEndDate' | 'scheduledStart' | 'scheduledEnd'>;
export const sameSlot = (a: PlanSlot, b: PlanSlot) => a.id === b.id && a.projectId === b.projectId && a.scheduledDate === b.scheduledDate &&
  (a.scheduledEndDate ?? null) === (b.scheduledEndDate ?? null) && a.scheduledStart === b.scheduledStart && a.scheduledEnd === b.scheduledEnd;

export function planCalendar(tasks: Task[], projects: Project[], items: PlanItem[], date: string, start: number) {
  const length = items.reduce((sum, i) => sum + i.minutes, 0);
  const archived = new Set(projects.filter(p => p.status === 'done').map(p => p.id));
  const busy = tasks.flatMap(t => {
    if (calendarDate(t) !== date || (t.projectId && archived.has(t.projectId)) || items.some(i => i.task.id === t.id && i.task.projectId === t.projectId)) return [];
    const slot = taskSlot(t);
    return slot ? [{ ...slot, task: t }] : [];
  }).sort((a, b) => a.start - b.start);
  const conflict = busy.find(b => b.end > start && b.start < start + length);
  let free = start;
  for (const b of busy) {
    if (b.start >= free + length) break;
    if (b.end > free) free = b.end;
  }
  let cursor = start;
  const overflow = start + length >= DAY_MINUTES;
  const slots: PlanSlot[] = overflow ? [] : items.map(i => {
    const scheduledStart = toHHMM(cursor);
    cursor += i.minutes;
    return { id: i.task.id, projectId: i.task.projectId, scheduledDate: date, scheduledStart, scheduledEnd: toHHMM(cursor) };
  });
  return { slots, conflict, overflow, next: free + length < DAY_MINUTES ? toHHMM(free) : null };
}
