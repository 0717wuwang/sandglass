import { expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/repository';
import { applySchedule, cycleKeys, editLinks, keyOf, planSchedule, scheduleGraph, unlinkSchedule } from '../domain/schedule';
import type { Choices, ScheduleData, ScheduleRequest } from '../domain/schedule';
import type { Project, Task } from '../domain/types';
import { reverseSchedule } from '../store/schedule';

const seed = createSeedSnapshot();
const link = (projectId: string) => ({ projectId });
const a = link('a'), b = link('b'), c = link('c'), d = link('d');
const project = (id: string, ...to: string[]): Project => ({
  ...seed.projects[0], id, title: id, status: 'planned', startDate: '2026-12-31', deadline: '2027-01-05',
  milestones: [], scheduleLinks: to.map(link),
});
const source = { ...project('a', 'b'), startDate: '2026-12-23', deadline: '2026-12-30' };
const base = { projects: [source, project('b'), project('c')], tasks: [] };
const task: Task = { ...seed.tasks[0], id: 't', projectId: 'b', milestoneId: null, done: false,
  scheduledDate: '2027-01-02', scheduledStart: '09:30', dueDate: '2027-01-03', deferCount: 1 };
const picks: Choices = { scope: 'linked', date: '2027-01-02', skip: new Set(), fields: new Set(), toggleDeadline: new Set() };
function preview(data: ScheduleData, options: Partial<Choices> = {}, request: ScheduleRequest = { target: a }) {
  return planSchedule(scheduleGraph(data, request), { ...picks, ...options }, '2026-12-25')!;
}

it('跨年顺延 3 天，日期相连不代表跟随，普通改期只影响自己', () => {
  const out = applySchedule(base, preview(base));
  expect(out.projects[0]).toMatchObject({ startDate: source.startDate, deadline: picks.date });
  expect(out.projects[1]).toMatchObject({ startDate: '2027-01-03', deadline: '2027-01-08' });
  expect(out.projects[2]).toBe(base.projects[2]);
  expect(preview(base, { scope: 'only' }).moves.size).toBe(1);
  expect(preview(base, { date: '2026-12-29' })).toBeNull();
});

it('汇合路径只移动一次，跳过某条支路时保留其他路径，不能反向连成环', () => {
  const data = { ...base, projects: [{ ...source, scheduleLinks: [b, c] }, project('b', 'd'), project('c', 'd'), project('d')] };
  const throughC = preview(data, { skip: new Set([keyOf(b)]) });
  expect(throughC.moves.size).toBe(3);
  expect(throughC.moves.get(keyOf(d))).toMatchObject({ via: 'c', nextEnd: '2027-01-08' });
  expect(preview(data, { skip: new Set([keyOf(b), keyOf(c)]) }).moves.size).toBe(1);
  expect(cycleKeys(scheduleGraph(data, { target: d }))).toEqual(new Set([a, b, c, d].map(keyOf)));
  expect(preview({ ...data, projects: [...data.projects.slice(0,3), project('d', 'a')] }).moves.size).toBe(4);
});

it('归档和未设日期的项目不会继续传播，进行中的项目只挪截止日', () => {
  for (const patch of [{ status: 'done' as const }, { deadline: null }]) {
    const plan = preview({ ...base, projects: [source, { ...project('b', 'c'), ...patch }, project('c')] });
    expect(plan.moves.size).toBe(1);
    expect(plan.skipped.has(keyOf(b))).toBe(true);
  }
  const live = { ...base, projects: [source, { ...project('b'), startDate: '2026-12-24' }] };
  expect(preview(live).moves.get(keyOf(b))?.nextStart).toBe('2026-12-24');
});

const stage = { ...seed.projects[0].milestones[0], id: 'm', startDate: '2026-12-23', date: '2026-12-30', done: false };
const first = { ...a, milestoneId: 'm' }, other = { ...b, milestoneId: 'm' };
const later = { ...stage, id: 'n', startDate: '2027-01-05', date: '2027-01-10' };
const stages = { projects: [
  { ...source, deadline: later.date, milestones: [{ ...stage, scheduleLinks: [other] }, later, { ...later, id: 'done', done: true }] },
  { ...project('b'), milestones: [{ ...later, id: 'm' }] },
], tasks: [] };

it('后续阶段保留间隔且跳过已完成，关联阶段只挪显式指定的同名跨项目阶段', () => {
  const linked = preview(stages, {}, { target: first });
  expect(linked.moves.has(keyOf(other))).toBe(true);
  expect(linked.moves.has(keyOf({ ...a, milestoneId: 'n' }))).toBe(false);
  const plan = preview(stages, { scope: 'later' }, { target: first });
  const changed = applySchedule(stages, plan);
  expect(changed.projects[0].milestones.find(m => m.id === 'n')?.startDate).toBe('2027-01-08');
  expect(changed.projects[0].milestones.find(m => m.done)?.date).toBe(later.date);
  expect(changed.projects[0].deadline).toBe('2027-01-13');
  expect(changed.projects[1]).toBe(stages.projects[1]);
  expect(preview(stages, { scope: 'later', toggleDeadline: new Set(['a']) }, { target: first }).moves.has(keyOf(a))).toBe(false);
});

it('甘特拖动后从原始日期计算差值，应用后整批撤销也恢复拖动前的位置', () => {
  const before = stages.projects[0];
  const after = { ...before, milestones: [later, { ...stage, startDate: '2027-01-06', date: '2027-01-13' }] };
  const data = { ...stages, projects: [after, stages.projects[1]] };
  const drag = { before, after };
  const plan = preview(data, { date: '2027-01-13', scope: 'later' }, { target: first, drag });
  expect(plan.delta).toBe(14);
  const result = applySchedule(data, plan);
  expect(result.projects[0].milestones.map(m => m.date)).toEqual(['2027-01-13', '2027-01-24']);
  expect(reverseSchedule(data, result, drag)(result)).toEqual(stages);
});

it('重载保留关联，删除某个阶段或项目只清掉匹配的引用', () => {
  const raw = editLinks(stages, a, [b]);
  const loaded = normalizeSnapshot(JSON.parse(JSON.stringify(raw)));
  expect(loaded.projects[0].scheduleLinks).toEqual([b]);
  expect(loaded.projects[0].milestones[0].scheduleLinks).toEqual([other]);
  expect(unlinkSchedule(loaded.projects, first)[0].milestones[0].scheduleLinks).toEqual([other]);
  expect(unlinkSchedule(loaded.projects, other)[0].milestones[0].scheduleLinks).toBeUndefined();
  expect(unlinkSchedule(loaded.projects, b)[0].scheduleLinks).toBeUndefined();
});

it('任务日期按字段选择，保留时段、空白及原始历史，提示排期超过截止日', () => {
  const data = { ...base, tasks: [task] };
  const k = keyOf({ ...b, taskId: task.id });
  expect(applySchedule(data, preview(data)).tasks[0]).toBe(task);
  expect(preview(data, { fields: new Set([k+'plan']) }).conflict).toContain('截止');
  const result = applySchedule(data, preview(data, { fields: new Set([k+'plan', k+'due']) }));
  expect(result.tasks[0]).toEqual({ ...task, scheduledDate: '2027-01-05', dueDate: '2027-01-06', deferCount: 2, updatedAt: expect.any(Number) });
  expect(task.scheduledDate).toBe('2027-01-02');
});

it('跨日任务随项目移动和撤销都保留天数，单改截止不动排期', () => {
  const t = { ...task, scheduledStart: null, scheduledEnd: null, scheduledEndDate: '2027-01-03' };
  const data = { ...base, tasks: [t] };
  const k = keyOf({ ...b, taskId: t.id });
  const moved = applySchedule(data, preview(data, { fields: new Set([k+'plan', k+'due']) }));
  expect(moved.tasks[0]).toMatchObject({ scheduledDate: '2027-01-05', scheduledEndDate: '2027-01-06' });
  expect(reverseSchedule(data, moved)(moved).tasks).toEqual([t]);
  expect(applySchedule(data, preview(data, { fields: new Set([k+'due']) })).tasks[0])
    .toMatchObject({ scheduledDate: t.scheduledDate, scheduledEndDate: t.scheduledEndDate, dueDate: '2027-01-06' });
});

it('任务等待须明确选择才跟随，不替下游补空日期', () => {
  const data = { ...base, tasks: [{ ...task, id: 's', projectId: 'a', scheduledDate: null, dueDate: source.deadline },
    { ...task, waitingOn: { kind: 'task' as const, projectId: 'a', id: 's' }, dueDate: null }] };
  const req = { target: { ...a, taskId: 's' } };
  expect(preview(data, { scope: 'only' }, req).moves.size).toBe(1);
  expect(applySchedule(data, preview(data, {}, req)).tasks[1]).toMatchObject({ scheduledDate: '2027-01-05', dueDate: null });
});
