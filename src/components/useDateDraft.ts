import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { zhCN } from 'react-day-picker/locale';
import { parseDateInput, todayIso, weekdayShort } from '../utils/date';
import { isImeKey } from '../utils/ime';

export const CALENDAR = {
  locale: zhCN,
  weekStartsOn: 1 as const,
  className: 'sg-calendar',
  formatters: { formatCaption: (d: Date) => `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` },
};

/** 一个日期输入框的草稿：失焦或回车时解析，认不出就留着原文标红 */
export function useDateDraft(value: string, required: boolean, onCommit: (v: string) => void) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setDraft(value);
    setError(null);
  }, [value]);
  // 表单提交前浏览器会检查它，打错时不会把旧日期当成新日期提交
  useLayoutEffect(() => ref.current?.setCustomValidity(error ?? ''), [error]);

  const fail = (message: string) => {
    ref.current?.setCustomValidity(message);
    setError(message);
  };
  const commit = () => {
    const parsed = parseDateInput(draft, todayIso());
    if ('error' in parsed) return fail(parsed.error);
    if (!parsed.value && required) return fail('请填日期');
    ref.current?.setCustomValidity('');
    setError(null);
    setDraft(parsed.value);
    if (parsed.value !== value) onCommit(parsed.value);
  };
  /** 外面直接给了日期（日历、×、Esc），草稿和报错都换成它 */
  const reset = (v: string) => {
    setDraft(v);
    setError(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e.nativeEvent) || e.metaKey || e.ctrlKey) return;
    if (e.key === 'Enter') {
      // 回车只确认日期，不提交整张表单；焦点留在框里，打错了还能接着改或按 Esc 撤销
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape' && (draft !== value || error)) {
      // 先撤销这次输入，不关掉外面的弹窗
      e.preventDefault();
      reset(value);
    }
  };
  return {
    error,
    reset,
    weekday: draft === value && value ? weekdayShort(value) : '',
    input: {
      ref,
      value: draft,
      placeholder: '年-月-日',
      'data-date-field': '',
      'aria-invalid': error ? true : undefined,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value),
      onBlur: commit,
      onKeyDown,
    },
  };
}
