/**
 * F9 主窗口唯一写入：两个独立的 store 实例模拟主窗口和菜单栏，
 * 共享一个内存数据库（快照一行 + 操作队列）和窗口之间的同步事件。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import type { SandglassSnapshot, Task } from '../domain/types';
import type { WindowOp } from '../domain/windowOps';

type Label = 'main' | 'popover';
type StoreModule = typeof import('../store/useSandglassStore');
interface Win {
  label: Label;
  mod: StoreModule;
  store: StoreModule['useSandglassStore'];
}

const now = new Date(2026, 11, 1, 10);
const db = {
  snapshot: null as string | null,
  outbox: [] as { id: string; op: string }[],
  failSaves: false,
};
const windows = new Set<Win>();
let seed: SandglassSnapshot;

// 数据库读写都是异步的：让出一次，模拟 IPC
const io = () => new Promise<void>((resolve) => queueMicrotask(resolve));

const fakeRepository = {
  async load(): Promise<SandglassSnapshot> {
    await io();
    return JSON.parse(db.snapshot!) as SandglassSnapshot;
  },
  async loadWithPendingOps(): Promise<{ snapshot: SandglassSnapshot; ops: WindowOp[] }> {
    await io();
    return {
      snapshot: JSON.parse(db.snapshot!) as SandglassSnapshot,
      ops: db.outbox.map((row) => JSON.parse(row.op) as WindowOp),
    };
  },
  async save(snapshot: SandglassSnapshot, ackOpIds: string[] = []): Promise<void> {
    await io();
    if (db.failSaves) throw new Error('磁盘已满');
    db.snapshot = JSON.stringify(snapshot);
    db.outbox = db.outbox.filter((row) => !ackOpIds.includes(row.id));
  },
  async appendOp(op: WindowOp): Promise<void> {
    await io();
    if (!db.outbox.some((row) => row.id === op.id)) db.outbox.push({ id: op.id, op: JSON.stringify(op) });
  },
  async readOps(): Promise<WindowOp[]> {
    await io();
    return db.outbox.map((row) => JSON.parse(row.op) as WindowOp);
  },
};

/** 打开一个窗口：独立的模块实例 = 独立的 store，和真实的两个 webview 一样 */
async function openWindow(label: Label): Promise<Win> {
  vi.resetModules();
  vi.doMock('../platform/desktop', () => ({
    currentWindowLabel: () => label,
    desktopBridge: {
      isDesktop: () => false,
      setBadgeCount: async () => {},
      showMainWindow: async () => {},
      // Tauri 事件是异步送达的
      emitStateSync: async (source: Label) => {
        for (const w of windows) {
          if (w.label !== source) window.setTimeout(() => w.mod.onWindowSync(source), 0);
        }
      },
    },
  }));
  vi.doMock('../data/repository', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../data/repository')>()),
    sandglassRepository: fakeRepository,
  }));
  const mod = await import('../store/useSandglassStore');
  const win: Win = { label, mod, store: mod.useSandglassStore };
  windows.add(win);
  await win.store.getState().hydrate();
  return win;
}

const closeWindow = (win: Win) => windows.delete(win);

/** 跑完防抖、事件和保存 */
async function settle() {
  for (let i = 0; i < 4; i += 1) await vi.advanceTimersByTimeAsync(500);
}

const named = (tasks: Task[], title: string) => tasks.filter((t) => t.title === title);
const savedSnapshot = () => JSON.parse(db.snapshot!) as SandglassSnapshot;

beforeEach(() => {
  vi.useFakeTimers({ now });
  seed = createSeedSnapshot(now);
  seed = { ...seed, tasks: seed.tasks.map((t) => (t.done ? t : { ...t, boardStatus: 'review', subtasks: [] })) };
  db.snapshot = JSON.stringify(seed);
  db.outbox = [];
  db.failSaves = false;
  windows.clear();
});

afterEach(() => {
  windows.clear();
  vi.doUnmock('../platform/desktop');
  vi.doUnmock('../data/repository');
  vi.resetModules();
  vi.useRealTimers();
});

describe('F9 主窗口唯一写入', () => {
  it.each(['clear', 'reset', 'import'] as const)('%s：开始前排队的待办进备份，备份期间新增的待办留在覆盖后的数据库', async (reason) => {
    const main = await openWindow('main');
    const { backupService } = await import('../platform/backupService');
    let finishBackup!: () => void;
    const writing = new Promise<void>((resolve) => { finishBackup = resolve; });
    const backup = vi.spyOn(backupService, 'safety').mockReturnValue(writing);
    const pop = await openWindow('popover');
    const m = main.store.getState();

    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '备份之前' });
    const replacing = reason === 'import' ? m.importSnapshot({ projects: [], tasks: [] })
      : reason === 'clear' ? m.clearAllData() : m.resetDemoData();
    if (reason !== 'import') m.resolveConfirm(true);
    // 数据库读取只让出微任务，窗口同步事件要等下一次定时器。
    await vi.advanceTimersByTimeAsync(0);
    expect(backup).toHaveBeenCalledOnce();
    const snapshot = backup.mock.calls[0][1];
    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '备份期间' });
    await settle();
    finishBackup();
    expect(await replacing).toEqual(reason === 'import' ? { ok: true } : true);
    await settle();

    expect(named(snapshot.tasks, '备份之前')).toHaveLength(1);
    expect(named(snapshot.tasks, '备份期间')).toHaveLength(0);
    expect(named(savedSnapshot().tasks, '备份之前')).toHaveLength(0);
    expect(named(savedSnapshot().tasks, '备份期间')).toHaveLength(1);
    expect(db.outbox).toHaveLength(0);
  });

  it('主窗口的新任务还在防抖中时，菜单栏记一条待办；重新打开后两条都在', async () => {
    const main = await openWindow('main');
    const pop = await openWindow('popover');

    await main.store.getState().addTask({ title: '主窗口新任务' });
    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '菜单栏待办' });
    await settle();
    await main.store.getState().flushPersist(true);

    closeWindow(main);
    closeWindow(pop);
    const reopened = await openWindow('main');
    const { tasks } = reopened.store.getState();
    expect(named(tasks, '主窗口新任务')).toHaveLength(1);
    expect(named(tasks, '菜单栏待办')).toHaveLength(1);
  });

  it('主窗口改了任务标题还没保存，菜单栏用旧数据完成它；新标题和完成状态都保留', async () => {
    const target = seed.tasks.find((t) => !t.done && t.projectId && t.recurrence === 'none')!;
    const main = await openWindow('main');
    const pop = await openWindow('popover');

    await main.store.getState().updateTask(target.id, { title: '改过的标题' });
    await pop.store.getState().toggleTaskDone(target.id);
    await settle();
    await main.store.getState().flushPersist(true);

    closeWindow(main);
    closeWindow(pop);
    const reopened = await openWindow('main');
    const task = reopened.store.getState().tasks.find((t) => t.id === target.id)!;
    expect(task.title).toBe('改过的标题');
    expect(task.done).toBe(true);
  });

  it('菜单栏完成上游任务时主窗口能接续最新一批，重放不覆盖后来的接续信息', async () => {
    const projectId = seed.projects[0].id;
    const upstream = { ...seed.tasks[0], id: 'source', projectId, done: false, boardStatus: 'review', subtasks: [], recurrence: 'none' };
    const downstream = { ...upstream, id: 'dependent', waitingFor: upstream.title, waitingOn: { projectId, id: upstream.id, kind: 'task' } };
    db.snapshot = JSON.stringify({ ...seed, tasks: [upstream, downstream] });
    const main = await openWindow('main');
    const pop = await openWindow('popover');
    db.failSaves = true;
    await pop.store.getState().toggleTaskDone(upstream.id);
    await settle();
    expect(main.store.getState().tasks[1].waitingOn).toBeNull();
    expect(main.store.getState().lastRelease).toEqual({ projectId, ids: ['dependent'] });
    main.store.setState({ lastRelease: null });
    db.failSaves = false;
    await main.store.getState().drainOutbox();
    expect(main.store.getState().lastRelease).toBeNull();
    expect(savedSnapshot()).not.toHaveProperty('lastRelease');
  });

  it('菜单栏勾选子步骤经队列同步到主窗口', async () => {
    const task = { ...seed.tasks[0], id: 'sub-task', done: false, boardStatus: 'review' as const, subtasks: [
      { id: 's1', title: '一', done: false }, { id: 's2', title: '二', done: true },
    ] };
    db.snapshot = JSON.stringify({ ...seed, tasks: [task] });
    const pop = await openWindow('popover');
    await pop.store.getState().toggleSubtask(task.id, 's1');
    await settle();
    expect(pop.store.getState().tasks[0].subtasks.find((s) => s.id === 's1')!.done).toBe(true);
    expect(await fakeRepository.readOps()).toMatchObject([{ kind: 'task.subtask', taskId: 'sub-task', subtaskId: 's1', done: true }]);
    closeWindow(pop);
    const main = await openWindow('main');
    await settle();
    expect(main.store.getState().tasks[0].subtasks.find((s) => s.id === 's1')!.done).toBe(true);
    expect(db.outbox).toHaveLength(0);
  });

  it('菜单栏完成后生成下一期并重开可见；主窗口补写后与菜单栏一致', async () => {
    const task = { ...seed.tasks[0], recurrence: 'daily' as const, done: false, boardStatus: 'review' as const, subtasks: [], spawnedNext: false };
    db.snapshot = JSON.stringify({ ...seed, tasks: [task] });
    const pop = await openWindow('popover');
    await pop.store.getState().toggleTaskDone(task.id);
    const next = pop.store.getState().tasks.find((t) => !t.done)!;
    expect(await fakeRepository.readOps()).toMatchObject([{ kind: 'task.done', taskId: task.id, nextTaskId: next.id }]);

    closeWindow(pop);
    const reopened = await openWindow('popover');
    expect(reopened.store.getState().tasks.find((t) => !t.done)?.id).toBe(next.id);
    const expected = reopened.store.getState().tasks;
    expect(expected).toHaveLength(2);
    expect(expected.filter((t) => t.done)).toHaveLength(1);
    const main = await openWindow('main');
    await settle();
    expect(main.store.getState().tasks).toEqual(expected);
    expect(savedSnapshot().tasks).toEqual(expected);
    expect(db.outbox).toHaveLength(0);
  });

  it('主窗口不在时菜单栏照常操作：不写快照，重新读取仍看得到；主窗口启动后补写，每条只算一次', async () => {
    const initial = db.snapshot;
    const [doneTarget, focusA, focusB] = seed.tasks.filter((t) => !t.done && t.projectId && t.recurrence === 'none');
    const project = seed.projects.find((p) => p.status !== 'done')!;
    const sessionsBefore = seed.focusSessions.length;

    const pop = await openWindow('popover');
    const p = () => pop.store.getState();
    await p().applyPersonalTodoAction({ kind: 'add', title: '菜单栏待办' });
    await p().applyPersonalTodoAction({ kind: 'add', title: '要归入的待办' });
    const toAssign = named(p().tasks, '要归入的待办')[0];
    await p().applyPersonalTodoAction({ kind: 'assign', taskId: toAssign.id, projectId: project.id, milestoneId: null });
    await p().toggleTaskDone(doneTarget.id);
    await p().logQuickWin('计划外的事', null, 15);
    await p().toggleSound();
    await p().startFocus(focusA.id, 'stopwatch');
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await p().setFocusTarget(focusB.id);
    await p().resetFocusTimer();
    await settle();

    // 菜单栏不写快照
    expect(db.snapshot).toBe(initial);

    const check = (s: Pick<SandglassSnapshot, 'tasks' | 'focusSessions' | 'settings'>) => {
      expect(named(s.tasks, '菜单栏待办')).toHaveLength(1);
      expect(named(s.tasks, '要归入的待办')[0]).toMatchObject({ projectId: project.id, personalTodoLane: null, scheduledDate: '2026-12-01' });
      expect(s.tasks.find((t) => t.id === doneTarget.id)!.done).toBe(true);
      expect(named(s.tasks, '计划外的事')).toHaveLength(1);
      expect(s.settings.soundMode).toBe('sand');
      expect(s.focusSessions.filter((f) => f.taskId === focusA.id && f.durationMinutes === 3)).toHaveLength(1);
      expect(s.focusSessions).toHaveLength(sessionsBefore + 2);
      expect(s.tasks.find((t) => t.id === focusA.id)!.actualMinutes).toBe(focusA.actualMinutes + 3);
    };

    // 菜单栏重新读取：快照 + 队列
    closeWindow(pop);
    const pop2 = await openWindow('popover');
    check(pop2.store.getState());

    // 主窗口启动：补写并清空队列
    const main = await openWindow('main');
    await settle();
    check(main.store.getState());
    check(savedSnapshot());
    expect(db.outbox).toHaveLength(0);

    // 再收到一次同步也不会重复
    main.mod.onWindowSync('popover');
    await settle();
    check(main.store.getState());
    check(savedSnapshot());
  });

  it('补写后保存失败：操作留在队列；恢复后再保存，数据正确且不重复', async () => {
    const main = await openWindow('main');
    const pop = await openWindow('popover');
    db.failSaves = true;

    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '第一条' });
    await settle();
    expect(db.outbox).toHaveLength(1);
    expect(named(main.store.getState().tasks, '第一条')).toHaveLength(1);
    expect(main.store.getState().toast).toContain('保存失败');

    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '第二条' });
    await settle();
    expect(db.outbox).toHaveLength(2);

    db.failSaves = false;
    main.mod.onWindowSync('popover');
    await settle();
    expect(db.outbox).toHaveLength(0);
    for (const s of [main.store.getState(), savedSnapshot()]) {
      expect(named(s.tasks, '第一条')).toHaveLength(1);
      expect(named(s.tasks, '第二条')).toHaveLength(1);
    }
  });

  it('备份前重试保存菜单栏操作时，保留主窗口之后对同一任务的修改', async () => {
    const main = await openWindow('main');
    const { backupService } = await import('../platform/backupService');
    const backup = vi.spyOn(backupService, 'safety').mockResolvedValue();
    const pop = await openWindow('popover');
    const task = seed.tasks.find((t) => !t.done && t.recurrence === 'none')!;

    db.failSaves = true;
    await pop.store.getState().toggleTaskDone(task.id);
    await settle();
    expect(main.store.getState().tasks.find((t) => t.id === task.id)?.done).toBe(true);
    await main.store.getState().toggleTaskDone(task.id);
    db.failSaves = false;

    expect(await main.store.getState().importSnapshot({ projects: [], tasks: [] })).toEqual({ ok: true });
    expect(backup.mock.calls[0][1].tasks.find((t) => t.id === task.id)?.done).toBe(false);
    expect(db.outbox).toHaveLength(0);
  });
});

it('自由专注到点后才打开菜单栏，两个窗口的下一轮目标和保存记录仍一致', async () => {
  db.snapshot = JSON.stringify({ ...seed, focusSessions: [] });
  const timer = (await import('../platform/timerService')).timerService();
  vi.doMock('../platform/timerService', async importOriginal => ({
    ...(await importOriginal<typeof import('../platform/timerService')>()), timerService: () => timer,
  }));
  const stop: Array<() => void> = [];
  try {
    const main = (await openWindow('main')).store;
    stop.push(await main.getState().initTimer());
    await main.getState().startFocus(null, 'pomodoro', 1);
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(main.getState().focusFeedback).toMatchObject({ taskId: null, auto: true });

    const menu = (await openWindow('popover')).store;
    stop.push(await menu.getState().initTimer());
    expect(menu.getState().focusFeedback).toBeNull();
    await menu.getState().toggleFocusRunning();
    for (const win of [main, menu]) expect(win.getState().timer).toMatchObject({ running: true, taskId: null });
    vi.setSystemTime(Date.now() + 120_000);
    await menu.getState().finishFocusSession();
    await settle();
    expect(savedSnapshot().focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes]))
      .toEqual([[null, null, 2], [null, null, 1]]);

    const target = seed.tasks.find(t => !t.done && !t.personalTodoLane && seed.projects.some(p => p.id === t.projectId && p.status === 'active'))!;
    await menu.getState().setFocusTarget(target.id);
    await main.getState().toggleFocusRunning();
    for (const win of [main, menu]) expect(win.getState().timer).toMatchObject({ running: true, taskId: target.id });
  } finally {
    stop.forEach(unsubscribe => unsubscribe());
    vi.doUnmock('../platform/timerService');
  }
});

it('菜单栏结束移动过的任务，主窗口补写并重载后两轮各归开始时的项目', async () => {
  const [paper, dev] = seed.projects;
  const task = { ...seed.tasks[0], projectId: paper.id, actualMinutes: 0, done: false };
  db.snapshot = JSON.stringify({ ...seed, tasks: [task], focusSessions: [] });
  const main = (await openWindow('main')).store;
  const menu = (await openWindow('popover')).store;
  await menu.getState().startFocus(task.id, 'stopwatch');
  vi.setSystemTime(Date.now() + 120_000);
  await main.getState().updateTask(task.id, { projectId: dev.id });
  await settle();
  expect(menu.getState().tasks[0].projectId).toBe(dev.id);
  await menu.getState().finishFocusSession();
  expect(db.outbox.map(row => JSON.parse(row.op).kind)).toEqual(['focus.record']);
  await settle();
  await main.getState().startFocus(task.id, 'stopwatch');
  vi.setSystemTime(Date.now() + 180_000);
  await main.getState().finishFocusSession();
  await settle();
  await main.getState().hydrate();
  const saved = main.getState();
  expect(saved.focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes]))
    .toEqual([[task.id, dev.id, 3], [task.id, paper.id, 2]]);
  expect(saved.tasks[0].actualMinutes).toBe(5);
  expect(db.outbox).toEqual([]);
});
