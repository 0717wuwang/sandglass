import { useRef, useState } from 'react';
import { parseQuickCapture } from '../domain/quickCapture';
import type { Project } from '../domain/types';
import { isImeKey } from '../utils/ime';
import { useSandglassStore } from '../store/useSandglassStore';

export function useQuickCapture(todo: boolean, projects: Project[], today: string) {
  const [text, setText] = useState('');
  const [literal, setLiteral] = useState(false);
  const [composing, setComposing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const add = useSandglassStore(s => s.applyPersonalTodoAction);
  const input = useRef<HTMLInputElement>(null);
  const parsed = todo && !composing ? parseQuickCapture(text, projects, today) : null;
  const capture = literal ? null : parsed;

  function change(value: string) {
    setText(value);
    setNotice('');
    if (!value.trim()) setLiteral(false);
  }

  async function saveTodo() {
    if (!text.trim() || composing || saving) return;
    setSaving(true);
    try {
      const id = await add({ kind: 'add', title: capture?.title ?? text.trim(), capture: capture?.fields });
      change('');
      if (capture) setNotice(['已添加任务', capture.projectTitle, capture.summary].filter(Boolean).join(' · '));
      return id;
    } catch {
      setNotice('没记上，请重试');
    } finally {
      setSaving(false);
    }
  }

  return {
    text, input, change, composing, saving, saveTodo, structured: !!capture,
    inputProps: {
      ref: input, value: text, readOnly: saving,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => change(e.target.value),
      onCompositionStart: () => setComposing(true),
      onCompositionEnd: () => setComposing(false),
      onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter' && (composing || isImeKey(e.nativeEvent))) e.preventDefault();
      },
    },
    preview: todo && <>
      {notice && <div role="status" className="mt-1 truncate px-1 text-[11px] text-[var(--ink-muted)]">{notice}</div>}
      {parsed && (
        <div className="mt-1 flex min-w-0 items-center gap-2 px-1 text-[11px] text-[var(--ink-muted)]">
          {capture ? (
            <div className="min-w-0 flex-1">
              <div className="flex gap-1.5">
                <span className="truncate text-[var(--ink-primary)]" title={capture.title}>{capture.title}</span>
                {capture.projectTitle && (
                  <span className="max-w-[50%] shrink-0 truncate text-[var(--accent-ink)]" title={capture.projectTitle}>
                    @{capture.projectTitle}
                  </span>
                )}
              </div>
              {capture.summary}
            </div>
          ) : <span className="flex-1">原文记为临时待办</span>}
          <button type="button" disabled={saving} className="sg-link shrink-0" onClick={() => {
            setLiteral(!literal);
            input.current?.focus();
          }}>{literal ? '恢复识别' : '保留原文'}</button>
        </div>
      )}
    </>,
  };
}
