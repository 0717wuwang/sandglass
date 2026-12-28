import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import type { LocalResource } from '../domain/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { FileMapView } from '../views/FileMapView';
import { LocalMaterial } from '../views/projects/LocalMaterial';
import { arrange } from '../views/fileMap/layout';
import { indexUsage, initial, keyOf, kindOf, pathAt, prefKey, rootsFor, visibleRows, type Row } from '../views/fileMap/model';

const seed = createSeedSnapshot();
const card = { ...seed.projects[0].deliverables[0], title: '阶段报告', materialRefs: [], status: 'review' as const };
const project = { ...seed.projects[0], title: '论文项目', localPaths: [] as LocalResource[], deliverables: [card] };
const doc: LocalResource = { id: 'file', kind: 'file', path: '/实验/结果/数据.md', label: '核验数据' };
const folder: LocalResource = { id: 'folder', kind: 'folder', path: '/实验', label: '实验资料' };
const bound = { ...project, localPaths: [doc] };
const target = { projectId: project.id, id: doc.id };
const row = (name: string, folder = false) => ({ name, relative: name, folder, modified: 1 });
const listing = (...entries: ReturnType<typeof row>[]) => ({ kind: 'directory', entries, more: false, partial: false });
const state = store.getState, before = state();
const invoke = vi.fn();
async function click(name: string) {
  const button = await screen.findByRole('button', { name });
  await act(async () => { fireEvent.click(button); });
}
const header = document.createElement('div');
const show = () => render(<PageHeaderSlotsContext.Provider value={{ title: null, status: null, action: header }}>
  <FileMapView/><ConfirmDialog/>
</PageHeaderSlotsContext.Provider>);

beforeEach(() => {
  document.body.append(header);
  store.setState({ ...seed, projects: [project], notes: [], view: 'files', phase: 'ready', persist: async () => {}, flushPersist: async () => {} });
  invoke.mockReset().mockImplementation(async (name, options) => {
    if (name === 'file_map_roots') return ['/实验', '/实验二'];
    if (name === 'delivery_stamp') return { size: 12, modified: 1 };
    if (options.action === 'list') return options.target.relative ? listing(row('数据.md')) : listing(row('结果', true), row('旧稿', true));
    return { kind: 'text', text: '# 实验摘要', truncated: false };
  });
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
});
afterEach(() => {
  cleanup();
  header.remove();
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  store.setState(before, true);
});

it('跨盘、同名前缀、不同大小写和隐藏路径不扩大目录范围，优先使用最近的已绑定上级', () => {
  const item = { ...doc, path: 'd:\\研究 1\\实验\\记录.md' };
  const p = { ...project, localPaths: [item] };
  const dirs = ['C:\\研究 1', 'D:\\研究', 'D:\\研究 1\\实验二'];
  expect(rootsFor(dirs, [p], target).locate).toEqual({ key: keyOf(item.path), relative: '' });
  const { locate } = rootsFor([...dirs, 'D:\\研究 1', 'D:/研究 1/实验'], [p], target);
  expect(locate).toEqual({ key: keyOf('D:/研究 1/实验'), relative: '记录.md' });
  expect(pathAt('d:\\研究 1', '实验/记录.md')).toBe(item.path);
  expect(pathAt('/工作', 'a\\b.md')).toBe('/工作/a\\b.md');
  expect(rootsFor(['/实验'], [{ ...bound, localPaths: [{ ...doc, path: '/实验/.hidden/a' }] }], target).locate?.relative).toBe('');
  expect(rootsFor(['/Data'], [{ ...bound, localPaths: [{ ...doc, path: '/data/a' }] }], target).locate?.relative).toBe('');
});

it('两个项目共用目录时，定位和换址保留入口项目的绑定及名称', () => {
  const other = { ...project, id: 'other', localPaths: [folder] };
  const current = { ...project, localPaths: [{ ...folder, id: 'B', label: '投稿附件' }] };
  const fromB = { projectId: project.id, id: 'B' };
  const key = keyOf(folder.path);
  const { roots, locate } = rootsFor([], [other, current], fromB);
  expect(locate).toEqual({ key, relative: '' });
  expect(roots.get(key)).toMatchObject({ ...fromB, name: '投稿附件' });
  expect(rootsFor([folder.path], [other, current], fromB).roots.get(key)?.mapRoot).toBe(true);
});

it('首次进地图等待用户选根目录，不自动读取示例项目或导入的目录', async () => {
  store.setState({ projects: seed.projects });
  invoke.mockResolvedValueOnce([]);
  show();
  await screen.findByRole('button', { name: '添加目录' });
  expect(invoke.mock.calls.map(([name]) => name)).toEqual(['file_map_roots']);
  expect(screen.getByLabelText('选择项目目录')).toBeInTheDocument();
});

it('新用户不需要项目也能添加目录，取消系统选择不会生成入口', async () => {
  store.setState({ projects: [] });
  invoke.mockResolvedValueOnce([]).mockResolvedValueOnce(null).mockResolvedValueOnce(['/实验']);
  show();
  await click('添加目录');
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  await click('添加目录');
  await screen.findByText('结果');
  expect(state().projects).toEqual([]);
  expect(invoke.mock.calls.map(([name]) => name)).toEqual(['file_map_roots', 'file_map_roots', 'file_map_roots', 'inspect_material']);
});

it('目录逐层读取，切换视图、预览和切换常用目录后恢复原节点', async () => {
  show();
  await click('展开结果');
  await click('数据.md');
  expect(invoke.mock.calls.filter(([name]) => name === 'inspect_material').map(([, args]) => args.target.relative)).toEqual(['', '结果']);
  await click('预览');
  expect(invoke.mock.calls.at(-1)?.[1].target).toMatchObject({ mapRoot: true, relative: '结果/数据.md' });
  await screen.findByRole('heading', { name: '实验摘要' });
  await click('关闭预览');
  await click('侧向树');
  await click('大纲');
  await click('切换目录');
  fireEvent.click(await screen.findByTitle('/实验二'));
  await screen.findByRole('button', { name: '展开结果' });
  expect(screen.queryByText('数据.md')).toBeNull();
  await click('切换目录');
  fireEvent.click(within(await screen.findByRole('dialog', { name: '切换目录' })).getByTitle('/实验'));
  await screen.findByRole('heading', { name: '数据.md' });
  expect(screen.getByRole('button', { name: '大纲' })).toHaveAttribute('aria-pressed', 'true');
});

it('已加载条目跨折叠搜索，展示同名文件不同父目录，清空后恢复手动收起', async () => {
  show();
  await click('展开结果');
  await screen.findByText('数据.md');
  await click('收起结果');
  await click('展开旧稿');
  await screen.findByText('数据.md');
  const search = screen.getByLabelText('搜索已加载文件');
  const count = invoke.mock.calls.length;
  fireEvent.change(search, { target: { value: '数据.md' } });
  expect(screen.getAllByText('数据.md')).toHaveLength(2);
  expect(screen.getByTitle('/实验/旧稿/数据.md')).toBeInTheDocument();
  expect(screen.getByTitle('/实验/结果/数据.md')).toBeInTheDocument();
  await click('清空搜索');
  expect(screen.getAllByText('数据.md')).toHaveLength(1);
  expect(invoke).toHaveBeenCalledTimes(count);
});

it('普通文件无论能否预览都能列出，图片筛选独立于缩略图解码能力', async () => {
  const names = ['README', '压缩包.zip', '封面.psd', '街景.HEIC', '素材.svg', '地图.tif', '模型.xyz'];
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce(listing(...names.map(name => row(name))));
  show();
  await screen.findByText(names[0]);
  for (const name of names) expect(screen.getByTitle('/实验/' + name)).toBeVisible();
  expect(names.slice(3, 6).map(name => kindOf(row(name)))).toEqual(['image', 'image', 'image']);
  await click('街景.HEIC');
  expect(invoke.mock.calls.some(([name]) => name === 'material_content')).toBe(false);
  invoke.mockResolvedValueOnce({ kind: 'file', format: 'unsupported', size: 101 });
  await click('预览');
  await waitFor(() => expect(screen.getByText(/暂不支持预览此格式/)).toBeVisible());
  expect(screen.getByRole('button', { name: '用默认应用打开' })).toBeEnabled();
});

it('搜索首批没有匹配项时仍可继续加载，清空搜索后保留后续页的原件', async () => {
  const files = Array.from({ length: 200 }, (_, i) => row(i + '.txt'));
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce({ ...listing(...files), more: true })
    .mockResolvedValueOnce(listing(row('封面.psd')));
  const map = show();
  await screen.findByText('0.txt');
  fireEvent.change(screen.getByLabelText('搜索已加载文件'), { target: { value: '封面' } });
  await click('继续加载此目录');
  expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ action: 'list', offset: 200, target: { relative: '' } });
  await click('封面.psd');
  await click('清空搜索');
  expect(screen.getByRole('button', { name: '封面.psd' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByTitle('/实验/199.txt')).toBeNull();
  map.unmount();
  invoke.mockClear().mockResolvedValueOnce(['/实验']).mockResolvedValueOnce({ ...listing(...files), more: true });
  show();
  await screen.findByRole('heading', { name: '封面.psd' });
  expect(invoke.mock.calls.filter(([name]) => name === 'inspect_material')).toHaveLength(1);
  expect(invoke.mock.calls.some(([name, args]) => name === 'delivery_stamp' && args.target.relative === '封面.psd')).toBe(true);
});

it('搜索定位后收起分支会取消置顶，恢复默认展示数量', async () => {
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce(listing(...Array.from({ length: 13 }, (_, i) => row(i + '.txt'))));
  show();
  await screen.findByText('0.txt');
  fireEvent.change(screen.getByLabelText('搜索已加载文件'), { target: { value: '12.txt' } });
  await click('12.txt');
  await click('清空搜索');
  expect(screen.getByRole('button', { name: '12.txt' })).toHaveAttribute('aria-pressed', 'true');
  await click('收起分支');
  expect(screen.queryByTitle('/实验/12.txt')).toBeNull();
  expect(screen.getByText(/展开更多/)).toBeInTheDocument();
});

it('从项目进入修改同一目录的显示名，只改来源项目的绑定', async () => {
  const other = { ...project, id: 'other', localPaths: [folder] };
  const source = { ...project, localPaths: [{ ...folder, id: 'B', label: '投稿附件' }] };
  store.setState({ projects: [other, source], fileMapTarget: { projectId: source.id, id: 'B' } });
  invoke.mockResolvedValueOnce([]);
  show();
  await click('目录操作');
  await click('编辑显示名');
  expect(screen.getByLabelText('显示名')).toHaveValue('投稿附件');
  fireEvent.change(screen.getByLabelText('显示名'), { target: { value: '投稿终稿' } });
  await click('保存');
  await waitFor(() => expect(screen.getByLabelText('切换目录')).toHaveTextContent('投稿终稿'));
  expect(state().projects[0]).toEqual(other);
  expect(state().projects[1].localPaths).toEqual([{ ...folder, id: 'B', label: '投稿终稿' }]);
});

it('常用目录显示名在切换路径后保留，恢复原名以新目录为准，不改磁盘', async () => {
  show();
  await click('目录操作');
  await click('编辑显示名');
  fireEvent.change(screen.getByLabelText('显示名'), { target: { value: '课题组资料' } });
  await click('保存');
  expect(screen.getByLabelText('切换目录')).toHaveTextContent('课题组资料');
  await click('目录操作');
  invoke.mockResolvedValueOnce(['/新实验室']);
  await click('重新选择位置');
  await waitFor(() => expect(screen.getByLabelText('切换目录')).toHaveAttribute('title', '/新实验室'));
  expect(screen.getByLabelText('切换目录')).toHaveTextContent('课题组资料');
  await click('目录操作');
  await click('编辑显示名');
  await click('恢复原名');
  await click('保存');
  expect(screen.getByLabelText('切换目录')).toHaveTextContent('新实验室');
  expect(state().projects[0].localPaths).toEqual([]);
});

it('从项目定位后刷新目录保留当前聚焦，不回跳原始材料', async () => {
  store.setState({ projects: [bound], fileMapTarget: target });
  show();
  await screen.findByRole('heading', { name: '数据.md' });
  await click('旧稿');
  await click('聚焦');
  await screen.findByTitle('/实验/旧稿/数据.md');
  await click('目录操作');
  await click('刷新目录');
  await waitFor(() => expect(screen.queryByText('刷新目录')).toBeNull());
  expect(await screen.findByTitle('/实验/旧稿/数据.md')).toBeInTheDocument();
  expect(screen.queryByTitle('/实验/结果/数据.md')).toBeNull();
});

it('恢复上次展开的第 201 个子目录时，按之前的展示数量续页', async () => {
  localStorage.setItem(prefKey('/实验'), JSON.stringify({ ...initial, mode: 'list', counts: { '': 204 }, expanded: ['', '深层'] }));
  const files = Array.from({ length: 200 }, (_, i) => row('目录' + i, true));
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce({ ...listing(...files), more: true })
    .mockResolvedValueOnce(listing(row('深层', true))).mockResolvedValueOnce(listing(row('数据.md')));
  await act(async () => { show(); });
  expect(screen.getByTitle('/实验/深层/数据.md')).toBeInTheDocument();
  expect(invoke.mock.calls.slice(1).map(([, options]) => [options.target.relative, options.offset]))
    .toEqual([['', 0], ['', 200], ['深层', 0]]);
});

it('按加载页展开更多，子目录聚焦后能沿面包屑原路返回', async () => {
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce(listing(...Array.from({ length: 15 }, (_, i) => row('目录' + i, true))));
  show();
  await click('展开更多 · 3');
  await click('目录14');
  await click('聚焦');
  expect(await screen.findByText('数据.md')).toBeInTheDocument();
  expect(screen.queryByText('目录0')).toBeNull();
  await click('回到根目录');
  expect(await screen.findByText('目录14')).toBeInTheDocument();
});

it('定位资料时核验首批以外的节点，不扫描上级旁支，返回原项目', async () => {
  store.setState({ projects: [bound], selectedProjectId: project.id, view: 'projects' });
  const screen1 = render(<LocalMaterial projectId={project.id} item={doc} settings/>);
  await click('核验数据 的更多操作');
  await click('在文件地图中定位');
  expect(state().fileMapTarget?.id).toBe(doc.id);
  screen1.unmount();
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce(listing(row('结果', true)))
    .mockResolvedValueOnce({ ...listing(...Array.from({ length: 200 }, (_, i) => row(i + '.txt'))), more: true });
  show();
  await screen.findByRole('heading', { name: '数据.md' });
  expect(invoke.mock.calls.filter(([name]) => name === 'delivery_stamp')).toHaveLength(1);
  expect(screen.getByText('核验数据')).toBeInTheDocument();
  act(() => state().goBack());
  expect(state().pendingProjectTarget).toEqual({ kind: 'context', sourceId: doc.id });
});

it('没有父目录授权时，只展示项目绑定文件，不调用目录列举', async () => {
  store.setState({ projects: [bound], fileMapTarget: target });
  invoke.mockResolvedValueOnce([]);
  show();
  await screen.findByText('选择所在目录');
  expect(invoke).toHaveBeenCalledTimes(1);
  await click('预览');
  await screen.findByRole('heading', { name: '实验摘要' });
  expect(invoke.mock.calls[1][1].target).toEqual({ ...target, root: doc.path, relative: '' });
});

it('单文件地图经命令面板跳到其他项目再返回，恢复原文件且不读取父目录', async () => {
  store.setState({ projects: [bound, seed.projects[1]], fileMapTarget: target });
  invoke.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  const map = show();
  await screen.findByText('选择所在目录');
  act(() => state().setView('files'));
  act(() => state().jumpTo('files'));
  expect(screen.getByText('选择所在目录')).toBeInTheDocument();
  act(() => state().openProject(seed.projects[1].id));
  map.unmount();
  act(() => state().goBack());
  expect(state().fileMapTarget).toEqual({ ...target, resume: true });
  show();
  await screen.findByText('选择所在目录');
  expect(invoke.mock.calls.map(([name]) => name)).toEqual(['file_map_roots', 'file_map_roots']);
});

it('从项目进入后手动切换目录，跨页返回不再跳回原文件', async () => {
  store.setState({ projects: [bound], fileMapTarget: target });
  const map = show();
  await screen.findByRole('heading', { name: '数据.md' });
  await click('切换目录');
  fireEvent.click(await screen.findByTitle('/实验二'));
  expect(state().fileMapTarget).toBeUndefined();
  act(() => state().jumpTo('today'));
  map.unmount();
  act(() => state().goBack());
  expect(state().fileMapTarget).toBeUndefined();
  show();
  expect(await screen.findByTitle('/实验二/结果')).toBeInTheDocument();
});

it.each(['folder', 'file'] as const)('同路径旧绑定 %s 与磁盘类型冲突，不能直接复用到交付物', async old => {
  const current = { ...doc, kind: old };
  store.setState({ projects: [{ ...bound, localPaths: [current] }], fileMapTarget: { ...target, deliverableId: card.id } });
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce(listing(row('结果', true)))
    .mockResolvedValueOnce(listing(row('数据.md', old === 'file'))).mockResolvedValueOnce(old === 'file' ? null : { size: 12, modified: 1 });
  show();
  await click('关联交付物');
  expect(await screen.findByRole('alert')).toHaveTextContent('类型');
  expect(screen.getByRole('button', { name: '确认关联' })).toBeDisabled();
  expect(state().projects[0].deliverables[0].materialRefs).toEqual([]);
  expect(state().projects[0].localPaths).toEqual([current]);
});

it('从项目进入预填交付卡，沿用项目别名，关联与解除都不改定稿、其他项目或历史', async () => {
  const history = [{ id: 'v1', title: card.title, confirmedAt: 1, note: '已存档', materials: [], notes: [] }];
  const peer = { ...bound, id: 'peer', title: '另一项目', localPaths: [{ ...doc, label: '原始结果' }] };
  store.setState({ projects: [{ ...bound, deliverables: [{ ...card, records: history }] }, peer], fileMapTarget: { ...target, deliverableId: card.id } });
  show();
  await click('关联交付物');
  expect(screen.getByLabelText('项目中的显示名')).toHaveValue(doc.label);
  await click('确认关联');
  const current = () => state().projects[0].deliverables[0];
  await waitFor(() => expect(current().materialRefs).toEqual([{ id: doc.id, evidence: false }]));
  expect(state().projects[0].localPaths).toEqual([doc]);
  expect(current().status).toBe(card.status);
  fireEvent.click(screen.getByRole('button', { name: /解除关联 · 论文项目 · .*阶段报告/ }));
  await click('解除关联');
  await waitFor(() => expect(current().materialRefs).toEqual([]));
  expect(current().records).toEqual(history);
  expect(state().projects[1]).toEqual(peer);
  expect(current().status).toBe(card.status);
});

it('绑定前重新检查，类型变化不写入，重试只增加选中的那一份', async () => {
  show();
  await click('展开结果');
  await click('数据.md');
  await click('添加到项目资料');
  const field = screen.getByLabelText('项目中的显示名');
  fireEvent.change(field, { target: { value: '图表数据' } });
  invoke.mockResolvedValueOnce(null);
  await click('确认添加');
  await screen.findByRole('alert');
  expect(state().projects[0].localPaths).toEqual([]);
  await click('确认添加');
  await waitFor(() => expect(state().projects[0].localPaths).toEqual([expect.objectContaining({ label: '图表数据', path: doc.path })]));
});

it('新目录读失败可重试；移除入口需要确认，不删除项目绑定', async () => {
  store.setState({ projects: [{ ...project, localPaths: [folder] }] });
  invoke.mockResolvedValueOnce(['/实验']).mockRejectedValueOnce('missing');
  show();
  await screen.findByRole('alert');
  await click('重试');
  await screen.findByText('结果');
  await click('目录操作');
  await click('移除常用入口');
  await click('取消');
  expect(invoke.mock.calls.filter(([, a]) => a.operation === 'remove')).toHaveLength(0);
  await click('目录操作');
  await click('移除常用入口');
  invoke.mockResolvedValueOnce([]);
  await click('移除入口');
  await screen.findByLabelText('选择项目目录');
  expect(state().projects[0].localPaths).toEqual([folder]);
});

it('拖动只平移所选子树，横向与纵向布局相互独立，深层节点互不覆盖', () => {
  const rows: Row[] = ['', 'a', 'a/b', 'a/b/c', 'a/b/c/d', 'a/b/c/d/e', 'a/b/c/d/e/f', 'z', 'z/f', 'z/2', 'z/3', 'z/4', 'z/5', 'z/6'].map(key =>
    ({ ...row(key, true), key, depth: key ? key.split('/').length : 0 }));
  const delta = { 'down:a': { x: 65, y: -15 } };
  const base = arrange(rows, 'down', {}).boxes;
  const moved = arrange(rows, 'down', delta).boxes;
  expect(moved.map((b, i) => b.x - base[i].x)).toEqual([0, 65, 65, 65, 65, 65, 65, 0, 0, 0, 0, 0, 0, 0]);
  expect(arrange(rows, 'side', delta)).toEqual(arrange(rows, 'side', {}));
  for (const b of base) for (const other of base) {
    if (b === other) continue;
    expect(b.x + b.w <= other.x || b.y + b.h <= other.y || other.x + other.w <= b.x || other.y + other.h <= b.y).toBe(true);
  }
});

it('只看项目相关时仅保留匹配路径与祖先，已加载百余条不额外请求', () => {
  const root = rootsFor(['/实验'], [], undefined).roots.values().next().value!;
  const index = indexUsage([bound]);
  const branches = new Map([
    ['', { ...listing(row('结果', true), row('旧稿', true)), offset: 2 }],
    ['结果', { ...listing(...Array.from({ length: 199 }, (_, i) => row(i + '.txt')), { ...row('数据.md'), relative: '结果/数据.md' }), offset: 200 }],
  ]);
  const model = visibleRows(root, branches, initial, index, { query: '', kind: 'all', linked: true });
  expect(model.rows.map(r => r.key)).toEqual(['', '结果', '结果/数据.md']);
  expect(model.load).toEqual([]);
});

it('输入不触发扩展扫描，主动查找未展开的子目录并保留选中路径', async () => {
  show();
  await screen.findByText('旧稿');
  fireEvent.change(screen.getByLabelText('搜索已加载文件'), { target: { value: '数据.md' } });
  expect(invoke.mock.calls.filter(([name]) => name === 'inspect_material')).toHaveLength(1);
  await click('在子目录中查找');
  expect(await screen.findByText('匹配 2 项 · 已查当前目录及子目录')).toBeVisible();
  expect(invoke.mock.calls.slice(-2).map(([, opts]) => opts.target.relative)).toEqual(['结果', '旧稿']);
  fireEvent.click(screen.getByTitle('/实验/旧稿/数据.md'));
  await click('清空搜索');
  expect(screen.getByRole('button', { name: '数据.md' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '展开结果' })).toBeVisible();
});

it.each(['继续查找', '展开结果'])('扫描尚未返回时取消，能立即%s，旧请求不会覆盖新结果', async action => {
  show();
  await screen.findByText('旧稿');
  let release!: () => void;
  invoke.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(listing(row('过期数据.md'))); }));
  fireEvent.change(screen.getByLabelText('搜索已加载文件'), { target: { value: '数据' } });
  await click('在子目录中查找');
  await click(action === '继续查找' ? '停止查找' : '清空搜索');
  await click(action);
  await act(async () => release());
  expect(screen.queryByText('过期数据.md')).toBeNull();
  expect(screen.getAllByText('数据.md')).toHaveLength(action === '继续查找' ? 2 : 1);
});

it.each(['停止查找', '清空搜索'])('%s 后丢弃子目录延迟响应，不再扫描下一项', async action => {
  show();
  await screen.findByText('旧稿');
  let release!: () => void;
  invoke.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(listing(row('延迟返回.md'))); }));
  const search = screen.getByLabelText('搜索已加载文件');
  fireEvent.change(search, { target: { value: '延迟返回' } });
  await click('在子目录中查找');
  await click(action);
  await act(async () => release());
  fireEvent.change(search, { target: { value: '延迟' } });
  expect(screen.queryByText('延迟返回.md')).toBeNull();
  expect(invoke.mock.calls.filter(([name]) => name === 'inspect_material')).toHaveLength(2);
});

it('子目录查找沿用分页，遇到无权限目录明确提示未查全', async () => {
  invoke.mockResolvedValueOnce(['/实验'])
    .mockResolvedValueOnce({ ...listing(row('未授权', true)), more: true })
    .mockResolvedValueOnce(listing(row('第二页.pdf')))
    .mockRejectedValueOnce('denied');
  show();
  await screen.findByText('未授权');
  fireEvent.change(screen.getByLabelText('搜索已加载文件'), { target: { value: '第二页' } });
  await click('在子目录中查找');
  expect(invoke.mock.calls[2][1]).toMatchObject({ action: 'list', offset: 1, target: { root: '/实验', relative: '' } });
  expect(screen.getByText('第二页.pdf')).toBeVisible();
  expect(screen.getByText(/1 个目录未查全/)).toBeVisible();
});

it('大量目录分批停止，再次查找只读余下的目录', async () => {
  const folders = Array.from({ length: 121 }, (_, i) => row('分组' + i, true));
  invoke.mockResolvedValueOnce(['/实验']).mockResolvedValueOnce(listing(...folders))
    .mockImplementation(async (_, { target: t }) => t.relative === '分组120' ? listing(row('最后一份.pdf')) : listing());
  show();
  await screen.findByText('分组0');
  fireEvent.change(screen.getByLabelText('搜索已加载文件'), { target: { value: '最后一份' } });
  await click('在子目录中查找');
  expect(screen.getByText(/还有未查目录或分页/)).toBeVisible();
  expect(screen.queryByText('最后一份.pdf')).toBeNull();
  const count = invoke.mock.calls.length;
  await click('继续查找');
  expect(screen.getByText('最后一份.pdf')).toBeVisible();
  expect(invoke.mock.calls).toHaveLength(count + 1);
});
