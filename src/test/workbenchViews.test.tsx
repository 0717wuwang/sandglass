import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { DayPanel } from '../views/calendar/DayPanel';
import { AllTasksView } from '../views/tasks/AllTasksView';
import { ReviewArchive } from '../views/review/ReviewArchive';
import { useTaskColumns } from '../views/tasks/useTaskColumns';

const seed = createSeedSnapshot();
const p = seed.projects[0];
const t = { ...seed.tasks[0], projectId: p.id, personalTodoLane: null, done: false, dueDate: null, boardStatus: 'todo' as const };
const initial = useSandglassStore.getState();
afterEach(() => {
  cleanup();
  localStorage.clear();
  useSandglassStore.setState(initial, true);
});

it('无截止日默认收录，已完成可选，归档始终排除；状态和风险取交集', () => {
  useSandglassStore.setState({ projects: [p, { ...p, id: 'archived', status: 'done' }], tasks: [
    { ...t, id: 'none', title: '没有截止', priority: 'medium' },
    { ...t, id: 'done', title: '已交稿', done: true, boardStatus: 'done' },
    { ...t, id: 'old', title: '旧项目', projectId: 'archived' },
    { ...t, id: 'urgent', title: '紧急进行中', boardStatus: 'doing', priority: 'high', deferCount: 4 },
  ] });
  render(<AllTasksView />);
  expect(screen.getByText('没有截止')).toBeVisible();
  expect(screen.queryByText('已交稿')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '已逾期' }));
  fireEvent.click(screen.getByRole('button', { name: '已完成' }));
  expect(screen.getByRole('button', { name: '已逾期' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '已逾期' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('没有截止')).toBeNull();
  expect(screen.getByText('已交稿')).toBeVisible();
  expect(screen.queryByText('旧项目')).toBeNull();
  for (const name of ['进行中', '高优先', '顺延 3+']) fireEvent.click(screen.getByRole('button', { name }));
  expect(screen.queryByText('没有截止')).toBeNull();
  expect(screen.getByText('紧急进行中')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '待验收' }));
  expect(screen.queryByText('紧急进行中')).toBeNull();
  expect(screen.getByRole('button', { name: '进行中' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
  expect(screen.getByText('紧急进行中')).toBeVisible();
  expect(screen.getByText('没有截止')).toBeVisible();
});

it('列宽拖动预览，放下才保存；重开沿用列序，损坏偏好恢复默认', () => {
  const first = renderHook(useTaskColumns);
  act(() => first.result.current.resize('project', 1000, false));
  expect(localStorage.getItem('sandglass.taskTable.widths')).toBeNull();
  act(() => {
    first.result.current.resize('project', 1000, true);
    first.result.current.saveOrder(['title', 'due', 'project', 'status', 'priority']);
  });
  first.unmount();
  const next = renderHook(useTaskColumns);
  expect(next.result.current.widths.project).toBe(640);
  expect(next.result.current.order.slice(0, 2)).toEqual(['title', 'due']);
  localStorage.setItem('sandglass.taskTable.order', '["due","title","due","due","status"]');
  expect(renderHook(useTaskColumns).result.current.order[0]).toBe('title');
});

it('当天安排和其他期限按项分开，只有实际归属阶段的任务能展开', ({ onTestFinished }) => {
  const errors = vi.spyOn(console, 'error');
  onTestFinished(() => errors.mockRestore());
  const date = '2026-12-11';
  const phase = { ...p.milestones[0], id: 'phase', title: '验收', goal: '核对验收记录', done: false, date };
  const project = { ...p, milestones: [phase], deliverables: [{ ...p.deliverables[0], milestoneId: phase.id, title: '样稿', status: 'review' as const, targetDate: date }] };
  useSandglassStore.setState({ projects: [project, { ...project, id: 'other', title: '另一个项目' }], tasks: [
    { ...t, id: 'child', title: '校对', scheduledDate: date, milestoneId: 'phase' },
    { ...t, id: 'root', title: '项目联络', scheduledDate: date, milestoneId: null },
  ] });
  function Panel() {
    const [expanded, setExpanded] = useState<string | null>(null);
    return <DayPanel date={date} expanded={expanded} setExpanded={setExpanded} onClose={() => {}} />;
  }
  render(<Panel />);
  const plans = within(screen.getByText(/当天安排 ·/).closest('section')!);
  const branch = plans.getByRole('button', { name: '验收' });
  expect(plans.getByText('校对')).toBeVisible();
  expect(plans.getByText('项目联络')).toBeVisible();
  expect(plans.queryByText('样稿 交付')).toBeNull();
  expect(screen.getAllByText('样稿 交付')).toHaveLength(2);
  expect(screen.queryByText('验收 结束')).toBeNull();
  fireEvent.click(branch);
  expect(screen.getAllByText(/目标 · 核对验收记录/)).toHaveLength(1);
  fireEvent.click(branch);
  expect(screen.queryByText(/目标 · 核对验收记录/)).toBeNull();
  expect(errors.mock.calls.some(([message]) => String(message).includes('same key'))).toBe(false);
});

it('档案保留已归档项目的计划外产出与缺少完成日期的旧任务', () => {
  useSandglassStore.setState({ projects: [{ ...p, status: 'done' }], tasks: [
    { ...t, done: true, id: 'old', title: '旧数据', completedAt: null },
    { ...t, done: true, id: 'quick', title: '额外产出', isQuickWin: true, completedAt: new Date(2026, 11, 11).getTime() },
  ] });
  render(<ReviewArchive />);
  fireEvent.click(screen.getByRole('button', { name: '已完成任务' }));
  expect(screen.getAllByRole('heading').map((el) => el.textContent)).toEqual(['2026 年 12 月', '完成日期未记录']);
  expect(screen.getByText('额外产出')).toBeVisible();
  expect(screen.getByText('旧数据')).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '额外' } });
  expect(screen.queryByText('旧数据')).toBeNull();
});

it('历史分页内保留月份，并可从下一页搜索到完整历史里的任务', () => {
  useSandglassStore.setState({ projects: [p], tasks: Array.from({ length: 22 }, (_, i) => ({
    ...t, id: String(i), title: `归档记录${i}`, done: true, completedAt: new Date(2026, 11, i + 1).getTime(),
  })) });
  render(<ReviewArchive />);
  fireEvent.click(screen.getByRole('button', { name: '已完成任务' }));
  expect(screen.getAllByRole('button', { name: /归档记录/ })).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getAllByRole('button', { name: /归档记录/ })).toHaveLength(2);
  expect(screen.getByRole('heading', { name: '2026 年 12 月' })).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '记录5' } });
  expect(screen.getByText('归档记录5')).toBeVisible();
});


it('所选项目在任务表打开期间归档时，恢复全部项目', () => {
  const other = { ...p, id: 'other', title: '另一个项目' };
  useSandglassStore.setState({ projects: [p, other], tasks: [{ ...t, projectId: other.id, title: '继续推进' }] });
  render(<AllTasksView />);
  const picker = screen.getByRole('combobox', { name: '筛选项目' });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  try {
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole('option', { name: p.title }));
    expect(screen.queryByText('继续推进')).toBeNull();
    act(() => useSandglassStore.setState({ projects: [{ ...p, status: 'done' }, other] }));
    expect(picker).toHaveTextContent('全部项目');
    expect(screen.getByText('继续推进')).toBeVisible();
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

function mockSelectScroll() {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  return () => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); };
}

it('阶段与项目联动，跨项目可只看各自当前阶段，未分阶段不包含临时待办', ({ onTestFinished }) => {
  onTestFinished(mockSelectScroll());
  const phase = { ...p.milestones[0], id: 'phase', done: false, title: '选型' };
  const other = { ...p, id: 'p2', title: '另一个项目', milestones: [{ ...phase, id: 'other' }] };
  useSandglassStore.setState({ projects: [{ ...p, milestones: [phase] }, other], tasks: [
    { ...t, id: '1', title: '项目一', milestoneId: 'phase' }, { ...t, id: '2', title: '项目二', projectId: 'p2', milestoneId: 'other' },
    { ...t, id: '3', title: '没归阶段', milestoneId: null }, { ...t, id: '4', title: '私事', projectId: null, personalTodoLane: 'today' },
  ] });
  render(<AllTasksView />);
  function choose(name: string, label: string) {
    fireEvent.click(screen.getByRole('combobox', { name }));
    fireEvent.click(screen.getByRole('option', { name: label }));
  }
  choose('筛选阶段', '当前阶段');
  expect(screen.getByText('项目一')).toBeVisible();
  expect(screen.getByText('项目二')).toBeVisible();
  expect(screen.queryByText('没归阶段')).toBeNull();
  choose('筛选阶段', '未分阶段');
  expect(screen.queryByText(/临时待办/)).toBeNull();
  expect(screen.getByText('没归阶段')).toBeVisible();
  choose('筛选项目', p.title);
  choose('筛选阶段', '阶段1 · 选型');
  expect(screen.queryByText('没归阶段')).toBeNull();
  expect(screen.queryByRole('button', { name: '调整项目·阶段列顺序' })).toBeNull();
  choose('筛选项目', other.title);
  expect(screen.getByRole('button', { name: '调整项目·阶段列顺序' })).toBeVisible();
  expect(screen.getByRole('combobox', { name: '筛选阶段' })).toHaveTextContent('全部阶段');
  expect(screen.getByText('项目二')).toBeVisible();
});

it('任务先排序后分页，两个方向都把无截止日放在最后，表头可恢复默认排序', ({ onTestFinished }) => {
  onTestFinished(mockSelectScroll());
  const tasks = Array.from({ length: 22 }, (_, i) => ({ ...t, id: String(i), title: '行' + i,
    dueDate: i ? '2026-12-' + String(23 - i).padStart(2, '0') : null, estimatedMinutes: 25 - i }));
  useSandglassStore.setState({ projects: [p], tasks });
  const { unmount } = render(<AllTasksView />);
  const first = () => screen.getAllByRole('button', { name: /^行\d+$/ })[0].textContent;
  const sort = () => fireEvent.click(screen.getByRole('button', { name: '按截止日排序' }));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  sort();
  expect(first()).toBe('行21');
  sort();
  expect(first()).toBe('行1');
  sort();
  expect(first()).toBe('行0');
  fireEvent.click(screen.getByRole('combobox', { name: '任务排序' }));
  fireEvent.click(screen.getByRole('option', { name: '耗时最短' }));
  expect(first()).toBe('行21');
  unmount();
  render(<AllTasksView />);
  expect(first()).toBe('行21');
});

it('任务先筛选再每页显示 20 项，最后一页清空后回到有效页', () => {
  const tasks = Array.from({ length: 21 }, (_, i) => ({ ...t, id: String(i), title: `项目任务${i}`, boardStatus: 'doing' as const }));
  useSandglassStore.setState({ projects: [p], tasks });
  render(<AllTasksView />);
  expect(screen.getAllByRole('button', { name: /^项目任务/ })).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getByText('项目任务20')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '进行中' }));
  expect(screen.getByText('第 1–20 项，共 21 项')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  act(() => useSandglassStore.setState({ tasks: tasks.map((task) => task.id === '20' ? { ...task, done: true, boardStatus: 'done' } : task) }));
  expect(screen.getByText('项目任务0')).toBeVisible();
  expect(screen.queryByRole('navigation', { name: '任务表分页' })).toBeNull();
});

it('折叠的临时待办不占页，展开后和项目任务合计每页最多 20 项', () => {
  useSandglassStore.setState({ projects: [p], tasks: [
    ...Array.from({ length: 19 }, (_, i) => ({ ...t, id: String(i), title: `项目任务${i}` })),
    ...Array.from({ length: 3 }, (_, i) => ({ ...t, id: `temp${i}`, title: `随手记${i}`, projectId: null, personalTodoLane: 'today' as const })),
  ] });
  render(<AllTasksView />);
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /临时待办/ }));
  expect(screen.getByText('第 1–20 项，共 22 项')).toBeVisible();
  expect(screen.getAllByRole('button', { name: /^随手记/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getAllByRole('button', { name: /^随手记/ })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: /临时待办/ }));
  expect(screen.getByText('项目任务0')).toBeVisible();
  expect(screen.queryByRole('button', { name: '上一页' })).toBeNull();
});

it('档案可记住每页条数，月份筛选从全部记录取数并返回第一页', () => {
  const tasks = Array.from({ length: 24 }, (_, i) => ({
    ...t, done: true, id: String(i), title: `月度产出${i}`, completedAt: new Date(2026, i === 0 ? 10 : 11, i + 1).getTime(),
  }));
  useSandglassStore.setState({ projects: [p], tasks });
  const mounted = render(<ReviewArchive />);
  fireEvent.click(screen.getByRole('button', { name: '已完成任务' }));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  try {
    fireEvent.click(screen.getByRole('combobox', { name: '每页条数' }));
    expect(screen.getAllByRole('option').map((opt) => opt.textContent)).toEqual(['每页 10 条', '每页 20 条', '每页 50 条', '每页 100 条']);
    fireEvent.click(screen.getByRole('option', { name: '每页 10 条' }));
    expect(screen.getAllByRole('button', { name: /月度产出/ })).toHaveLength(10);
    mounted.unmount();
    render(<ReviewArchive />);
    expect(screen.getByRole('combobox', { name: '每页条数' })).toHaveTextContent('每页 10 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    fireEvent.click(screen.getByRole('combobox', { name: '完成月份' }));
    fireEvent.click(screen.getByRole('option', { name: '2026 年 11 月' }));
    expect(screen.getAllByRole('button', { name: /月度产出/ })).toHaveLength(1);
    expect(screen.getByText('月度产出0')).toBeVisible();
    fireEvent.click(screen.getByRole('combobox', { name: '完成月份' }));
    fireEvent.click(screen.getByRole('option', { name: '全部月份' }));
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled();
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it('返回任务表保留筛选、页码；临时待办只在有内容的页显示展开', () => {
  useSandglassStore.setState({ projects: [p], tasks: [
    ...Array.from({ length: 42 }, (_, i) => ({ ...t, id: String(i), title: '任务' + i, priority: 'high' as const })),
    { ...t, title: '取快递', priority: 'high', projectId: null, personalTodoLane: 'today' },
  ] });
  const view = render(<AllTasksView />);
  fireEvent.click(screen.getByText('高优先'));
  fireEvent.click(screen.getByText('下一页'));
  const table = () => screen.getByRole('region', { name: '跨项目任务表' });
  table().scrollTop = 210;
  view.unmount();
  render(<AllTasksView />);
  expect(screen.getByText('高优先')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('任务20')).toBeVisible();
  expect(table().scrollTop).toBe(210);
  const button = () => screen.getByRole('button', { name: /临时待办/ });
  const reveal = vi.fn();
  button().scrollIntoView = reveal;
  fireEvent.click(button());
  expect(reveal).toHaveBeenCalledWith({ block: 'start' });
  expect(screen.getByText('取快递')).toBeVisible();
  fireEvent.click(screen.getByText('上一页'));
  expect(button()).not.toHaveAttribute('aria-expanded', 'true');
  expect(table().scrollTop).toBe(0);
  fireEvent.click(button());
  expect(screen.getByText('取快递')).toBeVisible();
});

it('档案主动翻页后显示月标题，重新进入时保留页码', () => {
  useSandglassStore.setState({ projects: [p], tasks: Array.from({ length: 30 }, (_, i) => ({
    ...t, id: String(i), title: '完成记录' + i, done: true, completedAt: i,
  })) });
  const view = render(<ReviewArchive />);
  fireEvent.click(screen.getByText('已完成任务'));
  const section = screen.getByRole('region', { name: '已完成任务' });
  section.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByText('下一页'));
  expect(section.scrollIntoView).toHaveBeenCalled();
  expect(section).toHaveFocus();
  view.unmount();
  render(<ReviewArchive />);
  expect(screen.getByText('2 / 2')).toBeVisible();
});

it('任务表的等待事项保留截止信息，和首页一样从常规逾期中分开', () => {
  useSandglassStore.setState({ projects: [p], tasks: [
    { ...t, id: 'wait', title: '等校对', dueDate: '2020-01-02', waitingFor: '导师回复' },
    { ...t, id: 'late', title: '交初稿', dueDate: '2020-01-03' },
  ] });
  render(<AllTasksView />);
  expect(screen.getByText('等 · 导师回复')).toBeVisible();
  expect(screen.getByText('01-02')).toBeVisible();
  fireEvent.click(screen.getByText('已逾期'));
  expect(screen.queryByText('等校对')).toBeNull();
  expect(screen.getByText('交初稿')).toBeVisible();
});

it('任务名和项目列使用剩余宽度，手动指定的列宽不被自动分配覆盖', () => {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 1006 });
  const viewport = { current: el };
  const layout = renderHook(() => useTaskColumns(viewport));
  expect(Object.values(layout.result.current.widths).reduce((a, b) => a + b)).toBe(990);
  expect(layout.result.current.widths.title).toBeGreaterThan(400);
  act(() => layout.result.current.resize('title', 350, true));
  expect(layout.result.current.widths.title).toBe(350);
});

it('宽窗按方向键微调时不跳到固定上限，拖过旧默认宽度不弹回', () => {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 1646 });
  const viewport = { current: el };
  const layout = renderHook(() => useTaskColumns(viewport));
  const width = layout.result.current.widths.title;
  act(() => layout.result.current.resize('title', width - 16, true));
  expect(layout.result.current.widths.title).toBe(width - 16);
  layout.unmount();
  const next = renderHook(() => useTaskColumns(viewport));
  expect(next.result.current.widths.title).toBe(width - 16);
  act(() => next.result.current.resize('title', 250, false));
  expect(next.result.current.widths.title).toBe(250);
});
