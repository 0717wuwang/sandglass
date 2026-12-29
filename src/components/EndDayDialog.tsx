import { useState } from 'react';
import { Scissors, X } from 'lucide-react';
import { spanProgress } from '../domain/taskDates';
import { endDayPending } from '../domain/projectStatus';
import { useToday } from '../hooks/useToday';
import { useSandglassStore } from '../store/useSandglassStore';
import { Dialog } from './Dialog';
import { TriageTaskRow } from './TriageTaskRow';
import { WaitingChip } from './WaitingChip';

const quick = 'rounded-[var(--radius-sm)] px-2 py-1 text-xs hover:bg-[var(--bg-hover)]';

export function EndDayDialog({ onClose }: { onClose: () => void }) {
  const today = useToday();
  const { tasks, projects, arrangeEndDay, openTaskDialog, jumpTo, setReviewTab, openReview, taskDialog } = useSandglassStore();
  const [handled, setHandled] = useState<Set<string>>(() => new Set());
  const pending = endDayPending(tasks, projects, today).filter((t) => !handled.has(t.id));
  const split = tasks.filter((t) => handled.has(t.id) && !t.waitingFor && t.deferCount >= 3 && !t.done);

  function handle(ids: string[], action: 'tomorrow' | 'clear' | 'defer' | 'keep') {
    if (action !== 'keep') void arrangeEndDay(ids, action);
    setHandled((previous) => new Set([...previous, ...ids]));
  }

  if (taskDialog.open) return null;
  return (
    <Dialog open onClose={onClose} size="lg" ariaLabel="收工">
      <div className="flex items-center justify-between border-b border-[var(--hairline)] px-6 py-4">
        <h2 className="sg-section-title">收工</h2>
        <button type="button" aria-label="关闭收工" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="min-h-0 overflow-y-auto px-6 py-4">
        {pending.length > 0 ? <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--ink-muted)]">还有 {pending.length} 项待安排</span>
            <button type="button" className="sg-link" onClick={() => handle(pending.map((t) => t.id), 'tomorrow')}>全部明天继续</button>
          </div>
          {pending.map((t) => {
            const deadline = !t.waitingFor && !!t.dueDate && t.dueDate <= today;
            const progress = spanProgress(t, today);
            const future = !t.waitingFor && t.scheduledDate && t.scheduledDate > today;
            const label = t.waitingFor ? '明天再问' : progress ? '明天继续' : '排到明天';
            let reason = t.scheduledDate === today ? `排在今天${t.dueDate ? ' · 截止 ' + t.dueDate : ''}` : '今日主推';
            if (deadline) reason = t.dueDate === today ? '今天截止' : `截止 ${t.dueDate}`;
            if (progress) reason = progress + (deadline ? ' · ' + reason : '');
            else if (future) reason += ' · 已排 ' + t.scheduledDate;
            else if (!t.scheduledDate && deadline) reason += ' · 未安排';
            return <TriageTaskRow key={t.id} task={t} reason={t.waitingFor ? <WaitingChip task={t} today={today} /> : reason} overdue={deadline && t.dueDate !== today}>
              {!future && <button type="button" className={quick} aria-label={`${label}：${t.title}`} onClick={() => handle([t.id], 'tomorrow')}>{label}</button>}
              {deadline && <button type="button" className={quick} aria-label={`顺延截止到明天：${t.title}`} onClick={() => handle([t.id], 'defer')}>顺延截止到明天</button>}
              {deadline && <button type="button" className={quick} aria-label={`去掉截止日：${t.title}`} onClick={() => handle([t.id], 'clear')}>去掉截止日</button>}
              <button type="button" className={quick} aria-label={`保留：${t.title}`} onClick={() => handle([t.id], 'keep')}>保留</button>
            </TriageTaskRow>;
          })}
        </> : <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-[var(--ink-secondary)]">今天的安排已处理完</span>
          <button type="button" className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-1.5 text-xs" onClick={() => {
            setReviewTab('day'); openReview('day', today); onClose(); jumpTo('telemetry');
          }}>写今天的复盘</button>
        </div>}
        {split.map((t) => <button type="button" key={t.id} onClick={() => openTaskDialog({ taskId: t.id })}
          className="mt-3 flex items-center gap-1 text-left text-xs text-[var(--warning)]"><Scissors size={13} />{t.title}已顺延 {t.deferCount} 次，拆成几个子步骤</button>)}
      </div>
    </Dialog>
  );
}
