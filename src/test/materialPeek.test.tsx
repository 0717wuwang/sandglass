import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MaterialPeek } from '../components/MaterialPeek';
import { materialItem, materialPeek } from '../components/materialPeekTrigger';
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
  expect(card()).toHaveTextContent('PDF · 1.5 KB');
  expect(card()).toHaveTextContent('1 / 3');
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
  await advance(250);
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

it('图片解码失败时可重试，关闭后让出 Esc 并释放地址', async () => {
  const button = mount();
  fireEvent.pointerEnter(button);
  await advance();
  fireEvent.error(card()!.querySelector('img')!);
  expect(card()).toHaveTextContent('无法显示图片');
  fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
  expect(card()).toBeNull();
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(fireEvent.keyDown(button, { key: 'Escape' })).toBe(true);
});

it('Markdown 排版可选、跨过间隙可进入浮层阅读，放大后保持打开，回到小窗移开后收起', async () => {
  const md = { ...target, relative: '说明.md' };
  invoke.mockImplementation(async cmd => cmd === 'delivery_stamp' ? stamp :
    { kind: 'text', text: '# 图纸说明\n\n**门洞**宽度', truncated: false });
  render(<><MaterialPeek/><button onPointerEnter={materialPeek(md)}>说明</button></>);
  const button = screen.getByText('说明');
  fireEvent.pointerEnter(button);
  await advance();
  expect(screen.getByRole('heading', { name: '图纸说明' })).toBeVisible();
  fireEvent.pointerLeave(button);
  await advance(180);
  fireEvent.pointerEnter(card()!);
  fireEvent.wheel(screen.getByText('门洞'), { deltaY: 30 });
  fireEvent.scroll(screen.getByText('门洞'));
  fireEvent.click(screen.getByText('源码'));
  await advance(300);
  expect(card()!.querySelector('pre')).toHaveTextContent('**门洞**');
  expect(screen.queryByRole('button', { name: /固定/ })).toBeNull();
  fireEvent.click(screen.getByTitle('放大预览'));
  fireEvent.pointerLeave(card()!);
  fireEvent.pointerEnter(button);
  await advance(500);
  expect(invoke).toHaveBeenCalledTimes(2);
  fireEvent.pointerEnter(card()!);
  fireEvent.click(screen.getByTitle('返回小窗'));
  expect(card()!.querySelector('pre')).toHaveTextContent('**门洞**');
  fireEvent.pointerLeave(card()!);
  await advance(249);
  expect(card()).toBeVisible();
  await advance(1);
  expect(card()).toBeNull();
});

it('按目录展示顺序切换，跳页和缩放不切文件，移至另一目录的同名文件不会被选中', async () => {
  const md = { ...target, relative: 'A/说明.md' };
  const picked = vi.fn();
  render(<><MaterialPeek/><div data-material-group="directory" onClick={picked}>
    <button {...materialItem(target, false)}>图纸</button>
    <button {...materialItem({ ...target, relative: 'B/说明.md' }, false)}>另一份</button>
    <button {...materialItem({ ...target, relative: 'A/图.mov' }, false)}>视频</button>
    <button {...materialItem(md, false)}>说明</button>
  </div></>);
  const button = screen.getByText('图纸');
  fireEvent.pointerEnter(button);
  await advance();
  fireEvent.pointerEnter(card()!);
  fireEvent.click(screen.getByLabelText('下一页'));
  await advance(0);
  expect(invoke).toHaveBeenLastCalledWith('material_content', { target, page: 2, peek: true }, undefined);
  fireEvent.click(screen.getByTitle('跳转到页'));
  const input = screen.getByLabelText('跳转到页');
  fireEvent.keyDown(input, { key: 'ArrowRight' });
  fireEvent.change(input, { target: { value: '9' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await advance(0);
  expect(invoke).toHaveBeenLastCalledWith('material_content', { target, page: 3, peek: true }, undefined);
  fireEvent.click(screen.getByLabelText('放大'));
  expect(card()).toHaveTextContent('125%');
  invoke.mockResolvedValueOnce({ kind: 'text', text: '## 仅此文件', truncated: false });
  fireEvent.click(screen.getByText('下一份文件'));
  await advance(0);
  expect(invoke).toHaveBeenLastCalledWith('inspect_material', { target: md, action: 'inspect', offset: 0 }, undefined);
  expect(screen.getByText('下一份文件')).toBeDisabled();
  expect(card()).toHaveTextContent('仅此文件');
  fireEvent.click(screen.getByText('源码'));
  fireEvent.click(screen.getByTitle('放大预览'));
  expect(card()!.querySelector('pre')).toHaveTextContent('## 仅此文件');
  fireEvent.click(screen.getByTitle('返回小窗'));
  act(() => screen.getByText('上一份文件').focus());
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
  await advance(0);
  expect(card()).toHaveTextContent('平面.PDF');
  expect(picked).not.toHaveBeenCalled();
});

it('跨过相邻文件抵达浮层时取消候选，原件和留存副本可对照且只允许另存副本', async () => {
  const original = { ...target, root: '/规划.md', relative: '', receipt: 'r', mapRoot: false, copy: false };
  const copy = { ...original, copy: true };
  invoke.mockImplementation(async name => name === 'delivery_stamp' ? stamp : { kind: 'text', text: '正文', truncated: false });
  render(<><MaterialPeek/><div data-material-group="">
    <button {...materialItem(original, false)}>原件</button>
    <button {...materialItem(copy, false)}>留存</button>
  </div></>);
  const first = screen.getByText('原件');
  const second = screen.getByText('留存');
  fireEvent.pointerEnter(first);
  await advance();
  fireEvent.pointerLeave(first);
  fireEvent.pointerEnter(second);
  await advance(80);
  fireEvent.pointerLeave(second);
  fireEvent.pointerEnter(card()!);
  await advance();
  expect(invoke).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('下一份文件'));
  await advance(0);
  expect(card()).toHaveTextContent('交付副本');
  expect(screen.queryByLabelText('用默认应用打开')).toBeNull();
  fireEvent.click(screen.getByLabelText('另存副本'));
  expect(invoke).toHaveBeenLastCalledWith('inspect_material', { target: copy, action: 'saveCopy', offset: 0 }, undefined);
});

it('快速移入时，即使原文件的原生离开事件晚到也不会收起', async () => {
  const anchor = mount();
  fireEvent.pointerEnter(anchor);
  await advance();
  const panel = card()!;
  fireEvent.pointerEnter(panel);
  fireEvent.pointerLeave(anchor, { relatedTarget: panel.querySelector('img') });
  await advance(300);
  expect(card()).toBe(panel);
  fireEvent.pointerLeave(panel);
  await advance(250);
  expect(card()).toBeNull();
});

it('切到下一份时丢弃晚到的读取结果，原始文件没有被勾选或打开', async () => {
  let finish!: (value: unknown) => void;
  invoke.mockResolvedValueOnce(stamp)
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ kind: 'text', text: '第二份', truncated: false });
  const pick = vi.fn();
  render(<><MaterialPeek/><div data-material-group="" onClick={pick}>
    {['甲/配置.ts', '乙/配置.ts'].map(relative => <button key={relative} {...materialItem({ ...target, relative }, false)}>{relative}</button>)}
  </div></>);
  fireEvent.pointerEnter(screen.getByText('甲/配置.ts'));
  await advance();
  fireEvent.pointerEnter(card()!);
  fireEvent.click(screen.getByText('下一份文件'));
  await advance(0);
  await act(async () => { finish({ kind: 'text', text: '第一份', truncated: false }); });
  expect(card()).toHaveTextContent('乙/');
  expect(card()).toHaveTextContent('第二份');
  expect(card()).not.toHaveTextContent('第一份');
  expect(pick).not.toHaveBeenCalled();
  expect(invoke.mock.calls.slice(1).map(([, args]) => args.action)).toEqual(['inspect', 'inspect']);
});
