import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { MotifKey } from '../domain/types';
import { createPortal } from 'react-dom';
import { containDialogFocus, useDialogEscape } from '../hooks/useDialogKeyboard';

/** 贴着触发元素的小弹层：挂到所在的模态 dialog（否则会被压在下面），下面放不下就往上开，点外面、滚动或改窗口大小就收起 */
export function AnchoredPopover({ anchor, open, onClose, width = 260, label, align = 'start', avoidEdges = false, darkMotif, children }: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  width?: number;
  avoidEdges?: boolean;
  align?: 'start' | 'end';
  darkMotif?: MotifKey;
  /** 给了就当作一个有名字的对话框 */
  label?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });
  useDialogEscape(open, onClose);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const onClose = () => closeRef.current();
    const r = anchor.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const left = Math.min(Math.max(8, align === 'end' ? r.right - width : r.left), window.innerWidth - width - 8);
    setHost(anchor.current.closest('dialog') ?? document.body);
    setPos(below < 340 && r.top > below ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) {
        if (panel.current?.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) {
          document.activeElement.blur();
        }
        onClose();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', onClose);
    };
  }, [open, anchor, width, align]);

  // 时间浮层的高度会随月份和模式改变。空间不够时靠视口内侧展开。
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !avoidEdges || !el || !host) return;
    const reposition = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const h = el.offsetHeight;
      const below = r.bottom + 6;
      const y = below + h <= innerHeight - 8 ? below : r.top - 6 - h;
      const top = Math.max(8, Math.min(innerHeight - h - 8, y < 8 ? r.top - h / 2 : y));
      const x = y < 8 && r.left > width + 14 ? r.left - width - 6 : r.right - width;
      const left = Math.max(8, Math.min(innerWidth - width - 8, x));
      setPos({ left, top });
    };
    reposition();
    const trigger = anchor.current?.matches('button') ? anchor.current : anchor.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
    el.querySelector<HTMLElement>('button:enabled:not([tabindex="-1"])')?.focus({ preventScroll: true });
    const observer = window.ResizeObserver && new ResizeObserver(reposition);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      if (el.contains(document.activeElement) || document.activeElement === document.body) trigger?.focus({ preventScroll: true });
    };
  }, [open, avoidEdges, host, anchor, width]);

  if (!open || !pos || !host) return null;
  return createPortal(
    <div ref={panel} data-theme={darkMotif ? 'dark' : undefined} data-motif={darkMotif} role={label ? 'dialog' : undefined} aria-label={label} onKeyDown={avoidEdges ? containDialogFocus : undefined}
      className="sg-menu fixed z-[90] p-2.5" style={{ ...pos, width, ...(avoidEdges && { maxWidth: 'calc(100vw - 16px)', maxHeight:'calc(100vh - 16px)', overflowY:'auto' }) }}>
      {children}
    </div>,
    host,
  );
}
