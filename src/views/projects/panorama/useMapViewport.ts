import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { PanoramaReturn } from '../../../domain/panorama';
import type { Box } from './layout';

export function useMapViewport(restore?: PanoramaReturn) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [zoom, setZoom] = useState(restore?.zoom ?? 1);
  const anchor = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const resize = () => setWidth(el.clientWidth || 900);
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function scale(level: number, cx?: number, cy?: number) {
    const el = viewport.current!;
    const next = Math.max(Math.min(zoom, 0.35), Math.min(2, Math.round(level * 100) / 100));
    if (next === zoom) return;
    const x = cx ?? el.clientWidth / 2, y = cy ?? el.clientHeight / 2;
    const left = el.querySelector('.sg-map-world')?.getBoundingClientRect().left;
    const start = left === undefined ? -el.scrollLeft : left - el.getBoundingClientRect().left;
    anchor.current = { x: (x - start) / zoom, y: (el.scrollTop + y) / zoom, cx: x, cy: y };
    setZoom(next);
  }
  useLayoutEffect(() => {
    const el = viewport.current!;
    const point = anchor.current;
    if (point) {
      el.scrollLeft = point.x * zoom - point.cx;
      el.scrollTop = point.y * zoom - point.cy;
      anchor.current = null;
    }
    const wheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      scale(zoom * Math.exp(-e.deltaY / 220), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  function locate(box: Box, focus = true) {
    const el = viewport.current!;
    el.scrollLeft = (box.x + box.w / 2) * zoom - el.clientWidth / 2;
    el.scrollTop = box.y * zoom - Math.min(90, el.clientHeight / 4);
    if (focus) focusNode(box.item.key);
  }
  function focusNode(key: string, selector = 'button:not([role=checkbox])') {
    const node = Array.from(viewport.current!.querySelectorAll<HTMLElement>('[data-map-key]')).find(el => el.dataset.mapKey === key);
    (node?.querySelector<HTMLElement>(selector) ?? node?.querySelector('button') ?? viewport.current)?.focus({ preventScroll: true });
  }
  function fit(w: number, h: number) {
    const el = viewport.current!;
    // 超长项目可一次看完整图。手动缩小仍在可读尺寸停下。
    const ratio = Math.min(1, el.clientWidth / w, el.clientHeight / h);
    if (ratio > 0) setZoom(Math.max(0.01, Math.floor(ratio * 100) / 100));
    anchor.current = null;
    el.scrollLeft = el.scrollTop = 0;
  }
  const dragProps = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.button !== 0 || e.pointerType === 'touch' || (e.target as Element).closest('button,input,[role=dialog]')) return;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop };
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      e.currentTarget.scrollLeft = drag.current.x - e.clientX;
      e.currentTarget.scrollTop = drag.current.y - e.clientY;
    },
    onLostPointerCapture() { drag.current = null; },
  };
  return { viewport, width, zoom, setZoom, scale, fit, locate, focusNode, dragProps };
}
