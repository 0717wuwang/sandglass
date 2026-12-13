import type { WorkCounts } from '../domain/workProgress';
import { StatusMark } from './StatusMark';

export function WorkSignals({ row, compact = false }: { row: WorkCounts; compact?: boolean }) {
  if (!row.blocked && !row.rework && !row.review) return null;
  return <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-[11px]">
    {row.blocked > 0 && <span title={'受阻任务 ' + row.blocked} className="inline-flex items-center gap-0.5 text-[var(--danger)]">
      <StatusMark status="blocked" size={12} /><span className={compact ? 'sr-only' : undefined}>受阻</span> {row.blocked}
    </span>}
    {row.rework > 0 && <span title={'需返工的交付物 ' + row.rework} className="inline-flex items-center gap-0.5 text-[var(--danger)]">
      <StatusMark status="rework" size={12} /><span className={compact ? 'sr-only' : undefined}>返工</span> {row.rework}
    </span>}
    {row.review > 0 && <span title={'待验收的交付物 ' + row.review} className="inline-flex items-center gap-0.5 text-[var(--warning)]">
      <StatusMark status="review" size={12} /><span className={compact ? 'sr-only' : undefined}>待验收</span> {row.review}
    </span>}
  </span>;
}
