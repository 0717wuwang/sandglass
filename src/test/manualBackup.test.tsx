import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { timerService } from '../platform/timerService';
import { AutoBackupList } from '../components/AutoBackupList';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { useSandglassStore } from '../store/useSandglassStore';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
const initial = useSandglassStore.getState();
// 计时用独立内存后端，文件 IPC 由每条用例的临时目录承接。
const clock = timerService();
const seed = createSeedSnapshot(new Date(2026, 11, 5));
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sandglass-manual-'));
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  invoke.mockImplementation(async (command: string, args: { name: string; contents: string }) => {
    if (command === 'backup_write') return writeFile(join(dir, args.name), args.contents);
    if (command === 'backup_read') return readFile(join(dir, args.name), 'utf8');
    if (command === 'backup_list') return Promise.all((await readdir(dir)).map(async (name) => {
      const info = await stat(join(dir, name));
      return { name, size: info.size, modifiedMs: info.mtimeMs };
    }));
  });
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  useSandglassStore.setState({ ...seed, timer: await clock.reset(), phase: 'ready', requestConfirm: vi.fn().mockResolvedValue(true) });
});

afterEach(async () => {
  cleanup();
  await clock.reset();
  await useSandglassStore.getState().flushPersist(true);
  vi.useRealTimers();
  useSandglassStore.setState(initial, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

it('拒绝跨项目重复笔记 ID 的备份，当前正文与历史均保留', async () => {
  const original = useSandglassStore.getState().notes;
  const note = seed.notes[0];
  const other = { ...note, projectId: seed.projects[1].id, content: '另一份正文' };
  const result = await useSandglassStore.getState().importSnapshot({ ...seed, notes: [note, other] });
  expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/笔记.*重复/) });
  expect(useSandglassStore.getState().notes).toBe(original);
});

it('旧工作台里已有重复笔记标识时，恢复不会覆盖另一项目', async () => {
  const note = seed.notes[0];
  const notes = [note, { ...note, projectId: seed.projects[1].id, content: '另一个项目' }];
  useSandglassStore.setState({ notes });
  await useSandglassStore.getState().updateNote(note.id, { content: '恢复的旧稿', versions: [] });
  expect(useSandglassStore.getState().notes).toEqual(notes);
  expect(useSandglassStore.getState().toast).toMatch(/笔记.*重复/);
});

it('从设置保存到临时目录，在已展开的列表找到新备份，改名后恢复原项目和任务', async () => {
  render(<AutoBackupList buttonClassName="" />);
  fireEvent.click(screen.getByRole('button', { name: '查看与恢复' }));
  fireEvent.click(screen.getByRole('button', { name: '立即备份' }));
  await screen.findByText('手动备份');
  expect(screen.getByText(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)).toBeVisible();
  useSandglassStore.setState({ projects: seed.projects.map((p) => ({ ...p, title: '备份后的项目' })), tasks: [] });
  fireEvent.click(screen.getByRole('button', { name: '恢复' }));
  await waitFor(() => expect(useSandglassStore.getState().toast).toMatch(/^已恢复/));
  expect(useSandglassStore.getState().requestConfirm).toHaveBeenCalledOnce();
  expect(useSandglassStore.getState().projects).toEqual(seed.projects);
  expect(useSandglassStore.getState().tasks).toEqual(seed.tasks);
  expect((await readdir(dir)).some((name) => name.startsWith('before-import-'))).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: '立即备份' }));
  await waitFor(() => expect(screen.getAllByText('手动备份')).toHaveLength(2));
});

it('文件写入失败时提示原因，并允许重试', async () => {
  await rm(dir, { recursive: true });
  render(<AutoBackupList buttonClassName="" />);
  fireEvent.click(screen.getByRole('button', { name: '立即备份' }));
  await waitFor(() => expect(useSandglassStore.getState().toast).toMatch(/手动备份失败.*ENOENT/));
  expect(screen.getByRole('button', { name: '立即备份' })).toBeEnabled();
});

it('取消恢复后继续原计时，再点恢复时运行或暂停都提示先结束并保存', async () => {
  const s = useSandglassStore.getState;
  await s().createManualBackup();
  let cancel!: (confirmed: boolean) => void;
  const confirm = vi.fn(() => new Promise<boolean>(resolve => { cancel = resolve; }));
  useSandglassStore.setState({ requestConfirm: confirm });
  render(<AutoBackupList buttonClassName="" />);
  fireEvent.click(screen.getByRole('button', { name: '查看与恢复' }));
  const restore = await screen.findByRole('button', { name: '恢复' });
  fireEvent.click(restore);
  await s().startFocus(seed.tasks[0].id, 'stopwatch');
  cancel(false);
  fireEvent.click(restore);
  expect(s().toast).toMatch(/先结束并保存/);
  expect(await clock.get()).toMatchObject({ running: true, taskId: seed.tasks[0].id });
  await s().setFocusRunning(false);
  fireEvent.click(restore);
  expect(s().toast).toMatch(/先结束并保存/);
  expect(confirm).toHaveBeenCalledOnce();
  expect(await clock.get()).toMatchObject({ running: false, taskId: seed.tasks[0].id });
  expect(await readdir(dir)).toHaveLength(1);
});

it('运行和暂停时恢复都保留本轮，结束后安全备份含任务归属，恢复的旧快照没有额外专注', async () => {
  const s = useSandglassStore.getState, start = new Date(2026, 11, 5, 14).getTime();
  vi.setSystemTime(start);
  await s().createManualBackup();
  const [name] = await readdir(dir);
  const old = JSON.parse(await readFile(join(dir, name), 'utf8'));
  const projectId = seed.projects[0].id;
  const task = await s().addTask({ title: '备份之后的专注', projectId });
  await s().startFocus(task.id, 'stopwatch');
  expect(await s().importSnapshot(old)).toMatchObject({ ok: false, error: expect.stringMatching(/先结束并保存/) });
  expect((await clock.get()).running).toBe(true);
  vi.setSystemTime(start + 120000);
  await s().setFocusRunning(false);
  expect((await s().importSnapshot(old)).ok).toBe(false);
  expect(await clock.get()).toMatchObject({ taskId: task.id, running: false, startedAt: start });
  expect(await readdir(dir)).toEqual([name]);
  await s().finishFocusSession();
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('临时保存失败'));
  expect((await s().importSnapshot(old)).ok).toBe(false);
  expect(s().tasks.some(t => t.id === task.id)).toBe(true);
  expect(s().focusSessions.find(f => f.taskId === task.id)?.projectId).toBe(projectId);
  expect((await s().importSnapshot(old)).ok).toBe(true);
  const safetyName = (await readdir(dir)).find(f => f.startsWith('before-import-'))!;
  const safety = JSON.parse(await readFile(join(dir, safetyName), 'utf8'));
  expect(safety.tasks).toContainEqual(expect.objectContaining({ id: task.id, projectId }));
  expect(safety.focusSessions).toContainEqual(expect.objectContaining({ taskId: task.id, projectId, durationMinutes: 2 }));
  expect(s().tasks).toEqual(old.tasks);
  expect(s().focusSessions).toEqual(old.focusSessions);
});

it('手动备份同时包含尚在防抖的主窗口修改和菜单栏已经入队的操作', async () => {
  const s = useSandglassStore.getState;
  const task = seed.tasks[0];
  await s().updateTask(task.id, { notes: '主窗口刚修改' });
  vi.mocked(sandglassRepository.readOps).mockResolvedValueOnce([{ id: 'waiting-op', kind: 'todo.add', taskId: 'from-menu', title: '来自菜单栏', at: Date.now() }]);
  await s().createManualBackup();
  const [name] = await readdir(dir);
  const saved = JSON.parse(await readFile(join(dir, name), 'utf8'));
  expect(saved.tasks).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: task.id, notes: '主窗口刚修改' }), expect.objectContaining({ id: 'from-menu', title: '来自菜单栏' }),
  ]));
});

it('安全备份正在写入时另一个窗口开始专注，恢复取消并保留新轮次与当前任务', async () => {
  const s = useSandglassStore.getState;
  const task = await s().addTask({ title: '恢复期间开始的任务', projectId: seed.projects[0].id });
  const write = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'backup_write' && args.name.startsWith('before-import-')) {
      await clock.start(task.id, 'stopwatch', 1500);
    }
    return write(cmd, args);
  });
  expect((await s().importSnapshot(seed)).ok).toBe(false);
  expect(await clock.get()).toMatchObject({ running: true, taskId: task.id });
  expect(s().tasks.find(t => t.id === task.id)).toBeDefined();
});

it('恢复期间菜单栏刚排队的已结束轮次留给原工作台补写，重试备份时保留原项目', async () => {
  const s = useSandglassStore.getState;
  const task = await s().addTask({ title: '菜单栏刚计完', projectId: seed.projects[0].id });
  const end = Date.now();
  const op = { id: 'menu-finished', kind: 'focus.record' as const, sessionId: 'menu-two-minutes', at: end,
    focus: { id: 'menu-two-minutes', taskId: task.id, mode: 'stopwatch' as const, startedAt: end - 120000, endedAt: end,
      elapsedSeconds: 120, distractions: 0, distractionReasons: [], auto: false } };
  vi.mocked(sandglassRepository.readOps).mockResolvedValueOnce([]).mockResolvedValueOnce([op]);
  expect((await s().importSnapshot(seed)).ok).toBe(false);
  expect(s().tasks).toContainEqual(expect.objectContaining({ id: task.id }));
  vi.mocked(sandglassRepository.readOps).mockResolvedValueOnce([op]);
  expect((await s().importSnapshot(seed)).ok).toBe(true);
  const names = (await readdir(dir)).filter(f => f.startsWith('before-import-'));
  const backups = await Promise.all(names.map(async name => JSON.parse(await readFile(join(dir, name), 'utf8'))));
  expect(backups).toContainEqual(expect.objectContaining({ focusSessions: expect.arrayContaining([
    expect.objectContaining({ id: op.sessionId, taskId: task.id, projectId: task.projectId, durationMinutes: 2 }),
  ]) }));
  expect(s().focusSessions).toEqual(seed.focusSessions);
});
