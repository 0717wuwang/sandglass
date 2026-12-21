import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { deliverySize } from '../domain/delivery';
import { fileStamp } from '../platform/delivery';
import { loadMaterialImage, loadMaterialThumbnail, loadOfficePeek, thumbnailKey } from '../platform/materials';
import { eventName, type PeekRequest } from './materialPeekTrigger';

type Card = PeekRequest & { src?: string; text?: string; caption: string; size: number; dismiss: () => void };

async function read({ target, format }: PeekRequest, signal: AbortSignal) {
  const stamp = await fileStamp(target);
  if (signal.aborted || !stamp) return;
  const { size } = stamp;
  if (format.startsWith('image/')) {
    if (size > 8 * 1024 * 1024) return;
    const blob = await loadMaterialThumbnail(thumbnailKey(target, stamp), target, format);
    return { blob, size, caption: format.slice(6).toUpperCase() };
  }
  if (size > 24 * 1024 * 1024) return;
  if (format === 'pdf') {
    const { blob, pages } = await loadMaterialImage(target, format, 1, true);
    return { blob, size, caption: 'PDF · 1 / ' + pages };
  }
  const cover = await loadOfficePeek(target);
  const label = format === 'pptx' ? 'PowerPoint' : 'Word';
  if (typeof cover !== 'string') return { blob: cover, size, caption: label + ' · 内嵌封面' };
  if (cover) return { text: cover, size, caption: label + (format === 'pptx' ? ' · 首张摘录' : ' · 正文摘录') };
}

export function MaterialPeek() {
  const [card, setCard] = useState<Card>();
  useEffect(() => {
    let close: (() => void) | undefined;
    function enter(event: Event) {
      close?.();
      const request = (event as CustomEvent<PeekRequest>).detail;
      const { anchor } = request;
      const controller = new AbortController();
      const { signal } = controller;
      const titles = [anchor, ...anchor.querySelectorAll<HTMLElement>('[title]')]
        .filter(el => el.title).map(el => [el, el.title] as const);
      for (const [el] of titles) el.title = '';
      let src: string | undefined;
      let visible = false;
      const timer = window.setTimeout(async () => {
        if (!anchor.isConnected) return dismiss();
        try {
          const result = await read(request, signal);
          if (signal.aborted) return;
          if (!result || !anchor.isConnected) return dismiss();
          if (result.blob) src = URL.createObjectURL(result.blob);
          visible = true;
          setCard({ ...request, src, caption: result.caption, size: result.size, text: result.text, dismiss });
        } catch {
          // 失效的路径或损坏的文件仍由主动打开时显示修复入口。
          dismiss();
        }
      }, 400);
      // 更换目录或关闭项目时，移除节点不会派发 pointerleave。
      const observer = new MutationObserver(() => { if (!anchor.isConnected) dismiss(); });
      for (let el = anchor.parentElement; el; el = el.parentElement) observer.observe(el, { childList: true });
      function dismiss() {
        if (signal.aborted) return;
        controller.abort();
        observer.disconnect();
        window.clearTimeout(timer);
        for (const [el, title] of titles) if (el.title === '') el.title = title;
        close = undefined;
        if (src) URL.revokeObjectURL(src);
        if (visible) setCard(undefined);
      }
      close = dismiss;
      anchor.addEventListener('pointerleave', dismiss, { signal });
      for (const name of ['pointerdown', 'pointercancel', 'scroll', 'wheel', 'resize', 'blur', 'dragstart']) {
        window.addEventListener(name, dismiss, { capture: true, signal });
      }
      window.addEventListener('keydown', e => {
        if (visible && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
        dismiss();
      }, { capture: true, signal });
    }
    window.addEventListener(eventName, enter);
    return () => { close?.(); window.removeEventListener(eventName, enter); };
  }, []);
  return card && createPortal(<PeekCard card={card} />, document.body);
}

function PeekCard({ card }: { card: Card }) {
  const ref = useRef<HTMLDivElement>(null);
  const { anchor, target, src, text, caption, size, x, y } = card;
  const name = (target.relative || target.root).split(/[\\/]/).pop();
  const [heading, ...lines] = text?.split(/\n+/) ?? [];
  function place() {
    const el = ref.current;
    if (!el) return;
    const box = anchor.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = el;
    const right = innerWidth - w - 12;
    const bottom = innerHeight - h - 12;
    // 向下导图的同级文件横排，给下一张图纸留出鼠标路径。
    const after = box.right + 12, before = box.left - 12 - w;
    let left = after <= right ? after : before >= 12 ? before : x < innerWidth / 2 ? x + 18 : x - 18 - w;
    let top = y - h / 2;
    if (anchor.closest('[data-map-mode="down"]') || (after > right && before < 12)) {
      const below = box.bottom + 12, above = box.top - h - 12;
      if (below <= bottom || above >= 12) {
        top = below <= bottom ? below : above;
        left = (box.left + box.right - w) / 2;
      }
    }
    el.style.left = Math.max(12, Math.min(left, right)) + 'px';
    el.style.top = Math.max(12, Math.min(top, bottom)) + 'px';
    el.style.visibility = 'visible';
    if (window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      el.animate([{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 125, easing: 'ease-out' });
    }
  }
  useLayoutEffect(() => { if (!src) place(); });
  return <div ref={ref} aria-hidden="true" className="sg-material-peek pointer-events-none fixed z-[120] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--hairline-strong)] bg-[var(--bg-surface)] p-1.5 text-[var(--ink-primary)] shadow-[var(--shadow-float)]"
    style={{ visibility: 'hidden', width: 'min(396px, calc(100vw - 24px))' }}>
    {src ? <img src={src} alt="" decoding="async" className="block max-h-[min(400px,60vh)] w-full rounded-[var(--radius-md)] bg-[var(--badge-bg)] object-contain" onLoad={place} onError={card.dismiss} /> :
      <div className="max-h-[min(290px,60vh)] overflow-hidden rounded-[var(--radius-md)] bg-[var(--bg-hover)] p-5">
        <div className="mb-3 h-0.5 w-7 bg-[var(--accent)]"/>
        <div className="line-clamp-3 break-words text-base font-semibold">{heading}</div>
        <p className="mt-2 line-clamp-6 whitespace-pre-line break-words text-[13px] leading-relaxed text-[var(--ink-secondary)]">{lines.join('\n')}</p>
      </div>}
    <div className="px-2 pb-1.5 pt-2.5">
      <div className="truncate text-[13px] font-semibold">{name}</div>
      <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
        <span>{target.copy ? '交付副本 · ' : target.receipt ? '当前原件 · ' : ''}{caption}</span>
        <span className="font-mono-num">{deliverySize(size)}</span>
      </div>
    </div>
  </div>;
}
