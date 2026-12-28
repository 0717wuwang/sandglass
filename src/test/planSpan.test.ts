import { expect, it } from 'vitest';
import { buildTask, applyTaskPatch } from '../domain/taskPatch';
import { taskDraftChanges } from '../domain/taskDraft';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { isTodayTodo } from '../domain/projectStatus';
import { buildIcsExport } from '../utils/artifactExport';
import { weekBands } from '../domain/taskDates';
import { getWeekDates } from '../utils/date';

it('详情修改计划开始日后手动选回原结束日，保存以表单显示的日期为准', () => {
  const t = buildTask({ title: '报告', scheduledDate: '2026-12-29', scheduledEndDate: '2026-12-31' }, 'a', 1);
  const fields = { scheduledDate: '2026-12-28', scheduledEndDate: '2026-12-31' };
  const patch = taskDraftChanges(fields, t, t);
  expect(applyTaskPatch([t], t.id, patch).tasks[0]).toMatchObject(fields);
});

it('跨月只导出一次，按自然日平移，重复、定时和临时待办仍为单日', () => {
  const t = buildTask({ title:'初稿', scheduledDate:'2026-12-30', scheduledEndDate:'2027-01-02', dueDate:'2027-01-05' }, 'a', 1);
  expect(isTodayTodo(t, '2027-01-01')).toBe(true);
  const restored = normalizeSnapshot(JSON.parse(JSON.stringify({ ...createSeedSnapshot(), tasks:[t] }))).tasks[0];
  expect(restored.scheduledEndDate).toBe('2027-01-02');
  expect(weekBands([restored], getWeekDates('2027-01-01'), 2)[2][0]?.days).toBe(4);
  const moved = applyTaskPatch([t], 'a', { scheduledDate: '2027-01-01' }).tasks[0];
  expect(moved).toMatchObject({ scheduledEndDate: '2027-01-04', dueDate:'2027-01-05' });
  const ics = buildIcsExport([moved]);
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain('DTEND;VALUE=DATE:20270105');
  for (const patch of [{ scheduledStart:'10:00' }, { scheduledDate:null }, { scheduledEndDate:'2026-02-30' },
    { recurrence:'weekly' as const }, { personalTodoLane:'today' as const }]) {
    expect(applyTaskPatch([t], 'a', patch).tasks[0].scheduledEndDate).toBeFalsy();
  }
});
