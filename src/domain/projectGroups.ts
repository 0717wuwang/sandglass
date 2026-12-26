import { dateRangeLabel } from './pageStatus';
import type { ProjectHealthItem } from './telemetry';

/** 沿用现有排序，独立项目排在分组之后。只接收当前视图可见的项目。 */
export function projectGroups(items: ProjectHealthItem[]) {
  const groups = new Map<string, ProjectHealthItem[]>();
  const independent: ProjectHealthItem[] = [];
  for (const h of items) {
    const name = h.project.groupName;
    if (!name || h.project.status === 'done') {
      independent.push(h);
    } else {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(h);
    }
  }
  if (independent.length) groups.set('', independent);
  return Array.from(groups, ([name, rows]) => ({ name, rows }));
}

export function groupSummary(rows: ProjectHealthItem[]) {
  let start = '', end = '', minutes = 0;
  for (const { project, totalFocusMinutes } of rows) {
    if (project.startDate && (!start || project.startDate < start)) start = project.startDate;
    if (project.deadline && project.deadline > end) end = project.deadline;
    minutes += totalFocusMinutes;
  }
  const range = start && end ? dateRangeLabel(start, end) : start ? start + ' 起' : end ? end + ' 截止' : '未排期';
  return { start, end, minutes, range };
}
