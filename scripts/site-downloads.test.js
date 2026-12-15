import { afterEach, expect, it, vi } from 'vitest';
import downloads from '../api/downloads.js';

const releases = 'https://github.com/Zhong0118/sandglass/releases';
const mac = releases + '/download/v4.1.2/Sandglass_4.1.2_aarch64.dmg';
const win = releases + '/download/v4.1.2/Sandglass_4.1.2_x64-setup.exe';

function mockGitHub(files, tag = 'v4.1.2') {
  vi.stubGlobal('fetch', vi.fn(async (url, { method }) => {
    if (method !== 'HEAD') throw Error('Unexpected download');
    if (url === releases + '/latest') {
      return new Response(null, { status: 302, headers: { location: releases + '/tag/' + tag } });
    }
    if (!files.includes(url)) return new Response(null, { status: 404 });
    return new Response(null, { headers: { 'content-length': '1024', 'content-disposition': 'attachment; filename=installer' } });
  }));
}

async function request(file, method = 'GET') {
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn(), redirect: vi.fn(), end: vi.fn() };
  await downloads({ method, query: { file } }, res);
  return res;
}

afterEach(() => vi.unstubAllGlobals());

it('固定下载地址跟随最新正式版，只跳到已确认的对应平台安装包', async () => {
  mockGitHub([mac, win]);
  expect((await request('dmg')).redirect).toHaveBeenCalledWith(302, mac);
  expect((await request('exe', 'HEAD')).redirect).toHaveBeenCalledWith(302, win);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('Windows 尚未上传时只开放 Mac，直接访问 EXE 退回发布页', async () => {
  mockGitHub([mac, win + '.sig']);
  expect((await request()).json).toHaveBeenCalledWith({ dmg: true, exe: false });
  expect((await request('exe')).redirect).toHaveBeenCalledWith(302, releases + '/latest');
});

it('缺少 DMG 时不提供错误链接，Windows 仍可下载', async () => {
  mockGitHub([win]);
  expect((await request()).json).toHaveBeenCalledWith({ dmg: false, exe: true });
  expect((await request('dmg')).redirect).toHaveBeenCalledWith(302, releases + '/latest');
});

it('某一平台查询超时不缓存，也不误报为缺包', async () => {
  mockGitHub([mac]);
  const head = fetch.getMockImplementation();
  fetch.mockImplementation((url, init) => url === win ? Promise.reject(new Error('timeout')) : head(url, init));
  const res = await request();
  expect(res.json).toHaveBeenCalledWith({ dmg: true, exe: null });
  expect(res.setHeader).toHaveBeenLastCalledWith('Cache-Control', 'no-store');
});

it('跳过预发布标签、无效附件与请求失败，拒绝外部跳转参数', async () => {
  mockGitHub([], 'v4.1.2-beta.1');
  expect((await request('dmg')).redirect).toHaveBeenCalledWith(302, releases + '/latest');
  expect(fetch).toHaveBeenCalledTimes(1);
  mockGitHub([win]);
  fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: releases + '/tag/v4.1.2' } }))
    .mockResolvedValueOnce(new Response('A login page'));
  expect((await request('exe')).redirect).toHaveBeenCalledWith(302, releases + '/latest');
  fetch.mockRejectedValue(new Error('timeout'));
  expect((await request('dmg')).redirect).toHaveBeenCalledWith(302, releases + '/latest');
  expect((await request('https://example.com')).status).toHaveBeenCalledWith(400);
  expect((await request('dmg', 'POST')).status).toHaveBeenCalledWith(405);
});
