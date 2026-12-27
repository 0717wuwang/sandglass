import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { undo } from '@codemirror/commands';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NotePreview } from '../components/NotePreview';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { NotesView } from '../views/NotesView';
import { noteBody } from './writing';

const seed = createSeedSnapshot();
const first = { ...seed.notes[0], id: 'first', title: '贴图测试', content: '前中后', updatedAt: 2 };
const second = { ...first, id: 'second', title: '另一本', content: '不变', updatedAt: 1 };
const initial = useSandglassStore.getState();
const hash = 'd'.repeat(64);
const ref = '![图片](#sg-image/' + hash + ')';
const invoke = vi.fn();
const bytes = new Uint8Array([137, 80]).buffer;
const file = { type: 'image/png', size: bytes.byteLength, arrayBuffer: async () => bytes };
const showToast = vi.fn();
const revoke = vi.fn();

beforeEach(() => {
  // jsdom 缺少 CodeMirror 下一帧测量文字时使用的布局 API。
  Object.assign(Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:local', revokeObjectURL: revoke }));
  invoke.mockReset().mockImplementation(async name => name === 'save_note_image' ? hash : bytes);
  showToast.mockClear();
  revoke.mockClear();
  useSandglassStore.setState({ ...seed, notes: [first, second], phase: 'ready', persist: async () => {}, showToast });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  vi.unstubAllGlobals();
  useSandglassStore.setState(initial, true);
});

function open() {
  render(<NotesView />);
  fireEvent.click(screen.getByRole('button', { name: /贴图测试/ }));
  return noteBody();
}

function paste(files = [file], text = '') {
  fireEvent.paste(noteBody().contentDOM, { clipboardData: { files, getData: () => text } });
}

it('粘贴图片替换选区，正文仅存引用，切换笔记后可预览并释放临时地址', async () => {
  const view = open();
  act(() => view.dispatch({ selection: { anchor: 1, head: 2 } }));
  paste();
  expect(await screen.findByRole('img', { name: '图片' })).toHaveAttribute('src', 'blob:local');
  expect(invoke).toHaveBeenCalledWith('save_note_image', bytes, undefined);
  expect(view.state.selection.main.head).toBe(1 + ref.length);
  expect(useSandglassStore.getState().notes.find(n => n.id === first.id)?.content).toBe('前' + ref + '后');
  fireEvent.click(screen.getByRole('button', { name: /另一本/ }));
  expect(revoke).toHaveBeenCalledWith('blob:local');
  fireEvent.click(screen.getByRole('button', { name: /贴图测试/ }));
  expect(await screen.findByRole('img', { name: '图片' })).toBeVisible();
  expect(invoke).toHaveBeenLastCalledWith('read_note_image', { hash }, undefined);
});

it('源码模式保留 Markdown 粘贴和撤销，分屏通过本机引用读图', async () => {
  const view = open();
  fireEvent.click(screen.getByText('源码'));
  paste([], '**正文**');
  expect(view.state.doc.toString()).toBe('**正文**前中后');
  expect(invoke).not.toHaveBeenCalled();
  paste();
  await waitFor(() => expect(view.state.doc.toString()).toBe('**正文**' + ref + '前中后'));
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByText('分屏'));
  expect(await screen.findByRole('img', { name: '图片' })).toBeVisible();
  act(() => { undo(view); });
  expect(view.state.doc.toString()).toBe('**正文**前中后');
});

it('存图过程中继续打字保留输入和新光标，切换笔记则取消插入', async () => {
  const view = open();
  paste();
  act(() => view.dispatch({ changes: { from: 0, insert: '新字' }, selection: { anchor: 2 } }));
  await waitFor(() => expect(view.state.doc.toString()).toBe(ref + '新字前中后'));
  expect(view.state.selection.main.head).toBe(ref.length + 2);
  paste();
  fireEvent.click(screen.getByRole('button', { name: /另一本/ }));
  await act(async () => {});
  expect(noteBody().state.doc.toString()).toBe('不变');
  expect(useSandglassStore.getState().notes.find(n => n.id === first.id)?.content).toBe(ref + '新字前中后');
});

it('超限和保存失败均不覆盖选区', async () => {
  const view = open();
  act(() => view.dispatch({ selection: { anchor: 0, head: 3 } }));
  paste([{ ...file, size: 17 * 1024 * 1024 }]);
  await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('过大')));
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockRejectedValueOnce('noSpace');
  paste();
  await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('空间不足')));
  expect(view.state.doc.toString()).toBe('前中后');
});

it('阅读时按需加载，缺图给出提示，外链和伪造路径不触发加载', async () => {
  let visible!: (entries: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: typeof visible) { visible = cb; }
    observe() {} disconnect() {}
  });
  invoke.mockRejectedValueOnce('missing');
  const content = ref + ' ![外部](https://example.org/a) ![伪造](#sg-image/../../a)';
  const { container } = render(<NotePreview note={{ ...first, content }} origin={{ label: '笔记' }} />);
  expect(invoke).not.toHaveBeenCalled();
  visible([{ isIntersecting: true }]);
  expect(await screen.findByText(/本机图片不可用/)).toBeVisible();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(container.querySelector('img')).toBeNull();
});
