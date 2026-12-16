import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import type { PDFDocumentProxy } from 'pdfjs-dist';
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

  const [size, setSize] = useState<{ page: number; width: number; height: number }>();
  useEffect(() => {
    if (!doc) return;
    let active = true;
    void doc.getPage(page).then(p => {
      if (!active) return;
      const view = p.getViewport({ scale: 1 });
      // 控制单页画布内存，滚轮缩放不重新解码或移除当前选区。
      const scale = Math.min(1280 / view.width, 1600 / view.height);
      const width = Math.floor(view.width * scale);
      const height = Math.floor(view.height * width / view.width);
      if (!(width > 0 && height > 0)) return onFallback();
      setSize({ page, width, height });
    }).catch(() => { if (active) onFallback(); });
    return () => { active = false; };
  }, [doc, page, onFallback]);

  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !size) return;
    const fit = () => { el.style.transform = 'scale(' + el.parentElement!.clientWidth / size.width + ')'; };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, [size]);

  if (!doc || size?.page !== page) return <p className="p-5 text-center text-xs" role="status">正在读取 PDF…</p>;
  return <div className="sg-pdf-page relative w-full overflow-hidden" style={{ aspectRatio: size.width + '/' + size.height }}>
    <div ref={box} className="absolute left-0 top-0 origin-top-left" style={{ width: size.width }}>
      <Page pdf={doc} pageNumber={page} width={size.width} devicePixelRatio={2} suspense={false}
        renderAnnotationLayer={false} renderTextLayer loading={null} error={null}
        onLoadError={onFallback} onRenderError={onFallback}/>
    </div>
  </div>;
});
