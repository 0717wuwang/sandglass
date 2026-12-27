import { describe, expect, it } from 'vitest';
import { writeDeliverable } from '../domain/deliverables';
import { createSeedSnapshot } from '../data/seed';
import { computeWeeklyReport, weekStartOf, weeklyReportMarkdown } from '../utils/weeklyReport';
import type { FocusSession, Project, Task } from '../domain/types';

const ts = (iso: string, h = 10) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, h).getTime();
};

describe('周报', () => {
  it('自定义截止日包括当天，跨年也按七天划分', () => {
    expect(weekStartOf('2026-12-31', 4)).toBe('2026-12-25');
    expect(weekStartOf('2027-01-01', 4)).toBe('2027-01-01');
    expect(weekStartOf('2027-01-06', 3)).toBe('2026-12-31');
  });

  it('周一是一周的开始（周日归上一周）', () => {
    expect(weekStartOf('2026-11-27')).toBe('2026-11-23'); // 周五
    expect(weekStartOf('2026-11-29')).toBe('2026-11-23'); // 周日
    expect(weekStartOf('2026-11-30')).toBe('2026-11-30'); // 周一
  });

  it('只统计本周内的专注与完成，并与上周对比', () => {
    const seed = createSeedSnapshot(new Date(2026, 10, 27, 12));
    const project = seed.projects[0];
    const session = (id: string, day: string, minutes: number): FocusSession => ({
      id,
      taskId: null,
      projectId: project.id,
      taskTitle: '',
      mode: 'pomodoro',
      durationMinutes: minutes,
      distractions: 0,
      distractionReasons: [],
      startedAt: ts(day) - minutes * 60_000,
      endedAt: ts(day),
    });
    const base = seed.tasks[0];
    const task = (id: string, day: string | null, due: string | null): Task => ({
      ...base,
      id,
      title: `任务 ${id}`,
      projectId: project.id,
      done: day !== null,
      completedAt: day ? ts(day) : null,
      dueDate: due,
    });
    const report = computeWeeklyReport(
      {
        projects: [project],
        tasks: [task('a', '2026-11-24', '2026-11-25'), task('b', '2026-11-26', '2026-11-25'), task('c', '2026-11-20', null)],
        focusSessions: [session('s1', '2026-11-24', 90), session('s2', '2026-11-29', 30), session('s3', '2026-11-18', 60)],
        notes: [],
        dailyReviews: [], dayGrades: [],
      },
      '2026-11-23',
      '2026-11-27',
    );
    expect(report.focusMinutes).toBe(120);
    expect(report.prevFocusMinutes).toBe(60);
    expect(report.completedCount).toBe(2);
    expect(report.onTimeRate).toBe(50);
    expect(report.activeDays).toBe(3); // 24、26、29
    expect(report.projects[0].minutes).toBe(120);

    const md = weeklyReportMarkdown(report);
    expect(md).toContain('# 周报 · 第 48 周（2026-11-23 ~ 2026-11-29）');
    expect(md).toContain('+1.0h');
    expect(md).not.toContain('任务 c');
  });

  it('示例数据能生成完整周报：项目、下周关注、复盘摘录且没有「。；」', () => {
    const seed = createSeedSnapshot(new Date(2026, 10, 27, 12));
    const report = computeWeeklyReport(seed, '2026-11-23', '2026-11-27');
    const md = weeklyReportMarkdown(report);
    expect(md).toContain('## 各项目进展');
    expect(md).toContain('## 下周关注');
    expect(md).not.toContain('。；');
  });

  describe('回看已结束的一周', () => {
    const today = '2026-12-01';
    const weekStart = '2026-11-16';
    const seed = createSeedSnapshot(new Date(ts(today)));
    const project = seed.projects[0];
    const task = { ...seed.tasks[0], createdAt: ts('2026-11-18'), dueDate: '2026-11-20' };
    const input = { projects: [project], tasks: [], focusSessions: [], notes: [], dailyReviews: [], dayGrades: [] };

    it('今天新增等待不会重写上周逾期，导出注明回算范围', () => {
      const data = { ...input, tasks: [{ ...task, waitingFor: '等回复' }] };
      const report = computeWeeklyReport(data, weekStart, today);
      expect(report.overdueTasks).toHaveLength(1);
      expect(weeklyReportMarkdown(report)).toContain('回算');
      expect(computeWeeklyReport(data, '2026-11-30', today).overdueTasks).toHaveLength(0);
    });

    it('周末之后创建的逾期任务只出现在当周周报', () => {
      const late = { ...task, createdAt: ts('2026-11-30') };
      const data = { ...input, tasks: [late] };
      expect(computeWeeklyReport(data, '2026-11-30', today).overdueTasks).toEqual([late]);
      expect(computeWeeklyReport(data, weekStart, today).overdueTasks).toEqual([]);
    });

    it('周末仍逾期的任务会保留，即使任务后来完成、项目后来归档', () => {
      const tasks = [
        { ...task, id: 'later', done: true, completedAt: ts('2026-11-25') },
        { ...task, id: 'earlier', done: true, completedAt: ts('2026-11-21') },
      ];
      const archived = { ...project, status: 'done' as const, completedAt: ts('2026-11-26') };
      const report = computeWeeklyReport({ ...input, projects: [archived], tasks }, weekStart, today);
      expect(report.overdueTasks.map((t) => t.id)).toEqual(['later']);
      expect(weeklyReportMarkdown(report)).not.toContain('项目已完成');
    });

    it('交付物只显示周末已知的状态，并按周末判断逾期；周末后又改过的卡不写目标日', () => {
      const draft = { ...project.deliverables[1], title: '初稿', updatedAt: ts('2026-11-19'), targetDate: '2026-11-20' };
      const next = { ...draft, id: 'next', title: '定稿', targetDate: '2026-11-27' };
      const later = { ...project.deliverables[0], title: '附件', updatedAt: ts('2026-11-26'), targetDate: next.targetDate };
      const unknown = { ...next, id: 'unknown', updatedAt: ts('2026-11-23', 0) };
      const report = computeWeeklyReport({
        ...input, projects: [{ ...project, deliverables: [draft, next, later, unknown] }],
      }, weekStart, today);
      const lines = weeklyReportMarkdown(report).split('\n');
      expect.soft(report.upcomingDeliverables.map(({ deliverable }) => deliverable.id)).toEqual([draft.id, next.id]);
      expect.soft(lines.find((l) => l.startsWith('- 交付物「附件」'))).toBeUndefined();
      expect.soft(lines.find((l) => l.startsWith('- 11-20 交付「初稿」'))).toContain('（已逾期）');
      expect.soft(lines.find((l) => l.startsWith('- 11-27 交付「定稿」'))).not.toContain('（已逾期）');
    });

    it('阶段只统计周末已有任务和完成数，完成时间未知时只显示任务进度', () => {
      const phase = { ...project.milestones[0], title: '校对', startDate: weekStart, date: '2026-11-22', done: true };
      const base = { ...task, milestoneId: phase.id };
      const tasks = [
        { ...base, id: 'earlier', done: true, completedAt: ts('2026-11-21') },
        { ...base, id: 'later', done: true, completedAt: ts('2026-11-23', 0) },
        { ...base, id: 'new', createdAt: ts('2026-11-23', 0) },
      ];
      const report = computeWeeklyReport({ ...input, projects: [{ ...project, milestones: [phase] }], tasks }, weekStart, today);
      expect.soft(report.projects[0].phases[0]).toMatchObject({ done: null, doneTasks: 1, totalTasks: 2 });
      expect.soft(weeklyReportMarkdown(report).split('\n')).toContain('- **阶段1 · 校对**（任务 1/2）');
    });
  });
});

it('周日交付的无日期报告周一补件或重新打开，上周仍按周日状态列出', () => {
  const seed = createSeedSnapshot();
  const p = { ...seed.projects[0], milestones: [], deliverables: [] };
  const sunday = writeDeliverable(p, [], 'card', { title: '审稿', status: 'delivered' }, ts('2026-11-29')).project;
  const monday = writeDeliverable(sunday, [], 'card', { materials: [{ kind: 'link', name: '附件', value: 'https://example.test' }], outcomeNote: '周一才签字' }, ts('2026-11-30')).project;
  const reopened = writeDeliverable(monday, [], 'card', { status: 'review' }, ts('2026-11-30', 13)).project;
  for (const project of [monday, reopened]) {
    const report = computeWeeklyReport({ projects: [project], tasks: [], focusSessions: [], notes: [], dailyReviews: [], dayGrades: [] }, '2026-11-23', '2026-12-01');
    expect(report.projects[0]?.deliverables).toMatchObject([{ id: 'card', status: 'delivered', outcomeNote: '' }]);
  }
  const old = { ...monday, deliverables: monday.deliverables.map(d => ({ ...d, statusHistory: [] })) };
  expect(computeWeeklyReport({ ...seed, tasks: [], focusSessions: [], notes: [], projects: [old] }, '2026-11-23', '2026-12-01').projects).toEqual([]);
});

it('上周之后又改过的交付卡：状态取上周日前最后一条状态记录，目标日和成果说明不写，本周照常', () => {
  const seed = createSeedSnapshot();
  const p = { ...seed.projects[0], milestones: [], deliverables: [] };
  const sunday = writeDeliverable(p, [], 'report', { title: '验收报告', status: 'review',
    targetDate: '2026-12-02', outcomeNote: '三组数据已核对' }, ts('2026-11-29')).project;
  const monday = writeDeliverable(sunday, [], 'report', { title: '验收报告终稿', status: 'delivered', outcomeNote: '本周补验' }, ts('2026-11-30')).project;
  const data = { projects: [monday], tasks: [], notes: [], dailyReviews: [], dayGrades: [], focusSessions: [] };
  const last = computeWeeklyReport(data, '2026-11-23', '2026-12-01');
  expect(last.projects[0]?.deliverables).toMatchObject([{ title: '验收报告终稿', status: 'review', targetDate: null, outcomeNote: '' }]);
  expect(last.upcomingDeliverables).toEqual([]);
  const current = computeWeeklyReport(data, '2026-11-30', '2026-12-01');
  expect(current.projects[0]?.deliverables[0]).toMatchObject({ status: 'delivered', outcomeNote: '本周补验' });
});

it('本周改了目标日、新建了交付卡：上周周报不写新日期、不判逾期，新卡只在本周出现', () => {
  const seed = createSeedSnapshot();
  const p = { ...seed.projects[0], milestones: [], deliverables: [] };
  const data = (project: Project) => ({ projects: [project], tasks: [], notes: [], dailyReviews: [], dayGrades: [], focusSessions: [] });
  const due = writeDeliverable(p, [], 'due', { title: '验收报告', status: 'review', targetDate: '2026-12-04' }, ts('2026-12-01')).project;
  expect(weeklyReportMarkdown(computeWeeklyReport(data(due), '2026-11-30', '2026-12-07'))).toContain('- 12-04 交付「验收报告」（已逾期）');
  const moved = writeDeliverable(due, [], 'due', { targetDate: '2026-12-11' }, ts('2026-12-07')).project;
  const added = writeDeliverable(moved, [], 'new', { title: '周一新增实验', targetDate: '2026-12-11' }, ts('2026-12-07', 11)).project;
  const last = computeWeeklyReport(data(added), '2026-11-30', '2026-12-07');
  expect(last.projects[0]?.deliverables).toMatchObject([{ id: 'due', status: 'review', targetDate: null }]);
  const md = weeklyReportMarkdown(last);
  expect(md).not.toContain('12-11');
  expect(md).not.toContain('周一新增实验');
  const current = computeWeeklyReport(data(added), '2026-12-07', '2026-12-07');
  expect(current.projects[0]?.deliverables.map(d => [d.id, d.targetDate])).toEqual([['due', '2026-12-11'], ['new', '2026-12-11']]);
});
