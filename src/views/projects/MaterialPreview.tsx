import { fileManager } from '../../platform/system';
import { pathForDisplay } from '../../domain/localPath';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Maximize2, Minimize2, ChevronLeft, ChevronRight, Download, ExternalLink, FolderOpen, Minus, Plus, X } from 'lucide-react';
import { MarkdownText } from '../../components/MarkdownText';
import { Segmented } from '../../components/Segmented';
import { Dialog } from '../../components/Dialog';
import { inspectMaterial, loadMaterialImage, loadMaterialThumbnail, thumbnailKey, materialMessage, releaseVideo, type MaterialTarget, type Preview } from '../../platform/materials';
import type { FileStamp } from '../../domain/types';
import { deliverySize } from '../../domain/delivery';
import { DeliveryVerification } from '../../components/DeliveryVerification';
import { useSandglassStore } from '../../store/useSandglassStore';
import { MaterialVideo } from './MaterialVideo';
import { OfficePreview } from './OfficePreview';

const PdfPage = lazy(() => import('./PdfPage'));

type Display = { compact?: boolean; stamp?: FileStamp };

function MaterialImage({ target, format, name, size, compact, stamp }: Display & { target: MaterialTarget; format: string; name: string; size: number }) {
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
  const pan = useRef<{ x: number; y: number } | null>(null);
  const [jump, setJump] = useState<string>();
  const smallPdf = pdf && !!compact;
  const direct = !compact && pdf && size <= 24 * 1024 * 1024 && !compatibility;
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
    const request = !pdf && stamp && !attempt
      ? loadMaterialThumbnail(thumbnailKey(target, stamp), target, format).then(blob => ({ blob, pages: 1 }))
      : loadMaterialImage(target, format, page, smallPdf || undefined);
    request.then(result => {
      if (!active) return;
      url = URL.createObjectURL(result.blob);
      setImage({ url, page, pages: result.pages });
    }).catch(err => { if (active) setError(target.copy && err === 'tooLarge' ? '图片超过 24 MB，可另存副本后查看' : materialMessage(err)); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [format, page, target, attempt, direct, smallPdf, pdf, stamp]);

  const loading = direct ? !count : !error && image?.page !== page;
  const turn = (n: number) => {
    if (viewport.current) viewport.current.scrollTop = 0;
    setError(''); setPage(n);
  };
  return <>
    <div ref={viewport} data-preview-viewport=""
      style={{ cursor: !pdf && zoom > 1 ? 'grab' : undefined }}
      onPointerDown={e => {
        if (pdf || zoom <= 1 || e.button !== 0 || !picture.current) return;
        const area = e.currentTarget;
        area.setPointerCapture(e.pointerId);
        pan.current = { x: area.scrollLeft + e.clientX, y: area.scrollTop + e.clientY };
      }}
      onPointerMove={e => {
        if (!pan.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.scrollLeft = pan.current.x - e.clientX;
        e.currentTarget.scrollTop = pan.current.y - e.clientY;
      }}
      onLostPointerCapture={() => { pan.current = null; }}
      className="flex min-h-0 flex-1 overflow-auto overscroll-contain bg-[var(--badge-bg)] [overflow-anchor:none]">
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
        {jump === undefined ? <button type="button" title="跳转到页" disabled={loading || !pages}
          className="sg-link font-mono-num" aria-live="polite" onClick={() => setJump(String(page))}>{page} / {pages || '…'}</button> :
          <input autoFocus inputMode="numeric" aria-label="跳转到页" className="font-mono-num w-14 rounded-[var(--radius-sm)] border border-[var(--hairline-strong)] py-1 text-center" value={jump}
            onFocus={e => e.currentTarget.select()} onChange={e => setJump(e.target.value.replace(/\D/g, ''))}
            onBlur={() => setJump(undefined)} onKeyDown={e => {
              if (e.key === 'Escape') { e.stopPropagation(); setJump(undefined); }
              if (e.key === 'Enter') {
                if (jump) turn(Math.max(1, Math.min(Number(jump), pages ?? page)));
                setJump(undefined);
              }
            }} />}
        <button type="button" aria-label="下一页" className="sg-menu-item mr-4" disabled={loading || page >= (pages ?? 1)} onClick={() => turn(page + 1)}><ChevronRight size={14}/></button>
      </>}
      <button type="button" className="sg-menu-item" aria-label="缩小" disabled={zoom <= minimum} onClick={() => setZoom(Math.max(minimum, zoom - .25))}><Minus size={14}/></button>
      <button type="button" className="sg-link font-mono-num" title={pdf ? '适应宽度' : '适应窗口'} onClick={() => setZoom(1)}>{percent}%</button>
      <button type="button" className="sg-menu-item" aria-label="放大" disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom + .25))}><Plus size={14}/></button>
      {pdf && !compact && <span className="ml-2 text-[var(--ink-muted)]">{direct ? '⌘ / Ctrl + 滚轮缩放' : '兼容预览 · 仅图像'}</span>}
    </div>
  </>;
}

function PreviewBody({ preview, target, name, compact, stamp }: Display & { preview: Preview; target: MaterialTarget; name: string }) {
  const [mode, setMode] = useState<'read' | 'source'>('read');
  if (preview.kind === 'video') return <MaterialVideo token={preview.token} />;
  if (preview.kind === 'document' || preview.kind === 'table') return <OfficePreview preview={preview} target={target} />;
  if (preview.kind === 'file') {
    if (preview.format === 'officeInvalid' || preview.format === 'officeLimit') {
      return <p className="m-auto p-5">{preview.format === 'officeLimit' ? '文件超过 24 MB 或展开内容过大' : '无法读取文档，可能已加密或格式不受支持'}，{target.copy ? '可另存副本后查看' : '请用默认应用打开'}</p>;
    }
    if (preview.format === 'unsupported') return <p className="m-auto p-5">{target.copy ? '暂不支持预览此格式，可另存副本后查看' : materialMessage('unsupported')}</p>;
    return <MaterialImage compact={compact} stamp={stamp} size={preview.size} format={preview.format} target={target} name={name} />;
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

type Peek = {
  compact: boolean; toggleSize: () => void;
  stamp: FileStamp; format: string; cover?: string | Blob;
};

function OfficeCover({ cover }: { cover: string | Blob }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (typeof cover === 'string') return;
    const url = URL.createObjectURL(cover);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [cover]);
  if (typeof cover !== 'string') return src && <img src={src} alt="内嵌封面" className="min-h-0 flex-1 object-contain"/>;
  const [heading, ...lines] = cover.split(/\n+/);
  return <div className="min-h-0 flex-1 overflow-hidden bg-[var(--bg-hover)] p-5">
    <div className="mb-3 h-0.5 w-7 bg-[var(--accent)]"/>
    <div className="line-clamp-3 break-words text-base font-semibold">{heading}</div>
    <p className="mt-2 line-clamp-6 whitespace-pre-line break-words text-[13px] leading-relaxed text-[var(--ink-secondary)]">{lines.join('\n')}</p>
  </div>;
}

function FileContent({ target, name, initial, compact, stamp }: Display & {
  target: MaterialTarget; name: string; initial?: Preview;
}) {
  const [preview, setPreview] = useState(initial);
  const [error, setError] = useState('');
  useEffect(() => {
    if (initial) return;
    let active = true;
    void inspectMaterial(target, 'inspect').then(result => {
      // 连续阅览不创建播放器。文件若已被替换，仍须回收可能发放的访问令牌。
      if (result.kind === 'video') releaseVideo(result.token);
      if (!active) return;
      if (result.kind === 'directory' || result.kind === 'opened' || result.kind === 'video') setError(materialMessage('changed'));
      else setPreview(result);
    }).catch(err => { if (active) setError(materialMessage(err)); });
    return () => { active = false; };
  }, [initial, target]);
  if (error) return <p role="alert" className="m-auto p-5 text-sm">{error}</p>;
  return preview ? <PreviewBody {...{ target, name, preview, compact, stamp }}/> : <p className="m-auto text-sm" role="status">正在读取…</p>;
}

export function MaterialPreview({ selection, onClose, peek }: {
  selection: { target: MaterialTarget; preview?: Preview; files?: MaterialTarget[] }; onClose: () => void; peek?: Peek;
}) {
  const files = selection.files ?? [selection.target];
  const [index, setIndex] = useState(() => files.indexOf(selection.target));
  const target = files[index];
  const original = target === selection.target;
  const path = target.relative ? pathForDisplay(target.root) + '/' + target.relative : pathForDisplay(target.root);
  const name = path.split('/').pop()!;
  const close = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<{ target: MaterialTarget; message: string }>();
  const compact = !!peek?.compact;
  const count = files.length;
  useEffect(() => { if (!compact) close.current?.focus({ preventScroll: true }); }, [compact]);

  const move = useCallback((delta: number) => {
    setFailure(undefined);
    setIndex(i => Math.max(0, Math.min(i + delta, count - 1)));
  }, [count]);
  useEffect(() => {
    if (count < 2) return;
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const card = close.current?.closest('[role="dialog"]');
      if (!card || (compact && !card.matches(':hover') && !card.contains(document.activeElement))) return;
      if (card.querySelector('[aria-expanded="true"]') || (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable="true"],[role="listbox"]'))) return;
      e.preventDefault();
      e.stopPropagation();
      move(e.key === 'ArrowLeft' ? -1 : 1);
    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [count, compact, move]);

  const external = (action: 'open' | 'reveal' | 'saveCopy') => {
    setFailure(undefined);
    void inspectMaterial(target, action).catch(err => setFailure({ target, message: materialMessage(err) }));
  };
  const action = target.copy ? '另存副本' : '用默认应用打开';
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  const hint = original && peek ? peek.format.replace('image/', '').toUpperCase() + ' · ' + deliverySize(peek.stamp.size) : name.split('.').pop()?.toUpperCase();
  const prefix = target.copy ? '交付副本 · ' : target.receipt ? '当前原件 · ' : '';
  const content = <>
    <div className="flex shrink-0 items-center gap-1 border-b border-[var(--hairline)] px-3 py-2">
      <div className="min-w-0 flex-1" title={target.copy ? '流沙留存 · 已核对内容摘要' : path}>
        <h3 className="truncate text-sm font-semibold">{!compact && prefix}{name}</h3>
        <p className="truncate text-[11px] text-[var(--ink-muted)]">{compact ? prefix + hint + (folder && !target.copy ? ' · ' + folder : '') : target.copy ? '流沙留存 · 已核对内容摘要' : path}</p>
      </div>
      {peek && <button type="button" className="sg-menu-item" title={compact ? '放大预览' : '返回小窗'} onClick={peek.toggleSize}>
        {compact ? <Maximize2 size={15}/> : <Minimize2 size={15}/>}
      </button>}
      <button type="button" className="sg-menu-item shrink-0" title={`在${fileManager}中显示`} aria-label={`在${fileManager}中显示`} onClick={() => external('reveal')}><FolderOpen size={14}/></button>
      <button type="button" className="sg-menu-item shrink-0" title={action} aria-label={action} onClick={() => external(target.copy ? 'saveCopy' : 'open')}>
        {target.copy ? <Download size={14}/> : <ExternalLink size={14}/>}{!compact && action}</button>
      <button type="button" ref={close} className="sg-menu-item shrink-0" aria-label="关闭预览" onClick={onClose}><X size={15}/></button>
    </div>
    {failure?.target === target && <p role="alert" className="px-4 py-2 text-xs text-[var(--danger)]">{failure.message}</p>}
    {!compact && !target.receipt && !target.relative && <LatestDelivery key={target.id} target={target} />}
    {original && peek?.cover ? <OfficeCover cover={peek.cover}/> :
      <FileContent key={'file-' + index} target={target} name={name} compact={compact}
        initial={original ? selection.preview : undefined} stamp={original ? peek?.stamp : undefined}/>}
    {count > 1 && <div className="flex shrink-0 items-center justify-between border-t border-[var(--hairline)] px-2 py-1 text-xs">
      <button type="button" className="sg-menu-item disabled:opacity-40" title="上一份文件（←）" disabled={index === 0} onClick={() => move(-1)}><ArrowLeft size={14}/>上一份文件</button>
      <span className="font-mono-num text-[var(--ink-muted)]" aria-live="polite">{index + 1} / {count}</span>
      <button type="button" className="sg-menu-item disabled:opacity-40" title="下一份文件（→）" disabled={index + 1 === count} onClick={() => move(1)}>下一份文件<ArrowRight size={14}/></button>
    </div>}
  </>;
  return peek ? content : createPortal(<Dialog open size="xl" containFocus ariaLabel={'预览 ' + name} onClose={onClose}>
    {content}
  </Dialog>, document.body);
}
