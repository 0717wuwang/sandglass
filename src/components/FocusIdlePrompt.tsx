import { useState } from 'react';
import { Coffee } from 'lucide-react';
import { setIdleReminder, useIdleReminder, type IdleChoice } from '../platform/idleReminder';
import { useSandglassStore } from '../store/useSandglassStore';
import { Row, Toggle } from './SettingsControls';

export function IdleReminderRow() {
  const { enabled, busy, error } = useIdleReminder();
  return <Row label="专注空闲提醒" hint={error || '仅在计时中读取本机空闲时长。连续约 5 分钟无操作，回来后可手动扣除，默认保留时间。'}>
    <Toggle label="专注空闲提醒" checked={enabled} disabled={busy} onChange={v => void setIdleReminder(v)} />
  </Row>;
}

export function FocusIdlePrompt() {
  const enabled = useIdleReminder(s => s.enabled);
  const timer = useSandglassStore(s => s.timer);
  const feedback = useSandglassStore(s => s.focusFeedback);
  const recorded = useSandglassStore(s => !!s.focusFeedback?.idleSeconds && s.focusSessions.some(f => f.id === s.focusFeedback?.id));
  const [busy, setBusy] = useState(false);
  const finished = timer.startedAt === null;
  const round = finished ? feedback : timer;
  const seconds = round?.idleSeconds;
  const startedAt = round?.startedAt;
  if (!enabled || !seconds || startedAt == null || (finished && !recorded)) return null;
  const skip = finished && feedback && feedback.elapsedSeconds - seconds < 60;
  const choose = async (choice: IdleChoice) => {
    if (busy) return;
    setBusy(true);
    try {
      await useSandglassStore.getState().reviewIdle(startedAt, seconds, finished, choice);
    } catch (err) {
      useSandglassStore.getState().showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const button = 'rounded-[var(--radius-sm)] px-2.5 py-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50';
  return <aside aria-label="专注空闲提醒" className="fixed bottom-5 right-5 z-[55] max-w-[calc(100vw-40px)] rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-4 text-xs text-[var(--ink-secondary)] shadow-[var(--shadow-pop)]">
    <p role="status" className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink-primary)]">
      <Coffee size={15} className="text-[var(--accent)]" />{finished ? '上一轮' : '本轮'}约有 {Math.round(seconds / 60)} 分钟没有操作
    </p>
    <p className="mb-2 mt-1.5 leading-5">{skip ? '扣除后不足 1 分钟，可不计本轮。' : '阅读或思考时，可以保留时间。'}记分心也会保留时长。</p>
    <div className="flex flex-wrap justify-end gap-1">
      <button className={button} disabled={busy} onClick={() => void choose('distract')}>记一次分心</button>
      <button className={button} disabled={busy} onClick={() => void choose('deduct')}>{skip ? '不计本轮' : '扣除空闲'}</button>
      <button className={button + ' font-semibold text-[var(--accent)]'} disabled={busy} onClick={() => void choose('keep')}>保留时间</button>
    </div>
  </aside>;
}
