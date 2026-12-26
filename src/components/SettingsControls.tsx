import type { ReactNode } from 'react';
import { motion } from 'framer-motion';

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="sg-row flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="min-w-0">
        <div className="text-[13px]" style={{ color: 'var(--ink-primary)' }}>
          {label}
        </div>
        {hint && (
          <div className="mt-0.5 text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
            {hint}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative h-[22px] w-[38px] rounded-full transition-colors"
      style={{ background: checked ? 'var(--accent)' : 'var(--hairline-strong)' }}
    >
      <motion.span
        layout
        transition={{ duration: 0.16 }}
        className="absolute top-[3px] h-4 w-4 rounded-full"
        style={{ left: checked ? 19 : 3, background: 'var(--bg-surface)', boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }}
      />
    </button>
  );
}
