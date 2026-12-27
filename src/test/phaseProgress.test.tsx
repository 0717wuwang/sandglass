import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { computeProjectHealth } from '../domain/telemetry';
import type { Project, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';
import { PhasesPanel } from '../views/projects/PhasesPanel';
import { DeliveryCheckDialog } from '../components/DeliveryCheckDialog';

const seed = createSeedSnapshot();
const initial = useSandglassStore.getState();
const base = seed.projects[0];
const project: Project = {
  ...base, id: 'video', title: '发布视频', status: 'active', resumeNote: '',
  milestones: ['策划', '后期'].map((title, i) => ({ ...base.milestones[0], id: 'm' + i, done: !i, title })),
  deliverables: ['字幕', '主片', '封面'].map((title, i) => ({
    ...base.deliverables[0], title, id: 'd' + i, milestoneId: 'm1', status: i === 2 ? 'review' : 'delivered',
    criteria: [{ id: 'c', title: '标题清晰', checkedOn: null }], materialRefs: [],
  })),
};
const upstream: Project = { ...base, id: 'site', status: 'active', title: '官网',
  deliverables: [{ ...base.deliverables[0], id: 'capture', title: '录屏', status: 'rework' }] };
const task: Task = { ...seed.tasks[0], id: 'edit', projectId: project.id, milestoneId: 'm1', deliverableId: 'd1',
  done: false, boardStatus: 'doing', recurrence: 'none', title: '替换演示', waitingFor: '录屏',
  waitingOn: { kind: 'deliverable', projectId: upstream.id, id: 'capture' } };
const button = (name: string) => screen.getByRole('button', { name });
beforeEach(() => {
  useSandglassStore.setState({ ...seed, projects: [project, upstream], selectedProjectId: project.id, notes: [],
    tasks: [task], view: 'projects', phase: 'ready', persist: async () => {}, flushPersist: async () => {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

it('阶段列表能查看、勾选普通任务，不重复列出交付卡任务，记住管理栏开关', async () => {
  const plain = { ...task, id: 'plain', title: '校对附件', deliverableId: null, waitingFor: null, waitingOn: null };
  const loose = { ...plain, id: 'loose', title: '预约设备', milestoneId: null };
  useSandglassStore.setState({ tasks: [task, plain, loose] });
  const panel = (filter: string) => <PhasesPanel project={project} projectTasks={useSandglassStore.getState().tasks}
    focusedTarget={null} milestoneFilter={filter} />;
  const view = render(panel('m1'));
  expect(screen.queryByText(loose.title)).toBeNull();
  expect(screen.queryByRole('checkbox', { name: task.title })).toBeNull();
  expect(button('+ 添加任务')).toBeVisible();
  expect(button('阶段汇报')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: plain.title })));
  view.rerender(panel('all'));
  expect(screen.getByRole('checkbox', { name: plain.title })).toBeChecked();
  expect(button(loose.title)).toBeVisible();
  fireEvent.click(button('阶段管理'));
  view.unmount();
  render(panel('m1'));
  expect(button('新增阶段')).toBeVisible();
  fireEvent.click(button(plain.title));
  expect(useSandglassStore.getState().taskDialog?.taskId).toBe(plain.id);
});

it.each([1, 3, 20, 28])('阶段有 %i 个任务时，点阵保持等宽高，任务总数不截断', total => {
  const tasks = Array.from({ length: total }, (_, i) => ({
    ...task, id: String(i), waitingOn: null, waitingFor: null,
  }));
  render(<PhasesPanel project={project} projectTasks={tasks} focusedTarget={null} />);
  const meter = screen.getByText(`任务 0/${total}`).querySelector<HTMLElement>('[aria-hidden="true"]')!;
  const dots = meter.querySelectorAll('span');
  expect(dots).toHaveLength(Math.min(total, 20));
  expect(dots[0].style.height).toBe('6px');
  expect(meter.style.gridTemplateColumns).toBe(`repeat(${dots.length}, ${dots[0].style.height})`);
});

it('末阶段任务全部完成仍能直接验收封面，交付后仍待手动收尾', () => {
  useSandglassStore.setState({ tasks: Array.from({ length: 8 }, (_, i) => ({
    ...task, id: String(i), done: true, boardStatus: 'done', waitingFor: null, waitingOn: null,
  })) });
  useSandglassStore.setState({ pendingProjectTarget: { kind: 'tab', tab: 'board', phase: 'all' } });
  render(<ProjectsView />);
  expect(screen.getByText('任务完成 8/8')).toBeVisible();
  expect(screen.getByText('交付验收 2/3')).toBeVisible();
  expect(screen.getByText('阶段收尾 1/2')).toBeVisible();
  fireEvent.click(button('验收交付物：封面'));
  expect(useSandglassStore.getState().deliveryCheck).toEqual({ projectId: 'video', deliverableId: 'd2' });
  act(() => useSandglassStore.setState({ projects: [{ ...project,
    deliverables: project.deliverables.map(d => ({ ...d, status: 'delivered' })) }] }));
  expect(screen.getByText('交付验收 3/3')).toBeVisible();
  expect(screen.getByText('待收尾')).toBeVisible();
  expect(screen.getByLabelText('项目状态')).toHaveTextContent('推进中');
});

it('只有未完成且明确等返工的任务算受阻，重复任务不参与比例', () => {
  const tasks: Task[] = [task, task, { ...task, id: 'text', waitingOn: null },
    { ...task, id: 'stale', waitingOn: { ...task.waitingOn!, projectId: 'missing' } },
    { ...task, id: 'done', done: true, boardStatus: 'done' },
    { ...task, id: 'repeat', waitingOn: null, waitingFor: null, recurrence: 'daily' }];
  const [item] = computeProjectHealth([project, upstream], tasks, []);
  expect(item.work).toMatchObject({ blocked: 1, review: 1, waiting: 2, delivered: 2 });
  expect(item.work.phases.get('m1')).toMatchObject({ done: 1, total: 4, blocked: 1, review: 1 });
  expect(computeProjectHealth([project, { ...upstream, status: 'done' }], tasks, [])[0].work.blocked).toBe(0);
});

it('长项目可跳到最后一段、返回当前和全部，真实阶段与任务状态保持不变', () => {
  const milestones = Array.from({ length: 20 }, (_, i) => ({ ...project.milestones[1], id: 'm' + i, title: '步骤' + (i + 1), done: i === 0 }));
  useSandglassStore.setState({ projects: [{ ...project, milestones }, upstream] });
  useSandglassStore.setState({ pendingProjectTarget: { kind: 'tab', tab: 'board', phase: 'all' } });
  render(<ProjectsView />);
  const strip = within(screen.getByRole('navigation', { name: '阶段进度' }));
  const last = strip.getByRole('button', { name: /阶段20 · 步骤20/ });
  fireEvent.click(last);
  expect(screen.queryByText('替换演示')).toBeNull();
  fireEvent.click(button('回到当前阶段'));
  expect(screen.getByText('替换演示')).toBeVisible();
  expect(screen.getByLabelText('按阶段筛选')).toHaveTextContent('步骤2');
  fireEvent.click(screen.getByLabelText('按阶段筛选'));
  fireEvent.click(screen.getByRole('option', { name: '全部阶段' }));
  expect(useSandglassStore.getState().projects[0].milestones).toEqual(milestones);
  expect(useSandglassStore.getState().tasks[0].boardStatus).toBe('doing');
});

it('任务板按交付物展开任务，跨项目核对受阻原因后回到原阶段', () => {
  useSandglassStore.setState({ pendingProjectTarget: { kind: 'tab', tab: 'board', phase: 'all' } });
  render(<ProjectsView />);
  fireEvent.click(button('阶段2 · 后期'));
  fireEvent.click(button('交付 2/3'));
  const panel = within(screen.getByRole('dialog', { name: '后期的交付物' }));
  expect(panel.getByRole('button', { name: '交付清单：主片' })).toBeVisible();
  fireEvent.click(panel.getByRole('button', { name: /^主片/ }));
  expect(panel.getByText('替换演示')).toBeVisible();
  fireEvent.click(panel.getByRole('button', { name: '查看受阻原因' }));
  expect(screen.getByRole('region', { name: '录屏验收' })).toBeVisible();
  act(() => useSandglassStore.getState().goBack());
  expect(screen.getByLabelText('按阶段筛选')).toHaveTextContent('后期');
  expect(button('交付 2/3')).toHaveFocus();
  fireEvent.click(button('查看等待的交付物：录屏'));
  expect(screen.getByRole('region', { name: '录屏验收' })).toBeVisible();
  act(() => useSandglassStore.getState().goBack());
  expect(button('查看等待的交付物：录屏')).toHaveFocus();
});

it('受阻原因与任务详情的返回焦点独立', () => {
  render(<ProjectsView />);
  act(() => useSandglassStore.getState().openDeliverable(project.id, 'd1', undefined, task.id));
  expect(button('替换演示')).toHaveFocus();
  const blocked = button('受阻 · 录屏');
  fireEvent.click(blocked);
  act(() => useSandglassStore.getState().goBack());
  expect(button('受阻 · 录屏')).toHaveFocus();
});

it('单列任务板跨项目返回时重新选中原任务所在列', () => {
  useSandglassStore.setState({ tasks: [{ ...task, id: 'todo', title: '待办', boardStatus: 'todo', waitingFor: null, waitingOn: null },
    { ...task, boardStatus: 'review' }] });
  useSandglassStore.setState({ pendingProjectTarget: { kind: 'tab', tab: 'board', phase: 'all' } });
  render(<ProjectsView />);
  const tab = () => within(screen.getByRole('group', { name: '任务状态' })).getByRole('button', { name: '待验收' });
  fireEvent.click(tab());
  fireEvent.click(button('查看等待的交付物：录屏'));
  act(() => useSandglassStore.getState().goBack());
  expect(tab()).toHaveAttribute('aria-pressed', 'true');
  expect(button('查看等待的交付物：录屏')).toHaveFocus();
});

it('长列表先显示紧凑行，选中一段再展开交付物', () => {
  const milestones = Array.from({ length: 20 }, (_, i) => ({ ...project.milestones[1], id: 'm' + i, title: '步骤' + (i + 1) }));
  useSandglassStore.setState({ projects: [{ ...project, milestones }, upstream] });
  useSandglassStore.setState({ pendingProjectTarget: { kind: 'tab', tab: 'board', phase: 'all' } });
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  expect(screen.getAllByRole('button', { name: /^查看阶段：/ })).toHaveLength(20);
  expect(screen.queryByLabelText('交付物验收状态：封面')).toBeNull();
  fireEvent.click(button('查看阶段：步骤2'));
  expect(screen.getByLabelText('交付物验收状态：封面')).toHaveTextContent('待验收');
});

it('只有任务的项目不画空阶段，全部任务做完后仍由用户完成项目', () => {
  useSandglassStore.setState({ projects: [{ ...project, milestones: [], deliverables: [] }],
    tasks: [{ ...task, milestoneId: null, deliverableId: null, boardStatus: 'done', done: true, waitingFor: null, waitingOn: null }] });
  render(<ProjectsView />);
  expect(screen.getByText('任务完成 1/1')).toBeVisible();
  expect(screen.getByText('待收尾')).toBeVisible();
  expect(screen.queryByLabelText('按阶段筛选')).toBeNull();
  expect(screen.getByLabelText('项目状态')).toHaveTextContent('推进中');
});

it('没有阶段与任务时隐藏空比例', () => {
  useSandglassStore.setState({ projects: [{ ...project, milestones: [], deliverables: [] }], tasks: [] });
  render(<ProjectsView />);
  expect(screen.queryByRole('navigation', { name: '阶段进度' })).toBeNull();
  expect(screen.queryByText(/0\/0|^0%$/)).toBeNull();
});

it('工作台首屏区分同名图片，切阶段与全景保留选稿，核对前不改验收依据', async () => {
  const localPaths = ['工作稿', '发布版'].map((name, i) => ({
    id: 'pic' + i, label: '发布封面.png', kind: 'file' as const, path: '/' + name + '/封面/发布封面.png',
  }));
  const review = { ...project.deliverables[2], materialRefs: localPaths.map(p => ({ id: p.id, evidence: false })) };
  useSandglassStore.setState({ projects: [{ ...project, localPaths, deliverables: [review] }] });
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  expect(screen.getByText('工作稿/封面')).toBeVisible();
  expect(screen.getByText('发布版/封面')).toBeVisible();
  const release = () => screen.getByRole('checkbox', { name: /选择定稿.*发布版/ });
  expect(release()).not.toBeChecked();
  fireEvent.click(release());
  fireEvent.click(button('并排对照'));
  fireEvent.click(button('阶段1 · 策划'));
  expect(screen.queryByText('发布版/封面')).toBeNull();
  fireEvent.click(button('阶段2 · 后期'));
  expect(release()).toBeChecked();
  fireEvent.click(button('全景'));
  await screen.findByText('发布版/封面');
  fireEvent.click(button('收起：封面'));
  fireEvent.click(button('展开：封面'));
  expect(release()).toBeChecked();
  fireEvent.click(button('验收交付物：封面'));
  expect(useSandglassStore.getState().deliveryCheck).toMatchObject({ deliverableId: 'd2', picked: ['pic1'] });
  expect(review.materialRefs.every(m => !m.evidence)).toBe(true);
});

it('点受阻提示可同时看到返工原因和直接等待的任务，退出恢复焦点', async () => {
  const site = { ...upstream, deliverables: [{ ...upstream.deliverables[0], outcomeNote: '重录项目切换片段' }] };
  useSandglassStore.setState({ projects: [project, site], tasks: [task, { ...task, id: 'other', title: '准备预告', projectId: site.id }] });
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  const source = screen.getByRole('button', { name: /替换演示.*影响 2 项/ });
  fireEvent.click(source);
  expect(screen.getByText('重录项目切换片段')).toBeVisible();
  expect(screen.getByText('准备预告')).toBeVisible();
  fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
  expect(source).toHaveFocus();

  fireEvent.click(button('全景'));
  const graph = within(await screen.findByRole('region', { name: '全景画布' }));
  const trace = graph.getByRole('button', { name: /替换演示.*等待录屏.*影响 2 项/ });
  fireEvent.click(trace);
  expect(graph.getByText('重录项目切换片段')).toBeVisible();
  expect(graph.getByText('准备预告')).toBeVisible();
  fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
  expect(graph.getByRole('button', { name: /替换演示.*等待录屏.*影响 2 项/ })).toHaveFocus();
});

it('材料较多时只显示三份，跨项目核对原件后选稿仍在，改绑位置后不沿用旧选择', () => {
  const localPaths = ['初稿', '二稿', '三稿', '终稿'].map((folder, i) => ({
    id: 'v' + i, label: '封面.png', kind: 'file' as const, path: '/' + folder + '/封面.png',
  }));
  const review = { ...project.deliverables[2], materialRefs: localPaths.map(p => ({ id: p.id, evidence: false })) };
  const film = { ...project, localPaths, deliverables: [review] };
  useSandglassStore.setState({ projects: [film, upstream] });
  render(<ProjectsView />);
  expect(screen.getAllByRole('checkbox', { name: /选择定稿/ })).toHaveLength(3);
  fireEvent.click(button('查看其余 1 份材料'));
  fireEvent.click(screen.getByRole('checkbox', { name: /选择定稿.*终稿/ }));
  fireEvent.click(screen.getByRole('button', { name: /替换演示.*影响 1 项/ }));
  fireEvent.click(button('打开原件：录屏'));
  expect(useSandglassStore.getState().selectedProjectId).toBe(upstream.id);
  act(() => useSandglassStore.getState().goBack());
  fireEvent.click(button('查看其余 1 份材料'));
  expect(screen.getByRole('checkbox', { name: /选择定稿.*终稿/ })).toBeChecked();
  const moved = localPaths.map(m => m.id === 'v3' ? { ...m, path: '/其他/封面.png' } : m);
  act(() => useSandglassStore.setState({ projects: [{ ...film, localPaths: moved }, upstream] }));
  expect(screen.getByRole('checkbox', { name: /选择定稿.*其他/ })).not.toBeChecked();
});

it('退出交付清单或确认交付时，焦点还给对应列表或全景入口', async () => {
  render(<><ProjectsView /><DeliveryCheckDialog /></>);
  const history = button('交付清单：字幕');
  fireEvent.click(history);
  fireEvent.keyDown(button('关闭弹窗'), { key: 'Escape' });
  expect(history).toHaveFocus();
  fireEvent.click(button('全景'));
  const graph = within(await screen.findByRole('region', { name: '全景画布' }));
  const opener = graph.getByRole('button', { name: '验收交付物：封面' });
  fireEvent.click(opener);
  fireEvent.click(button('返回核对'));
  expect(opener).toHaveFocus();
});
