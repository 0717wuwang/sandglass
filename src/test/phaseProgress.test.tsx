import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { computeProjectHealth } from '../domain/telemetry';
import type { Project, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';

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

it('末阶段任务全部完成仍能直接验收封面，交付后仍待手动收尾', () => {
  useSandglassStore.setState({ tasks: Array.from({ length: 8 }, (_, i) => ({
    ...task, id: String(i), done: true, boardStatus: 'done', waitingFor: null, waitingOn: null,
  })) });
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
  render(<ProjectsView />);
  fireEvent.click(button('阶段2 · 后期'));
  fireEvent.click(button('交付 2/3'));
  const panel = within(screen.getByRole('dialog', { name: '后期的交付物' }));
  fireEvent.click(panel.getByRole('button', { name: /主片/ }));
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
