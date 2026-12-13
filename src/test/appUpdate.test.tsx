import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from '../components/UpdateBanner';
import { UpdateButton } from '../components/UpdateButton';
import { useUpdateStore } from '../hooks/useUpdateCheck';
import { desktopBridge } from '../platform/desktop';
import * as service from '../platform/updateService';
import { useSandglassStore } from '../store/useSandglassStore';

const release = { tag_name: 'v99.1.0', assets: [{ name: 'latest.json' }], body: '改善更新体验' };
const state = useUpdateStore.getState;

function mockRelease(data = release) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(data))));
}

beforeEach(() => {
  vi.stubEnv('DEV', false);
  vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
  vi.spyOn(desktopBridge, 'openExternal').mockResolvedValue();
  vi.spyOn(service, 'installRelease').mockResolvedValue();
  vi.spyOn(service, 'restartAfterUpdate').mockResolvedValue();
  mockRelease();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  useUpdateStore.setState(useUpdateStore.getInitialState(), true);
  useSandglassStore.setState(useSandglassStore.getInitialState(), true);
});

describe('应用内更新', () => {
  it('静默检查只提示，点更新才安装，重启前先写入本机', async () => {
    const flushPersist = vi.fn().mockResolvedValue(undefined);
    useSandglassStore.setState({ flushPersist });
    await state().check(false);
    expect(service.installRelease).not.toHaveBeenCalled();
    render(<UpdateBanner />);
    fireEvent.click(screen.getByRole('button', { name: '立即更新' }));
    const restart = await screen.findByRole('button', { name: '重启生效' });
    expect(service.installRelease).toHaveBeenCalledWith('99.1.0', expect.any(Function));
    expect(desktopBridge.openExternal).not.toHaveBeenCalled();
    expect(service.restartAfterUpdate).not.toHaveBeenCalled();
    fireEvent.click(restart);
    await waitFor(() => expect(service.restartAfterUpdate).toHaveBeenCalledOnce());
    expect(flushPersist).toHaveBeenCalledWith(true);
    expect(flushPersist).toHaveBeenCalledBefore(vi.mocked(service.restartAfterUpdate));
  });

  it('跳过版本只影响静默提示，仍能手动更新', async () => {
    service.skipVersion('99.1.0');
    await state().check(false);
    expect(state().banner).toBeNull();
    render(<UpdateButton className="" />);
    fireEvent.click(screen.getByRole('button', { name: '立即更新' }));
    await waitFor(() => expect(state().phase).toBe('installed'));
  });

  it('设置点一次就检查并安装，进度同步且不能重复下载', async () => {
    let finish!: () => void;
    vi.mocked(service.installRelease).mockImplementation((_, onProgress) => new Promise((resolve) => {
      onProgress(47);
      finish = () => { onProgress(100); resolve(); };
    }));
    render(<><UpdateButton className="" /><UpdateBanner /></>);
    fireEvent.click(screen.getByRole('button', { name: '检查并更新' }));
    expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '47');
    expect(screen.getAllByRole('button', { name: '下载中' })).toHaveLength(2);
    await state().check(true);
    await state().install();
    expect(service.installRelease).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '收起' }));
    await act(async () => finish());
    expect(state()).toMatchObject({ phase: 'installed', banner: null });
    await waitFor(() => expect(screen.getByRole('button', { name: '重启生效' })).toBeEnabled());
  });

  it('验签失败保留手动入口，可重新检查并重试，保存失败不能重启', async () => {
    vi.mocked(service.installRelease).mockRejectedValueOnce('更新包签名校验失败，已停止安装');
    await state().check(true);
    render(<UpdateBanner />);
    await waitFor(() => expect(screen.getByText(/校验失败/)).toBeVisible());
    expect(screen.getByText('手动下载')).toBeVisible();
    fireEvent.click(screen.getByText('重试更新'));
    const restart = await screen.findByText('重启生效');
    useSandglassStore.setState({ flushPersist: vi.fn().mockRejectedValue(new Error('disk')) });
    fireEvent.click(restart);
    await waitFor(() => expect(screen.getByText(/已取消重启/)).toBeVisible());
    expect(service.restartAfterUpdate).not.toHaveBeenCalled();
    expect(state().phase).toBe('installed');
  });

  it('缺少更新清单、浏览器预览、开发模式均不调用安装命令', async () => {
    mockRelease({ ...release, assets: [] });
    await state().check(true);
    expect(state().banner?.canInstall).toBe(false);
    mockRelease();
    vi.mocked(desktopBridge.isDesktop).mockReturnValue(false);
    await state().check(true);
    expect(state().banner?.canInstall).toBe(false);
    vi.mocked(desktopBridge.isDesktop).mockReturnValue(true);
    vi.stubEnv('DEV', true);
    await state().check(true);
    expect(state().banner?.canInstall).toBe(false);
    expect(service.installRelease).not.toHaveBeenCalled();
  });

  it('下载失败后断网重试，错误和手动下载入口仍可见', async () => {
    vi.mocked(service.installRelease).mockRejectedValueOnce('下载失败');
    await state().check(true);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await state().check(true);
    expect(state().phase).toBe('failed');
    expect(state().error).toMatch(/连不上/);
    render(<UpdateBanner />);
    fireEvent.click(screen.getByText('手动下载'));
    expect(desktopBridge.openExternal).toHaveBeenCalledWith(service.RELEASES_URL);
  });

  it('专注时拒绝重启，结束后可直接重启，无需重复安装', async () => {
    await state().check(true);
    vi.mocked(service.restartAfterUpdate).mockRejectedValueOnce('请先结束本轮专注，再重启流沙');
    await state().restart();
    expect(state().phase).toBe('installed');
    expect(state().error).toMatch(/专注/);
    await state().restart();
    expect(service.restartAfterUpdate).toHaveBeenCalledTimes(2);
    expect(service.installRelease).toHaveBeenCalledOnce();
  });

  it('没有更新、非正式版本或断网时不下载安装', async () => {
    for (const data of [{ ...release, tag_name: 'v1.0.0' }, { ...release, draft: true }, { ...release, prerelease: true }]) {
      mockRelease(data);
      await state().check(true);
      expect(state().banner).toBeNull();
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await state().check(true);
    expect(state().last?.status).toBe('error');
    expect(service.installRelease).not.toHaveBeenCalled();
  });
});
