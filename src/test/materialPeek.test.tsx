import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MaterialPeek } from '../components/MaterialPeek';
import { materialPeek } from '../components/materialPeekTrigger';
import { DeliveryPreview } from '../components/DeliveryMaterial';
import { LocalMaterial } from '../views/projects/LocalMaterial';
import { clearMaterialThumbnails, loadMaterialThumbnail, thumbnailKey } from '../platform/materials';

const target = { projectId: '', id: 'map', root: '/图纸', relative: 'A/平面.PDF', mapRoot: true };
const stamp = { size: 1536, modified: 123 };
const invoke = vi.fn();
const url = vi.fn(() => 'blob:preview');
const revoke = vi.fn();
const advance = (ms = 400) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const card = () => document.querySelector('.sg-material-peek');
function mount() {
  render(<><MaterialPeek/><button title="路径" onPointerEnter={materialPeek(target)}>图纸</button></>);
  return screen.getByRole('button', { name: '图纸' });
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? 'mouse';
    }
  });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: url, revokeObjectURL: revoke }));
  invoke.mockReset().mockImplementation(async name => name === 'delivery_stamp' ? stamp : new Uint8Array([3, 0, 0, 0, 137, 80]).buffer);
});
afterEach(() => {
  cleanup();
  clearMaterialThumbnails();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('只在停留后请求 PDF 首页，保留完整相对路径，Esc 只收起浮层并释放资源', async () => {
  const button = mount();
  button.focus();
  fireEvent.pointerEnter(button, { clientX: 42, clientY: 100 });
  await advance(399);
  expect(invoke).not.toHaveBeenCalled();
  await advance(1);
  expect(invoke.mock.calls.map(([name, args]) => [name, args])).toEqual([
    ['delivery_stamp', { target }], ['material_content', { target, page: 1, peek: true }],
  ]);
  expect(card()).toHaveTextContent('平面.PDF');
  expect(card()).toHaveTextContent('PDF · 1 / 3');
  expect(card()).not.toBeVisible();
  fireEvent.load(card()!.querySelector('img')!);
  expect(card()).toBeVisible();
  expect(card()).toHaveStyle({ left: '12px', top: '100px' });
  expect(button).toHaveFocus();
  expect(fireEvent.keyDown(button, { key: 'Escape' })).toBe(false);
  expect(card()).toBeNull();
  expect(revoke).toHaveBeenCalledWith('blob:preview');
  expect(button.title).toBe('路径');
});

it('快速划过、滚动、按下拖拽、触屏和不支持的文件均不启动读取', async () => {
  const button = mount();
  for (const stop of [fireEvent.pointerLeave, fireEvent.wheel, fireEvent.pointerDown, fireEvent.pointerCancel, fireEvent.scroll]) {
    fireEvent.pointerEnter(button);
    stop(button);
    await advance();
  }
  fireEvent.pointerEnter(button, { pointerType: 'touch' });
  await advance();
  fireEvent.pointerEnter(button, { buttons: 1 });
  await advance();
  expect(materialPeek(target, true)).toBeUndefined();
  expect(materialPeek({ ...target, relative: '模型.dwg' })).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
});

it('离开后旧的文件内容即使晚到也不能替换新文件，移除节点后释放浮层', async () => {
  let finish!: (value: ArrayBuffer) => void;
  invoke.mockResolvedValueOnce(stamp).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(stamp).mockResolvedValueOnce(new TextEncoder().encode('入口改造\n保留老墙').buffer);
  const first = mount();
  const second = render(<LocalMaterial projectId="p" item={{ id: 'a', kind: 'file', label: '我的别名', path: '/资料/说明.docx' }}/>);
  fireEvent.pointerEnter(first);
  await advance();
  fireEvent.pointerLeave(first);
  fireEvent.pointerEnter(screen.getByTitle('/资料/说明.docx'));
  await advance();
  await act(async () => { finish(new Uint8Array([10, 0, 0, 0, 2]).buffer); });
  expect(card()).toHaveTextContent('说明.docx');
  expect(card()).toHaveTextContent('保留老墙');
  expect(url).not.toHaveBeenCalled();
  await act(async () => { second.unmount(); });
  expect(card()).toBeNull();
});

it('留存副本沿用交付记录的授权和缩略图缓存，离开时释放临时地址', async () => {
  const copy = { projectId: 'p', id: 'a', root: 'D:\\设计\\立面.png', relative: '', receipt: 'r', copy: true };
  await loadMaterialThumbnail(thumbnailKey(copy, stamp), copy, 'image/png');
  invoke.mockClear();
  render(<><MaterialPeek/><DeliveryPreview target={copy} kind="file" label="交付副本"/></>);
  const button = screen.getByRole('button', { name: '交付副本' });
  fireEvent.pointerEnter(button);
  await advance();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][1]).toEqual({ target: copy });
  expect(card()).toHaveTextContent('交付副本 · PNG');
  fireEvent.pointerLeave(button);
  expect(card()).toBeNull();
  expect(revoke).toHaveBeenCalledTimes(1);
});

it('超限、失效或已移走的文件不触发完整预览或外部打开', async () => {
  const button = mount();
  invoke.mockResolvedValueOnce({ ...stamp, size: 25 * 1024 * 1024 }).mockResolvedValueOnce(null).mockRejectedValueOnce('missing');
  for (let i = 0; i < 3; i++) {
    fireEvent.pointerEnter(button);
    await advance();
    expect(card()).toBeNull();
    expect(button.title).toBe('路径');
  }
  expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(Array(3).fill('delivery_stamp'));
});

it('图片解码失败时让出 Esc 并释放地址', async () => {
  const button = mount();
  fireEvent.pointerEnter(button);
  await advance();
  fireEvent.error(card()!.querySelector('img')!);
  expect(card()).toBeNull();
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(fireEvent.keyDown(button, { key: 'Escape' })).toBe(true);
});
