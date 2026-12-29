import { expect, it } from 'vitest';
import { buildTask } from '../domain/taskPatch';
import { arrangeEndOfDay } from '../domain/reschedule';
import { calendarOn } from '../domain/taskDates';
import { computeTodayStats } from '../domain/telemetry';
import { isTodayTodo } from '../domain/projectStatus';
import { calendarDay, calendarMarks, type CalendarMark } from '../domain/calendar';
import { createSeedSnapshot } from '../data/seed';

const start = '2026-12-29', middle = '2026-12-30', last = '2026-12-31', due = '2027-01-01';
const t = buildTask({ title: '图表', scheduledDate: start, scheduledEndDate: last, dueDate: due }, 'paper', 1);
it('周二排期并完成，周五不再产生第二条截止记录，已完成项不算期限', () => {
  const done = { ...t, done: true, scheduledEndDate: null, completedAt: +new Date(start + 'T12:00:00') };
  expect(calendarDay([done], start, [], start).planned).toEqual([done]);
  expect(calendarDay([done], due, [], due)).toMatchObject({ count: 0, nodes: 0, deadlines: [], due: [] });
  const sameDay = { ...done, dueDate: start };
  expect(calendarDay([sameDay], start, [], start)).toMatchObject({ planned: [sameDay], nodes: 0, deadlines: [] });
  const only = { ...done, scheduledDate: null };
  expect(calendarDay([only], due, [], due)).toMatchObject({ count: 1, nodes: 0, deadlines: [only] });
});

it('独立期限先看逾期，项目与交付排在同级任务前面，已完成留痕排最后', () => {
  const project: CalendarMark = { kind: 'project', id: 'p', projectId: 'p', phaseId: null, label: '答辩', overdue: false };
  const delivery = { ...project, kind: 'deliverable' as const, id: 'd', overdue: true };
  const done = { ...t, id: 'done', scheduledDate: null, scheduledEndDate: null, done: true };
  expect(calendarDay([done, t], due, [project, delivery], '2027-01-02').deadlines).toEqual([delivery, t, project, done]);
  expect(calendarDay([done, t], due, [project, delivery], due).deadlines).toEqual([delivery, project, t, done]);
});

it('跨月独立截止可见，阶段不占期限节点', () => {
  expect(calendarOn(t, due)).toBe(true);
  const p = createSeedSnapshot().projects[0];
  const marks = calendarMarks([{ ...p, status: 'active', deadline: due, deliverables: [], milestones: [
    { ...p.milestones[0], startDate: start, date: last, done: false },
  ] }], middle);
  expect([...marks.keys()]).toEqual([due]);
});

it.each([start, middle, last])('今天可见，非末日不扣完成分，截止或逾期仍计入 %s', date => {
  const now = new Date(date + 'T15:00:00');
  const done = ['a','b','c'].map(id => ({ ...t, id, done: true, completedAt: +now }));
  const base = computeTodayStats(done, [], [], 6, now);
  const stats = computeTodayStats([...done, t], [], [], 6, now);
  expect(isTodayTodo(t, date)).toBe(true);
  expect(stats.totalCount).toBe(date === last ? 4 : 3);
  if (date !== last) {
    expect(stats.completionRate).toBe(100);
    expect(stats.grade).toEqual(base.grade);
  }
  for (const dueDate of [date, '2026-12-28']) {
    expect(computeTodayStats([...done, { ...t, dueDate }], [], [], 6, now).totalCount).toBe(4);
  }
  expect(computeTodayStats([done[0]], [], [], 6, now).doneCount).toBe(1);
  expect(computeTodayStats([done[0]], [], [], 6, new Date(+now + 86400000)).totalCount).toBe(0);
});

it('混合收工按项判断。跨日保留起点，截止独立，跨年只延长末端', () => {
  const tasks = [t, { ...t, id: 'b', dueDate: start }, { ...t, id: 'c', scheduledEndDate: null }];
  const ids = new Set(tasks.map(x => x.id));
  const next = (d: string) => arrangeEndOfDay(tasks, ids, d, 'tomorrow');
  expect(next(start)[0]).toBe(t);
  expect(next(start)[1]).toBe(tasks[1]);
  expect(next(start)[2].scheduledDate).toBe(middle);
  expect(next(middle)[0]).toBe(t);
  expect(next(last)[0]).toMatchObject({ scheduledDate: start, scheduledEndDate: due, dueDate: due, deferCount: 0 });
});

it('到期仍在跨日计划里时，只有明确顺延才改截止并计次', () => {
  const tasks = [{ ...t, dueDate: start, deferCount: 1 }];
  const ids = new Set([t.id]);
  expect(arrangeEndOfDay(tasks, ids, middle, 'tomorrow')[0]).toBe(tasks[0]);
  expect(arrangeEndOfDay(tasks, ids, middle, 'defer')[0]).toMatchObject({
    dueDate: last, deferCount: 2, scheduledDate: start, scheduledEndDate: last,
  });
});

it('提前到期的未来跨日安排不会被收工批量提前', () => {
  const next = { ...t, dueDate: start, scheduledDate: '2027-01-02', scheduledEndDate:'2027-01-05' };
  expect(arrangeEndOfDay([next], new Set([next.id]), start, 'tomorrow')[0]).toBe(next);
});
