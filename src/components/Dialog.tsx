import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { containDialogFocus, useDialogEscape } from '../hooks/useDialogKeyboard';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'wide';
  ariaLabel?: string;
  containFocus?: boolean;
  children: ReactNode;
}

const SIZE_CLASS: Record<NonNullable<DialogProps['size']>, string> = {
  sm: 'max-w-[460px]',
  md: 'max-w-[580px]',
  lg: 'max-w-[700px]',
  xl: 'max-w-[880px] h-[78vh]',
  wide: 'max-w-[880px] h-[min(78vh,520px)]',
};

/**
 * Centered architectural macOS dialog with crisp structural hairline,
 * hardware-offset shadow, fast mechanical spring, and Escape dismissal.
 */
export function Dialog({ open, onClose, size = 'md', ariaLabel, containFocus, children }: DialogProps) {
  useDialogEscape(open, onClose);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={e => {
            if (!e.currentTarget.querySelector('[data-keep-backdrop]')) onClose();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ background: 'color-mix(in srgb, var(--bg-chamber) 32%, transparent)' }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            onKeyDown={containFocus ? containDialogFocus : undefined}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className={`flex max-h-[86vh] w-full flex-col overflow-hidden rounded-[var(--radius-xl)] ${SIZE_CLASS[size]}`}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--hairline-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
