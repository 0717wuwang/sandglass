import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { createSeedSnapshot } from '../data/seed';
import { computeTodayStats } from '../domain/telemetry';
import { todayIso } from '../utils/date';
import { useSandglassStore } from '../store/useSandglassStore';
import { CalendarView } from '../views/CalendarView';
import { ProjectsView } from '../views/ProjectsView';
import { AllTasksView } from '../views/tasks/AllTasksView';
import { AttentionColumn } from '../views/today/AttentionColumn';

const initial = useSandglassStore.getState();
const header = document.createElement('header');
const seed = createSeedSnapshot();
const project = seed.projects[0];
const archived = { ...seed.projects[1], status: 'done' as const };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const studio = () => render(<PageHeaderSlotsContext.Provider value={{ title: header, status: null, action: header }}>
  <ProjectsView />
</PageHeaderSlotsContext.Provider>);

beforeEach(() => {
  document.body.append(header);
  useSandglassStore.setState({ ...seed, phase: 'ready', projects: [], tasks: [], focusSessions: [], dueItems: [], persist: async () => {} });
});
afterEach(() => {
  cleanup();
  header.remove();
  useSandglassStore.setState(initial, true);
});

it('空白首页能直达项目工作台，首次建项目只有一个主操作', () => {
  useSandglassStore.setState({ view: 'today' });
  const home = render(<AttentionColumn health={[]} tasks={[]} todayStats={computeTodayStats([], [], [], 1)} lookaheadDays={3} variants={{}} />);
  fireEvent.click(button('项目工作台'));
  expect(useSandglassStore.getState().view).toBe('projects');
  home.unmount();
  studio();
  expect(screen.queryByRole('button', { name: '新建任务' })).toBeNull();
  fireEvent.click(button('新建第一个项目'));
  expect(screen.getByLabelText('项目名称')).toBeInTheDocument();
});

it('空白甘特可以去建项目，空任务表与筛选无结果分别提示', () => {
  useSandglassStore.setState({ view: 'calendar' });
  const calendar = render(<CalendarView />);
  fireEvent.click(button('项目工作台'));
  expect(useSandglassStore.getState().view).toBe('projects');
  calendar.unmount();
  render(<AllTasksView />);
  expect(screen.getByText('还没有任务')).toBeInTheDocument();
  fireEvent.click(button('高优先'));
  expect(button('清空筛选')).toBeInTheDocument();
});

it('清空项目筛选后可以继续输入，Esc 把焦点还给切换按钮', () => {
  useSandglassStore.setState({ projects: [project, archived], selectedProjectId: project.id });
  studio();
  const trigger = button(/切换项目/);
  fireEvent.click(trigger);
  const input = screen.getByRole('textbox', { name: '搜索项目' });
  fireEvent.change(input, { target: { value: '没有匹配的阶段' } });
  fireEvent.click(button('清空筛选'));
  expect(input).toHaveValue('');
  expect(input).toHaveFocus();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(trigger).toHaveFocus();
});

it('回车跳过折叠组，收起侧栏后选中项目仍在可视区', ({ onTestFinished }) => {
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll });
  onTestFinished(() => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); });
  const second = seed.projects[1];
  useSandglassStore.setState({ projects: [{ ...project, groupName: '论文' }, second], selectedProjectId: project.id });
  studio();
  fireEvent.click(button(/切换项目/));
  fireEvent.click(screen.getByTitle('论文'));
  const input = screen.getByRole('textbox', { name: '搜索项目' });
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
  expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
  fireEvent.click(button('项目列表改为竖排侧栏'));
  fireEvent.click(button('收起项目侧栏'));
  const rail = screen.getByLabelText('项目列表（已收起）');
  expect(scroll.mock.contexts.at(-1)).toBe(within(rail).getByRole('button', { name: second.title, current: true }));
});

it('甘特记住横向位置，隐藏已完成项目时收起其阶段检查', async () => {
  useSandglassStore.setState({ projects: [archived] });
  const calendar = render(<CalendarView />);
  expect(screen.getByText('所有项目都已完成')).toBeInTheDocument();
  fireEvent.click(button(/显示已完成项目/));
  const timeline = () => screen.getByRole('region', { name: '项目时间轴' });
  timeline().scrollLeft = 88;
  calendar.unmount();
  render(<CalendarView />);
  expect(timeline().scrollLeft).toBe(88);
  fireEvent.click(within(timeline()).getAllByTitle('在右侧查看和编辑这个阶段')[0]);
  expect(screen.getByLabelText('阶段检查')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/显示已完成项目/));
  expect(await screen.findByText('所有项目都已完成')).toBeInTheDocument();
  expect(useSandglassStore.getState().taskDefaults?.defaultProjectId).toBeUndefined();
});

it('翻周后每日投入仍按项目区分，显示已完成项目时补入对应点阵', () => {
  const focusSessions = [project, archived].map((p, i) => ({ ...seed.focusSessions[0], id: p.id, projectId: p.id, endedAt: Date.now(), durationMinutes: 15 + i }));
  useSandglassStore.setState({ projects: [project, archived], focusSessions });
  render(<CalendarView />);
  fireEvent.click(button('向后一周'));
  const title = (name: string, minutes: number) => name + ' · ' + todayIso() + ' · 专注 ' + minutes + 'm / 完成 0 项';
  expect(screen.getByTitle(title(project.title, 15))).toBeInTheDocument();
  expect(screen.queryByTitle(title(archived.title, 16))).toBeNull();
  fireEvent.click(screen.getByLabelText(/显示已完成项目/));
  expect(screen.getByTitle(title(archived.title, 16))).toBeInTheDocument();
});
