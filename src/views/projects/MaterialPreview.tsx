import { fileManager } from '../../platform/system';
import { pathForDisplay } from '../../domain/localPath';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, ExternalLink, FolderOpen, Minus, Plus, X } from 'lucide-react';
import { MarkdownText } from '../../components/MarkdownText';
import { Segmented } from '../../components/Segmented';
import { Dialog } from '../../components/Dialog';
import { inspectMaterial, loadMaterialImage, materialMessage, type MaterialTarget, type Preview } from '../../platform/materials';
import { DeliveryVerification } from '../../components/DeliveryVerification';
import { useSandglassStore } from '../../store/useSandglassStore';
import { MaterialVideo } from './MaterialVideo';
import { OfficePreview } from './OfficePreview';

const PdfPage = lazy(() => import('./PdfPage'));

function MaterialImage({ target, format, name, size }: { target: MaterialTarget; format: string; name: string; size: number }) {
  const [page, setPage] = useState(1);
  const [image, setImage] = useState<{ url: string; page: number; pages: number }>();
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pdf = format === 'pdf';
  const viewport = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLElement | null>(null);
  const [compatibility, setCompatibility] = useState(false);
  const [count, setCount] = useState(0);
  const direct = pdf && size <= 24 * 1024 * 1024 && !compatibility;
  const fallback = useCallback(() => setCompatibility(true), []);
  const pages = direct ? count : image?.pages;
  const anchor = useRef<{ x: number; y: number; u: number; v: number } | null>(null);
  const minimum = pdf ? .25 : 1;
  const percent = Math.round(zoom * 100);

  useLayoutEffect(() => {
    const area = viewport.current!;
    function wheel(event: WheelEvent) {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = picture.current?.getBoundingClientRect();
      if (!rect || !event.deltaY) return;
      const { clientX: x, clientY: y } = event;
      if (rect.width && rect.height) anchor.current = { x, y, u: (x - rect.left) / rect.width, v: (y - rect.top) / rect.height };
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1);
      setZoom(z => Math.min(4, Math.max(minimum, z * Math.exp(-pixels / 420))));
    }
    area.addEventListener('wheel', wheel, { passive: false });
    return () => area.removeEventListener('wheel', wheel);
  }, [minimum]);

  // 布局更新后让指针所指的页内位置保持不动，包括小于窗口宽度时的居中边距。
  useLayoutEffect(() => {
    const point = anchor.current;
    const rect = picture.current?.getBoundingClientRect();
    if (point && rect && viewport.current) {
      viewport.current.scrollLeft += rect.left + point.u * rect.width - point.x;
      viewport.current.scrollTop += rect.top + point.v * rect.height - point.y;
    }
    anchor.current = null;
  }, [zoom, page]);

  useEffect(() => {
    if (direct) return;
    let active = true;
    let url: string | undefined;
    loadMaterialImage(target, format, page).then(result => {
      if (!active) return;
      url = URL.createObjectURL(result.blob);
      setImage({ url, page, pages: result.pages });
    }).catch(err => { if (active) setError(target.copy && err === 'tooLarge' ? '图片超过 24 MB，可另存副本后查看' : materialMessage(err)); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [format, page, target, attempt, direct]);

  const loading = direct ? !count : !error && image?.page !== page;
  const turn = (n: number) => {
    if (viewport.current) viewport.current.scrollTop = 0;
    setError(''); setPage(n);
  };
  return <>
    <div ref={viewport} data-preview-viewport="" className="flex min-h-0 flex-1 overflow-auto overscroll-contain bg-[var(--badge-bg)] [overflow-anchor:none]">
      {direct ? <div className="relative m-auto shrink-0 self-start" style={{ width: zoom * 100 + '%' }}
        ref={node => { picture.current = node; }}>
        <Suspense fallback={<p className="p-5 text-center text-xs">正在读取 PDF…</p>}>
          <PdfPage target={target} page={page} onPages={setCount} onFallback={fallback}/>
        </Suspense>
      </div> : error ? <p className="m-auto p-5" role="alert">{error}
        <button type="button" className="sg-link ml-2" onClick={() => { setError(''); setImage(undefined); setAttempt(n => n + 1); }}>重试</button>
      </p> : loading ? <p className="m-auto" role="status">正在读取…</p> :
        <img ref={node => { picture.current = node; }} src={image?.url} alt={name} className="m-auto max-w-none shrink-0 self-start object-contain" draggable={false}
          style={{ width: zoom * 100 + '%', height: pdf ? 'auto' : zoom * 100 + '%' }} onError={() => setError('无法显示图片')} />}
    </div>
    <div className="flex items-center justify-center gap-2 border-t border-[var(--hairline)] py-1.5 text-xs">
      {pdf && <>
        <button type="button" aria-label="上一页" className="sg-menu-item" disabled={loading || page <= 1} onClick={() => turn(page - 1)}><ChevronLeft size={14}/></button>
        <span className="font-mono-num" aria-live="polite">{page} / {pages || '…'}</span>
        <button type="button" aria-label="下一页" className="sg-menu-item mr-4" disabled={loading || page >= (pages ?? 1)} onClick={() => turn(page + 1)}><ChevronRight size={14}/></button>
      </>}
      <button type="button" className="sg-menu-item" aria-label="缩小" disabled={zoom <= minimum} onClick={() => setZoom(Math.max(minimum, zoom - .25))}><Minus size={14}/></button>
      <button type="button" className="sg-link font-mono-num" title={pdf ? '适应宽度' : '适应窗口'} onClick={() => setZoom(1)}>{percent}%</button>
      <button type="button" className="sg-menu-item" aria-label="放大" disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom + .25))}><Plus size={14}/></button>
      {pdf && <span className="ml-2 text-[var(--ink-muted)]">{direct ? '⌘ / Ctrl + 滚轮缩放' : '兼容预览 · 仅图像'}</span>}
    </div>
  </>;
}

function PreviewBody({ preview, target, name }: { preview: Preview; target: MaterialTarget; name: string }) {
  const [mode, setMode] = useState<'read' | 'source'>('read');
  if (preview.kind === 'video') return <MaterialVideo token={preview.token} />;
  if (preview.kind === 'document' || preview.kind === 'table') return <OfficePreview preview={preview} target={target} />;
  if (preview.kind === 'file') {
    if (preview.format === 'officeInvalid' || preview.format === 'officeLimit') {
      return <p className="m-auto p-5">{preview.format === 'officeLimit' ? '文件超过 24 MB 或展开内容过大' : '无法读取文档，可能已加密或格式不受支持'}，{target.copy ? '可另存副本后查看' : '请用默认应用打开'}</p>;
    }
    if (preview.format === 'unsupported') return <p className="m-auto p-5">{target.copy ? '暂不支持预览此格式，可另存副本后查看' : materialMessage('unsupported')}</p>;
    return <MaterialImage size={preview.size} format={preview.format} target={target} name={name} />;
  }
  const markdown = /\.(md|markdown)$/i.test(name);
  return <>
    {markdown && <div className="flex justify-end px-4 pt-2">
      <Segmented label="Markdown 预览" value={mode} onChange={setMode}
        options={[{ key: 'read', label: '排版' }, { key: 'source', label: '源码' }]}/>
    </div>}
    <div className="min-h-0 flex-1 select-text overflow-auto px-6 py-5">
      {markdown && mode === 'read' ? <MarkdownText file text={preview.text}/> :
        <pre className="font-mono text-[12.5px] leading-relaxed">{preview.text}</pre>}
      {preview.truncated && <p className="mt-3 text-xs text-[var(--ink-muted)]">仅显示前 128 KB，{target.copy ? '可另存副本查看全文' : '查看全文请用默认应用打开'}</p>}
    </div>
  </>;
}

function LatestDelivery({ target }: { target: MaterialTarget }) {
  const project = useSandglassStore(s => s.projects.find(p => p.id === target.projectId));
  let latest;
  for (const card of project?.deliverables ?? []) {
    for (const receipt of card.records ?? []) {
      const material = receipt.materials.find(m => m.id === target.id && m.value === target.root);
      if (material && (!latest || (receipt.confirmedAt ?? 0) > (latest.receipt.confirmedAt ?? 0))) latest = { receipt, material };
    }
  }
  if (!latest) return null;
  return <div className="flex flex-wrap items-center gap-2 border-b border-[var(--hairline)] px-4 py-2 text-xs">
    <span className="truncate">最近交付 · {latest.receipt.title}</span>
    <DeliveryVerification key={latest.receipt.id} projectId={target.projectId} receipt={latest.receipt.id} material={latest.material} />
  </div>;
}

export function MaterialPreview({ selection, onClose }: {
  selection: { target: MaterialTarget; preview: Preview }; onClose: () => void;
}) {
  const { target, preview } = selection;
  const name = (target.relative || pathForDisplay(target.root)).split('/').pop()!;
  const close = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  useEffect(() => { close.current?.focus({ preventScroll: true }); }, []);
  const external = (action: 'open' | 'reveal' | 'saveCopy') => {
    setError('');
    void inspectMaterial(target, action).catch(err => setError(materialMessage(err)));
  };
  return createPortal(<Dialog open size="xl" containFocus ariaLabel={'预览 ' + name} onClose={onClose}>
    <div className="flex items-center gap-2 border-b border-[var(--hairline)] px-4 py-2">
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-semibold">{target.copy ? '交付副本 · ' : target.receipt ? '当前原件 · ' : ''}{name}</h3>
        <p className="truncate text-[11px] text-[var(--ink-muted)]">{target.copy ? '流沙留存 · 已核对内容摘要' : target.relative ? `${pathForDisplay(target.root)}/${target.relative}` : target.root}</p>
      </div>
      <button type="button" className="sg-menu-item shrink-0" title={`在${fileManager}中显示`} aria-label={`在${fileManager}中显示`} onClick={() => external('reveal')}><FolderOpen size={14}/></button>
      {target.copy ? <button type="button" className="sg-menu-item shrink-0" onClick={() => external('saveCopy')}><Download size={14}/>另存副本</button> : <button type="button" className="sg-menu-item shrink-0" onClick={() => external('open')}><ExternalLink size={14}/>用默认应用打开</button>}
      <button type="button" ref={close} className="sg-menu-item shrink-0" aria-label="关闭预览" onClick={onClose}><X size={15}/></button>
    </div>
    {error && <p role="alert" className="px-4 py-2 text-xs text-[var(--danger)]">{error}</p>}
    {!target.receipt && !target.relative && <LatestDelivery target={target} />}
    <PreviewBody target={target} preview={preview} name={name} />
  </Dialog>, document.body);
}
