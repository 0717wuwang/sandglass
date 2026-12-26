import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { useSandglassStore } from '../store/useSandglassStore';
import { groupSummary, projectGroups } from '../domain/projectGroups';
import { computeProjectHealth, computeTodayStats, phaseTaskCounts } from '../domain/telemetry';
import { calendarDate } from '../domain/calendar';
import { buildTask } from '../domain/taskPatch';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { GroupButton } from '../views/projects/ProjectGroup';
import { TaskDialog } from '../components/TaskDialog';
import { CalendarView } from '../views/CalendarView';
import { ProjectSwitcherMenu } from '../views/projects/ProjectTabs';
import { todayIso, shiftIso } from '../utils/date';

const st = useSandglassStore.getState;
const initial = st();
const seed = createSeedSnapshot();
const today = todayIso();
const projects = ['纸刊设计', '专题网站', '短片', '调研'].map((title, n) => ({
  ...seed.projects[0], id: 'p' + n, title, status: 'active' as const, deliverables: [],
  startDate: shiftIso(today, -5), deadline: n === 0 ? null : shiftIso(today, n),
  milestones: n ? [] : [{ ...seed.projects[0].milestones[0], id: 'm', title: '印前校对', done: false, date: shiftIso(today, -1) }],
}));
const subtasks = ['检查出血', '核对跨页色差', '确认条码'].map((title, i) => ({ id: 's' + i, title, done: !i }));
const task = buildTask({ title: '完成校对', projectId: 'p0', milestoneId: 'm', subtasks, scheduledDate: today, dueDate: today, isFocus: true }, 'original', Date.now());
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => {
  useSandglassStore.setState({ ...seed, projects, tasks: [task], notes: [], focusSessions: [], phase: 'ready', selectedProjectId: 'p0',
    persist: async () => {}, flushPersist: async () => {} });
});
afterEach(() => { cleanup(); useSandglassStore.setState(initial, true); });

it('分组改名、归档与恢复、移入、解散及撤销只改分组，重开后仍保留', () => {
  st().saveProjectGroup(null, '春刊', ['p0', 'p1', 'p2']);
  st().saveProjectGroup(null, '调研', ['p3']);
  expect(st().saveProjectGroup('春刊', '调研', ['p0'])).toBe(false);
  useSandglassStore.setState({ projects: st().projects.map(p => p.id === 'p2' ? { ...p, status: 'done' } : p) });
  st().saveProjectGroup('春刊', '春季刊', ['p0', 'p3']);
  const restored = normalizeSnapshot({ projects: st().projects }).projects;
  expect(restored.map(p => p.groupName)).toEqual(['春季刊', undefined, '春季刊', '春季刊']);
  const [group, single] = projectGroups(computeProjectHealth(restored, [], []));
  expect(group.rows.map(h => h.project.id)).toEqual(['p0', 'p3']);
  expect(single.rows.map(h => h.project.id)).toEqual(['p1', 'p2']);
  expect(groupSummary(group.rows).end).toBe(projects[3].deadline);
  st().saveProjectGroup('春季刊', '', []);
  expect(st().projects.every(p => !p.groupName)).toBe(true);
  st().toastAction!.run();
  expect(st().projects.map(p => p.groupName)).toEqual(restored.map(p => p.groupName));
  expect(st().projects.map(p => p.deadline)).toEqual(projects.map(p => p.deadline));
  expect(st().tasks).toEqual([task]);
});

it('甘特新建组、收起仍能定位超期阶段，切换菜单搜索可命中收起项', async () => {
  useSandglassStore.setState({ projects: [{ ...projects[1], status: 'blocked' }, projects[0], ...projects.slice(2)] });
  const view = render(<PageHeaderSlotsContext.Provider value={{ title: null, status: null, action: null }}><CalendarView /></PageHeaderSlotsContext.Provider>);
  click('新建分组');
  fireEvent.change(screen.getByLabelText('分组名称'), { target: { value: '山野春刊' } });
  for (const name of [/纸刊设计/, /专题网站/]) fireEvent.click(screen.getByRole('checkbox', { name }));
  click('创建分组');
  click(/山野春刊 2/);
  expect(screen.queryByText('专题网站')).toBeNull();
  expect(screen.getByRole('button', { name: /项需注意/ }).title).toMatch(/^纸刊设计/);
  click(/项需注意/);
  expect(screen.getAllByText('印前校对').length).toBeGreaterThan(0);
  expect(screen.getByText('专题网站')).toBeInTheDocument();
  view.unmount();
  const open = computeProjectHealth(st().projects, st().tasks, []);
  render(<ProjectSwitcherMenu open={open} archived={[]} current={open[0]} onMove={vi.fn()} onSelect={vi.fn()} onCreate={vi.fn()} />);
  click(/切换项目，当前/);
  click(/山野春刊 2/);
  click('新建分组');
  fireEvent.keyDown(screen.getByLabelText('分组名称'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByLabelText('分组名称')).toBeNull());
  const menu = within(screen.getByRole('region', { name: '全部项目' }));
  expect(menu.queryByText('专题网站')).toBeNull();
  expect(menu.getByRole('button', { name: /项需注意/ })).toBeInTheDocument();
  fireEvent.change(menu.getByRole('textbox'), { target: { value: '印前' } });
  expect(menu.getByText('纸刊设计')).toBeInTheDocument();
  fireEvent.change(menu.getByRole('textbox'), { target: { value: '专题' } });
  expect(menu.getByText('专题网站')).toBeInTheDocument();
});

it('子步骤就地转出，截止独立，链接双向跳转，完成不联动，重开保留', async () => {
  st().openTaskDialog({ taskId: 'original' });
  render(<TaskDialog />);
  click('将核对跨页色差转为任务');
  const field = screen.getByLabelText('新任务截止日');
  fireEvent.change(field, { target: { value: shiftIso(today, 1) } });
  fireEvent.blur(field);
  await act(async () => { click('转为任务'); });
  const target = st().tasks[1];
  expect(target).toMatchObject({ title: '核对跨页色差', projectId: 'p0', milestoneId: 'm', dueDate: shiftIso(today, 1),
    isFocus: false, scheduledDate: null, boardStatus: 'todo', actualMinutes: 0, fromStep: { taskId: 'original', index: 1 } });
  expect(st().tasks[0].subtasks.map(s => s.id)).toEqual(['s0', 's2']);
  expect(normalizeSnapshot({ tasks: st().tasks }).tasks[1].fromStep).toEqual(target.fromStep);
  await act(async () => { click(/核对跨页色差.*截止/); });
  expect(st().taskDialog.taskId).toBe(target.id);
  await act(async () => { click(/来自「完成校对」/); });
  await waitFor(() => expect(st().taskDialog.taskId).toBe('original'));
  await act(async () => { await st().updateTask(target.id, {boardStatus: 'done'}); });
  expect(st().tasks[0].done).toBe(false);
  expect(screen.getByRole('button', { name: /核对跨页色差.*已完成/ })).toBeInTheDocument();
});

it('保存失败回到原步骤，重试和连点不会创建两份，撤销恢复顺序', async () => {
  useSandglassStore.setState({ flushPersist: vi.fn().mockRejectedValueOnce(new Error('空间不足')).mockResolvedValue(undefined) });
  const run = () => st().promoteStep('original', 's1', null);
  await expect(run()).rejects.toThrow('空间不足');
  expect(st().tasks[0].subtasks).toEqual(subtasks);
  const result = await run();
  await expect(run()).rejects.toThrow();
  expect(st().tasks).toHaveLength(2);
  expect(result.undo()).toBe(true);
  expect(st().tasks[0].subtasks).toEqual(subtasks);
  expect(st().tasks).toHaveLength(1);
  const again = await run();
  await st().updateTask(again.task.id, { title: '另一个任务' });
  expect(again.undo()).toBe(false);
});

it('无阶段也能转，不能转出已完成项，来源删除时仍保留独立任务', async () => {
  useSandglassStore.setState({ tasks: [{ ...task, milestoneId: null }], requestConfirm: async () => true });
  await expect(st().promoteStep('original', 's0', null)).rejects.toThrow();
  const { task: child } = await st().promoteStep('original', 's2', null);
  expect(child.milestoneId).toBeNull();
  await st().deleteTask('original');
  expect(st().tasks[0]).toMatchObject({ title: '确认条码', fromStep: undefined });
});

it('独立任务只按自己的排期入月历，换阶段和完成各计一次，删除不影响原任务', async () => {
  useSandglassStore.setState({ tasks: [{ ...task, actualMinutes: 40 }], requestConfirm: async () => true });
  const { task: first } = await st().promoteStep('original', 's1', null);
  const { task: second } = await st().promoteStep('original', 's2', shiftIso(today, 1));
  expect(calendarDate(first)).toBeNull();
  expect(calendarDate(second)).toBe(shiftIso(today, 1));
  expect(phaseTaskCounts(st().tasks, 'm')).toEqual({ done: 0, total: 3 });
  await st().updateTask(first.id, { projectId: 'p1', milestoneId: null, boardStatus: 'done' });
  expect(phaseTaskCounts(st().tasks, 'm')).toEqual({ done: 0, total: 2 });
  expect(computeTodayStats(st().tasks, projects, [], 4).doneCount).toBe(1);
  expect(st().tasks.map(t => t.actualMinutes)).toEqual([40, 0, 0]);
  expect(st().tasks[1].fromStep?.taskId).toBe(task.id);
  await st().deleteTask(second.id);
  expect(st().tasks[0]).toMatchObject({ done: false, subtasks: [subtasks[0]] });
  expect(normalizeSnapshot({ tasks: [first] }).tasks[0].fromStep).toBeUndefined();
});

it('取消转出保持原步骤，撤销转出也不覆盖刚勾选的其他步骤', async () => {
  st().openTaskDialog({ taskId: 'original' });
  render(<TaskDialog />);
  click('将核对跨页色差转为任务');
  click('取消转出');
  expect(st().tasks).toEqual([task]);
  click('将核对跨页色差转为任务');
  await act(async () => { click('转为任务'); });
  click('完成步骤 确认条码');
  act(() => { st().toastAction!.run(); });
  expect(screen.getByRole('button', { name: '重开步骤 确认条码' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '完成步骤 核对跨页色差' })).toBeInTheDocument();
  expect(st().tasks).toHaveLength(1);
});

it('转出后正在编辑独立任务，撤销不得移除它和未保存的草稿', async () => {
  const result = await st().promoteStep('original', 's1', null);
  st().openTaskDialog({ taskId: result.task.id });
  render(<TaskDialog />);
  const field = screen.getByDisplayValue('核对跨页色差');
  fireEvent.change(field, { target: { value: '刚输入的改动' } });
  expect(result.undo()).toBe(false);
  expect(field).toHaveValue('刚输入的改动');
  expect(st().tasks).toContain(result.task);
});

it('转出链接锚定后续步骤，移除前一项后链接仍在原处', async () => {
  await st().promoteStep('original', 's1', null);
  st().openTaskDialog({ taskId: 'original' });
  render(<TaskDialog />);
  fireEvent.click(screen.getAllByLabelText('移除子步骤')[0]);
  const child = screen.getByRole('button', { name: /核对跨页色差.*待/ });
  expect(child.compareDocumentPosition(screen.getByLabelText('完成步骤 确认条码')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('移出最后一个在用成员不清空归档归属', async () => {
  st().saveProjectGroup(null, '夏刊', ['p0', 'p1']);
  useSandglassStore.setState({ projects: st().projects.map(p => p.id === 'p1' ? { ...p, status: 'done' } : p) });
  render(<GroupButton name="夏刊" />);
  click(/编辑分组/);
  fireEvent.click(screen.getByRole('checkbox', { name: /纸刊设计/ }));
  click('保存修改');
  expect(st().projects[0].groupName).toBeUndefined();
  expect(st().projects[1].groupName).toBe('夏刊');
});

it('转出末项后追加新步骤再删除前项，链接和撤销都在新步骤之前', async () => {
  const { undo } = await st().promoteStep('original', 's2', null);
  const extra = { id: 'new', title: '交付给客户', done: false };
  await st().updateTask('original', { subtasks: [subtasks[0], extra] });
  st().openTaskDialog({ taskId: 'original' });
  render(<TaskDialog />);
  const child = screen.getByRole('button', { name: /确认条码.*待/ });
  expect(child.compareDocumentPosition(screen.getByLabelText('完成步骤 交付给客户')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  act(() => { expect(undo()).toBe(true); });
  expect(st().tasks[0].subtasks).toEqual([subtasks[0], subtasks[2], extra]);
});
