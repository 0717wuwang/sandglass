import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { noteLink } from '../domain/noteLinks';
import { backupService, describeBackup } from '../platform/backupService';
import { IDLE_TIMER, timerService } from '../platform/timerService';
import { useSandglassStore as store } from '../store/useSandglassStore';

const get = store.getState;
const initial = get();
const seed = createSeedSnapshot();
const project = seed.projects[0], other = seed.projects[1];
const task = seed.tasks.find(t => t.projectId === project.id && t.deliverableId && t.milestoneId)!;
const related = seed.tasks.filter(t => t.projectId === project.id);
const ref = { kind: 'task' as const, id: task.id };
const note = { ...seed.notes[0], id: 'note', projectId: project.id, refs: [ref], content: '参考 ' + noteLink(ref, '原文') };
const outside = { ...note, id: 'outside', projectId: null, content: '- [ ] ' + noteLink(ref, '保留文字', true) };
const waiter = { ...task, id: 'waiter', projectId: other.id, deliverableId: null, milestoneId: null,
  waitingOn: { ...ref, projectId: project.id }, waitingFor: '等审核', followUpDate: task.dueDate };

beforeEach(() => {
  store.setState({ ...seed, phase: 'ready', selectedProjectId: project.id, tasks: [...related, waiter], notes: [note, outside],
    settings: { ...seed.settings, statusBar: { ...seed.settings.statusBar, pinnedDdlProjectId: project.id } },
    showToast: vi.fn() });
  vi.spyOn(timerService(), 'get').mockResolvedValue(IDLE_TIMER);
  vi.spyOn(timerService(), 'unconfirmed').mockResolvedValue([]);
  vi.spyOn(backupService, 'available').mockReturnValue(true);
  vi.spyOn(backupService, 'safety').mockResolvedValue(undefined);
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  render(<ConfirmDialog />);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  store.setState(initial, true);
});

function open() {
  let pending!: Promise<boolean>;
  act(() => { pending = get().deleteProject(project.id); });
  return pending;
}
async function finish(pending: Promise<boolean>, label = '删除项目') {
  let result!: boolean;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }));
    result = await pending;
  });
  return result;
}
const tasks = () => screen.getByRole('checkbox', { name: /任务/ });
const notes = () => screen.getByRole('checkbox', { name: /笔记/ });

it('默认删除本项目任务和子步骤，保留笔记原文、跨项目等待说明、历史专注和其他项目', async () => {
  const pending = open();
  expect(screen.getByRole('alertdialog')).toHaveTextContent(project.milestones.length + ' 个阶段');
  expect(screen.getByRole('alertdialog')).toHaveTextContent(project.deliverables.length + ' 个交付物');
  expect(tasks()).toHaveTextContent(related.length + ' 个任务');
  expect(tasks()).toBeChecked();
  expect(notes()).not.toBeChecked();
  expect(await finish(pending)).toBe(true);
  expect(backupService.safety).toHaveBeenCalledWith('project', expect.objectContaining({
    projects: seed.projects, tasks: [...related, waiter], notes: [note, outside],
  }));
  expect(describeBackup('before-project-2026-12-22-101010-025.json').kind).toBe('删除项目前');
  expect(get().projects).toEqual(seed.projects.slice(1));
  expect(get().tasks).toEqual([{ ...waiter, waitingOn: null }]);
  expect(get().notes).toMatchObject([{ content: '参考 原文', projectId: null, refs: [] }, { content: '- [ ] 保留文字', refs: [] }]);
  expect(get().focusSessions).toEqual(seed.focusSessions);
  expect(get().selectedProjectId).toBe(other.id);
  expect(get().settings.statusBar.pinnedDdlProjectId).toBeNull();
  expect(sandglassRepository.save).toHaveBeenCalledWith(expect.objectContaining({ tasks: get().tasks, notes: get().notes }), []);
});

it('取消后按默认值重新打开，键盘可逐项选择保留任务、删除本项目笔记', async () => {
  const first = open();
  fireEvent.click(tasks());
  fireEvent.click(notes());
  expect(await finish(first, '取消')).toBe(false);
  expect(backupService.safety).not.toHaveBeenCalled();
  const pending = open();
  expect(tasks()).toBeChecked();
  expect(notes()).not.toBeChecked();
  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
  expect(notes()).toHaveFocus();
  fireEvent.keyDown(notes(), { key: 'Tab', shiftKey: true });
  expect(tasks()).toHaveFocus();
  fireEvent.keyDown(tasks(), { key: 'Enter' });
  expect(get().confirmDialog).not.toBeNull();
  fireEvent.click(tasks());
  fireEvent.click(notes());
  expect(await finish(pending)).toBe(true);
  expect(get().tasks.find(t => t.id === task.id)).toEqual({ ...task, projectId: null, milestoneId: null, deliverableId: null });
  expect(get().notes).toEqual([outside]);
});

it('删除阶段只解绑本项目的任务和交付物，同 ID 的其他项目阶段不受影响', async () => {
  const copy = { ...other, milestones: project.milestones };
  const unrelated = { ...waiter, milestoneId: task.milestoneId };
  store.setState({ projects: [project, copy], tasks: [task, unrelated], requestConfirm: async () => true });
  expect(await get().deleteMilestone(project.id, task.milestoneId!)).toBe(true);
  expect(get().tasks).toEqual([{ ...task, milestoneId: null }, unrelated]);
  expect(get().projects[1]).toEqual(copy);
  expect(get().projects[0].deliverables).toHaveLength(project.deliverables.length);
  expect(get().projects[0].deliverables.some(d => d.milestoneId === task.milestoneId)).toBe(false);
});

it('桌面备份失败不删除任何内容，也不发起副本清理', async () => {
  vi.mocked(backupService.safety).mockRejectedValueOnce(new Error('磁盘空间不足'));
  const before = get();
  expect(await finish(open())).toBe(false);
  expect(get().projects).toBe(before.projects);
  expect(get().tasks).toBe(before.tasks);
  expect(get().notes).toBe(before.notes);
  expect(get().showToast).toHaveBeenCalledWith(expect.stringContaining('磁盘空间不足'));
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('确认期间任务被等量换入时重新确认，保留新任务', async () => {
  const pending = open();
  const replacement = { ...task, id: 'a-new-id' };
  store.setState({ tasks: get().tasks.map(t => t === task ? replacement : t) });
  expect(await finish(pending)).toBe(false);
  expect(get().tasks).toContain(replacement);
  expect(get().projects).toContain(project);
  expect(backupService.safety).not.toHaveBeenCalled();
});

it('确认后备份期间新增笔记或快捷面板写入时不会继续删除', async () => {
  const added = { ...note, id: 'added' };
  vi.mocked(backupService.safety).mockImplementationOnce(async () => {
    store.setState({ notes: [added, ...get().notes] });
  });
  const pending = open();
  fireEvent.click(notes());
  expect(await finish(pending)).toBe(false);
  expect(get().notes).toContain(added);
  vi.mocked(sandglassRepository.readOps).mockResolvedValueOnce([]).mockResolvedValueOnce([
    { id: 'queued', kind: 'task.done', taskId: task.id, done: true, at: Date.now() },
  ]);
  expect(await finish(open())).toBe(false);
  expect(get().projects).toContain(project);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('暂停的本项目专注阻止删除，其他项目正在专注时可以删除且不打断它', async () => {
  const paused = { ...IDLE_TIMER, taskId: task.id, accumulatedMs: 1000, startedAt: Date.now() };
  vi.mocked(timerService().get).mockResolvedValueOnce(paused);
  expect(await finish(open())).toBe(false);
  expect(backupService.safety).not.toHaveBeenCalled();
  const running = { ...paused, taskId: waiter.id, running: true, resumedAt: Date.now() };
  vi.mocked(timerService().get).mockResolvedValue(running);
  store.setState({ timer: running });
  expect(await finish(open())).toBe(true);
  expect(get().timer).toBe(running);
  expect(get().tasks.find(t => t.id === running.taskId)).toBeDefined();
});

it('无关联任务或笔记时不显示空选项，按 Esc 不备份也不提交', async () => {
  store.setState({ tasks: [waiter], notes: [outside] });
  const pending = open();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(await pending).toBe(false);
  expect(backupService.safety).not.toHaveBeenCalled();
  expect(get().projects).toContain(project);
});

it('单独删除交付物保留阶段、任务、笔记和其他项目，移除失效的接续入口', async () => {
  const id = task.deliverableId!;
  const p = { ...project, resumeDeliverableId: id };
  const unrelated = { ...waiter, deliverableId: id };
  store.setState({ projects: [p, other], tasks: [task, unrelated], requestConfirm: async () => true });
  expect(await get().deleteDeliverable(p.id, id)).toBe(true);
  expect(get().projects[0].resumeDeliverableId).toBeNull();
  expect(get().projects[0].milestones).toEqual(p.milestones);
  expect(get().tasks).toEqual([{ ...task, deliverableId: null }, unrelated]);
  expect(get().notes).toEqual([note, outside]);
});
