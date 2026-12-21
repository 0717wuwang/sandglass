import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { useSandglassStore } from '../store/useSandglassStore';
import { isImeKey } from '../utils/ime';
import { Mark } from './DeliveryMaterial';

/**
 * 全局二次确认。由 store.requestConfirm() 驱动，叠在任务弹窗等其他浮层之上；
 * Esc 只关闭自己。危险操作只接受确认按钮上的回车。
 */
export function ConfirmDialog() {
  const confirm = useSandglassStore((s) => s.confirmDialog);
  const resolveConfirm = useSandglassStore((s) => s.resolveConfirm);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [checked, setChecked] = useState<boolean[]>([]);

  useLayoutEffect(() => {
    if (!confirm) return;
    setChecked(confirm.options?.map(option => !!option.defaultChecked) ?? []);
    cancelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeKey(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        resolveConfirm(false);
      } else if (e.key === 'Tab') {
        const controls = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? []);
        if (!controls.length) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const at = controls.findIndex(b => b === document.activeElement);
        controls[at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + controls.length) % controls.length].focus();
      } else if (e.key === 'Enter' && !(e.target instanceof Element && e.target.closest('[role=checkbox]'))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (confirm.danger && e.target !== confirmRef.current) {
          if (e.target === cancelRef.current) resolveConfirm(false);
          else cancelRef.current?.focus();
        } else resolveConfirm(!(confirm.cancelLabel && e.target === cancelRef.current));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirm, resolveConfirm]);

  return (
    <AnimatePresence>
      {confirm && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          onClick={() => resolveConfirm(false)}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 backdrop-blur-[2px]"
          style={{ background: 'color-mix(in srgb, var(--bg-chamber) 40%, transparent)' }}
        >
          <motion.div
            ref={panel}
            role="alertdialog"
            aria-modal="true"
            aria-label={confirm.title}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[calc(100vh-32px)] w-full max-w-[420px] overflow-y-auto overscroll-contain rounded-[var(--radius-xl)] p-5"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--hairline-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            <div className="flex items-start gap-3">
              {confirm.danger && (
                <span
                  className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-md)]"
                  style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                >
                  <AlertTriangle size={15} />
                </span>
              )}
              <div className="min-w-0">
                <h2 className="break-words text-[15px] font-semibold leading-snug" style={{ color: 'var(--ink-primary)' }}>
                  {confirm.title}
                </h2>
                {confirm.message && (
                  <p className="mt-1.5 max-h-[45vh] overflow-y-auto whitespace-pre-line break-words text-[13px] leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {confirm.message}
                  </p>
                )}
              </div>
            </div>
            {confirm.options?.map((option, i) => (
              <button key={option.label} type="button" role="checkbox" aria-checked={!!checked[i]}
                aria-label={option.label} aria-describedby={'confirm-option-hint-' + i}
                className="mt-2.5 flex w-full items-baseline gap-2.5 rounded-[var(--radius-md)] bg-[var(--badge-bg)] p-3 text-left hover:bg-[var(--bg-hover)]"
                onClick={() => {
                  const next = !checked[i];
                  setChecked(checked.map((value, index) => index === i ? next : value));
                  option.onChange(next);
                }}>
                <span className="mt-0.5 self-start"><Mark checked={!!checked[i]} /></span>
                <span className="text-[13px] font-medium">{option.label}
                  <span id={'confirm-option-hint-' + i} className="mt-1 block text-xs font-normal leading-relaxed text-[var(--ink-secondary)]">{option.hint}</span>
                </span>
              </button>
            ))}
            <div className="mt-5 flex justify-end gap-2">
              <button
                ref={cancelRef}
                type="button"
                onClick={() => resolveConfirm(false)}
                title={confirm.cancelLabel}
                className="px-btn h-8 min-w-0 truncate rounded-[var(--radius-md)] px-3.5 text-xs font-medium"
                style={{ background: 'var(--bg-surface)', color: 'var(--ink-primary)' }}
              >
                {confirm.cancelLabel ?? '取消'}
              </button>
              <button
                ref={confirmRef}
                type="button"
                onClick={() => resolveConfirm(true)}
                title={confirm.confirmLabel}
                className="px-btn-primary h-8 min-w-0 truncate rounded-[var(--radius-md)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
                style={{ background: confirm.danger ? 'var(--danger)' : 'var(--accent)' }}
              >
                {confirm.confirmLabel ?? '确认'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
