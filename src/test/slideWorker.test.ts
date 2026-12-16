import { expect, it, vi } from 'vitest';

const { load, draw } = vi.hoisted(() => ({ load: vi.fn(), draw: vi.fn(() => '<svg/>') }));
vi.mock('@office-kit/pptx', () => ({ loadPresentation: load, getSlides: () => ['第一页', '第二页', '第三页'] }));
vi.mock('@office-kit/pptx-preview', () => ({ renderSlideToSvg: draw }));

it('解析演示文稿期间连续翻页，只绘制最后停留的一页，之后仍可往回翻', async () => {
  const worker = { onmessage: vi.fn<(event: { data: ArrayBuffer | number }) => Promise<void>>(), postMessage: vi.fn() };
  vi.stubGlobal('self', worker);
  try {
    let ready!: (deck: object) => void;
    load.mockReturnValueOnce(new Promise(resolve => { ready = resolve; }));
    await import('../views/projects/pptx.worker');
    await worker.onmessage({ data: new ArrayBuffer(1) });
    const turns = [0, 1, 2, 1].map(data => worker.onmessage({ data }));
    ready({});
    await Promise.all(turns);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ page: 1, count: 3 }));
    await worker.onmessage({ data: 0 });
    expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0 }));
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
