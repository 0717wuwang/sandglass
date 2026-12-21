/**
 * R6 覆盖前的安全备份：备份写不成就不执行导入、清空、换成演示数据；
 * 写成的备份能原样恢复。备份文件用内存里的 Map 模拟 Rust 的 backups 目录。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { IDLE_TIMER, timerService } from '../platform/timerService';
import { backupService } from '../platform/backupService';
import { useSandglassStore } from '../store/useSandglassStore';

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

const files = new Map<string, string>();
let failBackup = false;
const DISK_FULL = '写入备份失败：No space left on device (os error 28)';

const seed = createSeedSnapshot(new Date(2026, 11, 1, 10));
const initialStore = useSandglassStore.getState();
const store = () => useSandglassStore.getState();

/** 点掉确认框：清空、换成演示数据都要先确认 */
async function confirming<T>(run: () => Promise<T>): Promise<T> {
  const pending = run();
  await vi.waitFor(() => expect(store().confirmDialog).not.toBeNull());
  store().resolveConfirm(true);
  return pending;
}

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  files.clear();
  failBackup = false;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { name?: string; contents?: string }) => {
    if (cmd === 'timer_get') return IDLE_TIMER;
    if (cmd === 'timer_unconfirmed') return [];
    if (cmd === 'backup_write') {
      if (failBackup) throw DISK_FULL;
      files.set(args!.name!, args!.contents!);
      return args!.name;
    }
    if (cmd === 'backup_read') return files.get(args!.name!);
    return undefined;
  });
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  useSandglassStore.setState({ ...seed, phase: 'ready' });
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
  useSandglassStore.setState(initialStore, true);
});

describe('R6 覆盖前的安全备份', () => {
  it.each(['clearAllData', 'resetDemoData'] as const)('%s 不覆盖正在计时、已暂停或尚未补记的专注', async action => {
    const timer = timerService();
    const active = { ...IDLE_TIMER, startedAt: 123, taskId: seed.tasks[0].id };
    vi.spyOn(timer, 'get').mockResolvedValueOnce({ ...active, running: true }).mockResolvedValueOnce(active);
    for (let i = 0; i < 2; i++) {
      expect(await confirming(store()[action])).toBe(false);
      expect(store().toast).toContain('专注');
    }
    expect(files.size).toBe(0);
    vi.spyOn(timer, 'unconfirmed').mockResolvedValueOnce([{
      id: 'late', mode: 'stopwatch', taskId: seed.tasks[0].id, startedAt: 123, endedAt: 60123, elapsedSeconds: 60,
      distractions: 0, distractionReasons: [], auto: false,
    }]);
    expect(await confirming(store()[action])).toBe(false);
    expect(store().projects).toBe(seed.projects);
    expect(sandglassRepository.save).not.toHaveBeenCalled();
  });

  it('迁移交付材料前只为同一旧快照备份一次，原始 JSON 和写入失败可核对', async () => {
    const list = vi.spyOn(backupService, 'list').mockImplementation(async () =>
      Array.from(files, ([name, contents]) => ({ name, size: contents.length, modifiedMs: Date.now() })));
    const raw = JSON.stringify({ projects: [{ deliverables: [{ linkUrl: 'https://crm.test/', localPath: '/tmp/old.pdf' }] }] });
    await Promise.all([backupService.beforeMaterials(raw, 123), backupService.beforeMaterials(raw, 123)]);
    await backupService.beforeMaterials(raw, 123);
    const [name] = files.keys();
    expect(name).toMatch(/^before-materials-.*-123\.json$/);
    expect(files.get(name)).toBe(raw);
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'backup_write')).toHaveLength(1);
    failBackup = true;
    await expect(backupService.beforeMaterials(raw, 124)).rejects.toBe(DISK_FULL);
    expect([...files.keys()]).toEqual([name]);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('菜单栏队列读取失败时保留原数据，恢复后可以重试', async () => {
    vi.mocked(sandglassRepository.readOps).mockRejectedValueOnce(new Error('队列暂不可读'));
    const before = store().tasks;
    expect(await confirming(() => store().clearAllData())).toBe(false);
    expect(store().toast).toContain('队列暂不可读');
    expect(store().tasks).toBe(before);
    expect(sandglassRepository.save).not.toHaveBeenCalled();
    expect(await confirming(() => store().clearAllData())).toBe(true);
  });

  it('备份写盘时主窗口改了笔记：取消本次覆盖，保留新内容', async () => {
    const note = store().notes[0];
    vi.spyOn(backupService, 'safety').mockImplementationOnce(async () => {
      await store().updateNote(note.id, { title: '备份期间的新标题' });
    });
    expect(await confirming(() => store().clearAllData())).toBe(false);
    expect(store().toast).toContain('备份期间数据有更新');
    expect(store().notes.find((n) => n.id === note.id)?.title).toBe('备份期间的新标题');
    await store().flushPersist(true);
  });

  it('导入时备份写不成：不导入，说明原因，当前数据和数据库都不动', async () => {
    failBackup = true;
    const before = store().projects;

    const res = await store().importSnapshot({ projects: [], tasks: [] });

    expect(res.ok).toBe(false);
    expect(res.error).toContain('没能先备份当前数据');
    expect(res.error).toContain('No space left on device');
    expect(store().projects).toBe(before);
    expect(sandglassRepository.save).not.toHaveBeenCalled();
  });

  it('清空、换成演示数据时备份写不成：不执行，提示原因，当前数据和数据库都不动', async () => {
    failBackup = true;
    for (const [run, verb] of [
      [() => store().clearAllData(), '没有清空'],
      [() => store().resetDemoData(), '没有换成演示数据'],
    ] as const) {
      const before = { projects: store().projects, tasks: store().tasks, notes: store().notes };

      expect(await confirming(run)).toBe(false);

      expect(store().toast).toContain(verb);
      expect(store().toast).toContain('No space left on device');
      expect({ projects: store().projects, tasks: store().tasks, notes: store().notes }).toEqual(before);
      expect(store().projects).toBe(before.projects);
      expect(sandglassRepository.save).not.toHaveBeenCalled();
    }
  });

  it('清空后用刚写的那份备份恢复，读回清空前的项目和笔记', async () => {
    const { projects, notes } = store();
    expect(notes.length).toBeGreaterThan(0);

    expect(await confirming(() => store().clearAllData())).toBe(true);
    expect(store().projects).toEqual([]);
    const name = [...files.keys()].find((n) => n.startsWith('before-clear-'))!;
    expect(name).toBeDefined();

    const res = await store().importSnapshot(JSON.parse(files.get(name)!));
    expect(res).toEqual({ ok: true });
    expect(store().projects).toEqual(projects);
    expect(store().notes.map((n) => [n.id, n.title, n.content])).toEqual(notes.map((n) => [n.id, n.title, n.content]));
  });

  it('浏览器预览没有备份功能：清空照常执行', async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    expect(await confirming(() => store().clearAllData())).toBe(true);
    expect(store().projects).toEqual([]);
    expect(invokeMock).not.toHaveBeenCalledWith('backup_write', expect.anything());
  });
});
