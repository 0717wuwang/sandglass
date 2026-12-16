import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { LocalMaterial } from '../views/projects/LocalMaterial';
import { ResourceMenu } from '../views/projects/ProjectHeader';
import { DeliverableCard } from '../views/projects/DeliverableCard';

const item = { id: 'dir', kind: 'folder' as const, path: '/bound', label: '论文目录' };
const seed = createSeedSnapshot().projects[0];
const project = { ...seed, localPaths: [item], links: [], deliverables: [{ ...seed.deliverables[0], materialRefs: [{ id: item.id, evidence: true }] }] };
const st = useSandglassStore.getState;
const initial = st();
const invoke = vi.fn();
const row = (relative: string, folder = false) => ({ relative, name: relative.split('/').pop(), folder, modified: 1000 });
const dir = (...entries: ReturnType<typeof row>[]) => ({ kind: 'directory', entries, more: false, partial: false });
const click = async (label: string) => fireEvent.click(await screen.findByText(label));
const escape = () => fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
const local = <LocalMaterial item={item} projectId={project.id}/>;

beforeEach(() => {
  useSandglassStore.setState({ projects: [project], notes: [], persist: async () => {}, flushPersist: async () => {} });
  invoke.mockReset();
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  useSandglassStore.setState(initial, true);
  vi.restoreAllMocks();
});

it('资料菜单按需浏览，最近改动用完整相对路径，Esc 逐层返回并保留目录滚动', async () => {
  invoke.mockResolvedValueOnce(dir(row('结果', true))).mockResolvedValueOnce(dir(row('旧稿.md')))
    .mockResolvedValueOnce(dir(row('新版/主表.md'))).mockResolvedValueOnce({ kind: 'text', text: '# 验收\n![外部图](https://example.org/x)' });
  render(<ResourceMenu project={project} onBind={vi.fn()} />);
  fireEvent.click(screen.getByTitle('本地路径和外部链接'));
  expect(invoke).not.toHaveBeenCalled();
  await click('论文目录');
  await click('结果');
  await screen.findByText('旧稿.md');
  const list = screen.getByLabelText('目录内容');
  list.scrollTop = 81;
  await click('最近改动');
  await click('主表.md');
  await screen.findByRole('heading', { name: '验收' });
  expect(screen.queryByRole('img')).toBeNull();
  expect(invoke.mock.calls.map(([, args]) => [args.action, args.target.relative])).toEqual([
    ['inspect', ''], ['inspect', '结果'], ['recent', '结果'], ['inspect', '结果/新版/主表.md'],
  ]);
  escape();
  expect(screen.getByText('主表.md').closest('button')).toHaveFocus();
  await click('目录');
  expect(screen.getByText('旧稿.md')).toBeInTheDocument();
  expect(list.scrollTop).toBe(81);
  expect(invoke).toHaveBeenCalledTimes(4);
  escape();
  expect(screen.getByText('论文目录').closest('button')).toHaveFocus();
  expect(screen.queryByText('旧稿.md')).toBeNull();
  escape();
  expect(screen.getByTitle('本地路径和外部链接')).toHaveAttribute('aria-expanded', 'false');
});

it('分页只保留当批。子项失效不提供整目录解绑，刷新后显示空目录', async () => {
  invoke.mockResolvedValueOnce({ ...dir(...Array.from({ length: 200 }, (_, i) => row(i + '.txt'))), more: true })
    .mockResolvedValueOnce(dir(row('末页.txt'))).mockRejectedValueOnce('missing').mockResolvedValueOnce(dir());
  render(local);
  await click(item.label);
  await click('下一批');
  await click('末页.txt');
  expect(invoke.mock.calls[1][1].offset).toBe(200);
  expect(screen.queryByText('0.txt')).toBeNull();
  expect(await screen.findByRole('alert')).toHaveTextContent('末页.txt');
  expect(screen.queryByText('解除绑定')).toBeNull();
  fireEvent.click(screen.getByLabelText('刷新目录'));
  await screen.findByText('目录里没有可显示的内容');
});

it('交付卡查看材料不更改验收依据，权限失效保留绑定并允许重试', async () => {
  invoke.mockRejectedValueOnce('denied').mockResolvedValueOnce(dir(row('恢复.txt')));
  render(<DeliverableCard project={project} item={project.deliverables[0]} edit={vi.fn()} tasks={[]}/>);
  await click(project.deliverables[0].title);
  await click(item.label);
  expect(await screen.findByRole('alert')).toHaveTextContent('隐私与安全性');
  expect(screen.queryByText('解除绑定')).toBeNull();
  await click('重试');
  await screen.findByText('恢复.txt');
  expect(st().projects[0]).toBe(project);
});

it.each([true, false])('失效绑定明确提醒验收影响，只按确认范围解除本项目引用 %s', async yes => {
  const other = { ...project, id: 'other' };
  const requestConfirm = vi.fn(async () => yes);
  useSandglassStore.setState({ projects: [project, other], requestConfirm });
  invoke.mockRejectedValueOnce('missing');
  render(local);
  await click(item.label);
  await click('解除绑定');
  await waitFor(() => expect(requestConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('验收依据') })));
  expect(st().projects[0].deliverables[0].materialRefs).toHaveLength(yes ? 0 : 1);
  expect(st().projects[0].localPaths).toHaveLength(yes ? 0 : 1);
  expect(st().projects[1]).toBe(other);
});

it('默认目录名称跟随新路径，交付卡仍引用原记录', async () => {
  const source = { ...item, label: 'bound' };
  useSandglassStore.setState({ projects: [{ ...project, localPaths: [source] }] });
  invoke.mockRejectedValueOnce('missing').mockResolvedValueOnce('/new/资料');
  render(<LocalMaterial item={source} projectId={project.id}/>);
  await click(source.label);
  await click('重新选择位置');
  await waitFor(() => expect(st().projects[0].localPaths[0]).toEqual({ ...item, path: '/new/资料', label: '资料' }));
  expect(st().projects[0].deliverables).toEqual(project.deliverables);
});

it('原位置失效可重新定位，交付卡继续引用同一份材料', async () => {
  invoke.mockRejectedValueOnce('missing').mockResolvedValueOnce('/new/location');
  render(local);
  await click(item.label);
  await screen.findByText(/这是验收依据/);
  await click('重新选择位置');
  await waitFor(() => expect(st().projects[0].localPaths[0]).toEqual({ ...item, path: '/new/location' }));
  expect(st().projects[0].deliverables).toEqual(project.deliverables);
});

it('资料与设置里只解除项目绑定时，交付卡还可以继续查看原材料', async () => {
  await st().removeLocalResource(project.id, item.id);
  expect(st().projects[0].localPaths).toEqual([{ ...item, deliverableOnly: true }]);
  expect(st().projects[0].deliverables).toEqual(project.deliverables);
});

it('预览与外部操作分开，快捷打开用绑定根路径，子项保留相对路径', async () => {
  invoke.mockResolvedValueOnce(dir(row('附件'))).mockResolvedValue({ kind: 'opened' });
  render(local);
  const openRoot = screen.getByRole('button', { name: '用默认应用打开：论文目录' });
  openRoot.focus();
  expect(invoke).not.toHaveBeenCalled();
  await click(item.label);
  await screen.findByText('附件');
  expect(invoke.mock.calls[0][1]).toMatchObject({ action: 'inspect', target: { relative: '', root: item.path } });
  fireEvent.click(openRoot);
  await waitFor(() => expect(invoke.mock.calls[1]?.[1]).toMatchObject({ action: 'open', target: { relative: '', root: item.path } }));
  for (const [label, action] of [['在访达中显示', 'reveal'], ['用默认应用打开', 'open']]) {
    fireEvent.click(await screen.findByLabelText('附件 的更多操作'));
    await click(label);
    await waitFor(() => expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ action, target: { relative: '附件', root: item.path } }));
  }
  expect(screen.getByText('附件')).toBeInTheDocument();
});

it('切换绑定后迟到的视频响应直接释放，不在新位置打开', async () => {
  let finish!: (value: unknown) => void;
  invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue(undefined);
  const view = render(local);
  await click(item.label);
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  view.rerender(<LocalMaterial item={{ ...item, path: '/new' }} projectId={project.id}/>);
  await act(async () => finish({ kind: 'video', token: 'old' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(invoke.mock.calls.at(-1)?.slice(0, 2)).toEqual(['release_video', { token: 'old' }]);
});

it('较长的 Markdown 默认排版，支持源码切换且不加载外部资源', async () => {
  const text = '# 数据报告\n\n|组|数量|\n|-|-|\n|甲|1|\n\n![外部图](https://example.org/x)\n\n' + 'a'.repeat(33000);
  invoke.mockResolvedValueOnce({ kind: 'text', text, truncated: true });
  render(<LocalMaterial item={{ ...item, path: '/a.MD', kind: 'file' }} projectId={project.id}/>);
  await click(item.label);
  await screen.findByRole('heading', { name: '数据报告' });
  expect(screen.getByRole('table')).toBeInTheDocument();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByText(/仅显示前 128 KB/)).toBeInTheDocument();
  await click('源码');
  expect(document.querySelector('pre')?.textContent).toBe(text);
  await click('排版');
  expect(screen.getByRole('table')).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('超限 PDF 兼容预览按页读取，关闭和翻页均释放上页图片', async () => {
  const revoke = vi.fn();
  const original = URL;
  vi.stubGlobal('URL', class extends original {
    static createObjectURL = vi.fn().mockReturnValueOnce('blob:one').mockReturnValueOnce('blob:two');
    static revokeObjectURL = revoke;
  });
  try {
    invoke.mockResolvedValueOnce({ kind: 'file', format: 'pdf', size: 24 * 1024 * 1024 + 1 }).mockResolvedValue(new Uint8Array([2, 0, 0, 0, 1]).buffer);
    render(<LocalMaterial item={{ ...item, path: '/a.pdf', kind: 'file' }} projectId={project.id}/>);
    await click(item.label);
    await screen.findByText('1 / 2');
    const image = screen.getByRole('img');
    expect(image.style.height).toBe('auto');
    expect(fireEvent.wheel(image, { deltaY: -80, cancelable: true })).toBe(true);
    expect(image.style.width).toBe('100%');
    expect(fireEvent.wheel(image, { deltaY: -80, ctrlKey: true, cancelable: true })).toBe(false);
    expect(parseFloat(image.style.width)).toBeGreaterThan(100);
    expect(fireEvent.wheel(image, { deltaY: 200, metaKey: true, cancelable: true })).toBe(false);
    expect(parseFloat(image.style.width)).toBeLessThan(100);
    fireEvent.click(screen.getByTitle('适应宽度'));
    expect(image.style.width).toBe('100%');
    fireEvent.click(screen.getByLabelText('下一页'));
    await screen.findByText('2 / 2');
    expect(invoke.mock.calls.map(([, args]) => args.page)).toEqual([undefined, 1, 2]);
    expect(screen.getByLabelText('下一页')).toBeDisabled();
    escape();
    expect(revoke.mock.calls).toEqual([['blob:one'], ['blob:two']]);
    expect(screen.getByText(item.label).closest('button')).toHaveFocus();
  } finally { vi.unstubAllGlobals(); }
});

it('缩略图进入视口才读，离开释放 URL，文件被移走后仍显示目录', async () => {
  const revoke = vi.fn();
  let visible!: (value: boolean) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      visible = value => callback([{ isIntersecting: value }]);
    }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:cover';
    static revokeObjectURL = revoke;
  });
  try {
    const cover = { id: 'cover', kind: 'file' as const, path: '/发布版/封面.png', label: '封面.png' };
    const material = { ...cover, name: cover.label, value: cover.path, evidence: false };
    invoke.mockResolvedValueOnce({ size: 1500, modified: 1000 }).mockResolvedValueOnce(new ArrayBuffer(1500))
      .mockResolvedValueOnce({ size: 1500, modified: 1000 }).mockRejectedValueOnce('missing');
    const { container } = render(<LocalMaterial item={cover} projectId={project.id} preview={{ material, directory: '发布版' }} />);
    expect(invoke).not.toHaveBeenCalled();
    await act(async () => visible(true));
    expect(container.querySelector('img')).toHaveAttribute('src', 'blob:cover');
    act(() => visible(false));
    expect(revoke).toHaveBeenCalledWith('blob:cover');
    expect(container.querySelector('img')).toBeNull();
    await act(async () => visible(true));
    expect(container.querySelector('img')).toBeVisible();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('发布版')).toBeVisible();
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['delivery_stamp', 'material_content', 'delivery_stamp', 'delivery_stamp']);
  } finally { vi.unstubAllGlobals(); }
});
