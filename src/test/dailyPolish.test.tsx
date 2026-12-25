/**
 * 2.9.1 日常顺手：新任务追加到列尾、预估时长自填、阶段目标、项目资料可改和重新选位置、⌘K 立即备份、首页右栏合并输入框、统一的日期控件。
 */
import { writingField } from './writing';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommandPalette } from '../components/CommandPalette';
import { DateRangeField } from '../components/DateField';
import { TaskDialog } from '../components/TaskDialog';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { deliverableMaterials } from '../domain/deliverables';
import type { Milestone } from '../domain/types';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';
import { parseDateInput } from '../utils/date';
import { PhasesPanel } from '../views/projects/PhasesPanel';
import { ProjectSettingsPanel } from '../views/projects/ProjectSettingsPanel';
import { openMaterial } from '../views/projects/shared';
import { TaskBoard } from '../views/projects/TaskBoard';
import { TodayView } from '../views/TodayView';

const st = () => useSandglassStore.getState();
const initial = st();
const seed = createSeedSnapshot(new Date(2026, 11, 7, 10));
const project = seed.projects[0];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 10));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  useSandglassStore.setState({ ...seed, projects: [project], tasks: [], notes: [], phase: 'ready', persist: async () => {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  useSandglassStore.setState(initial, true);
});

function Settings() {
  return <ProjectSettingsPanel project={useSandglassStore((s) => s.projects[0])} />;
}

it('新任务追加到列尾；⌘K 空查询仍先列最近新建的任务', async () => {
  await st().addTask({ title: '第一项', projectId: project.id });
  vi.setSystemTime(Date.now() + 1000);
  await st().addTask({ title: '第二项', projectId: project.id });
  expect(st().tasks.map((t) => t.title)).toEqual(['第一项', '第二项']);

  render(<TaskBoard project={project} projectTasks={st().tasks} milestoneFilter="all" />);
  expect(screen.getAllByText(/^第.项$/).map((el) => el.textContent)).toEqual(['第一项', '第二项']);
  cleanup();

  st().setCmdkOpen(true);
  render(<CommandPalette />);
  const options = screen.getAllByRole('option').map((o) => o.textContent ?? '');
  expect(options.findIndex((t) => t.includes('第二项'))).toBeLessThan(options.findIndex((t) => t.includes('第一项')));
});

it('⌘K「立即备份」和设置里的立即备份是同一个动作', async () => {
  const createManualBackup = vi.fn(async () => {});
  useSandglassStore.setState({ createManualBackup, cmdkOpen: true });
  render(<CommandPalette />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '备份' } });
  await act(async () => fireEvent.click(screen.getByRole('option', { name: /立即备份/ })));
  expect(createManualBackup).toHaveBeenCalledTimes(1);
  expect(st().toast).toBe('已保存手动备份');
  expect(st().cmdkOpen).toBe(false);
});

it('预估时长保留快捷项，也能自填 5–480 分钟', async () => {
  const task = { ...seed.tasks[0], id: 't', title: '写方法', projectId: project.id, estimatedMinutes: 45, done: false, boardStatus: 'todo' as const };
  useSandglassStore.setState({ tasks: [task] });
  st().openTaskDialog({ taskId: 't' });
  render(<TaskDialog />);
  fireEvent.click(screen.getByRole('button', { name: /更多属性/ }));
  const custom = screen.getByRole('textbox', { name: /自填预估分钟/ });
  expect(custom).toHaveValue('');

  fireEvent.change(custom, { target: { value: '999' } });
  fireEvent.blur(custom);
  expect(custom).toHaveValue('480');
  fireEvent.change(custom, { target: { value: '3' } });
  fireEvent.blur(custom);
  expect(custom).toHaveValue('5');
  fireEvent.click(screen.getByRole('button', { name: '30m' }));
  expect(custom).toHaveValue('');

  fireEvent.change(custom, { target: { value: '150' } });
  fireEvent.blur(custom);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存修改' })));
  expect(st().tasks[0].estimatedMinutes).toBe(150);
});

it('存为模板只保护已改的名称，收起管理后仍保护，清空则解除', () => {
  render(<PhasesPanel project={project} projectTasks={[]} focusedTarget={null} />);
  const toggle = () => fireEvent.click(screen.getByRole('button', { name: '阶段管理' }));
  toggle();
  fireEvent.click(screen.getByRole('button', { name: '存为模板' }));
  expect(document.querySelector('[data-unsaved]')).toBeNull();
  const edit = (value: string) => fireEvent.change(screen.getByLabelText('模板名称'), { target: { value } });
  edit('计划草稿');
  toggle();
  expect(document.querySelector('[data-unsaved]')).not.toBeNull();
  toggle();
  edit('');
  expect(document.querySelector('[data-unsaved]')).toBeNull();
});

it('阶段目标：旧数据补空，面板里写目标，Agent 也能写，阶段汇报先写目标再写结论', async () => {
  const legacy = { id: 'old', title: '旧阶段', startDate: '2026-11-01', date: '2026-11-10', done: false, summary: '' } as unknown as Milestone;
  expect(normalizeSnapshot({ ...seed, projects: [{ ...project, milestones: [legacy] }] }).projects[0].milestones[0].goal).toBe('');

  const [first, second] = project.milestones;
  render(<PhasesPanel project={project} projectTasks={[]} focusedTarget={null} />);
  (await writingField('阶段目标')).write('读完三篇核心论文');
  expect(st().projects[0].milestones.find((m) => m.id === first.id)?.goal).toBe('读完三篇核心论文');

  await handleAgentRequest('update_phase', { project_id: project.id, phase_id: second.id, goal: '把消融实验做完整' });
  const saved = st().projects[0];
  expect(saved.milestones.find((m) => m.id === second.id)).toMatchObject({ goal: '把消融实验做完整', summary: second.summary });

  const md = buildProjectPhaseReportMarkdown(saved, [], [], second.id, []);
  expect(md).toContain('## 阶段目标\n把消融实验做完整');
  expect(md.indexOf('## 阶段目标')).toBeLessThan(md.indexOf('## 阶段性总结'));
  expect(buildProjectPhaseReportMarkdown(saved, [], [], null, [])).toContain(`目标：把消融实验做完整；结论：${second.summary}`);
});

it('资料与设置里改名称和网址，各处同时显示名称和网址，用到它的交付卡跟着变', async () => {
  const link = { id: 'lnk-pr', label: 'PR', url: 'https://github.com/a/b/pull/1', kind: 'repo' as const };
  const card = { ...project.deliverables[0], materialRefs: [{ id: 'lnk-pr', evidence: false }] };
  useSandglassStore.setState({ projects: [{ ...project, links: [link], localPaths: [], deliverables: [card] }] });
  render(<Settings />);
  expect(screen.getAllByText('github.com/a/b/pull/1').length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole('button', { name: '编辑：PR' }));
  const form = screen.getByRole('textbox', { name: '名称' }).closest('form')!;
  fireEvent.change(within(form).getByRole('textbox', { name: '网址' }), { target: { value: 'file:///etc' } });
  await act(async () => fireEvent.click(within(form).getByRole('button', { name: '保存' })));
  expect(st().projects[0].links[0].url).toBe(link.url);

  fireEvent.change(within(form).getByRole('textbox', { name: '名称' }), { target: { value: '代码 PR' } });
  fireEvent.change(within(form).getByRole('textbox', { name: '网址' }), { target: { value: 'https://github.com/a/b/pull/2' } });
  await act(async () => fireEvent.click(within(form).getByRole('button', { name: '保存' })));
  const p = st().projects[0];
  expect(deliverableMaterials(p, p.deliverables[0])).toMatchObject([{ id: 'lnk-pr', name: '代码 PR', value: 'https://github.com/a/b/pull/2' }]);
  expect(screen.queryByRole('textbox', { name: '网址' })).toBeNull();
  expect(screen.getAllByText('github.com/a/b/pull/2').length).toBeGreaterThan(0);
});

it('改路径撞上项目里已有的资料时提示，两条都不动', async () => {
  const draft = { id: 'lp-a', label: '初稿', path: '/docs/draft.pdf', kind: 'file' as const };
  const final = { id: 'lp-b', label: '定稿', path: '/docs/final.pdf', kind: 'file' as const };
  useSandglassStore.setState({ projects: [{ ...project, localPaths: [draft, final], links: [], deliverables: [] }] });
  render(<Settings />);
  fireEvent.click(screen.getByRole('button', { name: '编辑：定稿' }));
  fireEvent.change(screen.getByRole('textbox', { name: '路径' }), { target: { value: '/docs/draft.pdf/' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存' })));
  expect(st().toast).toBe('项目里已有「初稿」指向这里');
  expect(st().projects[0].localPaths).toEqual([draft, final]);
});

it.each([true, false])('打开找不到的本地文件，问要不要重新选位置（选了：%s）', async (relocate) => {
  const pdf = { id: 'lp-pdf', label: '终稿 PDF', path: '/old/final.pdf', kind: 'file' as const };
  const card = { ...project.deliverables[0], materialRefs: [{ id: 'lp-pdf', evidence: true }] };
  const requestConfirm = vi.fn(async () => relocate);
  useSandglassStore.setState({ projects: [{ ...project, localPaths: [pdf], links: [], deliverables: [card] }], requestConfirm });
  const invoke = vi.fn().mockRejectedValueOnce('本机未找到该路径：/old/final.pdf').mockResolvedValueOnce('/new/final.pdf');
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  try {
    await openMaterial(project.id, deliverableMaterials(st().projects[0], card)[0]);
  } finally {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  }
  expect(requestConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: '找不到「终稿 PDF」', confirmLabel: '重新选择位置' }));
  const p = st().projects[0];
  expect(deliverableMaterials(p, p.deliverables[0])).toMatchObject([{ value: relocate ? '/new/final.pdf' : '/old/final.pdf', evidence: true }]);
  expect(invoke).toHaveBeenCalledTimes(relocate ? 2 : 1);
  if (relocate) expect(st().toast).toBe('已更新「终稿 PDF」的位置');
});

it('首页右栏一个输入框：记待办或补记已完成，补记完回到记待办；收工旁写还有几项待安排', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  const due = { ...seed.tasks[0], id: 'due', title: '今天截止的事', projectId: project.id, dueDate: '2026-12-07', done: false };
  useSandglassStore.setState({ tasks: [due], focusSessions: [], settings: { ...seed.settings, homeMode: 'detail' } });
  render(<TodayView />);
  expect(screen.getByText('还有 1 项待安排')).toBeInTheDocument();

  const todo = screen.getByRole('textbox', { name: '记一条临时待办' });
  fireEvent.change(todo, { target: { value: '买打印纸' } });
  expect(todo.closest('[data-unsaved]')).not.toBeNull();
  await act(async () => fireEvent.submit(todo));
  expect(todo.closest('[data-unsaved]')).toBeNull();
  await vi.waitFor(() => expect(st().tasks.find((t) => t.title === '买打印纸')?.personalTodoLane).toBeTruthy());

  fireEvent.click(screen.getByRole('button', { name: '补记已完成' }));
  const win = screen.getByRole('textbox', { name: '补记一条计划外产出' });
  fireEvent.change(win, { target: { value: '帮同组排查显存' } });
  fireEvent.change(screen.getByLabelText('补记时长（分钟）'), { target: { value: '20' } });
  expect(win.closest('[data-unsaved]')).not.toBeNull();
  await act(async () => fireEvent.submit(win));
  expect(document.querySelector('[data-unsaved]')).toBeNull();
  await vi.waitFor(() => expect(st().focusSessions).toHaveLength(1));
  expect(st().focusSessions[0]).toMatchObject({ durationMinutes: 20, source: 'manual' });
  expect(screen.getByRole('button', { name: '记待办' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByLabelText('补记时长（分钟）')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '收工' }));
  expect(st().endDay).toBe(true);
});

it('日期框认常见写法，认不出或没有这一天时说清楚', () => {
  const today = '2026-12-07';
  expect(['2026-12-08', '2026/12/8', '20261208', '12-8', '12/8', '1208', '１２－８', '明天', '+1'].map((t) => parseDateInput(t, today)))
    .toEqual(Array(9).fill({ value: '2026-12-08' }));
  expect(parseDateInput('', today)).toEqual({ value: '' });
  expect(parseDateInput('2-30', today)).toEqual({ error: '2 月没有 30 日' });
  expect(parseDateInput('13-1', today)).toEqual({ error: '没有 13 月' });
  expect(parseDateInput('下周三', today)).toHaveProperty('error');
});

it('单个日期：打字失焦才交出去，打错标红不交、Esc 恢复，× 清空；任务弹窗里打错时不保存', async () => {
  const task = { ...seed.tasks[0], id: 't', title: '写方法', projectId: project.id, dueDate: '2026-12-12', done: false };
  useSandglassStore.setState({ tasks: [task] });
  st().openTaskDialog({ taskId: 't' });
  render(<TaskDialog />);
  const due = screen.getByRole('textbox', { name: '截止日期' });
  expect(due).toHaveValue('2026-12-12');
  expect(due.parentElement).toHaveTextContent('周六');

  due.focus();
  fireEvent.change(due, { target: { value: '2-30' } });
  fireEvent.keyDown(due, { key: 'Enter' });
  expect(screen.getByRole('alert')).toHaveTextContent('2 月没有 30 日');
  expect(due).toHaveAttribute('aria-invalid', 'true');
  // 回车打错时焦点留在框里，接着按 Esc 只撤销日期，不关弹窗
  expect(due).toHaveFocus();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存修改' })));
  expect(st().tasks[0].dueDate).toBe('2026-12-12');
  expect(st().taskDialog.open).toBe(true);
  expect(due).toHaveFocus();

  fireEvent.keyDown(due, { key: 'Escape' });
  expect(due).toHaveValue('2026-12-12');
  expect(screen.queryByRole('alert')).toBeNull();

  fireEvent.change(due, { target: { value: '12-20' } });
  fireEvent.blur(due);
  expect(due).toHaveValue('2026-12-20');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存修改' })));
  expect(st().tasks[0].dueDate).toBe('2026-12-20');

  st().openTaskDialog({ taskId: 't' });
  cleanup();
  render(<TaskDialog />);
  fireEvent.click(screen.getByRole('button', { name: '清空截止日期' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存修改' })));
  expect(st().tasks[0].dueDate).toBeNull();

  // 原本没有日期时打错，× 也能清掉
  st().openTaskDialog({ taskId: 't' });
  cleanup();
  render(<TaskDialog />);
  const empty = screen.getByRole('textbox', { name: '截止日期' });
  fireEvent.change(empty, { target: { value: '2-30' } });
  fireEvent.blur(empty);
  fireEvent.click(screen.getByRole('button', { name: '清空截止日期' }));
  expect(empty).toHaveValue('');
  expect(empty).toBeValid();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('起止日期：日历上先点开始再点截止，两个日期一起交出去；也能分别打字', () => {
  const onChange = vi.fn();
  render(<DateRangeField from="2026-12-01" to="2026-12-20" labels={['阶段开始', '阶段截止']} onChange={onChange} />);
  expect(screen.getByText('20 天')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '打开日历：阶段开始和阶段截止' }));
  const day = (n: string) => screen.getAllByRole('gridcell').find((c) => c.textContent === n)!.querySelector('button')!;
  fireEvent.click(day('10'));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByText(/已选开始 12-10，再点阶段截止/)).toBeInTheDocument();
  fireEvent.click(day('24'));
  expect(onChange).toHaveBeenLastCalledWith('2026-12-10', '2026-12-24');

  const end = screen.getByRole('textbox', { name: '阶段截止' });
  fireEvent.change(end, { target: { value: '' } });
  fireEvent.blur(end);
  expect(screen.getByRole('alert')).toHaveTextContent('阶段截止：请填日期');
  fireEvent.change(end, { target: { value: '12/31' } });
  fireEvent.blur(end);
  expect(onChange).toHaveBeenLastCalledWith('2026-12-01', '2026-12-31');

  // 单日阶段：先点原来那天当开始，再点截止
  cleanup();
  render(<DateRangeField from="2026-12-10" to="2026-12-10" labels={['阶段开始', '阶段截止']} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: '打开日历：阶段开始和阶段截止' }));
  fireEvent.click(day('10'));
  expect(screen.getByText(/已选开始 12-10，再点阶段截止/)).toBeInTheDocument();
  fireEvent.click(day('24'));
  expect(onChange).toHaveBeenLastCalledWith('2026-12-10', '2026-12-24');
});

it('用任务卡的移至菜单换列时沿用完成规则，归档项目没有此入口', async () => {
  const task = await st().addTask({ title: '提交终稿', projectId: project.id, boardStatus: 'review' });
  const board = render(<TaskBoard project={project} projectTasks={[task]} milestoneFilter="all" />);
  fireEvent.click(screen.getByRole('combobox', { name: '移动任务：提交终稿' }));
  await act(async () => { fireEvent.click(screen.getByRole('option', { name: '已完成' })); });
  expect(st().tasks[0]).toMatchObject({ boardStatus: 'done', done: true, completedAt: expect.any(Number) });
  board.rerender(<TaskBoard project={{ ...project, status: 'done' }} projectTasks={st().tasks} milestoneFilter="all" />);
  expect(screen.queryByRole('combobox', { name: '移动任务：提交终稿' })).toBeNull();
});

it('首页保留刚加的第六条，剩余步骤可见，完成后撤销回原来的待验收列', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  useSandglassStore.setState({ settings: { ...seed.settings, homeMode: 'detail' } });
  const review = await st().addTask({ title: '核对样张', projectId: project.id, boardStatus: 'review', isFocus: true,
    dueDate: '2026-12-06', subtasks: [{ id: 's1', title: '标题', done: true }, { id: 's2', title: '摘要', done: false }] });
  for (let n = 1; n <= 4; n++) await st().addTask({ title: '记录' + n, projectId: project.id, isFocus: true });
  useSandglassStore.setState({ timer: { ...st().timer, taskId: review.id, targetSelected: true } });
  render(<TodayView />);
  const input = screen.getByLabelText('记一条临时待办');
  fireEvent.change(input, { target: { value: '寄出校样' } });
  await act(async () => fireEvent.submit(input));
  expect(screen.getByText('寄出校样')).toBeVisible();
  expect(screen.getByText('子步骤 1/2')).toBeVisible();
  expect(screen.getByText('任务逾期 1 天')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '完成任务：核对样张' })));
  expect(st().toast).toContain('还有 1 个子步骤未完成');
  expect(st().tasks.find(t => t.id === review.id)!.done).toBe(false);
  await act(async () => { await st().updateTask(review.id, { subtasks: review.subtasks.map(s => ({ ...s, done: true })) }); });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '完成任务：核对样张' })));
  expect(st().toastAction?.label).toBe('撤销完成');
  await act(async () => st().toastAction!.run());
  expect(st().tasks.find(t => t.id === review.id)).toMatchObject({ done: false, boardStatus: 'review', subtasks: review.subtasks.map(s => ({ ...s, done: true })) });
});

it('撤销只重开原来那次完成，不重复创建下一期，也不会撤销随后再次完成的任务', async () => {
  const t = await st().addTask({ title: '每周整理', recurrence: 'weekly', dueDate: '2026-12-07', projectId: project.id, boardStatus: 'review' });
  await st().toggleTaskDone(t.id);
  const action = st().toastAction!;
  expect(action.label).toBe('重开本项');
  await action.run();
  expect(st().tasks.find(x => x.id === t.id)?.boardStatus).toBe('review');
  vi.setSystemTime(new Date(2026, 11, 7, 10, 1));
  await st().toggleTaskDone(t.id);
  await action.run();
  expect(st().tasks).toHaveLength(2);
  expect(st().tasks.find(x => x.id === t.id)?.done).toBe(true);
});

it('首页最近完成放在前面，原地查看全部并打开详情', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  const tasks = Array.from({ length: 14 }, (_, i) => ({ ...seed.tasks[0], id: 'done-' + i, title: '已核对第 ' + i + ' 份',
    done: true, projectId: project.id, completedAt: Date.now() - 10000 + i }));
  useSandglassStore.setState({ tasks, settings: { ...seed.settings, homeMode: 'detail' } });
  render(<TodayView />);
  fireEvent.click(screen.getByRole('button', { name: '今日已完成 14' }));
  expect(screen.getAllByText(/^已核对第/)).toHaveLength(8);
  expect(screen.getAllByText(/^已核对第/)[0]).toHaveTextContent('已核对第 13 份');
  fireEvent.click(screen.getByRole('button', { name: '查看全部 14 项' }));
  expect(screen.getAllByText(/^已核对第/)).toHaveLength(14);
  fireEvent.click(screen.getByText('已核对第 0 份'));
  expect(st().taskDialog.taskId).toBe('done-0');
});
