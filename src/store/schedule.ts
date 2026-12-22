import type { ScheduleData } from '../domain/schedule';
import type { Project } from '../domain/types';

/** 只保留这次动过的对象。撤销不得覆盖之后的编辑，也不回滚其他项目。 */
function replacements<T extends { id: string }>(before: T[], after: T[]) {
  const changes = new Map<string, { before: T; after: T }>();
  after.forEach((item, i) => {
    if (item !== before[i]) changes.set(item.id, { before: before[i], after: item });
  });
  return (current: T[]) => {
    if (!changes.size) return current;
    let count = 0;
    const next = current.map(item => {
      const pair = changes.get(item.id);
      if (!pair || pair.after !== item) return item;
      count++;
      return pair.before;
    });
    if (count !== changes.size) throw new Error('排期已有新改动，已保留最新内容');
    return next;
  };
}

export function reverseSchedule(before: ScheduleData, after: ScheduleData, drag?: { before: Project; after: Project }) {
  const projects = replacements(drag ? before.projects.map(p => p === drag.after ? drag.before : p) : before.projects, after.projects);
  const tasks = replacements(before.tasks, after.tasks);
  return (s: ScheduleData) => ({ projects: projects(s.projects), tasks: tasks(s.tasks) });
}
