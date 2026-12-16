import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PdfPage from '../views/projects/PdfPage';

const { read, open, draw } = vi.hoisted(() => ({ read: vi.fn(), open: vi.fn(), draw: vi.fn() }));
vi.mock('../platform/materials', () => ({ loadPdfDocument: read }));
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: {}, getDocument: open },
  Page: ({ pageNumber, width, devicePixelRatio, onRenderError }: {
    pageNumber: number; width: number; devicePixelRatio: number; onRenderError: () => void;
  }) => {
    draw(onRenderError);
    return <canvas aria-label={String(pageNumber)} width={width * devicePixelRatio} />;
  },
}));

const target = { projectId: 'p', id: 'a', root: '/demo.pdf', relative: '' };
const onPages = vi.fn();
const onFallback = vi.fn();
const view = (page: number) => <PdfPage {...{ target, page, onPages, onFallback }} />;
const sheet = () => ({ getViewport: () => ({ width: 600, height: 800 }), cleanup: vi.fn() });
const getPage = vi.fn();
const destroy = vi.fn();
let resize: () => void;
let width: number;

beforeEach(() => {
  width = 640;
  vi.useFakeTimers();
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('matchMedia', () => new EventTarget());
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.stubGlobal('ResizeObserver', class {
    constructor(fit: () => void) { resize = fit; }
    observe() {}
    disconnect() {}
  });
  read.mockResolvedValue(new ArrayBuffer(1));
  getPage.mockResolvedValue(sheet());
  destroy.mockResolvedValue(undefined);
  open.mockReturnValue({ promise: Promise.resolve({ getPage, numPages: 3 }), destroy });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('按可见宽度绘制，缩放停止后只更新画布分辨率，限制超大画布', async () => {
  render(view(1));
  await act(async () => {});
  const canvas = screen.getByLabelText('1') as HTMLCanvasElement;
  const initial = canvas.width;
  expect(initial).toBeGreaterThanOrEqual(width);
  expect(initial).toBeLessThanOrEqual(width * 2);
  for (width of [900, 1300, 4000]) {
    act(() => { resize(); vi.advanceTimersByTime(60); });
    expect(canvas.width).toBe(initial);
  }
  act(() => vi.advanceTimersByTime(400));
  expect(screen.getByLabelText('1')).toBe(canvas);
  expect(canvas.width).toBeGreaterThan(initial);
  expect(canvas.width ** 2 * 4 / 3).toBeLessThanOrEqual(4 * 1024 * 1024);
  expect(getPage).toHaveBeenCalledTimes(1);
});

it('跨屏时宽度不变也跟随像素比，并在离开时移除监听', async () => {
  const screens = [new EventTarget(), new EventTarget(), new EventTarget()];
  const query = vi.fn().mockReturnValueOnce(screens[0]).mockReturnValueOnce(screens[1]).mockReturnValueOnce(screens[2]);
  vi.stubGlobal('matchMedia', query);
  vi.stubGlobal('devicePixelRatio', 1);
  const { unmount } = render(view(1));
  await act(async () => {});
  const canvas = screen.getByLabelText('1') as HTMLCanvasElement;
  const single = canvas.width;
  vi.stubGlobal('devicePixelRatio', 2);
  act(() => { screens[0].dispatchEvent(new Event('change')); vi.advanceTimersByTime(400); });
  expect(canvas.width).toBe(single * 2);
  vi.stubGlobal('devicePixelRatio', 1);
  act(() => { screens[1].dispatchEvent(new Event('change')); vi.advanceTimersByTime(400); });
  expect(canvas.width).toBe(single);
  unmount();
  vi.stubGlobal('devicePixelRatio', 2);
  screens[2].dispatchEvent(new Event('change'));
  expect(query).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it('翻页时释放旧画布和已渲染的页面，过期错误不切换预览模式，关闭时销毁文档', async () => {
  const first = sheet();
  let reject!: (e: Error) => void;
  getPage.mockResolvedValueOnce(first).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const { rerender, unmount } = render(view(1));
  await act(async () => {});
  const old = screen.getByLabelText('1') as HTMLCanvasElement;
  width = 1280;
  act(() => resize());
  rerender(view(2));
  expect(old.width).toBe(0);
  draw.mock.calls[0][0](); // 已卸载页的绘制错误
  expect(first.cleanup).toHaveBeenCalledTimes(1);
  rerender(view(3));
  await act(async () => reject(new Error('stale')));
  expect(screen.getByLabelText('3')).toBeInTheDocument();
  expect(onFallback).not.toHaveBeenCalled();
  expect(onPages).toHaveBeenCalledTimes(1);
  unmount();
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('在 Worker 初始化期间关闭后，销毁读取任务且忽略迟到的失败', async () => {
  let reject!: (error: Error) => void;
  open.mockReturnValueOnce({ promise: new Promise((_, fail) => { reject = fail; }), destroy });
  const { unmount } = render(view(1));
  await act(async () => {});
  unmount();
  expect(destroy).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error('closed')));
  expect(onFallback).not.toHaveBeenCalled();
  expect(getPage).not.toHaveBeenCalled();
});
