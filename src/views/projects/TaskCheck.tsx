import { Square, SquareCheck } from 'lucide-react';
import type { Task } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';

export function TaskCheck({ task }: { task: Task }) {
  const Icon = task.done ? SquareCheck : Square;
  return <button type="button" role="checkbox" aria-checked={task.done} aria-label={task.title}
    className="flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
    style={{ color: task.done ? 'var(--success)' : 'var(--ink-muted)' }}
    onClick={() => void useSandglassStore.getState().toggleTaskDone(task.id)}>
    <Icon size={15} />
  </button>;
}
