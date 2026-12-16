import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { loadPdfDocument, type MaterialTarget } from '../../platform/materials';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const assets = new URL(import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdf/', document.baseURI).href;
type Props = { target: MaterialTarget; page: number; onPages: (count: number) => void; onFallback: () => void };

export default memo(function PdfPage({ target, page, onPages, onFallback }: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  useEffect(() => {
    let active = true;
    let task: ReturnType<typeof pdfjs.getDocument> | undefined;
    void loadPdfDocument(target).then(async data => {
      if (!active) return;
      task = pdfjs.getDocument({
        data, cMapUrl: assets + 'cmaps/', standardFontDataUrl: assets + 'standard_fonts/',
        wasmUrl: assets + 'wasm/', useWorkerFetch: false, useWasm: false, maxImageSize: 24 * 1024 * 1024,
      });
      const pdf = await task.promise;
      if (active) { setDoc(pdf); onPages(pdf.numPages); }
    }).catch(() => { if (active) onFallback(); });
    return () => { active = false; void task?.destroy().catch(() => {}); };
  }, [target, onPages, onFallback]);

  if (!doc) return loading;
  return <PdfSheet key={page} {...{ doc, page, onFallback }} />;
});

const loading = <p className="p-5 text-center text-xs" role="status">正在读取 PDF…</p>;

function PdfSheet({ doc, page, onFallback }: Pick<Props, 'page' | 'onFallback'> & { doc: PDFDocumentProxy }) {
  const [size, setSize] = useState<{ width: number; height: number }>();
  useEffect(() => {
    let active = true;
    let loaded: PDFPageProxy | undefined;
    void doc.getPage(page).then(p => {
      if (!active) return;
      loaded = p;
      const view = p.getViewport({ scale: 1 });
      // 固定文字层坐标，缩放时只更新外层变换与画布像素密度，保留选区。
      const scale = Math.min(1280 / view.width, 1600 / view.height);
      const width = Math.floor(view.width * scale);
      const height = Math.ceil(view.height * width / view.width);
      if (!(width > 0 && height > 0)) return onFallback();
      setSize({ width, height });
    }).catch(() => { if (active) onFallback(); });
    return () => { active = false; loaded?.cleanup(); };
  }, [doc, page, onFallback]);

  const box = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState<number>();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !size) return;
    const frame = el.parentElement!;
    // 单页 RGBA 画布最多 16 MiB，长边另设上限，避免超长文档耗尽图形内存。
    const limit = Math.min(2560 / Math.max(size.width, size.height), Math.sqrt(4 * 1024 * 1024 / (size.width * size.height)));
    let timer = 0;
    let lastWidth = 0, density = 0;
    let resolution: MediaQueryList | undefined;
    const fit = () => {
      const width = frame.clientWidth;
      const dpr = window.devicePixelRatio || 1;
      if (!width || (width === lastWidth && dpr === density)) return;
      // 窗口移到不同缩放比例的屏幕时，CSS 宽度可能没有变化。
      if (dpr !== density) {
        resolution?.removeEventListener('change', fit);
        resolution = window.matchMedia('(resolution: ' + dpr + 'dppx)');
        resolution.addEventListener('change', fit);
        density = dpr;
      }
      const scale = width / size.width;
      el.style.transform = 'scale(' + scale + ')';
      const next = Math.min(limit, scale * dpr);
      clearTimeout(timer);
      if (!lastWidth) setRatio(next);
      else timer = window.setTimeout(() => setRatio(next), 200);
      lastWidth = width;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => {
      observer.disconnect();
      resolution?.removeEventListener('change', fit);
      clearTimeout(timer);
      // 在 React 清空 ref 之前归还绘图缓冲区。Page 自身负责取消绘制和文字层任务。
      const current = el.querySelector('canvas');
      if (current) current.width = current.height = 0;
    };
  }, [size]);

  if (!size) return loading;
  const fail = () => { if (box.current) onFallback(); };
  return <div className="sg-pdf-page relative w-full overflow-hidden" style={{ aspectRatio: size.width + '/' + size.height }}>
    <div ref={box} className="absolute left-0 top-0 origin-top-left" style={{ width: size.width }}>
      {ratio && <Page pdf={doc} pageNumber={page} width={size.width} devicePixelRatio={ratio} suspense={false}
        renderAnnotationLayer={false} renderTextLayer loading={null} error={null}
        onLoadError={fail} onRenderError={fail}/>}
    </div>
  </div>;
}
