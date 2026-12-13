import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import type { Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';
import { a, b, blocked, click, downstream, enter, store, task } from './panoramaFixture';

const needsFix: Project = { ...b, deliverables: b.deliverables.map(d => ({ ...d, status: 'rework', outcomeNote: '补原始数据' })) };
const escape = () => fireEvent.keyDown(window, { key: 'Escape' });
const trace = () => screen.getByRole('region', { name: '等待路径' });

it('折叠阶段一击定位受阻来源，切换排布、逐层反查并返回原视角', async () => {
  useSandglassStore.setState({ projects: [a, needsFix], tasks: [task, blocked, { ...blocked, id: 'peer', title: '对照样本' }] });
  const graph = await enter();
  click('收起：实验');
  click('放大全景');
  graph.scrollTop = 149;
  graph.scrollLeft = 64;
  click('聚焦受阻 2');
  expect(trace()).toHaveTextContent('上游');
  expect(trace()).toHaveTextContent('补原始数据');
  expect(within(graph).queryByText('样本表')).toBeNull();
  expect(within(graph).queryByText(task.title)).toBeNull();
  click('下一项');
  expect(within(graph).getByText('对照样本')).toHaveFocus();
  click('侧向树');
  expect(within(graph).getByText('对照样本')).toHaveFocus();
  click('谁在等它：数据集');
  expect(trace()).toHaveTextContent('在等它 · 2');
  expect(trace()).toHaveTextContent(blocked.title);
  escape();
  expect(trace()).toHaveTextContent('补原始数据');
  click('放大全景');
  escape();
  expect(graph).toMatchObject({ scrollTop: 149, scrollLeft: 64 });
  expect(screen.getByText('110%')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '向下导图' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '聚焦受阻 2' })).toHaveFocus();
  expect(screen.getByRole('button', { name: '展开：实验' })).toHaveAttribute('aria-expanded', 'false');
});

it('查找中按阶段聚焦待验收，关闭原交付卡再返回，保留搜索和折叠', async () => {
  const graph = await enter();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '实验记录' } });
  click('收起：实验');
  click('聚焦待验收 1');
  expect(within(graph).getByText('完整主表')).toBeInTheDocument();
  expect(within(graph).queryByText('实验记录')).toBeNull();
  click('查看验收与交付');
  expect(screen.getByRole('dialog', { name: '完整主表' })).toBeInTheDocument();
  escape();
  expect(within(graph).getByText('完整主表')).toBeInTheDocument();
  escape();
  expect(screen.getByRole('searchbox')).toHaveValue('实验记录');
  expect(screen.getByRole('button', { name: '聚焦待验收 1' })).toHaveFocus();
  expect(within(graph).queryByText('完整主表')).toBeNull();
});

it('前置对象交付后回到受阻路径，更新提示但不改原任务状态、排期或其它文字等待', async () => {
  const untouched = { ...blocked, id: 'text', waitingOn: null };
  useSandglassStore.setState({ projects: [a, needsFix], tasks: [blocked, untouched] });
  await enter();
  click('聚焦受阻 1');
  click('打开原件：数据集');
  expect(store().selectedProjectId).toBe(b.id);
  await act(async () => { await store().updateDeliverable(b.id, 'upstream', { status: 'delivered', confirmIncomplete: true }); });
  act(() => store().goBack());
  expect(trace()).toHaveTextContent('现在可继续');
  expect(store().tasks[0]).toMatchObject({ boardStatus: blocked.boardStatus, scheduledDate: blocked.scheduledDate, waitingOn: null });
  expect(store().tasks[1]).toEqual(untouched);
  escape();
  expect(screen.getByRole('button', { name: '阶段详情：实验' })).toHaveFocus();
});

it('多项目关系原图追查循环，打开任务再返回保留路径，Esc 恢复原箭头与滚动', async () => {
  const head = { ...task, waitingOn: { kind: 'task' as const, projectId: b.id, id: downstream.id }, waitingFor: downstream.title };
  useSandglassStore.setState({ tasks: [head, downstream] });
  const title = document.createElement('div');
  document.body.appendChild(title);
  try {
    render(<PageHeaderSlotsContext.Provider value={{ title, status: null, action: null }}><ProjectsView /></PageHeaderSlotsContext.Provider>);
    click('项目关系图');
    await screen.findByRole('dialog', { name: '多项目总览' });
    click('在等');
    click('关联明细：上游');
    const detail = () => screen.getByRole('region', { name: '关联内容：上游' });
    detail().scrollTop = 171;
    click('追查等待：发布表格');
    click('继续查它在等什么');
    expect(trace()).toHaveTextContent('循环等待');
    expect(within(trace()).queryByText('继续查它在等什么')).toBeNull();
    click('打开原件：同步数据');
    expect(store().taskDialog.taskId).toBe(downstream.id);
    act(() => store().closeTaskDialog());
    expect(within(trace()).getByRole('button', { name: '打开原件：同步数据' })).toHaveFocus();
    expect(trace()).toHaveTextContent('循环等待');
    escape();
    expect(trace()).toHaveTextContent('继续查它在等什么');
    escape();
    expect(detail().scrollTop).toBe(171);
    expect(screen.getByRole('button', { name: '追查等待：发布表格' })).toHaveFocus();
    expect(screen.getByRole('button', { name: '在等' })).toHaveAttribute('aria-pressed', 'true');
  } finally { title.remove(); }
});

it('文字等待和失效目标分别提示，允许回到任务里修正', async () => {
  useSandglassStore.setState({ projects: [a], tasks: [{ ...task, waitingFor: '等待邮件' }, blocked] });
  await enter();
  click('追查等待：发布表格');
  expect(trace()).toHaveTextContent('文字等待 · 等待邮件');
  expect(within(trace()).queryByText(/谁在等它/)).toBeNull();
  escape();
  click('追查等待：等另一组实验');
  expect(trace()).toHaveTextContent('原对象已失效 · 数据集');
  click('编辑等待关系');
  expect(store().taskDialog.taskId).toBe(blocked.id);
});

it('搜索后手动收起，再按回车可定位隐藏任务，清空后恢复查找前的展开', async () => {
  const graph = await enter();
  click('收起：实验');
  const field = screen.getByRole('searchbox');
  fireEvent.change(field, { target: { value: blocked.waitingFor } });
  click('收起：实验');
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(within(graph).getByText(blocked.title)).toHaveFocus();
  click('清除查找');
  expect(within(graph).queryByText(blocked.title)).toBeNull();
});

it('点击交付物的等它数字在原图反查，多跳向下查影响不会把关联任务当作等待者', async () => {
  const first = { ...downstream, waitingOn: { kind: 'deliverable' as const, projectId: a.id, id: 'd1' }, waitingFor: '实验记录' };
  const second = { ...blocked, waitingFor: first.title, waitingOn: { kind: 'task' as const, projectId: b.id, id: first.id } };
  useSandglassStore.setState({ tasks: [first, first, second, { ...task, deliverableId: 'd1' }] });
  await enter();
  click('实验记录 的影响范围');
  expect(trace()).toHaveTextContent('在等它 · 1');
  expect(trace()).toHaveTextContent('同步数据');
  expect(trace()).not.toHaveTextContent('发布表格');
  click('谁在等它：同步数据');
  expect(trace()).toHaveTextContent(second.title);
  escape();
  expect(trace()).toHaveTextContent('同步数据');
  escape();
  expect(screen.getByRole('button', { name: '实验记录 的影响范围' })).toHaveFocus();
});

it('受阻任务自己也有下游时，从任务点反查再按 Esc 先退回来源', async () => {
  const other = { ...downstream, waitingFor: blocked.title, waitingOn: { ...downstream.waitingOn!, id: blocked.id } };
  useSandglassStore.setState({ projects: [a, needsFix], tasks: [blocked, other] });
  await enter();
  click('聚焦受阻 1');
  click(blocked.title + ' 的影响范围');
  expect(trace()).toHaveTextContent(other.title);
  escape();
  expect(trace()).toHaveTextContent('补原始数据');
  escape();
  expect(screen.getByRole('button', { name: '聚焦受阻 1' })).toHaveFocus();
});

it('连续反查时点起点的影响范围会回到第一跳，不把来路误报为循环', async () => {
  const nested = { ...blocked, waitingFor: downstream.title, waitingOn: { kind: 'task' as const, id: downstream.id, projectId: b.id } };
  useSandglassStore.setState({ tasks: [task, downstream, nested] });
  await enter();
  click('发布表格 的影响范围');
  click('谁在等它：同步数据');
  expect(trace()).toHaveTextContent(nested.title);
  click('发布表格 的影响范围');
  expect(trace()).not.toHaveTextContent('循环等待');
  expect(within(trace()).getByRole('button', { name: '谁在等它：同步数据' })).toBeEnabled();
  escape();
  expect(screen.getByRole('button', { name: '发布表格 的影响范围' })).toHaveFocus();
});

it('打开原件后删除它，返回原图时仍能辨认原先的关联并修正', async () => {
  useSandglassStore.setState({ projects: [a, needsFix], tasks: [blocked], requestConfirm: async () => true });
  await enter();
  click('聚焦受阻 1');
  click('打开原件：数据集');
  await act(async () => { await store().deleteDeliverable(b.id, 'upstream'); });
  act(() => store().goBack());
  expect(store().tasks[0]).toMatchObject({ waitingOn: null, waitingFor: '数据集' });
  expect(trace()).toHaveTextContent('原对象已失效 · 数据集');
  click('编辑等待关系');
  expect(store().taskDialog.taskId).toBe(blocked.id);
});

it('从等待路径查看另一个项目的交付物，返回后聚焦原件按钮并保留滚动', async () => {
  const graph = await enter();
  click('追查等待：等另一组实验');
  graph.scrollTop = 166;
  click('打开原件：数据集');
  act(() => store().goBack());
  expect(screen.getByRole('region', { name: '全景画布' }).scrollTop).toBe(166);
  expect(within(trace()).getByRole('button', { name: '打开原件：数据集' })).toHaveFocus();
});

it('追查中的任务改到其它阶段会随之定位，移出项目则恢复完整画布', async () => {
  const graph = await enter();
  click('追查等待：等另一组实验');
  await act(async () => { await store().updateTask(blocked.id, { milestoneId: 'm2', deliverableId: null }); });
  expect(screen.getByRole('group', { name: '全景工具栏' })).toHaveTextContent('主项目 / 汇报');
  expect(graph.querySelectorAll('[data-kind="phase"]')).toHaveLength(1);
  expect(trace()).toHaveTextContent('数据集');
  act(() => useSandglassStore.setState({ tasks: [task, downstream] }));
  expect(screen.queryByRole('region', { name: '等待路径' })).toBeNull();
  expect(screen.getByRole('searchbox')).toBeInTheDocument();
  expect(graph.querySelectorAll('[data-kind="phase"]')).toHaveLength(3);
});
