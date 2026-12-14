import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { createSeedSnapshot } from '../data/seed';
import { buildStatusBarContext, computeTodayStats } from '../domain/telemetry';
import { deliverableDigest } from '../domain/reminders';
import type { Project } from '../domain/types';
import { todayIso, shiftIso } from '../utils/date';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';
import { sandglassRepository } from '../data/repository';
import { handleAgentRequest } from '../platform/agentService';
import { CalendarView } from '../views/CalendarView';

const st = useSandglassStore.getState;
const initial = st();
const header = document.createElement('div');
const button = (name: string) => screen.getByRole('button', { name });
const change = (name: string, value: string) => {
  const field = screen.getByLabelText(name);
  fireEvent.change(field, { target: { value } });
  // 日期框失焦时才解析、交出去
  fireEvent.blur(field);
};
function choose(name: string) {
  fireEvent.click(screen.getByRole('combobox', { name: '阶段模板' }));
  fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const seed = createSeedSnapshot();
  localStorage.clear();
  document.body.append(header);
  useSandglassStore.setState({ ...seed, phase: 'ready', selectedProjectId: seed.projects[0].id, persist: async () => {} });
});
const renderStudio = () => render(<PageHeaderSlotsContext.Provider value={{ title: header, status: null, action: null }}><ProjectsView /></PageHeaderSlotsContext.Provider>);
afterEach(() => {
  cleanup();
  header.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  useSandglassStore.setState(initial, true);
});

it('横排可以直接按名称建未分类项目，取消再打开清空草稿；项目截止日可补填和清除', async () => {
  renderStudio();
  fireEvent.click(button('新建项目'));
  change('项目名称', '草稿');
  fireEvent.click(button('取消'));
  fireEvent.click(button('新建项目'));
  expect(screen.getByLabelText('项目名称')).toHaveValue('');
  expect(screen.queryByLabelText('项目截止日期')).toBeNull();
  fireEvent.click(button('分类与日期'));
  change('起始日', '');
  fireEvent.click(button('分类与日期'));
  change('项目名称', '长期工作');
  fireEvent.click(button('创建项目'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(st().projects[0]).toMatchObject({ title: '长期工作', startDate: todayIso(), tag: '', deadline: null, milestones: [], deliverables: [] });
  fireEvent.click(screen.getByRole('tab', { name: '资料与设置' }));
  expect(button('未分类')).toBeVisible();
  change('项目截止日期', '2027-03-01');
  expect(st().projects[0].deadline).toBe('2027-03-01');
  fireEvent.click(button('清除截止日'));
  expect(st().projects[0].deadline).toBeNull();
});

it('真实入口预览并创建 CRM，再取消一次追加、带前缀确认追加；普通阶段跨期可以保存', async () => {
  renderStudio();
  fireEvent.click(button('新建项目'));
  change('项目名称', 'CRM 系统');
  choose('系统开发交付');
  change('起始日', '2026-12-05');
  expect(screen.getByRole('dialog')).toHaveTextContent('5 个阶段 · 5 个交付物 · 0 项任务');
  expect(screen.getByRole('dialog')).toHaveTextContent('上线版本');
  fireEvent.click(button('分类与日期'));
  change('项目截止日期', '2027-01-04');
  fireEvent.click(button('创建项目'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(st().projects[0].milestones).toHaveLength(5);
  const crmId = st().projects[0].id;
  const crmTasks = () => st().tasks.filter((task) => task.projectId === crmId);
  expect(crmTasks()).toHaveLength(0);
  fireEvent.click(screen.getByRole('combobox', { name: '交付物验收状态：需求文档与原型' }));
  fireEvent.click(screen.getByRole('option', { name: '已交付' }));
  await act(async () => { await st().addTask({ title: '核对客户导入字段', projectId: crmId, dueDate: '2026-12-09' }); });
  const manualTasks = crmTasks();
  expect(manualTasks).toHaveLength(1);
  const before = st().projects[0];
  expect(before.deliverables[0].status).toBe('delivered');
  fireEvent.click(button('阶段管理'));
  fireEvent.click(button('从模板追加'));
  choose('功能迭代');
  fireEvent.click(button('取消'));
  expect(st().projects[0]).toEqual(before);
  fireEvent.click(button('从模板追加'));
  choose('功能迭代');
  change('起始日', '2027-01-05');
  change('阶段名称前缀', 'v1.1');
  expect(screen.getByRole('dialog')).toHaveTextContent('v1.1 · 测试与发布');
  expect(screen.getByRole('dialog')).toHaveTextContent('3 个阶段 · 3 个交付物 · 0 项任务');
  expect(screen.getByRole('dialog')).toHaveTextContent('9 天');
  fireEvent.click(button('确认追加'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const after = st().projects[0];
  expect(after.id).toBe(crmId);
  expect(after.milestones).toHaveLength(8);
  expect(after.deliverables).toHaveLength(8);
  expect(after.milestones.slice(0, 5)).toEqual(before.milestones);
  expect(after.deliverables.slice(0, 5)).toEqual(before.deliverables);
  expect(crmTasks()).toEqual(manualTasks);
  fireEvent.click(button('编辑阶段：上线验收'));
  change('阶段截止', '2027-01-08');
  expect(screen.getByRole('dialog')).toHaveTextContent('4 天');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存修改' }));
  expect(st().projects[0].milestones.find((m) => m.title === '上线验收')?.date).toBe('2027-01-08');
  expect(st().projects[0].deadline).toBe('2027-01-04');
});

it('长期 CRM 只画真实阶段条，任务、交付按各自日期提醒，菜单栏切到有截止日的项目', async () => {
  useSandglassStore.setState({ projects: [], tasks: [], focusSessions: [] });
  const today = todayIso();
  const p = await st().addProject({ title: 'CRM', startDate: shiftIso(today, -4), templateId: 'dev' });
  await st().addTask({ title: '核对客户导入字段', projectId: p.id, dueDate: today });
  render(<CalendarView />);
  expect(screen.getByText('未设项目截止日')).toBeVisible();
  expect(screen.queryByTitle(/^项目计划 /)).toBeNull();
  expect(screen.getByTitle(new RegExp(p.milestones[0].startDate + ' ~ ' + today))).toBeVisible();
  const stats = computeTodayStats(st().tasks, [p], [], 5);
  expect(stats.totalCount).toBe(1);
  expect(deliverableDigest([p], today)?.body).toContain('需求文档与原型');
  const settings = { ...st().settings, statusBar: { ...st().settings.statusBar, pinnedDdlProjectId: p.id, showTodayProgress: false } };
  const context = (projects: Project[]) =>
    buildStatusBarContext(settings, st().timer, stats, projects, st().tasks).rest;
  expect(context([p])).toBe('');
  expect(context([p, { ...p, id: 'other', title: '论文', deadline: shiftIso(today, 3) }])).toBe('论文 3d');
});

function openPhases() {
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
}

it.each([true, false])('项目 A 有显式选中记录=%s：MCP 创建 B 保留追加草稿，用户创建 C 才切换', async (selected) => {
  const a = st().projects[0];
  useSandglassStore.setState({ projects: [a], selectedProjectId: selected ? a.id : null });
  renderStudio();
  openPhases();
  fireEvent.click(button('阶段管理'));
  fireEvent.click(button('从模板追加'));
  choose('功能迭代');
  change('起始日', '2028-04-05');
  change('阶段名称前缀', 'v1.1');
  await act(async () => { await handleAgentRequest('create_project', { title: '后台项目 B' }); });
  expect(st().selectedProjectId).toBe(a.id);
  expect(screen.getByRole('dialog')).toHaveTextContent(a.title);
  expect(screen.getByRole('combobox', { name: '阶段模板' })).toHaveTextContent('功能迭代');
  expect(screen.getByLabelText('起始日')).toHaveValue('2028-04-05');
  expect(screen.getByLabelText('阶段名称前缀')).toHaveValue('v1.1');
  fireEvent.click(button('确认追加'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const after = st().projects.find((p) => p.id === a.id)!;
  expect(after.milestones).toHaveLength(a.milestones.length + 3);
  expect(after.milestones).toContainEqual(expect.objectContaining({ title: 'v1.1 · 方案', startDate: '2028-04-05' }));
  expect(st().projects.find((p) => p.title === '后台项目 B')).toMatchObject({ milestones: [], deliverables: [] });
  fireEvent.click(button('新建项目'));
  change('项目名称', '手动项目 C');
  fireEvent.click(button('创建项目'));
  await waitFor(() => expect(st().selectedProjectId).toBe(st().projects.find((p) => p.title === '手动项目 C')!.id));
});

it('新建和设置双向校验项目日期；清空起始日不入库，明确清除截止日后重载仍为空', async () => {
  const p = { ...st().projects[0], startDate: '2028-02-01', deadline: '2028-02-20' };
  useSandglassStore.setState({ projects: [p], persist: initial.persist });
  renderStudio();
  fireEvent.click(button('新建项目'));
  change('项目名称', '校验日期');
  fireEvent.click(button('分类与日期'));
  change('起始日', p.startDate);
  change('项目截止日期', '2028-01-20');
  const message = screen.getByRole('alert').textContent;
  expect(message).toMatch(/截止.*起始/);
  expect(button('创建项目')).toBeDisabled();
  await expect(st().addProject({ title: '日期无效', startDate: p.startDate, deadline: '2028-01-20' })).rejects.toThrow(message!);
  fireEvent.click(button('取消'));
  fireEvent.click(screen.getByRole('tab', { name: '资料与设置' }));
  const stored = async () => {
    await st().flushPersist(true);
    return (await sandglassRepository.load()).projects.find((item) => item.id === p.id);
  };
  await st().persist();
  change('项目截止日期', '2028-01-20');
  expect(st().projects[0].deadline).toBe(p.deadline);
  expect(screen.getByRole('alert')).toHaveTextContent(message!);
  expect(await stored()).toMatchObject({ startDate: p.startDate, deadline: p.deadline });
  change('项目截止日期', p.deadline);
  change('起始日期', '2028-02-21');
  expect(screen.getByRole('alert')).toHaveTextContent(message!);
  expect(await stored()).toMatchObject({ startDate: p.startDate, deadline: p.deadline });
  change('起始日期', '');
  expect(screen.getByText('起始日期：请填日期')).toHaveAttribute('role', 'alert');
  expect(st().projects[0].startDate).toBe(p.startDate);
  await act(async () => { await st().updateProject(p.id, { startDate: '' }); });
  expect(await stored()).toMatchObject({ startDate: p.startDate, deadline: p.deadline });
  change('起始日期', '2028-02-02');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(button('清除截止日'));
  expect(await stored()).toMatchObject({ startDate: '2028-02-02', deadline: null });
});

it.each(['新增', '编辑'])('%s阶段填反日期时保留输入；跨过项目截止日 5 天可以保存', (mode) => {
  const p = { ...st().projects[0], deadline: '2028-02-20' };
  useSandglassStore.setState({ projects: [p] });
  renderStudio();
  openPhases();
  fireEvent.click(button('阶段管理'));
  const editing = mode === '编辑';
  fireEvent.click(editing ? screen.getAllByRole('button', { name: /^编辑阶段：/ })[0] : button('新增阶段'));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByPlaceholderText(/阶段名称/), { target: { value: '二月验收' } });
  change('阶段开始', '2028-02-15');
  change('阶段截止', '2028-02-08');
  const save = within(dialog).getByRole('button', { name: editing ? '保存修改' : '添加阶段' });
  fireEvent.click(save);
  expect(st().projects[0].milestones).toEqual(p.milestones);
  expect(within(dialog).getByRole('alert')).toHaveTextContent(/开始/);
  expect(screen.getByLabelText('阶段开始')).toHaveValue('2028-02-15');
  expect(screen.getByLabelText('阶段截止')).toHaveValue('2028-02-08');
  change('阶段截止', '2028-02-25');
  expect(within(dialog).getByRole('status')).toHaveTextContent('相差 5 天');
  fireEvent.click(save);
  expect(st().projects[0].milestones).toHaveLength(p.milestones.length + (editing ? 0 : 1));
  expect(st().projects[0].milestones).toContainEqual(expect.objectContaining({ title: '二月验收', startDate: '2028-02-15', date: '2028-02-25' }));
  expect(st().projects[0].deadline).toBe(p.deadline);
});

it('从模板追加的选择器获得初始焦点，首尾循环，Esc 分两层退出并回到入口', () => {
  renderStudio();
  openPhases();
  fireEvent.click(button('阶段管理'));
  const opener = button('从模板追加');
  opener.focus();
  fireEvent.click(opener);
  const selector = screen.getByRole('combobox', { name: '阶段模板' });
  const close = button('关闭弹窗');
  expect(selector).toHaveFocus();
  for (const control of [close, selector, button('取消'), button('确认追加')]) {
    expect(control).toHaveAttribute('tabindex', '0');
  }
  close.focus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(button('取消')).toHaveFocus();
  fireEvent.keyDown(button('取消'), { key: 'Tab' });
  expect(close).toHaveFocus();
  selector.focus();
  fireEvent.keyDown(selector, { key: 'Enter' });
  expect(selector).toHaveAttribute('aria-expanded', 'true');
  fireEvent.keyDown(selector, { key: 'Escape' });
  expect(selector).toHaveAttribute('aria-expanded', 'false');
  expect(selector).toHaveFocus();
  fireEvent.keyDown(selector, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(opener).toHaveFocus();
});

it.each([
  { manual: '#学习', next: '不用模板', expected: '学习', uncategorized: false },
  { manual: '', next: '不用模板', expected: '', uncategorized: false },
  { manual: '#学习', next: '论文写作与投稿', expected: '论文', uncategorized: false },
  { manual: '#学习', next: '论文写作与投稿', expected: '', uncategorized: true },
])('分类从系统开发交付切到 $next，手选「$manual」，最后选未分类=$uncategorized，重载为「$expected」', async ({ manual, next, expected, uncategorized }) => {
  useSandglassStore.setState({ persist: initial.persist });
  renderStudio();
  fireEvent.click(button('新建项目'));
  change('项目名称', '按最后一次选择保存');
  choose('系统开发交付');
  fireEvent.click(button('分类与日期'));
  if (manual) fireEvent.click(button(manual));
  choose(next);
  if (next === '论文写作与投稿') expect(button('#论文')).toHaveAttribute('aria-pressed', 'true');
  if (uncategorized) fireEvent.click(button('未分类'));
  fireEvent.click(button('创建项目'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await st().flushPersist(true);
  const saved = (await sandglassRepository.load()).projects.find((p) => p.title === '按最后一次选择保存');
  expect(saved?.tag).toBe(expected);
});
