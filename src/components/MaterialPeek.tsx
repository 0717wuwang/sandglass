import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { containDialogFocus } from '../hooks/useDialogKeyboard';
import { fileStamp } from '../platform/delivery';
import { loadOfficePeek, type Preview } from '../platform/materials';
import { MaterialPreview } from '../views/projects/MaterialPreview';
import { eventName, readingOrder, type PeekRequest } from './materialPeekTrigger';

async function prepare({ target, format, anchor }: PeekRequest, signal: AbortSignal) {
  const stamp = await fileStamp(target);
  if (!stamp || signal.aborted || stamp.size > 24 * 1024 * 1024) return;
  const preview: Preview | undefined = format === 'pdf' || format.startsWith('image/')
    ? { kind: 'file', format, size: stamp.size } : undefined;
  // 掠过 Office 文档只读封面，鼠标移入后才载入版式和翻页控件。
  const cover = format === 'docx' || format === 'pptx' ? await loadOfficePeek(target).catch(() => undefined) : undefined;
  if (signal.aborted || !anchor.isConnected) return;
  return { stamp, cover, selection: { target, preview, files: readingOrder(anchor, target) } };
}

type Card = PeekRequest & NonNullable<Awaited<ReturnType<typeof prepare>>> & {
  dismiss: () => void; stay: () => void; leave: () => void; expanded: boolean;
};

export function MaterialPeek() {
  const [card, setCard] = useState<Card>();
  useEffect(() => {
    let current: Card | undefined;
    let cancel: (() => void) | undefined;
    function enter(event: Event) {
      const request = (event as CustomEvent<PeekRequest>).detail;
      const { anchor } = request;
      if (current?.expanded) return;
      cancel?.();
      if (current?.anchor === anchor) return current.stay();
      const controller = new AbortController();
      const { signal } = controller;
      const titles = [anchor, ...anchor.querySelectorAll<HTMLElement>('[title]')]
        .filter(el => el.title).map(el => [el, el.title] as const);
      for (const [el] of titles) el.title = '';
      let closeTimer: number | undefined;
      const stay = () => { window.clearTimeout(closeTimer); cancel?.(); };
      const leave = () => {
        if (current?.dismiss !== dismiss) return dismiss();
        window.clearTimeout(closeTimer);
        if (!current.expanded) closeTimer = window.setTimeout(dismiss, 250);
      };
      const timer = window.setTimeout(async () => {
        if (!anchor.isConnected) return dismiss();
        try {
          const result = await prepare(request, signal);
          if (!result || signal.aborted) return dismiss();
          current?.dismiss();
          cancel = undefined;
          current = { ...request, ...result, dismiss, stay, leave, expanded: false };
          setCard(current);
        } catch {
          dismiss();
        }
      }, 400);
      const observer = new MutationObserver(() => { if (!anchor.isConnected) dismiss(); });
      for (let el = anchor.parentElement; el; el = el.parentElement) observer.observe(el, { childList: true });
      function dismiss() {
        if (signal.aborted) return;
        controller.abort();
        observer.disconnect();
        window.clearTimeout(timer);
        window.clearTimeout(closeTimer);
        for (const [el, title] of titles) if (!el.title) el.title = title;
        if (cancel === dismiss) cancel = undefined;
        if (current?.dismiss === dismiss) {
          current = undefined;
          setCard(undefined);
        }
      }
      cancel = dismiss;
      // 快速跨过间隙时，React 的浮层 enter 可能先于原节点的原生 leave。
      anchor.addEventListener('pointerleave', e => {
        if (current?.dismiss === dismiss && e.relatedTarget instanceof Element && e.relatedTarget.closest('.sg-material-peek')) return;
        leave();
      }, { signal });
      window.addEventListener('pointerup', e => {
        if (current?.dismiss === dismiss && e.target instanceof Element && !anchor.contains(e.target) && !e.target.closest('.sg-material-peek')) leave();
      }, { signal });
      const outside = (e: Event) => {
        if (e.target instanceof Element && e.target.closest('.sg-material-peek')) return;
        if (current?.dismiss !== dismiss || !current.expanded) dismiss();
      };
      for (const name of ['pointerdown', 'pointercancel', 'scroll', 'wheel', 'dragstart']) {
        window.addEventListener(name, outside, { capture: true, signal });
      }
      window.addEventListener('blur', outside, { signal });
      window.addEventListener('keydown', e => {
        if (current?.dismiss !== dismiss) return dismiss();
        if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
        if (e.target instanceof Element && e.target.closest('.sg-material-peek input, .sg-material-peek [aria-expanded="true"], .sg-material-peek [role="listbox"]')) return;
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement?.closest('.sg-material-peek')) anchor.focus({ preventScroll: true });
        dismiss();
      }, { capture: true, signal });
    }
    window.addEventListener(eventName, enter);
    return () => { cancel?.(); current?.dismiss(); window.removeEventListener(eventName, enter); };
  }, []);
  return card && createPortal(<PeekCard key={JSON.stringify(card.target)} card={card}/>, document.body);
}

function PeekCard({ card }: { card: Card }) {
  const ref = useRef<HTMLDivElement>(null);
  const position = useRef<{ x: number; y: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(false);
  const { anchor, x, y, stay, leave, dismiss, stamp, format, cover, selection } = card;
  const toggleSize = () => {
    const pane = ref.current?.querySelector<HTMLElement>('.overflow-auto');
    if (pane && (pane.scrollTop || pane.scrollLeft)) {
      position.current = { x: pane.scrollLeft / pane.scrollWidth, y: pane.scrollTop / pane.scrollHeight };
    }
    setExpanded(v => !v);
  };
  useLayoutEffect(() => {
    const point = position.current;
    position.current = null;
    const pane = ref.current?.querySelector<HTMLElement>('.overflow-auto');
    if (!point || !pane) return;
    const restore = () => {
      pane.scrollLeft = pane.scrollWidth * point.x;
      pane.scrollTop = pane.scrollHeight * point.y;
    };
    restore();
    // PDF 放大后要等排版引擎给出页面高度。
    const page = pane.firstElementChild;
    if (!expanded || !page || !pane.hasAttribute('data-preview-viewport') || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (page.querySelector('[role="status"]')) return;
      restore();
      observer.disconnect();
    });
    observer.observe(page);
    return () => observer.disconnect();
  }, [expanded]);
  useLayoutEffect(() => {
    card.expanded = expanded;
    if (expanded) stay();
  }, [card, expanded, stay]);
  useLayoutEffect(() => {
    const el = ref.current!;
    function place() {
      if (expanded) {
        el.style.left = el.style.top = '';
        return;
      }
      const box = anchor.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = el;
      const right = innerWidth - w - 12, bottom = innerHeight - h - 12;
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
    }
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor, expanded, x, y]);
  const close = () => {
    if (ref.current?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    dismiss();
  };
  return <>
    {expanded && <div className="fixed inset-0 z-[119] bg-black/20 backdrop-blur-[3px]" onClick={close}/>}
    <div ref={ref} role="dialog" aria-label="文件快览" aria-modal={expanded || undefined}
      onKeyDown={expanded ? containDialogFocus : undefined}
      onPointerEnter={() => { stay(); setActive(true); }} onPointerLeave={e => {
        if (!e.buttons && !(e.relatedTarget instanceof Node && anchor.contains(e.relatedTarget))) leave();
      }}
      onPointerDown={stay} onFocus={() => setActive(true)}
      className={'sg-material-peek fixed z-[120] flex flex-col overflow-hidden overscroll-contain rounded-[var(--radius-lg)] border border-[var(--hairline-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-float)] [&_.overflow-auto]:overscroll-contain ' +
        (expanded ? 'inset-0 m-auto h-[84vh] w-[min(940px,94vw)]' : 'h-[min(430px,calc(100vh-24px))] w-[min(480px,calc(100vw-24px))]')}>
      <MaterialPreview selection={selection} onClose={close} peek={{
        stamp, format, cover: active ? undefined : cover, compact: !expanded, toggleSize,
      }}/>
    </div>
  </>;
}
