import { MaterialVersions } from '../views/projects/MaterialVersions';
import { retainedProjectFiles } from '../domain/delivery';
import { normalizeSnapshot } from '../data/normalize';
import { writingField } from './writing';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeliveryCheckDialog } from '../components/DeliveryCheckDialog';
import { createSeedSnapshot } from '../data/seed';
import { checkOriginal, targetFor } from '../platform/delivery';
import { useSandglassStore } from '../store/useSandglassStore';
import { offerCopyCleanup } from '../store/deliveryCopies';

const get = useSandglassStore.getState;
const initial = get();
const seed = createSeedSnapshot().projects[0];
const hash = 'a'.repeat(64);
const stamp = { size: 4096, modified: 1780000000000 };
const files = ['工作稿', '发布版'].map(id => ({ id, label: '封面.png', kind: 'file' as const, path: '/tmp/' + id + '/封面.png' }));
const card = { ...seed.deliverables[0], status: 'review' as const, statusHistory: [], criteria: [], materialRefs: files.map(f => ({ id: f.id, evidence: false })) };
const project = { ...seed, status: 'active' as const, deliverables: [card], localPaths: files, links: [] };
const invoke = vi.fn();
const requestConfirm = vi.fn();
const delivery = () => get().projects[0].deliverables[0];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  requestConfirm.mockReset();
  invoke.mockReset();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  useSandglassStore.setState({ projects: [project], tasks: [], notes: [], requestConfirm, persist: async () => {}, flushPersist: async () => {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSandglassStore.setState(initial, true);
});

it('同名附件仅手动留版，换绑后仍从清单另存，两处共用的副本只计一次', async () => {
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'delivery_stamp') return stamp;
    if (cmd === 'capture_delivery') return [{ id: args.files[0].target.id, ...stamp, kept: true, sha256: hash, created: true }];
    if (cmd === 'inspect_material') return { kind: 'opened' };
    throw new Error(cmd);
  });
  function Versions() {
    const p = useSandglassStore(s => s.projects[0]);
    return <MaterialVersions project={p} onClose={vi.fn()}/>;
  }
  render(<Versions/>);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('版本名'), { target: { value: '第一次送审' } });
  click('保留当前版');
  await screen.findByText('第一次送审 · 封面.png');
  const v = get().projects[0].materialVersions![0];
  expect(v.file.value).toBe(files[0].path);
  const saved = normalizeSnapshot(JSON.parse(JSON.stringify({ ...createSeedSnapshot(), projects: get().projects })));
  expect(saved.projects[0].materialVersions).toEqual([v]);
  expect(retainedProjectFiles([saved.projects[0], { ...project, id: 'other', materialVersions: [v] }]).size).toBe(1);
  await act(() => get().updateProject(project.id, { localPaths: [] }));
  click('另存为');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('inspect_material', expect.objectContaining({
    action: 'saveCopy', target: targetFor(project.id, v.file, v.id, true),
  }), undefined));
  expect(delivery()).toEqual(card);
});

it('留版时取消，原生层迟到的新增副本只在无引用时回收', async () => {
  let finish!: (value: unknown) => void;
  invoke.mockImplementation(async cmd => {
    if (cmd === 'delivery_stamp') return stamp;
    if (cmd === 'capture_delivery') return new Promise(resolve => { finish = resolve; });
    if (cmd === 'clean_copies') return 1;
  });
  render(<MaterialVersions project={project} onClose={vi.fn()}/>);
  click('保留当前版');
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  click('取消');
  await act(async () => { finish([{ id: files[0].id, ...stamp, kept: true, sha256: hash, created: true }]); });
  expect(get().projects[0].materialVersions).toBeUndefined();
  expect(invoke.mock.calls.filter(([name]) => name === 'clean_copies').map(([, args]) => args.hashes)).toEqual([[hash]]);
});

it('原位与对照共用定稿选择，磁盘不足保留说明，可明确降级为引用', async () => {
  invoke.mockImplementation(async cmd => {
    if (cmd === 'delivery_stamp') return stamp;
    if (cmd === 'capture_delivery') throw 'noSpace';
  });
  get().openDeliveryCheck(project.id, card.id);
  render(<DeliveryCheckDialog />);
  expect(await screen.findAllByText(/4.0 KB/)).toHaveLength(2);
  expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
  fireEvent.click(screen.getByRole('checkbox', { name: /定稿.*发布版/ }));
  click('并排对照');
  fireEvent.click(screen.getByRole('checkbox', { name: /留存副本/ }));
  expect(screen.getByRole('status')).toHaveTextContent('副本 4.0 KB');
  (await writingField('验收说明')).write('定稿通过');
  click('确认交付');
  expect(await screen.findByRole('alert')).toHaveTextContent('空间不足');
  expect((await writingField('验收说明')).text).toBe('定稿通过');
  expect(delivery().status).toBe('review');
  expect(invoke.mock.calls.find(([cmd]) => cmd === 'capture_delivery')![1].files).toEqual([
    { target: expect.objectContaining({ id: '发布版', root: files[1].path }), expected: stamp, kept: true },
  ]);
  await waitFor(() => expect(screen.getByRole('button', { name: '全部只记引用并交付' })).toBeEnabled());
  click('全部只记引用并交付');
  await waitFor(() => expect(delivery().status).toBe('delivered'));
  expect(delivery().records?.[0]).toMatchObject({ note: '定稿通过', materials: [{ id: '发布版', value: files[1].path }] });
  expect(delivery().records?.[0].materials[0]).not.toHaveProperty('kept');
  expect(invoke.mock.calls.filter(([command]) => command === 'capture_delivery')).toHaveLength(1);
});

it('自动复核先比大小和修改时间，强制核对可发现等长、同时间的覆盖', async () => {
  const m = { id: '发布版', name: '封面.png', value: files[1].path, kind: 'file' as const, ...stamp, sha256: hash };
  const target = targetFor(project.id, m, 'record');
  const verify = (force = false) => checkOriginal(target, m, force, new AbortController().signal);
  invoke.mockResolvedValueOnce(stamp);
  expect(await verify()).toBe('大小和时间一致');
  expect(invoke).toHaveBeenCalledTimes(1);
  invoke.mockResolvedValueOnce(stamp).mockResolvedValueOnce([{ sha256: 'b'.repeat(64) }]);
  expect(await verify(true)).toBe('验收后有修改');
  invoke.mockResolvedValueOnce({ ...stamp, modified: Date.now() }).mockResolvedValueOnce([{ sha256: hash }]);
  expect(await verify()).toBe('内容一致');
  invoke.mockRejectedValueOnce('missing').mockRejectedValueOnce('denied');
  expect(await verify()).toBe('原件找不到');
  expect(await verify()).toBe('无法核对');
  expect(await checkOriginal(target, { ...m, sha256: undefined }, true, new AbortController().signal)).toBe('未记录当时版本');
});

it('删除前可看到影响，二次确认可保留副本，共用和无关副本不被清理', async () => {
  await get().updateDeliverable(project.id, card.id, {
    status: 'delivered', materials: [{ id: '发布版', evidence: true }],
    confirmation: { note: '', files: [{ id: '发布版', ...stamp, sha256: hash, kept: true }] },
  });
  const removed = delivery();
  requestConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  invoke.mockResolvedValue([{ hash, size: stamp.size }, { hash: 'b'.repeat(64), size: 1 }]);
  expect(await get().deleteDeliverable(project.id, card.id)).toBe(false);
  expect(requestConfirm.mock.calls[0][0].message).toContain('封面.png');
  expect(delivery()).toBe(removed);
  expect(await get().deleteDeliverable(project.id, card.id)).toBe(true);
  expect(requestConfirm.mock.calls[2][0]).toMatchObject({ cancelLabel: '保留副本', title: '清理 1 份未引用副本（4.0 KB）？' });
  expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['unused_copies']);
  requestConfirm.mockResolvedValue(true);
  await offerCopyCleanup(get, [removed]);
  expect(invoke).toHaveBeenLastCalledWith('clean_copies', { hashes: [hash] }, undefined);
  useSandglassStore.setState({ projects: [{ ...project, deliverables: [removed] }] });
  await offerCopyCleanup(get, [removed]);
  expect(invoke.mock.calls.filter(([cmd]) => cmd === 'clean_copies')).toHaveLength(1);
});

it('核对中按 Esc 停止，保留勾选和输入，未确认不更新交付状态', async () => {
  let reject: (error: string) => void;
  invoke.mockImplementation(async cmd => {
    if (cmd === 'delivery_stamp') return stamp;
    if (cmd === 'capture_delivery') return new Promise((_, fail) => { reject = fail; });
    if (cmd === 'cancel_delivery') reject('cancelled');
  });
  get().openDeliveryCheck(project.id, card.id);
  render(<DeliveryCheckDialog />);
  await screen.findAllByText(/4.0 KB/);
  fireEvent.click(screen.getByRole('checkbox', { name: /定稿.*工作稿/ }));
  (await writingField('验收说明')).write('稍后确认');
  click('确认交付');
  await screen.findByText('停止核对');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(await screen.findByRole('alert')).toHaveTextContent('已停止核对');
  expect((await writingField('验收说明')).text).toBe('稍后确认');
  expect(screen.getByRole('checkbox', { name: /定稿.*工作稿/ })).toBeChecked();
  expect(delivery().status).toBe('review');
  expect(delivery().records).toBeUndefined();
});

it('确认框勾条件只在交付成功时落盘，取消不修改原卡', async () => {
  const item = { ...card, materialRefs: [], criteria: [{ id: 'c', title: '核对裁切', checkedOn: null }] };
  useSandglassStore.setState({ projects: [{ ...project, deliverables: [item] }] });
  get().openDeliveryCheck(project.id, card.id);
  const view = render(<DeliveryCheckDialog />);
  const criterion = () => screen.getByRole('checkbox', { name: '核对裁切' });
  fireEvent.click(criterion());
  expect(criterion()).toBeChecked();
  click('取消');
  expect(delivery().criteria[0].checkedOn).toBeNull();
  view.unmount();
  get().openDeliveryCheck(project.id, card.id);
  render(<DeliveryCheckDialog />);
  expect(criterion()).not.toBeChecked();
  fireEvent.click(criterion());
  click('确认交付');
  await waitFor(() => expect(delivery().status).toBe('delivered'));
  expect(delivery().criteria[0].checkedOn).toBeTruthy();
});

it('仅打包选中批次，缺失项须跳过或匹配，换址与导出不改验收依据', async () => {
  const materials = files.map(f => ({ ...stamp, id: f.id, kind: f.kind, name: f.label, value: f.path, sha256: hash }));
  const records = ['old', 'new'].map(id => ({ id, title: id, confirmedAt: 12345678, note: '', notes: [], materials }));
  const delivered = { ...card, status: 'delivered' as const, records };
  useSandglassStore.setState({ projects: [{ ...project, deliverables: [delivered] }] });
  const rows = [{ id: '工作稿', source: 'original', name: '封面.png' }, { id: '发布版', name: '封面 (2).png', error: 'missing' }];
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'delivery_stamp') return stamp;
    if (cmd !== 'package_delivery') return;
    if (args.action.kind === 'check') return rows;
    if (args.action.kind === 'locate') throw 'changed';
    return [];
  });
  get().openDeliveryCheck(project.id, card.id, true);
  render(<DeliveryCheckDialog />);
  click('上次交付');
  click('打包交付');
  await screen.findByText('封面 (2).png');
  expect(screen.getByRole('button', { name: '导出 ZIP' })).toBeDisabled();
  click('重新定位');
  await screen.findByText(/文件内容与定稿不符/);
  click('跳过');
  fireEvent.click(screen.getByRole('checkbox', { name: /附带交付清单/ }));
  fireEvent.click(screen.getByRole('dialog').parentElement!);
  expect(get().deliveryCheck).not.toBeNull();
  click('导出 ZIP');
  await screen.findByText('已导出 ZIP · 1 份定稿');
  expect(invoke.mock.calls.filter(([cmd]) => cmd === 'package_delivery').at(-1)?.[1]).toMatchObject({
    receipt: 'old', projectId: project.id, cardId: card.id, action: { kind: 'export', manifest: false, files: [{ id: '工作稿', source: 'original' }] },
  });
  fireEvent.keyDown(window, { key: 'Escape' });
  await screen.findByRole('button', { name: '打包交付' });
  expect(delivery().records).toBe(records);
});
