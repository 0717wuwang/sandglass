import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { FileMapView } from '../views/FileMapView';
import { createSeedSnapshot } from '../data/seed';
import { checkChild, adoptCheck, useMapChecks } from '../views/fileMap/useMapChecks';
import { indexUsage, keyOf, rootsFor, visibleRows, initial } from '../views/fileMap/model';

const project = createSeedSnapshot().projects[0];
const folder = { id: 'folder', kind: 'folder' as const, path: '/实验', label: '实验资料' };
const row = (name: string, folder = false) => ({ name, relative: name, folder, modified: 1 });
const invoke = vi.fn();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  invoke.mockReset();
});

it('目录子文件只用已加载的大小与时间，缓存按来源、绑定和项目隔离，未读取不报一致', () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const usage = { project, item: folder, cards: [] };
  const a = { ...row('图纸.pdf'), source: 'pathA', size: 200 };
  const b = { ...a, source: 'pathB' };
  const path = '/实验/一/图纸.pdf';
  const second = '/实验/二/图纸.pdf';
  expect(checkChild(usage, path, a).status).toBe('ok');
  expect(checkChild(usage, second, b).status).toBe('ok');
  const newer = { ...a, modified: 111 };
  const result = checkChild(usage, path, newer);
  expect(result.label).toContain('可能有变动');
  expect(checkChild(usage, path, newer).status).toBe('updated');
  expect(checkChild(usage, second, b).status).toBe('ok');
  expect(checkChild({ ...usage, project: { ...project, id: 'other' } }, path, newer).status).toBe('ok');
  expect(checkChild({ ...usage, item: { ...folder, id: 'other' } }, path, newer).status).toBe('ok');
  expect(checkChild(usage, path, row('图纸.pdf')).status).toBe('unavailable');
  expect(adoptCheck({ ...usage, child: true, result })).toBe(true);
  expect(checkChild(usage, path, newer).status).toBe('ok');
  expect(invoke).not.toHaveBeenCalled();
});

it('600 个已加载文件分批核对，按项目筛选和切换目录不另开文件或扫描未展开分支', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const p = { ...project, localPaths: [folder] };
  const other = { ...p, id: 'second' };
  const roots = rootsFor(['/实验', '/实验二'], [p, other]).roots;
  const usage = indexUsage([p, other]);
  const files = Array.from({ length: 600 }, (_, i) => ({ ...row(i + '.txt'), size: 2, source: 'p' + i }));
  const branches = new Map([['', { entries: [...files, row('未展开', true)], more: false, partial: false, offset: 601 }]]);
  const map = renderHook(({ dir, id }) => useMapChecks(roots.get(keyOf(dir))!, branches, usage, '', id),
    { initialProps: { dir: '/实验', id: p.id } });
  await waitFor(() => expect(map.result.current.checks.size).toBe(600));
  expect(map.result.current.checks.get('444.txt')?.[0].project.id).toBe(p.id);
  map.rerender({ dir: '/实验', id: other.id });
  await waitFor(() => expect(map.result.current.checks.get('444.txt')?.[0].project.id).toBe(other.id));
  map.rerender({ dir: '/实验二', id: other.id });
  await waitFor(() => expect(map.result.current.checks.size).toBe(0));
  expect(invoke).not.toHaveBeenCalled();
});

it('只核对已列全目录中移走的绑定文件，类型变为目录也能在变动中找到', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const paths = ['移走.txt', '目录.txt', '分页/还有.txt', '未展开/未知.txt'].map(name =>
    ({ id: name, label: name, path: '/实验/' + name, kind: 'file' as const }));
  const p = { ...project, localPaths: [folder, ...paths] };
  const root = rootsFor(['/实验'], [p]).roots.get(keyOf('/实验'))!;
  const usage = indexUsage([p]);
  const entries = [row('目录.txt', true), row('分页', true), row('未展开', true)];
  const branches = new Map([
    ['', { entries, more: false, partial: false, offset: 3 }],
    ['分页', { entries: [], more: true, partial: false, offset: 0 }],
  ]);
  invoke.mockImplementation(async (_cmd, { target }) => {
    if (target.id === '移走.txt') throw 'missing';
    return { source: target.id, stamp: null, sha256: null };
  });
  const map = renderHook(() => useMapChecks(root, branches, usage, ''));
  await waitFor(() => expect(map.result.current.checks.size).toBe(2));
  const { checks } = map.result.current;
  expect(checks.get('移走.txt')?.[0].result.status).toBe('missing');
  expect(checks.get('目录.txt')?.[0].result.status).toBe('changed');
  expect(invoke).toHaveBeenCalledTimes(2);
  const { rows, hits } = visibleRows(root, branches, initial, usage, { query: '', kind: 'all', linked: true, changesOnly: true }, [], checks);
  expect(hits).toBe(2);
  expect(rows.some(r => r.name.includes('移走.txt') && r.action === 'notice')).toBe(true);
  expect(rows.some(r => r.name === '目录.txt' && r.folder)).toBe(true);
});

it('采用一项基准不会重读其他直接绑定的原件', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const files = Array.from({ length: 24 }, (_, i) => row('报告' + i + '.txt'));
  const p = { ...project, localPaths: files.map(({ name }) =>
    ({ id: name, label: name, path: '/实验/' + name, kind: 'file' as const })) };
  const root = rootsFor(['/实验'], [p]).roots.get(keyOf('/实验'))!;
  const usage = indexUsage([p]);
  const branches = new Map([['', { entries: files, more: false, partial: false, offset: files.length }]]);
  let sha256 = 'first';
  invoke.mockImplementation(async (_cmd, { target }) => ({ source: target.id, stamp: { size: 3, modified: 2 }, sha256 }));
  const map = renderHook(() => useMapChecks(root, branches, usage, ''));
  const first = () => map.result.current.checks.get(files[0].name)?.[0];
  await waitFor(() => expect(first()?.result.status).toBe('ok'));
  sha256 = 'later';
  act(() => map.result.current.invalidate());
  await waitFor(() => expect(first()?.result.status).toBe('updated'));
  invoke.mockClear();
  act(() => map.result.current.acknowledge(first()!));
  await waitFor(() => expect(first()?.result.status).toBe('ok'));
  expect(invoke.mock.calls.every(([, { target }]) => target.id === files[0].name)).toBe(true);
  expect(map.result.current.checks.get(files[1].name)?.[0].result.status).toBe('updated');
});

it('按项目核对共用原件，采用新基准只消除当前项目提示，重查不消除另一个项目提示', async () => {
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  onTestFinished(() => { HTMLElement.prototype.scrollIntoView = scroll; });
  const before = store.getState();
  onTestFinished(() => store.setState(before, true));
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
  const item = { id: 'file', label: '核验数据', kind: 'file' as const, path: '/实验/数据.md' };
  const other = { ...project, title: '第二个项目', id: 'other', localPaths: [{ ...item, label: '另一名称' }] };
  store.setState({ ...createSeedSnapshot(), view: 'files', phase: 'ready', flushPersist: async () => {},
    projects: [{ ...project, localPaths: [item] }, other] });
  let sha256 = 'a';
  invoke.mockImplementation(async cmd => {
    if (cmd === 'file_map_roots') return ['/实验'];
    if (cmd === 'probe_material') return { source: 'key', stamp: { size: 2, modified: 100 }, sha256 };
    return { kind: 'directory', entries: [row('数据.md'), row('无关.txt')], more: false, partial: false };
  });
  render(<FileMapView/>);
  await click('数据.md');
  expect(await screen.findAllByText('已记录当前版本信息')).toHaveLength(2);
  sha256 = 'b';
  await click('目录操作');
  await click('刷新目录');
  expect(await screen.findAllByText('内容已更新')).toHaveLength(2);
  await click('只看项目相关');
  fireEvent.click(screen.getByRole('combobox', { name: '筛选关联项目' }));
  fireEvent.click(await screen.findByRole('option', { name: project.title }));
  await click('只看有变动');
  expect(screen.queryByTitle('/实验/无关.txt')).toBeNull();
  await click('以此版为基准');
  await waitFor(() => expect(screen.queryByTitle('/实验/数据.md')).toBeNull());
  fireEvent.click(screen.getByRole('combobox', { name: '筛选关联项目' }));
  fireEvent.click(await screen.findByRole('option', { name: other.title }));
  expect(await screen.findByText('内容已更新')).toBeVisible();
  expect(screen.getByText('另一名称')).toBeInTheDocument();
  expect(invoke.mock.calls.filter(([cmd]) => cmd === 'inspect_material')).toHaveLength(2);
});
