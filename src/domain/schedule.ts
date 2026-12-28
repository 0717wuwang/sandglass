import { daysFromToday, shiftIso, todayIso } from '../utils/date';
import { shiftPlan } from './taskDates';
import { phaseName, sortPhases } from './phase';
import { deferCountAfter } from './reschedule';
import type { Project, ScheduleLink, Task } from './types';

export type ScheduleData = { projects: Project[]; tasks: Task[] };
export type Target = ScheduleLink & { taskId?: string };
export type ScheduleRequest = {
  target: Target;
  date?: string;
  scope?: Scope;
  /** 甘特拖动已提交，预览仍从拖动前的阶段顺序和日期算起。 */
  drag?: { before: Project; after: Project };
};
export type Scope = 'only' | 'later' | 'linked';
export type Choices = {
  date: string; scope: Scope;
  skip: Set<string>; fields: Set<string>; toggleDeadline: Set<string>;
};
export const keyOf = (t: Target) => JSON.stringify([t.projectId, t.milestoneId, t.taskId]);

export type ScheduleRow = {
  key: string; target: Target; name: string; project: Project | undefined;
  start: string | null; end: string | null; links: string[]; reason: string;
};
export type Move = ScheduleRow & { nextStart: string | null; nextEnd: string | null; via?: string };
export type Extra = { row: ScheduleRow; parent: string; task?: Task };
const phaseRef = (projectId: string, milestoneId: string) => ({ projectId, milestoneId });
const taskRef = (t: Task) => ({ projectId: t.projectId ?? '', taskId: t.id });

function taskRow(t: Task, p?: Project): ScheduleRow {
  const target = taskRef(t);
  return { target, key: keyOf(target), project: p, name: t.title, start: t.scheduledDate, end: t.dueDate, links: [],
    reason: p?.status === 'done' ? '已归档' : t.done ? '已完成' : !t.dueDate && !t.scheduledDate ? '没有日期' : '' };
}

/** 项目、阶段分开建图。普通等待仅在用户主动从任务选择跟随时参与。 */
export function scheduleGraph(data: ScheduleData, request: ScheduleRequest) {
  const { target, drag } = request;
  const nodes = new Map<string, ScheduleRow>();
  const projects = new Map(data.projects.map(p => [p.id, p]));
  const rootKey = keyOf(target);
  const add = (row: ScheduleRow) => nodes.set(row.key, row);
  if (target.taskId) {
    for (const t of data.tasks) add(taskRow(t, projects.get(t.projectId ?? '')));
    for (const t of data.tasks) {
      const w = t.waitingOn;
      if (w?.kind === 'task' && !t.done) nodes.get(keyOf({ projectId: w.projectId, taskId: w.id }))?.links.push(keyOf(taskRef(t)));
    }
  } else for (const project of data.projects) {
    const p = project === drag?.after ? drag.before : project;
    const archived = p.status === 'done';
    if (!target.milestoneId) {
      const ref = { projectId: p.id };
      add({ key: keyOf(ref), target: ref, name: p.title, project: p, start: p.startDate, end: p.deadline,
        links: p.scheduleLinks?.map(keyOf) ?? [], reason: archived ? '已归档' : p.deadline ? '' : '没有截止日' });
    } else for (const m of p.milestones) {
      const ref = phaseRef(p.id, m.id);
      add({ key: keyOf(ref), target: ref, name: phaseName(m.title), project: p, start: m.startDate, end: m.date,
        links: m.scheduleLinks?.map(keyOf) ?? [], reason: archived ? '已归档' : m.done ? '已完成' : '' });
    }
  }
  const root = nodes.get(rootKey);
  const later = root?.project?.milestones ?? [];
  const following = target.milestoneId ? later.slice(later.findIndex(m => m.id === target.milestoneId) + 1)
    .map(m => keyOf(phaseRef(target.projectId, m.id))) : [];
  return { nodes, root, following, projects, tasks: data.tasks, request };
}

type Graph = ReturnType<typeof scheduleGraph>;

/** 反向遍历一次，禁选所有能回到上游的节点。 */
export function cycleKeys({ nodes, root }: Graph) {
  const reverse = new Map<string, string[]>();
  for (const row of nodes.values()) for (const child of row.links) {
    if (!reverse.has(child)) reverse.set(child, []);
    reverse.get(child)!.push(row.key);
  }
  const seen = new Set(root ? [root.key] : []);
  for (const id of seen) reverse.get(id)?.forEach(k => seen.add(k));
  return seen;
}

export function editLinks(data: ScheduleData, target: ScheduleLink, links: ScheduleLink[]): ScheduleData {
  const scheduleLinks = links.length ? links : undefined;
  return { ...data, projects: data.projects.map(p => p.id !== target.projectId ? p : {
    ...p, updatedAt: Date.now(), ...(target.milestoneId ? {
      milestones: p.milestones.map(m => m.id === target.milestoneId ? { ...m, scheduleLinks } : m),
    } : { scheduleLinks }),
  }) };
}

export function unlinkSchedule(projects: Project[], removed: ScheduleLink) {
  function strip<T extends { scheduleLinks?: ScheduleLink[] }>(owner: T) {
    const keep = owner.scheduleLinks?.filter(link => link.projectId !== removed.projectId ||
      (removed.milestoneId && link.milestoneId !== removed.milestoneId));
    return keep?.length === owner.scheduleLinks?.length ? owner : { ...owner, scheduleLinks: keep?.length ? keep : undefined };
  }
  return projects.map(p => {
    const milestones = p.milestones.map(strip);
    return milestones.some((m, i) => m !== p.milestones[i]) ? { ...strip(p), milestones } : strip(p);
  });
}

/** 跳过某一支后，从其他路径仍可达的节点照常移动。 */
export function planSchedule(graph: Graph, choice: Choices, today = todayIso()) {
  const { nodes, root, following, projects, tasks, request } = graph;
  if (!root?.end || root.reason) return null;
  const { date, scope, skip, fields } = choice;
  const delta = daysFromToday(date, root.end);
  if (!Number.isFinite(delta) || delta <= 0) return null;
  const moves = new Map<string, Move>();
  const rows: Move[] = [];
  const skipped = new Map<string, string>();
  const drag = request.drag;
  const moved = drag?.after.milestones.find(m => m.id === root.target.milestoneId);
  const origin = { ...root, nextStart: moved?.startDate ?? root.start, nextEnd: date };
  moves.set(root.key, origin);
  rows.push(origin);
  const queue = new Map<string, ScheduleRow>();
  const enqueue = (links: string[], from: ScheduleRow) => {
    for (const key of links) if (root.key !== key && !queue.has(key)) queue.set(key, from);
  };
  if (scope === 'linked') enqueue(root.links, root);
  if (scope === 'later') enqueue(following, root);
  const shift = (day: string | null) => day && shiftIso(day, delta);
  const shiftRow = (r: ScheduleRow): Move => ({
    ...r, nextStart: r.start && r.start <= today && !r.target.taskId ? r.start : shift(r.start), nextEnd: shift(r.end),
  });
  for (const [key, from] of queue) {
    const row = nodes.get(key);
    if (!row) continue;
    const reason = row.reason || (skip.has(key) ? '本次跳过' : '');
    const next = { ...shiftRow(row), via: scope === 'later' ? '后续阶段' : from.name };
    rows.push(next);
    if (reason) skipped.set(key, reason);
    else {
      moves.set(key, next);
      if (scope === 'linked') enqueue(row.links, row);
    }
  }
  // 只列与当前改期相邻的少量上下文，不把整个工作台塞进弹窗。
  const context: ScheduleRow[] = [];
  const direct = new Set(root.links);
  const later = new Set(following);
  for (const row of nodes.values()) {
    if (row === root || queue.has(row.key) || row.reason) continue;
    if (direct.has(row.key) || (scope === 'linked' && context.length < 3 && !row.target.taskId &&
        (!row.target.milestoneId || later.has(row.key)) && row.start && row.start > root.end && row.start <= date)) {
      context.push(row);
    }
  }
  const extras: Extra[] = [];
  const warnings = new Set<string>();
  const ext = new Map<string, { project: Project; end: string }>();
  const phaseTitles = new Map<string, string>();
  if (scope !== 'only' && !root.target.taskId) {
    if (!root.target.milestoneId) for (const row of rows) {
      const p = row.project;
      if (!p || !moves.has(row.key)) continue;
      for (const m of p.milestones) {
        if (m.done) continue;
        const target = phaseRef(p.id, m.id);
        const key = keyOf(target);
        const phase = { key, target, project: p, name: phaseName(m.title), start: m.startDate, end: m.date, reason: '', links: [] };
        extras.push({ row: phase, parent: p.title });
        if (fields.has(key)) moves.set(key, shiftRow(phase));
      }
    }
    for (const move of moves.values()) phaseTitles.set(move.key, move.name);
    for (const t of tasks) {
      if (t.done || !t.projectId || !(t.scheduledDate || t.dueDate)) continue;
      const parent = root.target.milestoneId ? t.milestoneId && phaseTitles.get(keyOf(phaseRef(t.projectId, t.milestoneId)))
        : phaseTitles.get(keyOf({ projectId: t.projectId }));
      if (!parent) continue;
      const row = taskRow(t, projects.get(t.projectId));
      extras.push({ row, parent, task: t });
      const nextStart = fields.has(row.key + 'plan') ? shift(row.start) : row.start;
      const nextEnd = fields.has(row.key + 'due') ? shift(row.end) : row.end;
      if (nextStart !== row.start || nextEnd !== row.end) moves.set(row.key, { ...row, nextStart, nextEnd });
    }
  }
  let conflict = '';
  for (const move of moves.values()) {
    const p = move.project;
    if (move.nextEnd && move.nextStart && move.nextStart > move.nextEnd && move.nextStart !== move.start) conflict = '「' + move.name + '」排期晚于截止日，请一并调整截止日或取消移动排期';
    if (move.target.milestoneId && p?.deadline && move.nextEnd) {
      const limit = moves.get(keyOf({ projectId: p.id }))?.nextEnd ?? p.deadline;
      if (move.nextEnd > limit && !moves.has(keyOf({ projectId: p.id }))) {
        const end = ext.get(p.id)?.end ?? p.deadline;
        if (move.nextEnd > end) ext.set(p.id, { project: p, end: move.nextEnd });
      } else if (move.nextEnd > limit) warnings.add('「' + move.name + '」将超出项目截止日');
    }
  }
  for (const [id, { project: p, end }] of ext) {
    const extend = scope === 'only' ? choice.toggleDeadline.has(id) : !choice.toggleDeadline.has(id);
    if (!extend) continue;
    const target = { projectId: id };
    const key = keyOf(target);
    moves.set(key, { key, target, project: p, name: p.title, start: p.startDate, end: p.deadline, nextStart: p.startDate, nextEnd: end, links: [], reason: '' });
  }
  for (const move of moves.values()) {
    for (const key of move.links) {
      const other = nodes.get(key);
      if (other && !other.reason && !moves.has(key) && move.nextEnd && other.start && other.start <= move.nextEnd)
        warnings.add('「' + other.name + '」仍按原期，与「' + move.name + '」有重叠');
    }
  }
  for (const t of tasks) {
    const w = t.waitingOn;
    if (w?.kind !== 'task' || t.done || moves.has(keyOf(taskRef(t))) || projects.get(t.projectId ?? '')?.status === 'done') continue;
    const upstream = moves.get(keyOf({ projectId: w.projectId, taskId: w.id }));
    if (upstream && upstream.nextEnd !== upstream.end && upstream.nextEnd && (t.scheduledDate || t.dueDate || '') <= upstream.nextEnd)
      warnings.add('「' + t.title + '」在等「' + upstream.name + '」，未随本次改期');
  }
  return { delta, rows, moves, skipped, context, extras, ext, warnings: [...warnings], conflict };
}

export type SchedulePlan = NonNullable<ReturnType<typeof planSchedule>>;

/** 仅在预览期间数据发生变化时比较，其他项目或无关文字的改动不打断顺延。 */
export function sameSchedule(a: SchedulePlan, b: SchedulePlan | null) {
  if (!b || b.conflict || a.moves.size !== b.moves.size) return false;
  for (const move of a.moves.values()) {
    const fresh = b.moves.get(move.key);
    if (!fresh || fresh.start !== move.start || fresh.end !== move.end || fresh.name !== move.name ||
      fresh.nextStart !== move.nextStart || fresh.nextEnd !== move.nextEnd || fresh.via !== move.via ||
      fresh.links.length !== move.links.length || fresh.links.some((k, i) => k !== move.links[i])) return false;
  }
  return true;
}

export function applySchedule(data: ScheduleData, plan: SchedulePlan): ScheduleData {
  const now = Date.now();
  const projects = data.projects.map(p => {
    const direct = plan.moves.get(keyOf({ projectId: p.id }));
    let changed = false;
    const phases = p.milestones.map(m => {
      const move = plan.moves.get(keyOf(phaseRef(p.id, m.id)));
      if (!move) return m;
      changed = true;
      return { ...m, startDate: move.nextStart!, date: move.nextEnd! };
    });
    if (!changed && !direct) return p;
    return { ...p, ...(direct && { startDate: direct.nextStart!, deadline: direct.nextEnd }),
      milestones: changed ? sortPhases(phases) : p.milestones, updatedAt: now };
  });
  const tasks = data.tasks.map(t => {
    const move = plan.moves.get(keyOf(taskRef(t)));
    return move ? { ...t, scheduledDate: move.nextStart, ...(t.scheduledEndDate && { scheduledEndDate: shiftPlan(t, move.nextStart) }), dueDate: move.nextEnd, deferCount: deferCountAfter(t, move.nextEnd), updatedAt: now } : t;
  });
  return { projects, tasks };
}
