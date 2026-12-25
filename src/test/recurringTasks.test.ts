/**
 * R2 重复任务：每一期只生成一次下一期；下一期的排期日往后推、不沿用今日焦点。
 * 今天固定为 2026-12-02（周三）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { computeTodayStats } from '../domain/telemetry';
import type { Task } from '../domain/types';
import { applyTaskPatch, useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 11, 2, 10);
const at = now.getTime();
const initialStore = useSandglassStore.getState();

const weekly = (over: Partial<Task> = {}): Task => ({
  id: 't1',
  title: '周报',
  notes: '',
  projectId: null,
  milestoneId: null,
  deliverableId: null,
  boardStatus: 'todo',
  done: false,
  isFocus: false,
  priority: 'medium',
  dueDate: '2026-12-04',
  scheduledDate: null,
  scheduledStart: null,
  scheduledEnd: null,
  estimatedMinutes: 30,
  actualMinutes: 0,
  deferCount: 0,
  subtasks: [],
  recurrence: 'weekly',
  isQuickWin: false,
  completedAt: null,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

const complete = (tasks: Task[], id = 't1') => applyTaskPatch(tasks, id, { done: true }, at).tasks;
const reopen = (tasks: Task[], id = 't1') => applyTaskPatch(tasks, id, { done: false }, at).tasks;
const nextOf = (tasks: Task[], id = 't1') => tasks.filter((t) => t.id !== id);

beforeEach(() => vi.setSystemTime(now));

afterEach(() => {
  vi.useRealTimers();
  useSandglassStore.setState(initialStore, true);
});

describe('R2 重复任务只生成一次下一期', () => {
  it('完成 → 重开 → 再完成，只有一个下一期', () => {
    const tasks = complete(reopen(complete([weekly()])));

    expect(nextOf(tasks)).toHaveLength(1);
    expect(nextOf(tasks)[0].dueDate).toBe('2026-12-11');
    expect(tasks.find((t) => t.id === 't1')!.done).toBe(true);
  });

  it('从主窗口的勾选入口连点三次，也只有一个下一期', async () => {
    const seed = createSeedSnapshot(now);
    useSandglassStore.setState({ ...seed, tasks: [weekly({ boardStatus: 'review' })], phase: 'ready', persist: async () => {} });
    const { toggleTaskDone } = useSandglassStore.getState();

    await toggleTaskDone('t1');
    await toggleTaskDone('t1');
    await useSandglassStore.getState().updateTask('t1', { boardStatus: 'review' });
    await toggleTaskDone('t1');

    const tasks = useSandglassStore.getState().tasks;
    expect(tasks.find((t) => t.id === 't1')!.done).toBe(true);
    expect(nextOf(tasks)).toHaveLength(1);
  });

  it('完成后保存、重新读取，再重开、完成，仍只有一个下一期', () => {
    const saved = JSON.parse(JSON.stringify({ tasks: complete([weekly()]) }));
    const loaded = normalizeSnapshot(saved).tasks;

    expect(nextOf(complete(reopen(loaded)))).toHaveLength(1);
  });
});

describe('R2 下一期的排期', () => {
  it.each([
    ['daily', '2025-01-01', '2026-12-03'],
    ['weekly', '2016-01-01', '2026-12-04'],
    ['monthly', '1990-01-31', '2026-12-28'],
  ] as const)('跨过 400 期的 %s 任务只排到今天之后', (recurrence, scheduledDate, expected) => {
    const [next] = nextOf(complete([weekly({ recurrence, scheduledDate, dueDate: null })]));
    expect(next).toMatchObject({ scheduledDate: expected, dueDate: null });
  });

  it.each([
    ['2027-01-15', '2027-01-22'],
    [null, '2026-12-09'],
  ])('同一次保存改截止日为 %s 并完成，用修改后的日期生成下一期', (dueDate, expected) => {
    const { tasks } = applyTaskPatch([weekly({ dueDate: '2027-01-10' })], 't1', { dueDate, boardStatus: 'done' }, at);
    expect(nextOf(tasks)[0].dueDate).toBe(expected);
  });

  it('排期日跟着往后推一周，时段不变；没有排期的仍没有排期', () => {
    const next = nextOf(complete([weekly({ scheduledDate: '2026-12-02', scheduledStart: '14:00', scheduledEnd: '15:30' })]))[0];
    expect(next).toMatchObject({ dueDate: '2026-12-11', scheduledDate: '2026-12-09', scheduledStart: '14:00', scheduledEnd: '15:30' });

    expect(nextOf(complete([weekly()]))[0].scheduledDate).toBeNull();
  });

  it('逾期没做的任务，下一期排期日在今天之后、不晚于下一期截止日', () => {
    // 截止 12-01（周二）已逾期，排期在上周三 11-25；按周推到今天之后是 12-09，晚于下一期截止日 12-08
    const next = nextOf(complete([weekly({ dueDate: '2026-12-01', scheduledDate: '2026-11-25' })]))[0];

    expect(next.dueDate).toBe('2026-12-08');
    expect(next.scheduledDate).toBe('2026-12-08');
  });

  it('设为今日焦点的任务完成后，下一期不是今日焦点，今日完成 1/1', () => {
    const tasks = complete([weekly({ dueDate: '2026-12-02', isFocus: true })]);

    const stats = computeTodayStats(tasks, [], [], 4, now);
    expect([stats.doneCount, stats.totalCount]).toEqual([1, 1]);
    expect(nextOf(tasks)[0].isFocus).toBe(false);
  });
});

it.each(['daily', 'weekly', 'monthly'] as const)('新建已完成的 %s 任务等同于先建再完成，重载重开也不重复', async recurrence => {
  const seed = createSeedSnapshot(now);
  useSandglassStore.setState({ ...seed, tasks: [], phase: 'ready', persist: async () => {} });
  const input = weekly({ recurrence, projectId: seed.projects[0].id });
  const created = await useSandglassStore.getState().addTask({ title: input.title, projectId: input.projectId, dueDate: input.dueDate, recurrence, boardStatus: 'review' });
  await useSandglassStore.getState().toggleTaskDone(created.id);
  const tasks = useSandglassStore.getState().tasks;
  expect(tasks).toHaveLength(2);
  expect(tasks.find((t) => t.id === created.id)!.spawnedNext).toBe(true);
  expect(nextOf(tasks, created.id)[0].dueDate).toEqual(nextOf(complete([input]))[0].dueDate);
  const loaded = normalizeSnapshot({ ...seed, tasks }).tasks;
  expect(complete(reopen(loaded, created.id), created.id)).toHaveLength(2);
});

it.each([true, false])('提前完成只有排期的周任务，下一期仍在原星期且没有截止日（创建即完成 %s）', async immediate => {
  const seed = createSeedSnapshot(now);
  useSandglassStore.setState({ ...seed, tasks: [], phase: 'ready', persist: async () => {} });
  const get = useSandglassStore.getState;
  const task = await get().addTask({ title: '周五回顾', scheduledDate: '2026-12-04', scheduledStart: '14:30',
    recurrence: 'weekly', boardStatus: immediate ? 'review' : 'todo' });
  if (!immediate) {
    await get().updateTask(task.id, { boardStatus: 'doing' });
    await get().updateTask(task.id, { boardStatus: 'review' });
  }
  await get().toggleTaskDone(task.id);
  expect(nextOf(get().tasks, task.id)[0]).toMatchObject({ scheduledDate: '2026-12-11', scheduledStart: '14:30', dueDate: null });
});
