import { useCallback, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { isImeKey } from '../utils/ime';

const escapeHandlers: RefObject<() => void>[] = [];

function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || isImeKey(event)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  escapeHandlers[escapeHandlers.length - 1].current();
}

/** 窗口只派发一次 Esc，按弹窗打开的顺序交给最上层。 */
export function useDialogEscape(open: boolean, onClose: () => void) {
  const handler = useRef(onClose);
  useLayoutEffect(() => { handler.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    if (!open) return;
    escapeHandlers.push(handler);
    if (escapeHandlers.length === 1) window.addEventListener('keydown', onEscape);
    return () => {
      escapeHandlers.splice(escapeHandlers.indexOf(handler), 1);
      if (!escapeHandlers.length) window.removeEventListener('keydown', onEscape);
    };
  }, [open]);
}

/** 在弹层取走焦点前记住来源，只在用户取消时还回去。 */
export function useDialogCancel(open: boolean, close: () => void) {
  const returnFocus = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const origin = document.activeElement;
    const dialog = origin?.closest('[role="dialog"]');
    returnFocus.current = () => {
      const target = origin instanceof HTMLElement && origin.isConnected ? origin :
        dialog?.querySelector<HTMLElement>('input:enabled, textarea:enabled, select:enabled, [role="combobox"]:enabled');
      target?.focus({ preventScroll: true });
    };
    return () => { returnFocus.current = null; };
  }, [open]);
  return useCallback(() => {
    returnFocus.current?.();
    close();
  }, [close]);
}

export function containDialogFocus(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab' || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
  // WebKit 默认 Tab 可跳过按钮，不能只拦截首尾两个控件。
  const controls = [...e.currentTarget.querySelectorAll<HTMLElement>(
    'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex]',
  )].filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert], [hidden]'));
  if (!controls.length) return;
  e.preventDefault();
  const at = controls.findIndex(el => el === document.activeElement);
  const start = at < 0 && e.shiftKey ? 0 : at;
  for (let i = 1; i <= controls.length; i++) {
    const next = controls[(start + (e.shiftKey ? -i : i) + controls.length) % controls.length];
    next.focus();
    if (document.activeElement === next) break;
  }
}
