import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { demoCleanup } from '../data/demoCleanup';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot, sandglassRepository } from '../data/repository';
import { backupPayload, backupService, describeBackup } from '../platform/backupService';
import { IDLE_TIMER, timerService } from '../platform/timerService';
import { useSandglassStore as store } from '../store/useSandglassStore';

const seed = createSeedSnapshot(new Date(2025, 4, 8, 0, 20));
const original = store.getState();
const state = store.getState;
const read = () => normalizeSnapshot(JSON.parse(backupPayload(seed)));

beforeEach(() => {
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  vi.spyOn(backupService, 'safety').mockResolvedValue(undefined);
  store.setState({ ...read(), phase: 'ready', view: 'settings' });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.setState(original, true);
});

it('旧版示例、新版快照及备份读回后都能识别全套原样示例', () => {
  for (const s of [seed, read(), { ...read(), demoSeed: undefined }]) {
    expect(demoCleanup(s)).toMatchObject({ projects: [], tasks: [], notes: [], focusSessions: [], dailyReviews: [], dueItems: [] });
  }
  expect(read().demoSeed).toEqual(seed.demoSeed);
  expect(describeBackup('before-demo-2026-12-20-120000.json').kind).toBe('移除演示数据前');
});

it('同名个人项目、任务、笔记、专注、复盘和到期事项各自保留，清理前有备份', async () => {
  const s = read();
  const own = { ...s.projects[0], id: 'mine' };
  const task = { ...s.tasks[0], id: 'mine-task', projectId: own.id };
  const note = { ...s.notes[0], id: 'mine-note', projectId: null, refs: [] };
  const session = { ...s.focusSessions[0], id: 'mine-focus', projectId: own.id, taskId: task.id };
  const review = { ...s.dailyReviews[0], winNote: '我的复盘' };
  const due = { ...s.dueItems[0], id: 'mine-due' };
  const paid = { ...s.dueItems[1], payments: [{ date: '2025-12-01', amount: 9 }] };
  store.setState({
    projects: [...s.projects, own], tasks: [...s.tasks, task], notes: [...s.notes, note],
    focusSessions: [...s.focusSessions, session], dailyReviews: [review], dueItems: [due, s.dueItems[0], paid, ...s.dueItems.slice(2)],
    selectedProjectId: s.projects[0].id,
  });
  const before = state();
  const pending = before.removeDemoData();
  expect(state().confirmDialog?.message).toContain('示例项目（4）');
  expect(state().confirmDialog?.message).toContain('到期事项（7）');
  state().resolveConfirm(true);
  expect(await pending).toBe(true);
  expect(backupService.safety).toHaveBeenCalledWith('demo', expect.objectContaining({ projects: before.projects, dueItems: before.dueItems }));
  expect(state()).toMatchObject({ projects: [own], selectedProjectId: own.id, tasks: [task], notes: [note],
    focusSessions: [session], dailyReviews: [review], dueItems: [due, paid] });
  expect(state().settings.statusBar.pinnedDdlProjectId).toBeNull();
  expect(demoCleanup(state())).toBeNull();
  expect(sandglassRepository.save).toHaveBeenCalledWith(expect.objectContaining({ projects: [own], dueItems: [due, paid] }), []);
});

it('改过阶段、给示例加任务、从外部引用示例任务和跨项目等待都保留整组', () => {
  const s = read();
  const [a,b,c,d] = s.projects;
  a.milestones[0].goal = '真实目标';
  s.tasks.push({ ...s.tasks[0], id: 'own', projectId: b.id });
  const target = s.tasks.find(t => t.projectId === c.id)!;
  s.notes.push({ ...s.notes[0], id: 'external', projectId: null, refs: [], content: '[我的链接](#sg/task/' + target.id + ')' });
  s.tasks.push({ ...s.tasks[1], id: 'external2', projectId: null, waitingOn: { kind: 'deliverable', id: d.deliverables[0].id, projectId: d.id } });
  const plan = demoCleanup(s)!;
  expect(plan.removed.size).toBe(0);
  expect(plan.tasks).toEqual(s.tasks);
  expect(plan.notes).toEqual(s.notes);
  expect(plan.focusSessions).toEqual(s.focusSessions);
  expect(plan.dueItems).toEqual([]);
});

it('旧备份有重号或未知模板时保守保留，不靠名称或 ID 前缀猜测', () => {
  const s = read();
  s.demoSeed = undefined;
  s.tasks.push({ ...s.tasks[0], projectId: null, title: '同 ID 的任务' });
  s.dueItems.push({ ...s.dueItems[0], title: '同 ID 的到期事项' });
  const plan = demoCleanup(s)!;
  expect(plan.projects).toEqual([s.projects[0]]);
  expect(plan.dueItems).toHaveLength(2);
  expect(demoCleanup({ ...s, demoSeed: { version: 999, createdAt: seed.demoSeed!.createdAt } })).toBeNull();
});

it('旧备份笔记正文格式未知时仍能查看设置，无法确认引用的项目保留', () => {
  const s = read();
  const note = { ...s.notes[0], id: 'legacy', projectId: null, refs: [], content: { text: '旧格式' } };
  const plan = demoCleanup(normalizeSnapshot(JSON.parse(JSON.stringify({ ...s, notes: [...s.notes, note] }))));
  expect(plan?.projects).toEqual(s.projects);
  expect(plan?.notes.at(-1)).toEqual(note);
});

it('清单打开后用户往示例里新增任务，原清单失效，不删除任何内容', async () => {
  const pending = state().removeDemoData();
  store.setState({ tasks: [...seed.tasks, { ...seed.tasks[0], id: 'new' }] });
  state().resolveConfirm(true);
  expect(await pending).toBe(false);
  expect(state().tasks.at(-1)?.id).toBe('new');
  expect(state().projects).toHaveLength(4);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('备份期间快捷面板把个人任务分配给示例项目时，不移除项目', async () => {
  vi.mocked(sandglassRepository.readOps).mockResolvedValueOnce([]).mockResolvedValueOnce([{
    id: 'op1', at: Date.now(), kind: 'todo.assign', taskId: 'own', projectId: seed.projects[0].id,
    milestoneId: null, today: '2026-12-20',
  }]);
  const pending = state().removeDemoData();
  state().resolveConfirm(true);
  expect(await pending).toBe(false);
  expect(state().projects).toHaveLength(4);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('备份失败时终止移除，正在专注或已暂停时同样保留全部数据', async () => {
  vi.mocked(backupService.safety).mockRejectedValueOnce(new Error('没有空间'));
  const pending = state().removeDemoData();
  state().resolveConfirm(true);
  expect(await pending).toBe(false);
  vi.spyOn(timerService(), 'get').mockResolvedValue({ ...IDLE_TIMER, startedAt: 1 });
  const again = state().removeDemoData();
  state().resolveConfirm(true);
  expect(await again).toBe(false);
  expect(state().dueItems).toHaveLength(8);
  expect(state().projects).toHaveLength(4);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});
