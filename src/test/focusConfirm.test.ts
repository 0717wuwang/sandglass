import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import type { CompletedFocus, SandglassSnapshot } from '../domain/types';
import { desktopBridge } from '../platform/desktop';
import * as timer from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';

const seed = createSeedSnapshot();
const done: CompletedFocus = {
  id: 'fs-1000', startedAt: 1000, endedAt: 61_000, elapsedSeconds: 60,
  taskId: null, mode: 'stopwatch', distractions: 0, distractionReasons: [], auto: false,
};
const store = useSandglassStore.getState;
const initial = store();
const confirm = vi.fn<(ids: string[]) => Promise<void>>();
const unconfirmed = vi.fn<() => Promise<CompletedFocus[]>>();
const finish = vi.fn<() => Promise<CompletedFocus | null>>();
let stored: SandglassSnapshot;

beforeEach(() => {
  vi.useFakeTimers();
  stored = { ...seed, focusSessions: [] };
  vi.spyOn(sandglassRepository, 'load').mockImplementation(async () => stored);
  vi.spyOn(sandglassRepository, 'save').mockImplementation(async (snapshot) => {
    stored = structuredClone(snapshot);
  });
  const backend = timer.timerService();
  vi.spyOn(timer, 'timerService').mockReturnValue({ ...backend, confirm, unconfirmed, finish });
  confirm.mockReset().mockResolvedValue(undefined);
  unconfirmed.mockReset().mockResolvedValue([done]);
  finish.mockReset().mockResolvedValue(done);
  useSandglassStore.setState({ ...stored, phase: 'ready' });
});

afterEach(async () => {
  await store().flushPersist();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  useSandglassStore.setState(initial, true);
});

it('保存失败保留待确认记录，重试成功后只保存一轮', async () => {
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('database is locked'));
  await store().finishFocusSession();
  await expect(store().flushPersist(true)).rejects.toThrow('database is locked');
  expect(confirm).not.toHaveBeenCalled();
  expect(stored.focusSessions).toHaveLength(0);

  await store().flushPersist(true);
  expect(confirm).toHaveBeenCalledWith([done.id]);
  expect(stored.focusSessions.map((s) => s.id)).toEqual([done.id]);
});

it('同一轮提交两次只写一条专注记录', async () => {
  await store().finishFocusSession();
  await store().finishFocusSession();
  await store().flushPersist(true);
  expect(stored.focusSessions).toHaveLength(1);
  expect(stored.focusSessions[0].id).toBe(done.id);
});

it('启动时补记快照缺少的轮次，保存后确认并汇总提示', async () => {
  const second = { ...done, id: 'fs-62000', startedAt: 62_000, endedAt: 122_000 };
  unconfirmed.mockResolvedValue([done, second]);
  useSandglassStore.setState({ phase: 'loading' });
  await store().hydrate();
  expect(store().focusSessions).toHaveLength(2);
  expect(store().toast).toBe('补上了 2 轮上次没存进去的专注');
  expect(confirm).not.toHaveBeenCalled();

  await store().flushPersist(true);
  expect(stored.focusSessions.map((s) => s.id).sort()).toEqual([done.id, second.id]);
  expect(confirm).toHaveBeenCalledWith([done.id, second.id]);
});

it('启动时立即确认快照已有的轮次', async () => {
  stored.focusSessions = [{ ...seed.focusSessions[0], id: done.id }];
  useSandglassStore.setState({ phase: 'loading' });
  await store().hydrate();
  expect(confirm).toHaveBeenCalledWith([done.id]);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
  expect(store().focusSessions).toHaveLength(1);
  expect(store().toast).toBeNull();
});

it('主窗口首次加载时把自定时长同步给空闲番茄钟', async () => {
  unconfirmed.mockResolvedValue([]);
  stored.settings = { ...seed.settings, pomodoroMinutes: 45 };
  const svc = timer.timerService();
  const idle = { ...timer.IDLE_TIMER, taskId: 't1' };
  vi.spyOn(svc, 'get').mockResolvedValue(idle);
  const configure = vi.spyOn(svc, 'configure').mockResolvedValue({ ...idle, targetSeconds: 2700, revision: 1 });
  useSandglassStore.setState({ phase: 'loading' });
  const off = await store().initTimer();
  try {
    await store().hydrate();
    await store().hydrate();
    expect(configure).toHaveBeenCalledTimes(1);
    expect(configure).toHaveBeenCalledWith(undefined, 'pomodoro', 2700);
    expect(store().timer).toMatchObject({ targetSeconds: 2700, taskId: 't1', targetSelected: false });
  } finally {
    off();
  }
});

it.each([
  { ...timer.IDLE_TIMER, running: true, startedAt: 1000, resumedAt: 1000 },
  { ...timer.IDLE_TIMER, startedAt: 1000 },
  { ...timer.IDLE_TIMER, mode: 'stopwatch' as const },
  { ...timer.IDLE_TIMER, targetSeconds: 2700 },
])('启动同步跳过进行中的轮次、秒表和已匹配的时长 %#', async (snapshot) => {
  stored.settings = { ...seed.settings, pomodoroMinutes: 45 };
  const svc = timer.timerService();
  vi.spyOn(svc, 'get').mockResolvedValue(snapshot);
  const configure = vi.spyOn(svc, 'configure');
  useSandglassStore.setState({ phase: 'loading' });
  await store().hydrate();
  expect(configure).not.toHaveBeenCalled();
});

it('快照加载期间结束的专注随启动恢复，保留原有项目', async () => {
  vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
  useSandglassStore.setState({ phase: 'loading', projects: [] });
  let loaded!: (snapshot: SandglassSnapshot) => void;
  vi.mocked(sandglassRepository.load).mockReturnValueOnce(new Promise((resolve) => { loaded = resolve; }));
  const hydration = store().hydrate();
  await store().finishFocusSession();
  loaded(stored);
  await hydration;
  await store().flushPersist(true);

  expect(stored.projects).toHaveLength(seed.projects.length);
  expect(stored.focusSessions.map((s) => s.id)).toEqual([done.id]);
  expect(confirm).toHaveBeenCalledWith([done.id]);
});

it('待确认文件写不进去时，结束失败要提示，不能没反应', async () => {
  finish.mockRejectedValueOnce('读写待确认的专注记录失败：disk full');
  await store().finishFocusSession();
  expect(store().toast).toContain('结束这一轮失败：读写待确认的专注记录失败：disk full');
  expect(store().focusSessions).toHaveLength(0);
});

it('不足一分钟直接确认，不写入快照', async () => {
  finish.mockResolvedValue({ ...done, elapsedSeconds: 59, endedAt: 60_000 });
  await store().finishFocusSession();
  expect(confirm).toHaveBeenCalledWith([done.id]);
  expect(store().focusSessions).toHaveLength(0);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('菜单栏跳过启动恢复，只在操作入队成功后确认', async () => {
  window.history.replaceState(null, '', '/?window=popover');
  const configure = vi.spyOn(timer.timerService(), 'configure');
  const append = vi.spyOn(sandglassRepository, 'appendOp').mockRejectedValueOnce(new Error('database is locked'));
  useSandglassStore.setState({ phase: 'loading' });
  await store().hydrate();
  expect(unconfirmed).not.toHaveBeenCalled();
  expect(configure).not.toHaveBeenCalled();
  await store().finishFocusSession();
  expect(confirm).not.toHaveBeenCalled();

  append.mockResolvedValue(undefined);
  await store().finishFocusSession();
  expect(confirm).toHaveBeenCalledWith([done.id]);
  expect(append).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'focus.record', sessionId: done.id }));
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('未确认记录恢复区分开始时的项目、明确无项目和旧记录，重复加载只累计一次', async () => {
  const [paper, dev] = seed.projects;
  const task = { ...seed.tasks[0], projectId: dev.id, actualMinutes: 0 };
  stored.tasks = [task];
  const old = { ...done, id: 'legacy', taskId: task.id };
  unconfirmed.mockResolvedValue([
    { ...old, id: 'paper', taskAtStart: { projectId: paper.id, title: task.title } },
    { ...old, id: 'unassigned', taskAtStart: { projectId: null, title: task.title } },
    { ...old, id: 'removed', taskId: 'removed-task', taskAtStart: { projectId: paper.id, title: '移除前的任务' } },
    old, { ...done, id: 'free' },
  ]);
  await store().hydrate();
  await store().flushPersist(true);
  await store().hydrate();
  expect(Object.fromEntries(stored.focusSessions.map(r => [r.id, [r.taskId, r.projectId]]))).toEqual({
    paper: [task.id, paper.id], unassigned: [task.id, null], removed: ['removed-task', paper.id],
    legacy: [task.id, dev.id], free: [null, null],
  });
  expect(stored.focusSessions.find(r => r.id === 'removed')?.taskTitle).toBe('移除前的任务');
  expect(store().tasks[0].actualMinutes).toBe(3);
});

it('提示消失后仍保留未保存状态，重试写入最新内容后清除', async () => {
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('database is locked'));
  const task = store().tasks[0];
  await store().updateTask(task.id, { title: '尚未落盘的修改' });
  await store().flushPersist();
  await vi.advanceTimersByTimeAsync(6000);
  expect(store().saveError).toContain('database is locked');
  await store().updateTask(task.id, { title: '重试前的修改' });
  await store().flushPersist(true);
  expect(store().saveError).toBeNull();
  expect(stored.tasks[0].title).toBe('重试前的修改');
});
