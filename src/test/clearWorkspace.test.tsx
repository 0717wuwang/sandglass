import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { backupService } from '../platform/backupService';
import { IDLE_TIMER, timerService } from '../platform/timerService';
import { loadMaterialThumbnail } from '../platform/materials';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { prefKey } from '../views/fileMap/model';

const initial = store.getState();
const seed = createSeedSnapshot();
const invoke = vi.fn();
const current = 'sg.file-map.current';
const keys = [current, 'sg.file-map.aliases', prefKey('/图纸'), prefKey('D:\\图纸')];
const option = () => screen.getByRole('checkbox', { name: '同时清除文件地图记录' });

beforeEach(() => {
  store.setState({ ...seed, phase: 'ready', view: 'settings' });
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  invoke.mockReset().mockResolvedValue([]);
  vi.spyOn(timerService(), 'get').mockResolvedValue(IDLE_TIMER);
  vi.spyOn(timerService(), 'unconfirmed').mockResolvedValue([]);
  vi.spyOn(backupService, 'safety').mockResolvedValue(undefined);
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  for (const key of keys) localStorage.setItem(key, 'saved');
  localStorage.setItem('sg.ui.font', 'keep');
  render(<ConfirmDialog />);
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  vi.restoreAllMocks();
  store.setState(initial, true);
});

function open() {
  let result!: Promise<boolean>;
  act(() => { result = store.getState().clearAllData(); });
  return result;
}

async function finish(result: Promise<boolean>, action = '清空') {
  let ok: boolean | undefined;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: action }));
    ok = await result;
  });
  return ok;
}

it('清空范围包括到期事项，取消勾选不留痕，重新打开时默认保留地图', async () => {
  const cancelled = open();
  expect(screen.getByRole('alertdialog', { name: '清空工作台数据？' })).toHaveTextContent('到期事项');
  expect(option()).not.toBeChecked();
  fireEvent.click(option());
  expect(option()).toBeChecked();
  expect(await finish(cancelled, '取消')).toBe(false);
  expect(backupService.safety).not.toHaveBeenCalled();
  expect(store.getState().dueItems.length).toBeGreaterThan(0);
  const pending = open();
  expect(option()).not.toBeChecked();
  expect(await finish(pending)).toBe(true);
  expect(store.getState().dueItems).toEqual([]);
  expect(keys.map(k => localStorage.getItem(k))).toEqual(keys.map(() => 'saved'));
  expect(invoke.mock.calls.some(([name]) => name === 'file_map_roots')).toBe(false);
});

it('危险确认框内循环切换焦点，背景和复选框的回车都不会执行清空', async () => {
  const pending = open();
  const cancel = screen.getByRole('button', { name: '取消' });
  const confirm = screen.getByRole('button', { name: '清空' });
  fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
  const screenOption = screen.getByRole('checkbox', { name: '同时清除本机屏幕与键鼠统计' });
  expect(screenOption).toHaveFocus();
  fireEvent.keyDown(screenOption, { key: 'Tab', shiftKey: true });
  expect(option()).toHaveFocus();
  fireEvent.keyDown(option(), { key: 'Enter' });
  expect(store.getState().confirmDialog).toBeTruthy();
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(store.getState().confirmDialog).toBeTruthy();
  confirm.focus();
  await act(async () => { fireEvent.keyDown(confirm, { key: 'Enter' }); await pending; });
  expect(store.getState().projects).toEqual([]);
});

it('勾选后先备份和保存空工作台，再移除全部常用目录和地图偏好，保留其他偏好', async () => {
  const pending = open();
  fireEvent.click(option());
  expect(await finish(pending)).toBe(true);
  expect(backupService.safety).toHaveBeenCalledWith('clear', expect.objectContaining({ dueItems: seed.dueItems }));
  expect(sandglassRepository.save).toHaveBeenCalledWith(expect.objectContaining({ dueItems: [], projects: [] }), []);
  const i = invoke.mock.calls.findIndex(([cmd]) => cmd === 'file_map_roots');
  expect(invoke.mock.calls[i][1].operation).toBe('clear');
  expect(vi.mocked(sandglassRepository.save).mock.invocationCallOrder[0]).toBeLessThan(invoke.mock.invocationCallOrder[i]);
  for (const key of keys) expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem('sg.ui.font')).toBe('keep');
});

it.each(['备份', '保存'])('%s失败时不移除地图', async stage => {
  vi.mocked(stage === '备份' ? backupService.safety : sandglassRepository.save).mockRejectedValueOnce(new Error('写入失败'));
  const pending = open();
  fireEvent.click(option());
  expect(await finish(pending)).toBe(false);
  expect(localStorage.getItem(current)).toBe('saved');
  expect(invoke.mock.calls.some(([name]) => name === 'file_map_roots')).toBe(false);
});

it('目录清理失败时说明工作台已清空，保留地图布局', async () => {
  invoke.mockImplementation(async cmd => { if (cmd === 'file_map_roots') throw 'denied'; });
  const pending = open();
  fireEvent.click(option());
  expect(await finish(pending)).toBe(false);
  expect(store.getState().projects).toEqual([]);
  expect(store.getState().toast).toContain('工作台已清空，文件地图');
  expect(localStorage.getItem(current)).toBe('saved');
});

it('默认清空也释放缩略图，旧请求返回后不能再填充缓存', async () => {
  let done!: (value: ArrayBuffer) => void;
  const delayed = new Promise<ArrayBuffer>(resolve => { done = resolve; });
  const read = vi.fn().mockResolvedValue(new ArrayBuffer(1)).mockResolvedValueOnce(delayed);
  invoke.mockImplementation(async cmd => cmd === 'material_content' ? read() : []);
  const image = (key: string) => loadMaterialThumbnail(key, { id: '', projectId: '', root: '/图纸', relative: key }, 'image/png');
  const old = image('a');
  await image('b');
  await image('b');
  expect(read).toHaveBeenCalledTimes(2);
  expect(await finish(open())).toBe(true);
  done(new ArrayBuffer(2));
  await old;
  await image('a');
  await image('b');
  expect(read).toHaveBeenCalledTimes(4);
});

it('清除设备统计须单独勾选，工作台保存后才执行', async () => {
  const pending = open();
  const device = screen.getByRole('checkbox', { name: '同时清除本机屏幕与键鼠统计' });
  expect(device).not.toBeChecked();
  fireEvent.click(device);
  expect(await finish(pending)).toBe(true);
  expect(invoke.mock.calls.some(([cmd]) => cmd === 'screen_clear')).toBe(true);
  expect(localStorage.getItem(current)).toBe('saved');
});
