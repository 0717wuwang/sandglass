import { TASK_BOARD_LABEL, type Subtask, type Task, type TaskBoardStatus } from './types';

/** 看板状态只能逐级推进或回退一格；完成必须从待验收进入并勾完子步骤。 */
export const TASK_FLOW: TaskBoardStatus[] = ['todo', 'doing', 'review', 'done'];
export const REOPEN_STATUSES: Exclude<TaskBoardStatus, 'done'>[] = ['todo', 'doing', 'review'];

export function incompleteSubtasks(task: Pick<Task, 'subtasks'>): Subtask[] {
  return task.subtasks.filter((step) => !step.done);
}

/** 返回 null 表示允许改为 next；否则返回给用户看的原因。临时待办不走看板状态机。 */
export function taskTransitionError(
  task: Pick<Task, 'boardStatus' | 'done' | 'subtasks' | 'personalTodoLane'>,
  next: TaskBoardStatus,
): string | null {
  if (task.personalTodoLane) return null;
  if (task.boardStatus === next && (next === 'done') === task.done) return null;
  if (task.done || task.boardStatus === 'done') {
    return '任务已完成，请先用「重新开启」恢复为未完成后调整';
  }
  if (next === task.boardStatus) return null;
  if (next === 'done') {
    if (task.boardStatus !== 'review') {
      return `任务状态要逐级推进：当前是「${TASK_BOARD_LABEL[task.boardStatus]}」，需先进入「待验收」才能完成`;
    }
    const pending = incompleteSubtasks(task);
    if (pending.length) {
      return `还有 ${pending.length} 个子步骤未完成：${pending.map((step) => step.title).join('、')}；请先勾完子步骤再完成主任务`;
    }
    return null;
  }
  const from = TASK_FLOW.indexOf(task.boardStatus);
  const to = TASK_FLOW.indexOf(next);
  if (Math.abs(to - from) !== 1) {
    return `任务状态要逐级改动：不能从「${TASK_BOARD_LABEL[task.boardStatus]}」直接改为「${TASK_BOARD_LABEL[next]}」`;
  }
  return null;
}

export function isValidReopenStatus(value: unknown): value is Exclude<TaskBoardStatus, 'done'> {
  return typeof value === 'string' && (REOPEN_STATUSES as string[]).includes(value);
}
