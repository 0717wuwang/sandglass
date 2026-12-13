import { Check, Circle, CircleAlert, Diamond, RotateCcw } from 'lucide-react';
import type { DeliverableStatus, ProjectStatus, TaskBoardStatus } from '../domain/types';

type Status = ProjectStatus | DeliverableStatus | TaskBoardStatus;

/** 图形也表达状态。进度环只画推进，只有明确完成的对象显示勾。 */
export function StatusMark({ status, size = 14, fraction = .5 }: { status: Status; size?: number; fraction?: number }) {
  const props = { size, className: 'shrink-0', 'aria-hidden': true } as const;
  switch (status) {
    case 'done':
    case 'delivered':
      return <Check {...props} strokeWidth={3} className="shrink-0 rounded-full bg-[var(--success)] p-[2px] text-[var(--bg-surface)]" />;
    case 'blocked': return <CircleAlert {...props} color="var(--danger)" />;
    case 'rework': return <RotateCcw {...props} color="var(--danger)" />;
    case 'review': return <Diamond {...props} color="var(--warning)" />;
    case 'planned':
    case 'not_started':
    case 'todo': return <Circle {...props} color="var(--ink-muted)" />;
    default:
      return <svg aria-hidden width={size} height={size} className="shrink-0 text-[var(--progress)]" viewBox="0 0 24 24"
        stroke="currentColor" strokeWidth="2.6" fill="none">
        <circle cx="12" cy="12" r="9.5" opacity=".25" />
        <circle cx="12" cy="12" r="9.5" transform="rotate(-90 12 12)" pathLength="100"
          strokeDasharray={fraction * 100 + ' 100'} strokeLinecap="round" />
      </svg>;
  }
}
