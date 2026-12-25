import { expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { parseUpdateTask } from '../domain/agentWrite';
import { indexWaits, taskWaitKey, waitKey, waitCandidates, waitTarget, waitersOf, releaseWaiters, orphanWaiters } from '../domain/waiting';
import { useSandglassStore } from '../store/useSandglassStore';

const seed = createSeedSnapshot();
const base = seed.projects[0];
const project = { ...base, status: 'active' as const, updatedAt: 1 };
const other = { ...project, id: 'other', updatedAt: 10, deliverables: [] };
const archived = { ...other, id: 'archive', status: 'done' as const };
const task = { ...seed.tasks[0], projectId: project.id, title: 'Draft', done: false };
const waiter = { ...task, id: 'waiter', projectId: other.id, waitingFor: task.title, waitingOn: { kind: 'task' as const, id: task.id, projectId: project.id } };
const projects = [archived, other, project];

it('当前项目优先，排除归档和已完成项，并按标题过滤', () => {
  const tasks = [waiter, task, { ...task, id: 'done', done: true }, { ...task, id: 'archived', projectId: archived.id }];
  const older = { ...other, id: 'older', updatedAt: 3 };
  const list = waitCandidates([...tasks, { ...task, id: 'older-task', projectId: older.id }], [...projects, older], project.id, 'dRAfT');
  expect(list.map(c => c.id)).toEqual([task.id, waiter.id, 'older-task']);
  expect(waitCandidates(tasks, projects, null, 'no match')).toEqual([]);
  expect(waitCandidates(tasks, [{ ...project, deliverables: project.deliverables.map(d => ({ ...d, status: 'delivered' })) }], null, '').every(c => c.kind === 'task')).toBe(true);
});

it('解析目标、按类型找到等待者，完成解除等待、删除保留文字', () => {
  const tasks = [waiter, task];
  expect(waitTarget(waiter.waitingOn, [], projects)).toBeNull();
  expect(waitTarget(waiter.waitingOn, tasks, projects)).toMatchObject({ title: task.title, projectId: project.id, done: false });
  expect(waitersOf('task', task.id, tasks)).toEqual([waiter]);
  expect(releaseWaiters('deliverable', task.id, tasks)).toEqual([]);
  expect(releaseWaiters('task', task.id, tasks)).toEqual([{ ...waiter, waitingOn: null, waitingFor: null, followUpDate: null }]);
  expect(orphanWaiters('task', task.id, tasks)).toEqual([{ id: waiter.id, waitingOn: null, waitingFor: task.title }]);
});

it('交付物只在确认交付时解除跨项目等待', async () => {
  const original = useSandglassStore.getState();
  const card = { ...project.deliverables[0], status: 'not_started' as const, criteria: [], materialRefs: [] };
  const on = { kind: 'deliverable' as const, id: card.id, projectId: project.id };
  try {
    useSandglassStore.setState({ projects: [{ ...project, deliverables: [card] }, other], tasks: [{ ...waiter, waitingOn: on }], persist: async () => {} });
    const store = useSandglassStore.getState;
    await store().chooseDeliverableStatus(project.id, card.id, 'review');
    expect(store().tasks[0].waitingOn).toEqual(on);
    await store().chooseDeliverableStatus(project.id, card.id, 'delivered');
    expect(store().tasks[0].waitingOn).toBeNull();
    expect(store().tasks[0].waitingFor).toBeNull();
  } finally { useSandglassStore.setState(original, true); }
});

it('完成目标后重开等待方，等待文字和跟进日也已释放', async () => {
  const initial = useSandglassStore.getState();
  try {
    const store = useSandglassStore.getState;
    useSandglassStore.setState({ projects, tasks: [task, { ...waiter, followUpDate: '2027-01-01' }].map((t) => ({ ...t, boardStatus: 'review' as const, subtasks: [] })), persist: async () => {} });
    await store().updateTask(waiter.id, { done: true });
    await store().updateTask(task.id, { projectId: null, done: true });
    await store().reopenTask(waiter.id, 'doing');
    expect(store().tasks.find(t => t.id === waiter.id)).toMatchObject({ waitingOn: null, waitingFor: null, followUpDate: null });
  } finally { useSandglassStore.setState(initial, true); }
});

it('交付后才保存的新建和编辑草稿不能重新进入等待', async () => {
  const initial = useSandglassStore.getState();
  try {
    const store = useSandglassStore.getState;
    const card = { ...project.deliverables[0], status: 'delivered' as const };
    const draft = { waitingOn: { kind: 'deliverable' as const, id: card.id, projectId: project.id }, waitingFor: card.title, followUpDate: '2027-01-01' };
    useSandglassStore.setState({ projects: [{ ...project, deliverables: [card] }], tasks: [task], persist: async () => {} });
    await store().updateTask(task.id, draft);
    await store().addTask({ ...draft, title: '新任务' });
    for (const row of store().tasks) expect(row).toMatchObject({ waitingOn: null, waitingFor: null, followUpDate: null });
  } finally { useSandglassStore.setState(initial, true); }
});

it('Agent 指定所属项目后可以区分同 ID 的交付物', () => {
  const card = { ...project.deliverables[0], status: 'not_started' as const };
  const snapshot = { ...seed, tasks: [task], projects: [project, other].map(p => ({ ...p, deliverables: [card] })) };
  const args = { task_id: task.id, waiting_on: { kind: 'deliverable', id: card.id } };
  expect(() => parseUpdateTask(snapshot, args)).toThrow('project_id');
  expect(parseUpdateTask(snapshot, { ...args, waiting_on: { ...args.waiting_on, project_id: other.id } }).patch.waitingOn)
    .toEqual({ kind: 'deliverable', id: card.id, projectId: other.id });
});

it('正反查按项目、类型和对象 ID 区分，跳过重复、文字、归档和已完成的等待方', () => {
  const delivery = { ...project.deliverables[0], id: task.id, title: task.title, status: 'rework' as const };
  const source = { ...project, deliverables: [delivery] };
  const otherTask = { ...task, projectId: other.id };
  const forDelivery = { ...waiter, id: 'forDelivery', waitingOn: { ...waiter.waitingOn, kind: 'deliverable' as const } };
  const free = { ...waiter, id: 'free', projectId: null };
  const nodes = indexWaits([source, archived, other], [
    task, otherTask, forDelivery, waiter, waiter, free, { ...waiter, id: 'text', waitingOn: null },
    { ...waiter, id: 'closed', done: true }, { ...waiter, id: 'old', projectId: archived.id },
  ]);
  expect(nodes.get(taskWaitKey(otherTask))?.waiters).toEqual([]);
  expect(nodes.get(taskWaitKey(task))?.waiters.map(n => n.item)).toEqual([waiter, free]);
  const target = nodes.get(waitKey('deliverable', source.id, task.id));
  expect(target?.waiters.map(n => n.item)).toEqual([forDelivery]);
  expect(nodes.get(taskWaitKey(forDelivery))?.target).toBe(target);
  expect(nodes.get(taskWaitKey(free))?.project).toBeUndefined();
});
