import { useEffect, useState, type CSSProperties } from 'react';

/**
 * 24 小时制 HH:MM。不用 <input type="time">：它跟随系统 12/24 小时制，窄宽度下会截掉上午 / 下午。
 * 输入 930、9:30、9：30 都认；不合法时退回原值。allowEmpty 时清空即取消时间。
 */
export function TimeField({
  value,
  onChange,
  onValidityChange,
  disabled,
  label,
  allowEmpty = false,
  className = 'font-mono-num h-8 w-[64px] rounded-[var(--radius-md)] px-2 text-center text-xs outline-none disabled:opacity-50',
  style,
}: {
  value: string;
  onChange: (v: string) => void;
  /** 排期确认需保留输错的值，禁止退回原时间后误提交。 */
  onValidityChange?: (valid: boolean) => void;
  disabled?: boolean;
  label: string;
  allowEmpty?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const raw = draft.trim();
    if (allowEmpty && !raw) {
      onValidityChange?.(true);
      setDraft('');
      if (value) onChange('');
      return;
    }
    const m = /^(\d{1,2})[:：.]?(\d{2})$/.exec(raw);
    const h = m ? Number(m[1]) : NaN;
    const min = m ? Number(m[2]) : NaN;
    if (h >= 0 && h < 24 && min >= 0 && min < 60) {
      const next = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      onValidityChange?.(true);
      setDraft(next);
      if (next !== value) onChange(next);
    } else if (onValidityChange) {
      onValidityChange(false);
    } else {
      setDraft(value);
    }
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      value={draft}
      disabled={disabled}
      aria-label={label}
      placeholder="HH:MM"
      maxLength={5}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && onValidityChange) {
          e.stopPropagation();
          setDraft(value);
          onValidityChange(true);
        }
        if (e.key === 'Enter') {
          // 弹窗里回车只确认时间，不触发保存
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={className}
      style={style}
    />
  );
}
