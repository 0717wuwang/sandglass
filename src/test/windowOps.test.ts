import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { applyWindowOp, replayWindowOps, type WindowOp } from '../domain/windowOps';

const invokeMock = vi.hoisted(() => vi.fn());
const selectMock = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/plugin-sql', () => ({ default: { load: async () => ({ select: selectMock }) } }));

const now = new Date(2026, 11, 1, 10);
const at = now.getTime();

function fixture() {
  const seed = createSeedSnapshot(now);
  const [open, recurring] = seed.tasks.filter((t) => !t.done && t.projectId);
  const project = seed.projects.find((p) => p.status !== 'done' && p.milestones.length > 0)!;
  const todo = { ...open, id: 'todo-1', title: '拿快递', projectId: null, milestoneId: null, personalTodoLane: 'today' as const };
  const data = {
    ...seed,
    tasks: [todo, ...seed.tasks.map((t) => (t.id === recurring.id ? { ...t, recurrence: 'weekly' as const } : t))],
  };
  return { data, open, recurring, project, todo };
}

describe('菜单栏操作可以重复套用', () => {
  beforeEach(() => vi.useFakeTimers({ now }));
  afterEach(() => vi.useRealTimers());

  it.each([true, false])('两个窗口隔天重放连续两次完成，下一期 id 与日期一致（带 nextTaskId=%s）', (withId) => {
    const { data, open } = fixture();
    const base = { ...data, tasks: [{ ...open, done: false, spawnedNext: false, recurrence: 'daily' as const, dueDate: null, scheduledDate: '2026-12-01' }] };
    const first: WindowOp = { id: 'op-first', at, kind: 'task.done', taskId: open.id, done: true, ...(withId ? { nextTaskId: 'task-next' } : {}) };
    const popover = replayWindowOps(base, [first]);
    const next = popover.tasks.find((t) => !t.done)!;
    if (withId) expect(next.id).toBe('task-next');
    const second: WindowOp = { id: 'op-second', at: at + 1000, kind: 'task.done', taskId: next.id, done: true };
    const local = replayWindowOps(popover, [second]);
    vi.setSystemTime(new Date(2026, 11, 4, 10));
    const main = replayWindowOps(base, [first, second]);
    expect(main.tasks).toEqual(local.tasks);
    expect(main.tasks.filter((t) => t.done).map((t) => t.id).sort()).toEqual([open.id, next.id].sort());
    expect(main.tasks.find((t) => t.id === next.id)).toMatchObject({ dueDate: null, scheduledDate: '2026-12-02' });
    expect(main.tasks.find((t) => !t.done)).toMatchObject({ dueDate: null, scheduledDate: '2026-12-03' });
  });

  it('每种操作套两次和套一次结果相同', () => {
    const { data, open, recurring, project, todo } = fixture();
    const startedAt = at - 25 * 60_000;
    const sessionId = `fs-${startedAt}`;
    const ops: WindowOp[] = [
      { id: 'op-1', at, kind: 'task.done', taskId: open.id, done: true },
      { id: 'op-2', at, kind: 'task.done', taskId: recurring.id, done: true },
      { id: 'op-3', at, kind: 'todo.add', taskId: 'todo-2', title: ' 回邮件 ' },
      { id: 'op-4', at, kind: 'todo.assign', taskId: todo.id, projectId: project.id, milestoneId: project.milestones[0].id, today: '2026-12-01' },
      { id: 'op-5', at, kind: 'win.log', taskId: 'win-1', sessionId: 'fs-1', title: '修好打印机', projectId: project.id, minutes: 15, today: '2026-12-01' },
      { id: 'op-6', at, kind: 'sound', mode: 'rain' },
      {
        id: 'op-7', at, kind: 'focus.record', sessionId,
        focus: { id: sessionId, taskId: open.id, mode: 'pomodoro', startedAt, endedAt: at, elapsedSeconds: 25 * 60, distractions: 1, distractionReasons: ['消息'], auto: true },
      },
    ];
    for (const op of ops) {
      const once = applyWindowOp(data, op);
      const twice = applyWindowOp({ ...data, ...once }, op);
      expect(twice.tasks, op.kind).toBe(once.tasks);
      expect(twice.focusSessions, op.kind).toBe(once.focusSessions);
      expect(twice.settings, op.kind).toBe(once.settings);
    }

    const result = replayWindowOps(replayWindowOps(data, ops), ops);
    expect(result.tasks.filter((t) => t.title === recurring.title)).toHaveLength(2); // 原任务 + 下一期，只生成一次
    expect(result.tasks.find((t) => t.id === 'todo-2')).toMatchObject({ title: '回邮件', personalTodoLane: 'today', projectId: null });
    expect(result.tasks.find((t) => t.id === todo.id)).toMatchObject({ projectId: project.id, personalTodoLane: null, scheduledDate: '2026-12-01' });
    expect(result.tasks.find((t) => t.id === 'win-1')).toMatchObject({ done: true, isQuickWin: true, actualMinutes: 15, milestoneId: project.milestones.find((m) => !m.done)!.id });
    expect(result.focusSessions.filter((f) => f.id === 'fs-1' || f.id === sessionId)).toHaveLength(2);
    expect(result.tasks.find((t) => t.id === open.id)).toMatchObject({ done: true, actualMinutes: open.actualMinutes + 25 });
    expect(result.settings).toMatchObject({ soundMode: 'rain', preferredSound: 'rain' });
  });

  it('记的是目标状态：任务已经完成时，「完成」不会把它改回未完成', () => {
    const { data, open } = fixture();
    const done = applyWindowOp(data, { id: 'op-1', at, kind: 'task.done', taskId: open.id, done: true });
    const stale = applyWindowOp({ ...data, ...done }, { id: 'op-2', at: at + 1, kind: 'task.done', taskId: open.id, done: true });
    expect(stale.tasks).toBe(done.tasks);
    expect(stale.newlyDone).toBe(false);
  });
  it('子步骤操作重复套用幂等，只改目标步骤', () => {
    const { data, open } = fixture();
    const task = { ...open, subtasks: [{ id: 's1', title: '一', done: false }, { id: 's2', title: '二', done: false }] };
    const base = { ...data, tasks: [task] };
    const op: WindowOp = { id: 'op-s', at, kind: 'task.subtask', taskId: task.id, subtaskId: 's1', done: true };
    const once = applyWindowOp(base, op);
    const twice = applyWindowOp({ ...base, ...once }, op);
    expect(twice.tasks).toBe(once.tasks);
    expect(once.tasks[0].subtasks).toEqual([{ id: 's1', title: '一', done: true }, { id: 's2', title: '二', done: false }]);
  });


  it('对象已不存在或不再符合条件时跳过', () => {
    const { data, project, todo } = fixture();
    const archived = { ...data, projects: data.projects.map((p) => (p.id === project.id ? { ...p, status: 'done' as const } : p)) };
    const ops: WindowOp[] = [
      { id: 'op-1', at, kind: 'task.done', taskId: 'missing', done: true },
      { id: 'op-2', at, kind: 'todo.assign', taskId: todo.id, projectId: project.id, milestoneId: null, today: '2026-12-01' },
      { id: 'op-3', at, kind: 'todo.assign', taskId: 'missing', projectId: project.id, milestoneId: null, today: '2026-12-01' },
    ];
    for (const op of ops) expect(applyWindowOp(archived, op).tasks).toBe(archived.tasks);
  });
});

describe('repository 的操作队列', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock.mockReset();
    selectMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_database_url' ? 'sqlite:test.db' : undefined));
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  const transactions = () =>
    invokeMock.mock.calls
      .filter(([cmd]) => cmd === 'execute_transaction')
      .map(([, args]) => (args as { statements: { sql: string; params: unknown[] }[] }).statements);

  it('写快照和删除已套用的操作在同一个事务里', async () => {
    const { sandglassRepository } = await import('../data/repository');
    await sandglassRepository.save(createSeedSnapshot(now), ['op-1', 'op-2']);
    const last = transactions().at(-1)!;
    expect(last).toHaveLength(2);
    expect(last[0].sql).toContain('INSERT INTO sandglass_kv');
    expect(last[0].params[0]).toBe('snapshot');
    expect(last[1]).toEqual({ sql: 'DELETE FROM sandglass_outbox WHERE id IN (?, ?)', params: ['op-1', 'op-2'] });
  });

  it('追加操作按 id 去重', async () => {
    const { sandglassRepository } = await import('../data/repository');
    const op: WindowOp = { id: 'op-9', at, kind: 'sound', mode: 'off' };
    await sandglassRepository.appendOp(op);
    const last = transactions().at(-1)!;
    expect(last).toHaveLength(1);
    expect(last[0].sql).toContain('INSERT OR IGNORE INTO sandglass_outbox');
    expect(last[0].params.slice(0, 2)).toEqual(['op-9', JSON.stringify(op)]);
  });

  it('菜单栏读取时没有快照也不写入演示数据', async () => {
    const { sandglassRepository } = await import('../data/repository');
    const op: WindowOp = { id: 'op-1', at, kind: 'todo.add', taskId: 'todo-9', title: '拿快递' };
    selectMock.mockResolvedValue([{ seq: 1, value: JSON.stringify(op) }]);
    const { snapshot, ops } = await sandglassRepository.loadWithPendingOps();
    expect(ops).toEqual([op]);
    expect(snapshot.projects.length).toBeGreaterThan(0);
    expect(transactions().some((statements) => statements.some((st) => st.params[0] === 'snapshot'))).toBe(false);
  });
});
