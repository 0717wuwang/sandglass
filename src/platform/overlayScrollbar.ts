/**
 * 浮层竖向滚动条：原生竖向滚动条宽度设为 0（见 index.css），由这里画一根不占布局的细条。
 *
 * 为什么不用原生的：接了鼠标的 macOS 用「经典」滚动条，WKWebView 里
 * `scrollbar-gutter: stable` 按原生 17px 预留，却画自定义的 6px 条——
 * 出现滚动条时内容反而变宽 11px、往右跳。浮层条完全不占宽度，内容永远不动。
 *
 * 行为接近 macOS 的浮层滚动条：滚动时出现，停下约 1 秒淡出；
 * 鼠标移到滚动区域右缘也会出现，可以按住拖动。
 */

const IDLE_MS = 1000;
const EDGE_PX = 14;
const INSET = 2;
const WIDTH = 6;
const MIN_THUMB = 28;

type Drag = { y: number; scrollTop: number; ratio: number };

function isScroller(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const oy = getComputedStyle(el).overflowY;
  return oy === 'auto' || oy === 'scroll';
}

function scrollerAt(node: EventTarget | null): HTMLElement | null {
  let el = node instanceof Element ? node : null;
  while (el && el !== document.documentElement) {
    if (isScroller(el)) return el;
    el = el.parentElement;
  }
  return null;
}

export function installOverlayScrollbar() {
  const w = window as Window & { __sgOverlayScrollbar?: boolean };
  if (w.__sgOverlayScrollbar) return;
  w.__sgOverlayScrollbar = true;

  const thumb = document.createElement('div');
  thumb.className = 'sg-scroll-thumb';
  thumb.setAttribute('aria-hidden', 'true');

  let target: HTMLElement | null = null;
  let hideTimer = 0;
  let frame = 0;
  let drag: Drag | null = null;
  let overThumb = false;

  const metrics = (el: HTMLElement) => {
    const track = el.clientHeight - INSET * 2;
    const size = Math.max(MIN_THUMB, (track * el.clientHeight) / el.scrollHeight);
    return { track, size, range: el.scrollHeight - el.clientHeight };
  };

  const hide = () => {
    thumb.classList.remove('is-visible');
    resize?.disconnect();
    target = null;
  };

  const scheduleHide = () => {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      if (!drag && !overThumb) hide();
    }, IDLE_MS);
  };

  const place = () => {
    const el = target;
    if (!el || !el.isConnected || el.scrollHeight <= el.clientHeight + 1) {
      hide();
      return;
    }
    const r = el.getBoundingClientRect();
    const { track, size, range } = metrics(el);
    const progress = range > 0 ? Math.min(1, Math.max(0, el.scrollTop / range)) : 0;
    const x = r.left + el.clientLeft + el.clientWidth - WIDTH - INSET;
    const y = r.top + el.clientTop + INSET + progress * (track - size);
    thumb.style.height = `${size}px`;
    thumb.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };

  // 编辑框可在滚动中调整高度，浮层也要跟随当前滚动区的边界。
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
  const show = (el: HTMLElement) => {
    if (target !== el) {
      resize?.disconnect();
      resize?.observe(el);
      target = el;
    }
    // 模态 <dialog> 在顶层渲染：细条要挂进同一个 dialog，否则会被压在下面
    const host = el.closest('dialog[open]') ?? document.body;
    if (thumb.parentNode !== host) host.appendChild(thumb);
    thumb.classList.add('is-visible');
    place();
    scheduleHide();
  };

  const onScroll = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || !isScroller(el)) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => show(el));
  };

  const onPointerMove = (e: PointerEvent) => {
    if (drag || e.target === thumb || e.pointerType === 'touch') return;
    cancelAnimationFrame(frame);
    const { clientX, clientY, target: node } = e;
    frame = requestAnimationFrame(() => {
      const el = scrollerAt(node);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const right = r.left + el.clientLeft + el.clientWidth;
      if (clientX >= right - EDGE_PX && clientX <= right && clientY >= r.top && clientY <= r.bottom) show(el);
    });
  };

  thumb.addEventListener('pointerenter', () => {
    overThumb = true;
    window.clearTimeout(hideTimer);
  });
  thumb.addEventListener('pointerleave', () => {
    overThumb = false;
    if (!drag) scheduleHide();
  });
  thumb.addEventListener('pointerdown', (e) => {
    if (!target || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const { track, size, range } = metrics(target);
    drag = { y: e.clientY, scrollTop: target.scrollTop, ratio: track > size ? range / (track - size) : 0 };
    thumb.setPointerCapture(e.pointerId);
    thumb.classList.add('is-dragging');
    window.clearTimeout(hideTimer);
  });
  thumb.addEventListener('pointermove', (e) => {
    if (!drag || !target) return;
    target.scrollTo({ top: drag.scrollTop + (e.clientY - drag.y) * drag.ratio, behavior: 'instant' });
  });
  const endDrag = (e: PointerEvent) => {
    if (!drag) return;
    drag = null;
    if (thumb.hasPointerCapture(e.pointerId)) thumb.releasePointerCapture(e.pointerId);
    thumb.classList.remove('is-dragging');
    scheduleHide();
  };
  thumb.addEventListener('pointerup', endDrag);
  thumb.addEventListener('pointercancel', endDrag);

  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('resize', hide);
  window.addEventListener('blur', hide);
}
