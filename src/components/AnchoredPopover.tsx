import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { MotifKey } from '../domain/types';
import { createPortal } from 'react-dom';
import { useDialogEscape } from '../hooks/useDialogKeyboard';

/** 贴着触发元素的小弹层：挂到所在的模态 dialog（否则会被压在下面），下面放不下就往上开，点外面、滚动或改窗口大小就收起 */
export function AnchoredPopover({ anchor, open, onClose, width = 260, label, align = 'start', darkMotif, children }: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  width?: number;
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
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose();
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

  if (!open || !pos || !host) return null;
  return createPortal(
    <div ref={panel} data-theme={darkMotif ? 'dark' : undefined} data-motif={darkMotif} role={label ? 'dialog' : undefined} aria-label={label} className="sg-menu fixed z-[90] p-2.5" style={{ ...pos, width }}>
      {children}
    </div>,
    host,
  );
}
