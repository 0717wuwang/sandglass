import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CommandPalette } from '../components/CommandPalette';
import { shiftIso, todayIso } from '../utils/date';
import { TaskDialog } from '../components/TaskDialog';
import { handleAgentRequest } from '../platform/agentService';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { applyTaskPatch } from '../domain/taskPatch';
import { useSandglassStore } from '../store/useSandglassStore';

const initialStore = useSandglassStore.getState();
const snapshot = createSeedSnapshot(new Date(2026, 10, 28, 10));
const task = { ...snapshot.tasks[0], title: '原任务', boardStatus: 'todo' as const, done: false };

beforeEach(() => {
  useSandglassStore.setState({ ...snapshot, tasks: [task], persist: async () => {} });
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initialStore, true);
});

function typeDraft(taskId?: string) {
  useSandglassStore.getState().openTaskDialog({ taskId });
  render(<TaskDialog />);
  const title = screen.getByPlaceholderText(/^具体执行任务名称/);
  fireEvent.change(title, { target: { value: '草稿标题' } });
  return title;
}

describe('任务弹窗草稿', () => {
  it('编辑时任务和项目刷新，保留已输入的标题', () => {
    const title = typeDraft(task.id);
    act(() => useSandglassStore.setState(({ projects }) => ({
      tasks: [{ ...task, actualMinutes: task.actualMinutes + 25 }],
      projects: [...projects],
    })));
    expect(title).toHaveValue('草稿标题');
  });

  it('任务换项目并改名后直接写一篇，笔记跟随保存后的任务', async () => {
    const other = snapshot.projects.find(p => p.id !== task.projectId && p.status !== 'done')!;
    typeDraft(task.id);
    fireEvent.click(screen.getByText(snapshot.projects.find(p => p.id === task.projectId)?.title ?? '所属项目'));
    fireEvent.click(screen.getByText(other.title));
    await act(async () => { fireEvent.click(screen.getByText('写一篇')); });
    const s = useSandglassStore.getState();
    expect(s.notes.find(n => n.id === s.pendingNoteId)).toMatchObject({
      title: '笔记 · 草稿标题', projectId: other.id, refs: [{ kind: 'task', id: task.id }],
    });
  });

  it('保存标题时保留其他窗口设置的完成状态', async () => {
    typeDraft(task.id);
    act(() => useSandglassStore.setState(({ tasks }) => ({
      tasks: applyTaskPatch(tasks, task.id, { boardStatus: 'done' }).tasks,
    })));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
    expect(useSandglassStore.getState().tasks.find((t) => t.id === task.id)).toMatchObject({
      title: '草稿标题', boardStatus: 'done', done: true,
    });
  });

  it('新建时项目刷新，保留已输入的标题', () => {
    const title = typeDraft();
    act(() => useSandglassStore.setState(({ projects }) => ({ projects: [...projects] })));
    expect(title).toHaveValue('草稿标题');
  });

  it('编辑中的任务被删除后保留草稿，保存时提示并关闭弹窗', async () => {
    const title = typeDraft(task.id);
    act(() => useSandglassStore.setState({ tasks: [] }));
    expect.soft(title).toHaveValue('草稿标题');
    await act(async () => { fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true }); });
    expect(useSandglassStore.getState()).toMatchObject({
      tasks: [], taskDialog: { open: false }, toast: '这条任务已经被删除了',
    });
  });

  it.each([
    { field: '开始时间', raw: '1030', expected: '10:30', metaKey: true },
    { field: '结束时间', raw: '1245', expected: '12:45', metaKey: false },
    { field: '开始时间', raw: '2500', expected: '09:00', metaKey: true },
  ])('在$field直接用保存快捷键提交 $raw，实际保存 $expected', async ({ field, raw, expected, metaKey }) => {
    useSandglassStore.setState({ tasks: [{ ...task, scheduledDate: '2026-11-28', scheduledStart: '09:00', scheduledEnd: '12:00' }] });
    useSandglassStore.getState().openTaskDialog({ taskId: task.id });
    render(<TaskDialog />);
    fireEvent.click(screen.getByRole('button', { name: /09:00/ }));
    const input = screen.getByRole('textbox', { name: field });
    input.focus();
    fireEvent.change(input, { target: { value: raw } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter', metaKey, ctrlKey: !metaKey }); });
    expect(useSandglassStore.getState().taskDialog.open).toBe(false);
    const saved = useSandglassStore.getState().tasks[0];
    expect(field === '开始时间' ? saved.scheduledStart : saved.scheduledEnd).toBe(expected);
  });

  it('已完成任务可从弹窗重新开启并继续调整', async () => {
    const done = { ...task, done: true, boardStatus: 'done' as const, completedAt: Date.now(), subtasks: [] };
    useSandglassStore.setState({ ...snapshot, tasks: [done], persist: async () => {} });
    useSandglassStore.getState().openTaskDialog({ taskId: done.id });
    render(<TaskDialog />);
    const reopen = screen.getByRole('button', { name: /重新开启/ });
    await act(async () => { fireEvent.click(reopen); });
    expect(useSandglassStore.getState().tasks.find((t) => t.id === done.id)).toMatchObject({
      done: false, boardStatus: 'doing', completedAt: null,
    });
    expect(screen.queryByRole('button', { name: /重新开启/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/^具体执行任务名称/), { target: { value: '重开后改名' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
    expect(useSandglassStore.getState().tasks.find((t) => t.id === done.id)).toMatchObject({
      title: '重开后改名', done: false, boardStatus: 'doing',
    });
  });

  it('输入法 Esc 和快捷回车保留弹窗标题草稿，普通 Esc 仍能关闭', () => {
    const title = typeDraft(task.id);
    fireEvent.keyDown(title, { key: 'Escape', isComposing: true });
    expect(useSandglassStore.getState().taskDialog.open).toBe(true);
    fireEvent.keyDown(title, { key: 'Enter', metaKey: true, keyCode: 229 });
    expect(useSandglassStore.getState().taskDialog.open).toBe(true);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(title).toHaveValue('草稿标题');
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(useSandglassStore.getState().taskDialog.open).toBe(false);
  });

  it('预约时段用 24 小时制输入：930 存成 09:30，不合法的退回原值', async () => {
    useSandglassStore.setState({ tasks: [{ ...task, scheduledDate: null, scheduledStart: null, scheduledEnd: null }] });
    useSandglassStore.getState().openTaskDialog({ taskId: task.id });
    render(<TaskDialog />);
    fireEvent.click(screen.getByRole('button', { name: /添加时段/ }));
    const start = screen.getByRole('textbox', { name: '开始时间' });
    fireEvent.change(start, { target: { value: '930' } });
    fireEvent.blur(start);
    expect(start).toHaveValue('09:30');
    const end = screen.getByRole('textbox', { name: '结束时间' });
    fireEvent.change(end, { target: { value: '25:00' } });
    fireEvent.blur(end);
    expect(end).toHaveValue('');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
    expect(useSandglassStore.getState().tasks[0]).toMatchObject({ scheduledStart: '09:30', scheduledEnd: null });
  });
});

it.each(['回到交付卡', '保存修改', '服务于', '快捷键保存'])('%s 只把本次的子步骤修改合入 Agent 已保存的任务', async entry => {
  const project = snapshot.projects[0];
  const card = project.deliverables[0];
  const steps = ['等我勾选', '等后台勾选', '请移除'].map(title => ({ id: title, title, done: false }));
  useSandglassStore.setState({ persist: initialStore.persist, projects: [project],
    tasks: [{ ...task, projectId: project.id, deliverableId: card.id, subtasks: steps }] });
  const s = useSandglassStore.getState();
  s.openTaskDialog({ taskId: task.id, origin: { label: '交付卡' } });
  render(<TaskDialog />);
  const onlyAppend = entry === '回到交付卡' || entry === '服务于';
  if (!onlyAppend) {
    fireEvent.click(screen.getByText('等我勾选').parentElement!.querySelector('button')!);
    fireEvent.click(screen.getByText('请移除').parentElement!.querySelector('[aria-label="移除子步骤"]')!);
  }
  const input = screen.getByPlaceholderText(/回车添加/);
  fireEvent.change(input, { target: { value: '我来整理反馈' } });
  await act(async () => {
    await s.toggleSubtask(task.id, '等后台勾选');
    await handleAgentRequest('add_subtasks', { task_id: task.id, steps: ['复查引文'] });
  });
  const storedSteps = async () => (await sandglassRepository.load()).tasks.find(t => t.id === task.id)!.subtasks;
  expect((await storedSteps()).map(st => st.title)).toContain('复查引文');
  await act(async () => {
    if (entry === '快捷键保存') fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    else fireEvent.click(screen.getByRole('button', { name: new RegExp(entry) }));
  });
  await s.flushPersist(true);
  expect((await storedSteps()).map(st => [st.title, st.done])).toEqual([
    ['等我勾选', !onlyAppend], ['等后台勾选', true], ...(onlyAppend ? [['请移除', false]] : []),
    ['复查引文', false], ['我来整理反馈', false],
  ]);
});

it('快捷键新建不会丢失当前编辑草稿，Tab 和倒序 Tab 在任务弹窗内循环', () => {
  render(<CommandPalette/>);
  const title = typeDraft(task.id);
  fireEvent.keyDown(title, { key: 'n', metaKey: true });
  expect.soft(title).toHaveValue('草稿标题');
  title.focus();
  fireEvent.keyDown(title, { key: 'k', metaKey: true });
  fireEvent.click(screen.getByRole('option', { name: /新建任务/ }));
  expect(title).toHaveValue('草稿标题');
  expect(title).toHaveFocus();
  const controls = screen.getByRole('dialog', { name: '编辑任务' }).querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, a[href]');
  const first = controls[0], last = controls[controls.length - 1];
  fireEvent.keyDown(title, { key: 'Tab', shiftKey: true });
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, { key: 'Tab' });
  expect(first).toHaveFocus();
});

it('重选当前项目不重置手选阶段或交付物', async () => {
  const project = snapshot.projects.find(p => p.id === task.projectId)!;
  const milestoneId = 'manual';
  const deliverableId = 'deliver';
  useSandglassStore.setState({ tasks: [{ ...task, milestoneId, deliverableId }],
    projects: [{ ...project, milestones: [{ ...project.milestones[0], done: false }, { ...project.milestones[0], id: milestoneId, title: '后期' }],
      deliverables: [{ ...project.deliverables[0], id: deliverableId, title: '配图', criteria: [], materialRefs: [] }] }] });
  typeDraft(task.id);
  fireEvent.click(screen.getByText(project.title));
  fireEvent.click(screen.getAllByText(project.title).at(-1)!);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
  expect(useSandglassStore.getState().tasks[0]).toMatchObject({ title: '草稿标题', milestoneId, deliverableId });
});

it.each([false, true])('新建只安排日期不暗加截止和时段，来自日历 %s', async calendar => {
  const get = useSandglassStore.getState;
  const tomorrow = shiftIso(todayIso(), 1);
  get().openTaskDialog(calendar ? { defaultScheduledDate: tomorrow } : undefined);
  render(<TaskDialog/>);
  fireEvent.change(screen.getByPlaceholderText(/^具体执行任务名称/), { target: { value: '明天做' } });
  if (!calendar) fireEvent.click(screen.getByRole('button', { name: '安排到明天' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '创建任务' })); });
  expect(get().tasks.find(t => t.title === '明天做')).toMatchObject({ scheduledDate: tomorrow, dueDate: null, scheduledStart: null, scheduledEnd: null });
});

it('任务弹窗的上一个/下一个状态快捷按钮逐级推进并遵守完成校验', async () => {
  const get = useSandglassStore.getState;
  const t = { ...task, subtasks: [] };
  useSandglassStore.setState({ ...snapshot, tasks: [t], persist: async () => {} });
  get().openTaskDialog({ taskId: t.id });
  render(<TaskDialog />);
  const prev = () => screen.getByRole('button', { name: '上一个状态' });
  const next = () => screen.getByRole('button', { name: '下一个状态' });
  expect(prev()).toBeDisabled();
  await act(async () => { fireEvent.click(next()); });
  expect(get().tasks[0]).toMatchObject({ boardStatus: 'doing', done: false });
  await act(async () => { fireEvent.click(prev()); });
  expect(get().tasks[0]).toMatchObject({ boardStatus: 'todo', done: false });
  await act(async () => { fireEvent.click(next()); });
  await act(async () => { fireEvent.click(next()); });
  await act(async () => { fireEvent.click(next()); });
  expect(get().tasks[0]).toMatchObject({ boardStatus: 'done', done: true });
  expect(next()).toBeDisabled();
  expect(prev()).toBeDisabled();
});
