import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommandPalette } from '../components/CommandPalette';
import { TaskDialog } from '../components/TaskDialog';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';
import { TaskBoard } from '../views/projects/TaskBoard';

const base = useSandglassStore.getState();
const seed = createSeedSnapshot();
const project = seed.projects[0];
const task = { ...seed.tasks[0], id: 'search-task', title: '命令面板焦点任务', done: false, projectId: project.id };
const note = { ...seed.notes[0], title: '迭代记录', content: '长'.repeat(2400) + '最后一轮 Round[42] 通过', projectId: project.id };
const archived = { ...seed.projects[1], status: 'done' as const };
const startFocus = vi.fn(async () => {});
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  startFocus.mockClear();
  useSandglassStore.setState({
    ...seed, projects: [archived, project], tasks: [task], notes: [{ ...note, id: 'archived-note', projectId: archived.id }, note],
    cmdkOpen: true, view: 'projects', selectedProjectId: project.id, phase: 'ready', startFocus,
  });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
  useSandglassStore.setState(base, true);
});
function search(text: string) {
  const input = within(screen.getByRole('dialog', { name: '搜索或命令' })).getByRole('combobox');
  fireEvent.change(input, { target: { value: text } });
  return input;
}

it('搜索长笔记末尾，高亮原文并把归档结果排在后面', () => {
  render(<CommandPalette />);
  const input = search('round[42]');
  const [live, old] = screen.getAllByRole('option');
  expect(live.querySelector('mark')).toHaveTextContent('Round[42]');
  expect(live).toHaveTextContent('最后一轮');
  expect(live).not.toHaveTextContent('已归档');
  expect(old).toHaveTextContent('已归档');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(useSandglassStore.getState().pendingNoteId).toBe(note.id);
});

it.each([false, true])('任务回车和修饰键回车分开执行（修饰键 %s）', (metaKey) => {
  render(<CommandPalette />);
  const input = search(task.title);
  fireEvent.keyDown(input, { key: 'Enter', metaKey });
  if (metaKey) {
    expect(useSandglassStore.getState().taskDialog.taskId).toBe(task.id);
    expect(startFocus).not.toHaveBeenCalled();
  } else {
    expect(startFocus).toHaveBeenCalledWith(task.id);
  }
});

it.each(['阶段', '交付物'])('回车打开%s所在项目，焦点到达对应控件', async (type) => {
  const stage = { ...project.milestones[0], title: '定稿定位阶段' };
  const output = { ...project.deliverables[0], milestoneId: stage.id, title: '终稿交付定位' };
  useSandglassStore.setState({ projects: [archived, { ...project, milestones: [stage], deliverables: [output] }], selectedProjectId: archived.id });
  render(<><ProjectsView /><CommandPalette /></>);
  const input = search(type === '阶段' ? stage.title : output.title);
  fireEvent.keyDown(input, { key: 'Enter' });
  if (type === '阶段') expect(await screen.findByRole('heading', { name: stage.title })).toHaveFocus();
  else expect(await screen.findByRole('combobox', { name: `交付物验收状态：${output.title}` })).toHaveFocus();
});

it('阶段结论、交付结果和复盘按正文搜得到，复盘回车打开那天', () => {
  const stage = { ...project.milestones[0], title: '实验阶段', goal: '', summary: '消融结论：温度 0.7 最稳' };
  const output = { ...project.deliverables[0], title: '主表', outcomeNote: '温度 0.7 的结果已交给导师' };
  const review = { date: '2026-11-20', winNote: '', blockerNote: '温度 0.7 复现不出来', nextStepNote: '', mood: null, emotions: [], updatedAt: 1 };
  const moodOnly = { ...review, date: '2026-11-21', blockerNote: '', mood: 3 };
  useSandglassStore.setState({ projects: [{ ...project, milestones: [stage], deliverables: [output] }], dailyReviews: [moodOnly, review], reviewTab: 'data' });
  render(<CommandPalette />);
  const input = search('温度 0.7');
  const options = screen.getAllByRole('option').filter((o) => o.querySelector('mark'));
  expect(options.map((o) => o.querySelector('.sg-label')?.textContent)).toEqual(['阶段', '交付物', '复盘']);
  for (const o of options) expect(o.querySelector('mark')).toHaveTextContent('温度 0.7');
  expect(options[2]).toHaveTextContent('11 月 20 日');
  search('复盘'); // 只选了心情的那天没有正文，不列
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(expect.not.arrayContaining([expect.stringContaining('11 月 21 日')]));
  expect(screen.getByRole('option', { name: /11 月 20 日/ })).toBeInTheDocument();
  search('温度 0.7');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(useSandglassStore.getState()).toMatchObject({ view: 'telemetry', reviewTab: 'day', reviewScope: 'day', reviewDate: '2026-11-20', cmdkOpen: false });
});

it('复盘正文修改后，打开着的搜索面板移除旧匹配并显示新内容', async () => {
  const date = '2026-11-20';
  const { upsertDailyReview } = useSandglassStore.getState();
  useSandglassStore.setState({ persist: async () => {} });
  await upsertDailyReview(date, { winNote: '旧的复现实验' });
  render(<CommandPalette />);
  search('旧的复现实验');
  expect(screen.getByRole('option', { name: /11 月 20 日/ })).toBeInTheDocument();
  await act(() => upsertDailyReview(date, { winNote: '新的消融结论' }));
  expect(screen.queryByRole('option', { name: /11 月 20 日/ })).toBeNull();
  search('新的消融结论');
  expect(screen.getByRole('option', { name: /11 月 20 日/ })).toBeInTheDocument();
});

it('搜索已完成的普通任务，中文选词回车保留搜索，⌘↵ 打开详情且任务数量不变', () => {
  useSandglassStore.setState({ tasks: [{ ...task, done: true, boardStatus: 'done', completedAt: Date.now() }] });
  render(<CommandPalette />);
  const input = search(task.title);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
  expect(useSandglassStore.getState().cmdkOpen).toBe(true);
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
  expect(useSandglassStore.getState().taskDialog.taskId).toBe(task.id);
  expect(useSandglassStore.getState().tasks).toHaveLength(1);
  expect(startFocus).not.toHaveBeenCalled();
});

it('没有详情动作时，输入框和列表按钮的 ⌘↵ 都不执行普通命令', () => {
  render(<CommandPalette />);
  const input = search('当天不存在的唯一名称');
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
  expect(useSandglassStore.getState().cmdkOpen).toBe(true);
  expect(useSandglassStore.getState().tasks).toHaveLength(1);
  const option = screen.getByRole('option');
  expect(fireEvent.keyDown(option, { key: 'Enter', ctrlKey: true })).toBe(false);
  expect(useSandglassStore.getState().tasks).toHaveLength(1);
});

function openAppendDraft() {
  useSandglassStore.setState({ cmdkOpen: false });
  render(<><ProjectsView /><TaskDialog /><CommandPalette /></>);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  fireEvent.click(screen.getByRole('button', { name: '阶段管理' }));
  const opener = screen.getByRole('button', { name: '从模板追加' });
  fireEvent.click(opener);
  const append = screen.getByRole('dialog', { name: '从模板追加' });
  const selector = within(append).getByRole('combobox', { name: '阶段模板' });
  fireEvent.click(selector);
  fireEvent.click(screen.getByRole('option', { name: /功能迭代/ }));
  const prefix = within(append).getByRole('textbox', { name: '阶段名称前缀' });
  prefix.focus();
  fireEvent.change(prefix, { target: { value: '第二轮' } });
  return { append, prefix, selector, opener };
}

it('前缀框里按 ⌘N 后，第一次 Esc 关闭新建任务并恢复草稿焦点，第二次才退出追加', async () => {
  const { append, prefix, selector, opener } = openAppendDraft();
  fireEvent.keyDown(prefix, { key: 'n', metaKey: true });
  const task = screen.getByRole('dialog', { name: '新建任务' });
  expect(screen.getAllByRole('dialog')).toHaveLength(2);
  const title = within(task).getByPlaceholderText(/具体执行任务名称/);
  await waitFor(() => expect(title).toHaveFocus());
  fireEvent.keyDown(title, { key: 'Escape' });
  await waitFor(() => expect(task).not.toBeInTheDocument());
  expect(append).toBeInTheDocument();
  expect(selector).toHaveTextContent('功能迭代');
  expect(prefix).toHaveValue('第二轮');
  expect(prefix).toHaveFocus();
  fireEvent.keyDown(prefix, { key: 'Escape' });
  expect(append).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});

it.each([false, true])('取消 ⌘K 搜索将焦点还给追加弹窗，原控件已移除=%s', async (removed) => {
  const { append, prefix, selector } = openAppendDraft();
  fireEvent.keyDown(prefix, { key: 'k', metaKey: true });
  const palette = screen.getByRole('dialog', { name: '搜索或命令' });
  expect(screen.getAllByRole('dialog')).toHaveLength(2);
  const input = within(palette).getByRole('combobox');
  await waitFor(() => expect(input).toHaveFocus());
  if (removed) prefix.remove();
  fireEvent.keyDown(input, { key: 'Escape' });
  await waitFor(() => expect(palette).not.toBeInTheDocument());
  expect(append).toBeInTheDocument();
  expect(removed ? selector : prefix).toHaveFocus();
  if (!removed) {
    fireEvent.change(document.activeElement!, { target: { value: '第二轮续写' } });
    expect(prefix).toHaveValue('第二轮续写');
  }
  const confirm = within(append).getByRole('button', { name: '确认追加' });
  const close = within(append).getByRole('button', { name: '关闭弹窗' });
  confirm.focus();
  fireEvent.keyDown(confirm, { key: 'Tab' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(confirm).toHaveFocus();
});

it('从追加弹窗通过 ⌘K 打开另一项目的阶段，焦点交给目标标题', async () => {
  const stage = { ...archived.milestones[0], title: '准备交接的阶段' };
  useSandglassStore.setState({ projects: [{ ...archived, milestones: [stage] }, project] });
  const { append, prefix } = openAppendDraft();
  fireEvent.keyDown(prefix, { key: 'k', metaKey: true });
  const input = search(stage.title);
  await waitFor(() => expect(input).toHaveFocus());
  const restore = vi.spyOn(prefix, 'focus');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(await screen.findByRole('heading', { name: stage.title })).toHaveFocus();
  expect(restore).not.toHaveBeenCalled();
  expect(append).not.toBeInTheDocument();
});

it('归档项目的任务板收起专注，搜索提示回车打开详情', async () => {
  const archivedTask = { ...task, projectId: archived.id, title: '写论文' };
  useSandglassStore.setState({ tasks: [archivedTask] });
  render(<><TaskBoard project={archived} projectTasks={[archivedTask]} milestoneFilter="all" /><CommandPalette /><TaskDialog /></>);
  expect.soft(screen.queryByTitle('开始专注此任务')).not.toBeInTheDocument();
  const input = search('写论文');
  const option = screen.getByRole('option', { name: /写论文.*已归档/ });
  expect.soft(option).toHaveTextContent(/↵\s*打开详情/);
  expect.soft(option).not.toHaveTextContent(/↵\s*专注/);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(startFocus).not.toHaveBeenCalled();
  expect(await screen.findByDisplayValue('写论文')).toBeInTheDocument();
});
