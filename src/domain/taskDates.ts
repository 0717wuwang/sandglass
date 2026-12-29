import type { Task } from './types';
import { daysFromToday, parseDateInput, shiftIso } from '../utils/date';

type Dates = Pick<Task, 'scheduledDate' | 'scheduledEndDate'>;
export function canSpan(t: Partial<Task>) {
  return !t.scheduledStart && !t.personalTodoLane && (!t.recurrence || t.recurrence === 'none');
}

export function validEndDate(t: Partial<Task>) {
  const end = t.scheduledEndDate;
  if (!canSpan(t) || !t.scheduledDate || typeof end !== 'string' || end <= t.scheduledDate) return null;
  const date = parseDateInput(end, t.scheduledDate);
  return 'value' in date && date.value === end ? end : null;
}

export function shiftPlan(t: Dates, start: string | null) {
  return start && t.scheduledDate && t.scheduledEndDate
    ? shiftIso(start, daysFromToday(t.scheduledEndDate, t.scheduledDate)) : null;
}

export function scheduledOn(t: Dates, date: string) {
  return t.scheduledDate === date || (!!t.scheduledDate && t.scheduledDate < date && !!t.scheduledEndDate && t.scheduledEndDate >= date);
}

export function calendarOn(t: Task, date: string) {
  return scheduledOn(t, date) || t.dueDate === date;
}

export function spanProgress(t: Dates, date: string) {
  if (!t.scheduledEndDate || !t.scheduledDate || !scheduledOn(t, date)) return null;
  const index = daysFromToday(date, t.scheduledDate) + 1;
  const length = daysFromToday(t.scheduledEndDate, t.scheduledDate) + 1;
  return `${index === length ? '计划收尾' : '进行中'} · 第 ${index}/${length} 天`;
}

// 每周单独排连续条。同一天的隐藏项从日期面板进入，不为长任务复制实体。
export type Band = { task: Task; days: number; first: boolean; last: boolean };
export function weekBands(tasks: Task[], dates: string[], limit: number | number[], priorityId?: string) {
  const slots = dates.map(() => [] as (Band | undefined)[]);
  const spans = tasks.filter(t => t.scheduledEndDate && t.scheduledDate && t.scheduledDate <= dates[6] && t.scheduledEndDate >= dates[0])
    .sort((a,b) => Number(b.id === priorityId) - Number(a.id === priorityId) || Number(a.done) - Number(b.done) || a.scheduledDate!.localeCompare(b.scheduledDate!));
  for (const t of spans) {
    const start = Math.max(0, dates.indexOf(t.scheduledDate!));
    const end = t.scheduledEndDate! > dates[6] ? 6 : dates.indexOf(t.scheduledEndDate!);
    let lane = 0;
    const capacity = typeof limit === 'number' ? limit : Math.min(...limit.slice(start, end + 1));
    while (lane < capacity && slots.slice(start, end + 1).some(day => day[lane])) lane++;
    if (lane === capacity) continue;
    for (let i = start; i <= end; i++) slots[i][lane] = {
      task: t, days: i === start ? end - start + 1 : 0, first: t.scheduledDate === dates[start], last: t.scheduledEndDate === dates[end],
    };
  }
  return slots;
}
