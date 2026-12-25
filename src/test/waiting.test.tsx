import { computeWeeklyTelemetry } from '../domain/telemetry';
import { computeWeeklyReport } from '../utils/weeklyReport';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskDialog } from '../components/TaskDialog';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { getTask, runAgentRead } from '../domain/agentApi';
import { parseUpdateTask } from '../domain/agentWrite';
import { computeAttention, todayPickCount } from '../domain/attention';
import { isTodayTodo, pickFocusTask } from '../domain/projectStatus';
import { computeProjectHealth, computeTodayStats } from '../domain/telemetry';
import { applyTaskPatch } from '../domain/taskPatch';
import type { Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { TodayTodo } from '../views/today/TodayTodo';
import { useHomeModel } from '../views/today/useHomeModel';

const initial = useSandglassStore.getState();
const now = new Date(2026, 11, 8, 12);
const today = '2026-12-08';
const seed = createSeedSnapshot(now);
const project = { ...seed.projects[0], status: 'active' as const, milestones: [], deliverables: [], updatedAt: +now };
const waiting = { ...seed.tasks[0], title: '等导师', done: false, boardStatus: 'review' as const, subtasks: [], projectId: project.id, scheduledDate: null, dueDate: '2026-12-07', isFocus: true, waitingFor: '导师审稿', followUpDate: '2026-12-10' };
const ready = { ...waiting, id: 'available', title: '写作', isFocus: false, waitingFor: null, followUpDate: null, dueDate: today };
afterEach(() => { cleanup(); vi.useRealTimers(); useSandglassStore.setState(initial, true); });

it('等待仍占今日分母，默认专注跳过星标等待任务，只有过跟进日才提醒', () => {
  const tasks = [waiting, ready];
  expect(computeTodayStats(tasks, [project], [], 5, now).totalCount).toBe(2);
  expect(todayPickCount(tasks, [project], today)).toEqual({ done: 0, total: 1 });
  expect(pickFocusTask(tasks, [project], waiting.id)?.id).toBe(ready.id);
  const noDue = { ...waiting, isFocus: false, dueDate: null };
  expect(isTodayTodo(noDue, '2026-12-10')).toBe(false);
  expect(isTodayTodo(noDue, '2026-12-11')).toBe(true);
});

it('读写等待原因与日期，取消等待和新一期重复任务清掉跟进日，旧数据正常读取', () => {
  const snap = { ...seed, tasks: [ready], projects: [project] };
  const patch = parseUpdateTask(snap, { task_id: ready.id, waiting_for: '导师审稿', follow_up_date: '2026-12-10' }).patch;
  const tasks = applyTaskPatch(snap.tasks, ready.id, patch).tasks;
  const persisted = normalizeSnapshot({ ...snap, tasks });
  expect(getTask(persisted, ready.id, now)).toMatchObject({ waitingFor: '导师审稿', followUpDate: '2026-12-10' });
  const clearing = parseUpdateTask(persisted, { task_id: ready.id, waiting_for: '' }).patch;
  expect(applyTaskPatch(tasks, ready.id, clearing).tasks[0]).toMatchObject({ waitingFor: null, followUpDate: null });
  const old: Task = { ...ready };
  delete old.waitingFor;
  delete old.followUpDate;
  expect(normalizeSnapshot({ ...snap, tasks: [old] }).tasks[0]).toMatchObject({ waitingFor: null, followUpDate: null });
  expect(normalizeSnapshot({ ...snap, tasks: [{ ...waiting, followUpDate: '2026-02-30' }] }).tasks[0].followUpDate).toBeNull();
  const next = applyTaskPatch([{ ...tasks[0], recurrence: 'weekly' }], ready.id, { done: true }, +now).tasks.find((t) => !t.done);
  expect(next).toMatchObject({ waitingFor: null, followUpDate: null });
});

it('从任务弹窗保存等待原因和跟进日，再打开后可以一并清除', async () => {
  useSandglassStore.setState({ ...seed, tasks: [ready], projects: [project], persist: async () => {} });
  const openTask = () => useSandglassStore.getState().openTaskDialog({ taskId: ready.id });
  openTask();
  render(<TaskDialog />);
  const openFields = () => {
    const button = screen.getByRole('button', { name: /更多属性/ });
    if (button.getAttribute('aria-expanded') === 'false') fireEvent.click(button);
  };
  openFields();
  fireEvent.change(screen.getByLabelText('在等什么'), { target: { value: '审稿回复' } });
  const date = screen.getByLabelText('哪天再问');
  date.focus();
  fireEvent.change(date, { target: { value: '2026-12-10' } });
  await act(async () => { fireEvent.keyDown(date, { key: 'Enter', metaKey: true }); });
  expect(useSandglassStore.getState().tasks[0]).toMatchObject({ waitingFor: '审稿回复', followUpDate: '2026-12-10' });
  act(openTask);
  openFields();
  expect(screen.getByLabelText('哪天再问')).toHaveValue('2026-12-10');
  fireEvent.click(screen.getByRole('button', { name: '不等了' }));
  expect(screen.queryByLabelText('哪天再问')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
  expect(useSandglassStore.getState().tasks[0]).toMatchObject({ waitingFor: null, followUpDate: null });
});

it('首页把等待任务放在折叠组，两种日期状态可区分；阻塞项目到跟进日之后才提示', () => {
  vi.setSystemTime(now);
  const overdueFollow = { ...waiting, id: 'over-follow', title: '等客户', followUpDate: '2026-12-07' };
  useSandglassStore.setState({ ...seed, tasks: [waiting, ready, overdueFollow], projects: [project] });
  function HomeList() { return <TodayTodo m={useHomeModel()} />; }
  render(<HomeList />);
  const group = screen.getByText('在等 2').closest('details')!;
  expect(group.open).toBe(false);
  fireEvent.click(screen.getByText('在等 2'));
  expect(group.open).toBe(true);
  expect(group).toHaveTextContent('12-10 再问');
  expect(group).toHaveTextContent('12-07 待跟进');
  const p = { ...project, status: 'blocked' as const, blockedReason: '等待测试账号', blockedFollowUpDate: today };
  const health = computeProjectHealth([p], [], []);
  expect(computeAttention(health, [], today, 3)).toHaveLength(0);
  expect(computeAttention(health, [], '2026-12-09', 3)[0].reasons[0].head).toContain('跟进');
});

it('误勾完成后重载并移回进行中，找回等待原因和日期；完成期间不提醒', async () => {
  const task = { ...waiting, followUpDate: '2026-12-07' };
  useSandglassStore.setState({ ...seed, tasks: [task], projects: [project], persist: async () => {} });
  await useSandglassStore.getState().toggleTaskDone(task.id);
  const reload = normalizeSnapshot({ ...seed, tasks: useSandglassStore.getState().tasks });
  expect(isTodayTodo(reload.tasks[0], today)).toBe(false);
  useSandglassStore.setState(reload);
  await useSandglassStore.getState().reopenTask(task.id, 'doing');
  expect(useSandglassStore.getState().tasks[0]).toMatchObject({ done: false, waitingFor: '导师审稿', followUpDate: '2026-12-07' });
});

it('首页、get_today 与 get_task 都保留在等任务的真实星标', () => {
  const snap = { ...seed, projects: [project], tasks: [waiting, ready] };
  const expected = { id: waiting.id, todayPick: true, waitingFor: '导师审稿' };
  expect(todayPickCount(snap.tasks, snap.projects, today).total).toBe(1);
  expect(runAgentRead(snap, 'get_today', {}, now)).toMatchObject({ todo: expect.arrayContaining([expect.objectContaining(expected)]) });
  expect(runAgentRead(snap, 'get_task', { task_id: waiting.id }, now)).toMatchObject(expected);
});

it('跨项目选择等待对象，保存后完成目标即解除等待', async () => {
  const targetProject = { ...project, id: 'other', title: '合作项目' };
  const target = { ...ready, id: 'target', title: '校对稿件', projectId: targetProject.id };
  useSandglassStore.setState({ projects: [project, targetProject], tasks: [ready, target], persist: async () => {} });
  const store = useSandglassStore.getState;
  store().openTaskDialog({ taskId: ready.id });
  render(<TaskDialog />);
  fireEvent.click(screen.getByRole('button', { name: /更多属性/ }));
  const field = screen.getByLabelText('在等什么');
  fireEvent.change(field, { target: { value: '稿件' } });
  expect(screen.getByRole('option', { name: /校对稿件 合作项目/ })).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(field, { key: 'Enter' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
  expect(store().tasks[0].waitingOn).toEqual({ kind: 'task', id: target.id, projectId: targetProject.id });
  await act(async () => { await store().toggleTaskDone(target.id); });
  expect(store().tasks[0].waitingFor).toBeNull();
  expect(store().toast).toContain('可以开始了');
});

it('只写文字时清除编辑期间后台新加的关联，重载和目标完成均保留备注', async () => {
  const store = useSandglassStore.getState;
  useSandglassStore.setState({ ...seed, projects: [project], tasks: [ready, waiting], persist: async () => {} });
  store().openTaskDialog({ taskId: ready.id });
  render(<TaskDialog />);
  fireEvent.click(screen.getByRole('button', { name: /更多属性/ }));
  fireEvent.change(screen.getByLabelText('在等什么'), { target: { value: '等客户反馈' } });
  fireEvent.click(screen.getByText('只写文字'));
  const { patch } = parseUpdateTask(store(), { task_id: ready.id, waiting_on: { kind: 'task', id: waiting.id } });
  await act(async () => { await store().updateTask(ready.id, patch); });
  await act(async () => { fireEvent.click(screen.getByText('保存修改')); });
  const reload = normalizeSnapshot({ ...seed, projects: [project], tasks: store().tasks });
  expect(applyTaskPatch(reload.tasks, waiting.id, { done: true }).tasks[0])
    .toMatchObject({ waitingFor: '等客户反馈', waitingOn: null });
});

it('等待候选、Agent 和保存时都拒绝间接循环', async () => {
  const link = (id: string) => ({ kind: 'task' as const, id, projectId: project.id });
  const b = { ...waiting, waitingOn: link(ready.id) };
  const c = { ...waiting, id: 'third', title: '第三项', waitingOn: link(b.id) };
  const store = useSandglassStore.getState;
  useSandglassStore.setState({ ...seed, projects: [project], tasks: [ready, b, c], persist: async () => {} });
  store().openTaskDialog({ taskId: ready.id });
  render(<TaskDialog />);
  fireEvent.click(screen.getByRole('button', { name: /更多属性/ }));
  fireEvent.focus(screen.getByLabelText('在等什么'));
  expect(screen.queryByRole('option', { name: '第三项' })).toBeNull();
  expect(() => parseUpdateTask(store(), { task_id: ready.id, waiting_on: link(c.id) })).toThrow();
  await expect(store().updateTask(ready.id, { waitingOn: link(c.id) })).rejects.toThrow(/循环/);
});

it('没有手选或主推时从今天可执行的任务开始，保留用户的明确选择', () => {
  vi.setSystemTime(now);
  const later = { ...ready, id: 'later', scheduledDate: '2026-12-15', dueDate: null };
  expect(pickFocusTask([later, ready], [project])).toBe(ready);
  expect(pickFocusTask([later, ready], [project], later.id)).toBe(later);
  expect(pickFocusTask([{ ...later, isFocus: true }, ready], [project])?.id).toBe(later.id);
});

it('等待中的任务保留截止日，复盘、周报和助手均不计作可处理的逾期', () => {
  const snap = { ...seed, projects: [project], tasks: [waiting] };
  expect(computeWeeklyTelemetry(snap.tasks, [], snap.projects, now).currentOverdueCount).toBe(0);
  expect(computeWeeklyReport(snap, '2026-12-07', today).overdueTasks).toEqual([]);
  expect(getTask(snap, waiting.id, now)).toMatchObject({ dueDate: waiting.dueDate });
  expect(getTask(snap, waiting.id, now).overdueDays).toBeUndefined();
});
