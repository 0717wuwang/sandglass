import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { projectRelations } from '../domain/projectRelations';
import { createSeedSnapshot } from '../data/seed';
import { buildPanorama, filterPanorama, initialBranches, type MapLayout } from '../domain/panorama';
import type { Project, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';
import { arrange } from '../views/projects/panorama/layout';
import { todayIso } from '../utils/date';

const seed = createSeedSnapshot();
const store = useSandglassStore.getState;
const initial = store();
const a: Project = { ...seed.projects[0], id: 'a', title: '主项目', status: 'active', links: [], resumeNote: '',
  localPaths: [{ id: 'file', kind: 'file', label: '样本表', path: '/tmp/data.csv' }],
  milestones: ['调研', '实验', '汇报'].map((title, i) => ({ ...seed.projects[0].milestones[0], id: 'm' + i, title, done: i === 0 })),
  deliverables: ['调研记录', '实验记录', '完整主表', '答辩稿'].map((title, i) => ({
    ...seed.projects[0].deliverables[0], title, id: 'd' + i, milestoneId: 'm' + [0, 1, 1, 2][i],
    status: i === 0 ? 'delivered' : i === 2 ? 'review' : 'in_progress',
    criteria: [{ id: 'c', title: '核对通过', checkedOn: null }], materialRefs: i > 1 ? [{ id: 'file', evidence: true }] : [],
  })),
};
const b: Project = { ...a, id: 'b', title: '上游', localPaths: [], deliverables: [
  { ...a.deliverables[0], id: 'upstream', status: 'review', title: '数据集', materialRefs: [] },
] };
const task: Task = { ...seed.tasks[0], id: 't', title: '发布表格', projectId: a.id, done: false, boardStatus: 'doing',
  milestoneId: 'm1', deliverableId: 'd2', waitingFor: null, waitingOn: null, recurrence: 'none' };
const blocked: Task = { ...task, id: 't2', title: '等另一组实验', waitingFor: '数据集',
  waitingOn: { kind: 'deliverable', projectId: b.id, id: 'upstream' } };
const downstream: Task = { ...task, id: 'other', title: '同步数据', projectId: b.id, deliverableId: null,
  waitingFor: task.title, scheduledDate: '2030-01-01', waitingOn: { kind: 'task', projectId: a.id, id: task.id } };

beforeEach(() => {
  useSandglassStore.setState({ ...seed, phase: 'ready', projects: [a, b], notes: [], tasks: [task, blocked, downstream],
    view: 'projects', selectedProjectId: a.id, persist: async () => {}, flushPersist: async () => {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

it('全景把普通等待与明确等返工分开，重新提交后解除受阻标记', () => {
  const needsFix: Project = { ...b, deliverables: b.deliverables.map(d => ({ ...d, status: 'rework' })) };
  const tasks = [blocked, { ...blocked, id: 'free', waitingOn: null }, { ...blocked, id: 'old', done: true }];
  const phases = buildPanorama(a, [a, needsFix], tasks);
  expect(filterPanorama(phases, 'waiting', '')[0].children[0].children).toHaveLength(2);
  expect(filterPanorama(phases, 'blocked', '')[0].children[0].children).toMatchObject([{ task: blocked, blocked: true }]);
  expect(phases[1].stats).toMatchObject({ blocked: 1, waiting: 1 });
  const resubmitted = buildPanorama(a, [a, b], tasks);
  expect(filterPanorama(resubmitted, 'blocked', '')).toEqual([]);
  expect(resubmitted[1].stats).toMatchObject({ blocked: 0, waiting: 2 });
});

it('任务和它服务的交付物跨阶段时，受阻路径归任务所在阶段，验收仍归交付物所在阶段', () => {
  const peer: Project = { ...b, deliverables: b.deliverables.map(d => ({ ...d, status: 'rework' })) };
  const cross = { ...blocked, milestoneId: 'm2' };
  const phases = buildPanorama(a, [a, peer], [cross]);
  const hit = filterPanorama(phases, 'blocked', '');
  expect(hit.map(p => p.phase?.id)).toEqual(['m2']);
  expect(hit[0].stats?.blocked).toBe(1);
  expect(hit[0].children[0].title).toContain('完整主表');
  expect(hit[0].children[0].tasks).toEqual([cross]);
  expect(filterPanorama(phases, 'review', '').map(p => p.phase?.id)).toEqual(['m1']);
  expect(phases[2].progress).toBe('0/1');
});

it('重复出现的任务 ID 在节点和反向等待中都只出现一次', () => {
  const phases = buildPanorama(a, [a, b], [task, task, downstream, downstream]);
  const group = phases[1].children.find(g => g.delivery?.id === task.deliverableId)!;
  expect(group.tasks).toEqual([task]);
  expect(group.children.filter(l => l.kind === 'task')).toMatchObject([{ task, waiters: [downstream] }]);
});

it('优先展开当前阶段的待验收项，复用文件有独立位置，悬空引用归到独立任务', () => {
  const loose = { ...task, id: 'loose', milestoneId: 'gone', deliverableId: 'gone' };
  const phases = buildPanorama(a, [a, b], [task, loose, downstream]);
  expect(initialBranches(phases)).toEqual(['phase:m1', 'delivery:d2']);
  expect(phases.at(-1)?.children[0].tasks).toEqual([loose]);
  const leaves = phases.flatMap(p => p.children.flatMap(g => g.children));
  expect(new Set(leaves.map(l => l.key)).size).toBe(4);
  expect(leaves.filter(l => l.kind === 'task')).toHaveLength(2);
  expect(filterPanorama(phases, 'impact', '')[0].children[0].children).toMatchObject([{ task, waiters: [downstream] }]);
  expect(buildPanorama({ ...a, milestones: [], deliverables: [] }, [a], [])).toEqual([]);
});

it.each(['down', 'side', 'outline', 'across'] as MapLayout[])('%s 全部展开 8 阶段 32 交付物时节点不相交，折叠隐藏依赖线', mode => {
  const project = { ...a, milestones: Array.from({ length: 8 }, (_, i) => ({ ...a.milestones[0], id: 'm' + i })),
    deliverables: Array.from({ length: 32 }, (_, i) => ({ ...a.deliverables[2], id: 'd' + i, milestoneId: 'm' + Math.floor(i / 4) })) };
  const tasks = Array.from({ length: 96 }, (_, i) => ({ ...task, id: 't' + i, milestoneId: 'm' + Math.floor(i / 12), deliverableId: 'd' + Math.floor(i / 3) }));
  tasks[0].waitingOn = { kind: 'task', id: 't5', projectId: a.id };
  tasks[0].waitingFor = tasks[5].title;
  tasks[0].done = false;
  const phases = buildPanorama(project, [project], tasks);
  const open = new Set(phases.flatMap(p => [p.key, ...p.children.map(g => g.key)]));
  for (const width of [360, 700, 1000]) {
    const graph = arrange(phases, open, mode, width);
    expect(graph.boxes).toHaveLength(168);
    expect(graph.edges.filter(e => e.tone === 'wait')).toHaveLength(1);
    if (mode === 'down') expect(graph.width).toBe(width);
    expect(graph.boxes.every((b, i) => b.x >= 0 && b.y >= 0 && b.x + b.w <= graph.width && b.y + b.h <= graph.height &&
      graph.boxes.slice(i + 1).every(c => c.x >= b.x + b.w || b.x >= c.x + c.w || c.y >= b.y + b.h || b.y >= c.y + c.h))).toBe(true);
  }
  open.delete('delivery:d1');
  expect(arrange(phases, open, mode, 700).edges.some(e => e.tone === 'wait')).toBe(false);
});

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const switchTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(name) }));
function choosePhase(title: string) {
  fireEvent.click(screen.getByRole('combobox', { name: '按阶段筛选' }));
  fireEvent.click(screen.getByRole('option', { name: new RegExp(title) }));
}

it('阶段列表和全景沿用任务板的阶段范围，切换查看不会推进阶段', async () => {
  const loose = { ...a.deliverables[0], id: 'loose', title: '未分配记录', milestoneId: null };
  useSandglassStore.setState({ projects: [{ ...a, deliverables: [...a.deliverables, loose] }, b] });
  render(<ProjectsView />);
  choosePhase('汇报');
  expect(screen.queryByText(task.title)).toBeNull();
  switchTab('阶段与交付');
  expect(screen.getByRole('combobox', { name: '按阶段筛选' })).toHaveTextContent('阶段3 · 汇报');
  expect(screen.getByText('答辩稿')).toBeInTheDocument();
  expect(screen.queryByText('未分配记录')).toBeNull();
  expect(screen.queryByText('实验记录')).toBeNull();
  click('新增交付物');
  expect(screen.getByRole('combobox', { name: '归属阶段' })).toHaveTextContent('阶段3 · 汇报');
  click('取消');
  click('全景');
  await screen.findByRole('button', { name: '交付详情：答辩稿' });
  expect(screen.queryByRole('button', { name: '阶段详情：实验' })).toBeNull();
  click('上一阶段');
  expect(screen.getByRole('button', { name: '交付详情：完整主表' })).toBeInTheDocument();
  expect(screen.queryByText('答辩稿')).toBeNull();
  click('下一阶段');
  click('定位当前阶段');
  expect(screen.getByRole('combobox', { name: '按阶段筛选' })).toHaveTextContent('实验');
  switchTab('任务板');
  expect(screen.getByText(task.title)).toBeInTheDocument();
  expect(store().projects[0].milestones.map(m => m.done)).toEqual([true, false, false]);
  switchTab('阶段与交付');
  choosePhase('全部阶段');
  expect(screen.getByRole('button', { name: '阶段详情：未分阶段' })).toBeInTheDocument();
});

it('任务列滚动位置按项目和阶段隔离，返回时保留', () => {
  render(<ProjectsView />);
  const lane = () => screen.getByRole('region', { name: '进行中任务' });
  lane().scrollTop = 324;
  choosePhase('实验');
  expect(lane().scrollTop).toBe(0);
  lane().scrollTop = 81;
  switchTab('阶段与交付');
  switchTab('任务板');
  expect(lane().scrollTop).toBe(81);
  choosePhase('全部阶段');
  expect(lane().scrollTop).toBe(324);
});

it('项目关系只收直接关联，区分双向等待，去掉归档、无效目标和重复资料', () => {
  const shared = { ...a.localPaths[0], id: 'copy' };
  const peer = { ...b, localPaths: [shared, { ...shared, id: 'copy2' }] };
  const archived = { ...peer, status: 'done' as const, id: 'archived' };
  const list = projectRelations(a, [a, peer, archived, { ...b, id: 'unrelated' }], [
    task, blocked, downstream, { ...blocked, id: 'old', done: true },
    { ...downstream, id: 'past', projectId: archived.id },
    { ...blocked, id: 'gone', waitingOn: { kind: 'task', projectId: peer.id, id: 'missing' } },
  ]);
  expect(list).toHaveLength(1);
  expect(list[0].needs.map(d => d.title)).toEqual(['数据集']);
  expect(list[0].supplies.map(d => d.task.title)).toEqual(['同步数据']);
  expect(list[0].shared).toHaveLength(1);
  expect(projectRelations(a, [a, b], [task, { ...blocked, done: true }])).toHaveLength(0);
});

it('只剩一个未归档项目时仍能直接打开关系图，关闭后焦点回到入口', async () => {
  useSandglassStore.setState({ projects: [a, { ...b, status: 'done' }] });
  const title = document.createElement('div');
  document.body.appendChild(title);
  try {
    render(<PageHeaderSlotsContext.Provider value={{ title, status: null, action: null }}><ProjectsView /></PageHeaderSlotsContext.Provider>);
    const entry = within(title).getByRole('button', { name: '项目关系图' });
    expect(entry).toHaveTextContent('关系图');
    expect(within(title).getByRole('button', { name: '项目总览' })).toHaveTextContent('总览');
    fireEvent.click(entry);
    const dialog = within(await screen.findByRole('dialog', { name: '多项目总览' }));
    expect(dialog.getByRole('button', { name: '项目关系' })).toHaveAttribute('aria-pressed', 'true');
    expect(dialog.getByText(/只有一个未归档项目/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: '关闭多项目总览' }));
    expect(entry).toHaveFocus();
  } finally {
    title.remove();
  }
});

it('多项目支持并排查找，查看任务和交付后都能回到原关系', async () => {
  const title = document.createElement('div');
  document.body.appendChild(title);
  try {
    render(<PageHeaderSlotsContext.Provider value={{ title, status: null, action: null }}><ProjectsView /></PageHeaderSlotsContext.Provider>);
    click('项目总览');
    const dialog = () => screen.findByRole('dialog', { name: '多项目总览' });
    const root = within(await dialog());
    fireEvent.change(root.getByLabelText('查找项目'), { target: { value: '主项目' } });
    expect(root.queryByRole('button', { name: '查看项目：上游' })).toBeNull();
    click('查看关系：主项目');
    click('在等');
    click('关联明细：上游');
    const details = root.getByRole('region', { name: '关联内容：上游' });
    details.scrollTop = 172;
    fireEvent.click(root.getByRole('button', { name: '同步数据' }));
    expect(store().taskDialog.taskId).toBe(downstream.id);
    act(() => store().openTaskDialog({ taskId: task.id, origin: {
      label: downstream.title, taskId: downstream.id, projectTarget: store().taskDialog.projectTarget,
      taskHasOrigin: store().taskDialog.fromCard,
    } }));
    act(() => store().closeTaskDialog());
    expect(store().taskDialog.taskId).toBe(downstream.id);
    expect(screen.queryByRole('dialog', { name: '多项目总览' })).toBeNull();
    act(() => store().closeTaskDialog());
    const back = within(await dialog());
    expect(back.getByRole('button', { name: '关联明细：上游' })).toHaveAttribute('aria-expanded', 'true');
    expect(back.getByRole('region', { name: '关联内容：上游' }).scrollTop).toBe(172);
    fireEvent.click(back.getByRole('button', { name: '数据集' }));
    expect(store().selectedProjectId).toBe('b');
    act(() => store().goBack());
    expect(within(await dialog()).getByRole('button', { name: '在等' })).toHaveAttribute('aria-pressed', 'true');
    click('并排看');
    expect(screen.getByLabelText('查找项目')).toHaveValue('主项目');
  } finally {
    title.remove();
  }
});

async function enter() {
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  click('全景');
  return screen.findByRole('region', { name: '全景画布' }, { timeout: 4000 });
}
it('从折叠处查到材料，清空后还原；跨排布保留父子折叠并记住布局偏好', async () => {
  const graph = await enter();
  expect(screen.getByRole('button', { name: '向下导图' })).toHaveAttribute('aria-pressed', 'true');
  click('收起：实验');
  expect(within(graph).queryByText('样本表')).toBeNull();
  const field = screen.getByRole('searchbox', { name: '查找全景' });
  fireEvent.change(field, { target: { value: '样本表' } });
  expect(within(graph).getAllByText('样本表')).toHaveLength(2);
  fireEvent.change(field, { target: { value: '不存在' } });
  click('显示全部');
  expect(within(graph).queryByText('样本表')).toBeNull();
  click('展开：实验');
  click('展开：汇报');
  for (const name of ['侧向树', '大纲', '横排']) {
    click(name);
    expect(within(graph).getByText('样本表')).toBeInTheDocument();
    expect(within(graph).getByText('答辩稿')).toBeInTheDocument();
  }
  cleanup();
  render(<ProjectsView />);
  expect(screen.getByRole('button', { name: '横排' })).toHaveAttribute('aria-pressed', 'true');
});

it('批量展开保留当前阶段的位置，等待筛选保留真实进度，退出筛选恢复滚动', async () => {
  const graph = await enter();
  Object.defineProperties(graph, { clientHeight: { value: 320 }, clientWidth: { value: 900 } });
  const top = () => parseFloat(graph.querySelector<HTMLElement>('[data-state="current"]')!.style.top) - graph.scrollTop;
  graph.scrollTop = 66;
  const previous = top();
  const choose = (name: string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name }));
    fireEvent.click(screen.getByRole('option', { name: option }));
  };
  choose('展开层级', '展开到材料和任务');
  expect(top()).toBe(previous);
  const scroll = graph.scrollTop;
  expect(scroll).toBeGreaterThan(66);
  choose('筛选全景', '在等的任务');
  expect(within(graph).getByText('交付 0/2')).toBeInTheDocument();
  expect(within(graph).getByText(/等 · 数据集 · 上游/)).toBeInTheDocument();
  expect(within(graph).queryByText(task.title)).toBeNull();
  choose('筛选全景', '全部');
  expect(graph.scrollTop).toBe(scroll);
});

it('从全景新增交付物后直接定位到新节点，不跳回列表', async () => {
  await enter();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '样本表' } });
  click('新增交付物');
  fireEvent.change(screen.getByLabelText('交付物名称'), { target: { value: '测试新交付' } });
  click('创建交付物');
  await waitFor(() => expect(store().projects[0].deliverables.some(d => d.title === '测试新交付')).toBe(true));
  expect(screen.getByRole('button', { name: '全景' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '交付详情：测试新交付' })).toHaveFocus();
});

it('适应窗口可缩至手动下限以下，恢复原始大小后仍能定位当前阶段', async () => {
  const graph = await enter();
  Object.defineProperties(graph, { clientHeight: { value: 100 }, clientWidth: { value: 900 } });
  click('适应窗口');
  expect(parseFloat((graph.firstElementChild as HTMLElement).style.height)).toBeLessThanOrEqual(100);
  expect(screen.getByRole('button', { name: '缩小全景' })).toBeDisabled();
  fireEvent.click(screen.getByTitle('恢复原始大小'));
  click('定位当前阶段');
  expect(screen.getByRole('button', { name: '阶段详情：实验' })).toHaveFocus();
  expect(screen.getByText('100%')).toBeInTheDocument();
});

it('全景一键打开材料，关闭回原处。交付详情复用同一组验收条件', async () => {
  const graph = await enter();
  const invoke = vi.fn().mockResolvedValue({ kind: 'text', text: 'step,data' });
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  const file = within(graph).getByText('样本表');
  fireEvent.click(file);
  await screen.findByText('step,data');
  click('关闭预览');
  expect(file.closest('button')).toHaveFocus();
  click('交付详情：完整主表');
  fireEvent.click(screen.getByLabelText('核对通过'));
  await waitFor(() => expect(store().projects[0].deliverables[2].criteria[0].checkedOn).toBe(todayIso()));
  click('关闭详情');
  expect(screen.getByRole('button', { name: '全景' })).toHaveAttribute('aria-pressed', 'true');
});

it('追踪跨项目等待的交付物并返回全景，保留展开、查找、缩放与滚动位置', async () => {
  const graph = await enter();
  graph.scrollTop = 620;
  graph.scrollLeft = 120;
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: blocked.title } });
  click('放大全景');
  graph.scrollTop = 87;
  click('查看等待项：数据集');
  expect(store().selectedProjectId).toBe('b');
  expect(screen.getByRole('region', { name: '数据集验收' })).toBeInTheDocument();
  act(() => store().goBack());
  expect(screen.getByRole('searchbox')).toHaveValue(blocked.title);
  expect(screen.getByText('110%')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: '全景画布' }).scrollTop).toBe(87);
  expect(screen.getByText(blocked.title)).toHaveFocus();
  click('清除查找');
  expect(screen.getByRole('region', { name: '全景画布' })).toMatchObject({ scrollTop: 620, scrollLeft: 120 });
});

it('跨项目返回后改动视角，再去列表核对，回到全景使用最新视角', async () => {
  await enter();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: blocked.title } });
  click('查看等待项：数据集');
  act(() => store().goBack());
  click('清除查找');
  click('展开：汇报');
  click('横排');
  click('放大全景');
  const graph = screen.getByRole('region', { name: '全景画布' });
  graph.scrollLeft = 160;
  graph.scrollTop = 45;
  click('列表');
  expect(screen.queryByRole('region', { name: '全景画布' })).toBeNull();
  click('全景');
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByRole('button', { name: '横排' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('110%')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '收起：汇报' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: '全景画布' })).toMatchObject({ scrollTop: 45, scrollLeft: 160 });
});

it('完成前可见影响，完成后由用户主动排到今天，保持截止日期', async () => {
  const graph = await enter();
  graph.focus();
  click(task.title + ' 的影响范围');
  expect(screen.getByText('同步数据')).toBeInTheDocument();
  click('关闭详情');
  expect(screen.getByRole('button', { name: task.title + ' 的影响范围' })).toHaveFocus();
  await act(async () => { fireEvent.click(within(graph).getByRole('checkbox', { name: task.title })); });
  expect(store().tasks[2]).toMatchObject({ waitingOn: null, scheduledDate: '2030-01-01' });
  const tools = screen.getByRole('group', { name: '全景工具栏' });
  fireEvent.click(within(tools).getByRole('button', { name: '现在可继续 1 项' }));
  click('排到今天');
  expect(store().tasks[2]).toMatchObject({ scheduledDate: todayIso(), dueDate: downstream.dueDate });
});

it('交付时可接续多项，重新受阻、归档或删除后不会继续展示', async () => {
  const other = { ...blocked, id: 'parallel' };
  useSandglassStore.setState({ tasks: [blocked, other] });
  await enter();
  await act(async () => { await store().updateDeliverable(b.id, 'upstream', { status: 'delivered', confirmIncomplete: true }); });
  expect(screen.getByText('现在可继续 2 项')).toBeInTheDocument();
  act(() => useSandglassStore.setState({ tasks: [blocked] }));
  expect(screen.queryByText(/现在可继续/)).toBeNull();
  act(() => useSandglassStore.setState({ projects: [{ ...a, status: 'done' }, b], tasks: [{ ...other, waitingOn: null, waitingFor: null }] }));
  expect(screen.queryByText(/现在可继续/)).toBeNull();
});
