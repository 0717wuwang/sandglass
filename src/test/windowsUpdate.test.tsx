import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { PopoverApp } from '../components/PopoverApp';
import { UpdateButton } from '../components/UpdateButton';
import { useUpdateCheck, useUpdateStatusText, useUpdateStore } from '../hooks/useUpdateCheck';
import { desktopBridge } from '../platform/desktop';
import { fetchLatestRelease, shouldAutoCheck } from '../platform/updateService';
import { useSandglassStore } from '../store/useSandglassStore';

vi.hoisted(() => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
});
vi.mock('@tauri-apps/api/core', async original => ({ ...await original<typeof import('@tauri-apps/api/core')>(), invoke: vi.fn() }));
const rpc = vi.mocked(invoke);
const state = useUpdateStore.getState;
const version = '99.2.1';
const setup = 'Sandglass_99.2.1_x64-setup.exe';
const mockRelease = (assets: string[], status = 200) => vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ tag_name: 'v' + version, assets: assets.map(name => ({ name })) }), { status })));

beforeEach(() => {
  vi.stubEnv('DEV', false);
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: vi.fn(() => 1) });
  localStorage.removeItem('sandglass.update.lastCheck');
  vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
  rpc.mockReset().mockResolvedValue(true);
  mockRelease([setup, 'latest.json']);
  useSandglassStore.setState({ phase: 'ready', settings: { ...useSandglassStore.getState().settings, autoCheckUpdates: true } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  useUpdateStore.setState(useUpdateStore.getInitialState(), true);
  useSandglassStore.setState(useSandglassStore.getInitialState(), true);
});

it.each([
  [['latest.json', 'Sandglass_aarch64.app.tar.gz'], 200],
  [['latest.json', 'Sandglass_99.2.1_arm64-setup.exe'], 200],
  [['latest.json', 'Sandglass_99.2.0_x64-setup.exe'], 200],
  [[setup], 200],
  [[], 404],
] as const)('只有匹配正式 Windows 版本和清单才提示，缺包不声称已是最新版 %s', async (assets, status) => {
  mockRelease([...assets], status);
  for (const current of ['3.6.0', version]) {
    expect(await fetchLatestRelease(current)).toMatchObject({ status: 'unavailable', message: expect.stringContaining('Windows') });
  }
  await state().check(true);
  expect(state().banner).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  expect(shouldAutoCheck()).toBe(false);
});

it('即使存在同名 exe，原生检查没有匹配签名项时也不提示或下载', async () => {
  rpc.mockResolvedValue(false);
  await state().check(true);
  expect(state().last?.status).toBe('unavailable');
  expect(state().banner).toBeNull();
  expect(rpc).toHaveBeenCalledExactlyOnceWith('windows_update_matches', { version });
});

it('启动检查只提示，每次启动遵守间隔，手动检查和下载也分开', async () => {
  vi.useFakeTimers();
  const first = renderHook(() => useUpdateCheck(true));
  await act(() => vi.advanceTimersByTimeAsync(8100));
  expect(state().banner?.version).toBe(version);
  first.unmount();
  renderHook(() => useUpdateCheck(true));
  await act(() => vi.advanceTimersByTimeAsync(8100));
  expect(fetch).toHaveBeenCalledTimes(1);
  await state().check(true);
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['windows_update_matches', 'windows_update_matches']);
  expect((await fetchLatestRelease(version)).status).toBe('latest');
});

async function download() {
  await state().check(true);
  expect(state().phase).toBe('idle');
  await state().install();
  expect(state().phase).toBe('downloaded');
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['windows_update_matches', 'install_update']);
}

it('下载成功后用户明确选择退出安装，二次检查编辑、运行和暂停的专注及写入，落盘成功才调用原生安装', async () => {
  await download();
  const app = useSandglassStore.getState();
  const flush = vi.fn().mockResolvedValue(undefined);
  useSandglassStore.setState({ flushPersist: flush });
  const status = renderHook(useUpdateStatusText);
  render(<UpdateButton className="" />);
  const button = screen.getByRole('button', { name: '退出并安装' });
  const finish = () => act(async () => { fireEvent.click(button); });
  for (const running of [true, false]) {
    useSandglassStore.setState({ timer: { ...app.timer, startedAt: 1, running } });
    await finish();
    expect(status.result.current).toContain('专注');
  }
  useSandglassStore.setState({ timer: app.timer, taskDialog: { ...app.taskDialog, open: true } });
  await finish();
  expect(status.result.current).toContain('编辑');
  useSandglassStore.setState({ taskDialog: app.taskDialog });
  const editor = render(<div role="dialog" aria-modal="true" />);
  await finish();
  expect(status.result.current).toContain('编辑');
  editor.unmount();
  const form = render(<form data-unsaved />);
  await finish();
  expect(status.result.current).toContain('编辑');
  form.unmount();
  expect(flush).not.toHaveBeenCalled();
  flush.mockRejectedValueOnce(new Error('disk'));
  await finish();
  expect(status.result.current).toContain('保存');
  flush.mockImplementationOnce(async () => { useSandglassStore.setState({ agentAccessBusy: true }); });
  await finish();
  expect(rpc).toHaveBeenCalledTimes(2);
  useSandglassStore.setState({ agentAccessBusy: false, hasPendingWrites: () => true });
  await finish();
  expect(rpc).toHaveBeenCalledTimes(2);
  useSandglassStore.setState({ hasPendingWrites: () => false });
  await finish();
  expect(flush).toHaveBeenCalledWith(true);
  expect(rpc).toHaveBeenLastCalledWith('finish_windows_update', { version });
  expect(state().phase).not.toBe('installed');
});

it('下载中签名校验失败，不执行安装，也不显示手动下载替代校验', async () => {
  await state().check(true);
  rpc.mockRejectedValueOnce('签名校验失败');
  await state().install();
  expect(state().phase).toBe('failed');
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['windows_update_matches', 'install_update']);
  render(<UpdateButton className="" />);
  expect(screen.getByRole('button', { name: '重试更新' })).toBeInTheDocument();
});

it('快捷面板只向原生报告是否有草稿，清空待办或补记时长后解除', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  render(<PopoverApp />);
  const input = screen.getByPlaceholderText('记一条临时待办，回车保存…');
  const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  change(input, '临时内容');
  expect(rpc).toHaveBeenLastCalledWith('set_popover_draft', { dirty: true });
  change(input, ' ');
  expect(rpc).toHaveBeenLastCalledWith('set_popover_draft', { dirty: false });
  fireEvent.click(screen.getByRole('button', { name: '补记已完成' }));
  const minutes = screen.getByLabelText('补记时长（分钟）');
  change(minutes, '12');
  expect(rpc).toHaveBeenLastCalledWith('set_popover_draft', { dirty: true });
  change(minutes, '');
  expect(rpc).toHaveBeenLastCalledWith('set_popover_draft', { dirty: false });
  expect(JSON.stringify(rpc.mock.calls)).not.toContain('临时内容');
});

it('真正交接期间冻结输入和快捷键，原生启动失败后解除，允许沿用已验签包重试', async () => {
  await download();
  useSandglassStore.setState({ flushPersist: async () => {} });
  const shortcut = vi.fn();
  window.addEventListener('keydown', shortcut);
  try {
    rpc.mockImplementationOnce(async () => {
      fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
      expect(document.body.inert).toBe(true);
      throw '安装器启动失败';
    });
    await state().finish();
    expect(state().phase).toBe('downloaded');
    expect(state().error).toBe('安装器启动失败');
    expect(document.body.inert).toBeFalsy();
    expect(shortcut).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(shortcut).toHaveBeenCalledOnce();
    await state().finish();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['windows_update_matches', 'install_update', 'finish_windows_update', 'finish_windows_update']);
  } finally {
    window.removeEventListener('keydown', shortcut);
  }
});
