import type { Subtask, Task } from './types';

/** 只提交弹窗内的增删和勾选，后台改过的步骤沿用最新值。 */
function mergeSubtasks(initial: Subtask[], draft: Subtask[], latest: Subtask[]): Subtask[] {
  const original = new Map(initial.map(step => [step.id, step]));
  const edited = new Map(draft.map(step => [step.id, step]));
  const merged = latest.flatMap(step => {
    const before = original.get(step.id);
    if (!before) return [step];
    const after = edited.get(step.id);
    if (!after) return [];
    return [after.done === before.done ? step : { ...step, done: after.done }];
  });
  return merged.concat(draft.filter(step => !original.has(step.id) && !latest.some(saved => saved.id === step.id)));
}

// 和保存共用同一份差异。后台刷新过的字段只有在本次编辑过时才提交。
export function taskDraftChanges(fields: Partial<Task>, initial: Task | null, latest?: Task) {
  const patch: Partial<Task> = { ...fields };
  if (!initial) return patch;
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    const unchanged = key === 'subtasks'
      ? JSON.stringify(fields.subtasks) === JSON.stringify(initial.subtasks)
      : fields[key] === (initial[key] ?? null);
    if (unchanged) delete patch[key];
  }
  // 表单已联动计算结束日，手动选回原值时也要带上，避免保存时再次平移。
  if ('scheduledDate' in patch && 'scheduledEndDate' in fields) patch.scheduledEndDate = fields.scheduledEndDate;
  // 文本与对象是同一次选择。只写文字时也必须明确解除后台新加的关联。
  if ('waitingFor' in patch || 'waitingOn' in patch) {
    patch.waitingFor = fields.waitingFor;
    patch.waitingOn = fields.waitingOn;
  }
  if (patch.subtasks && latest) {
    patch.subtasks = mergeSubtasks(initial.subtasks, patch.subtasks, latest.subtasks);
  }
  return patch;
}
