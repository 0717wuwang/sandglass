import { describe, expect, it } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { computeAttention } from '../domain/attention';
import { isTodayTodo } from '../domain/projectStatus';
import { weeklyAttention, type RangeDay } from '../domain/reviewRange';
import { computeProjectHealth } from '../domain/telemetry';
import type { Project, Task } from '../domain/types';
import { backupPayload } from '../platform/backupService';
import { shiftIso } from '../utils/date';
import { focusTarget } from '../store/focusActions';
import { useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 11, 18, 12);
const today = '2026-12-18';
const seed = createSeedSnapshot(now);
const old = +now - 10 * 86400000;
const pause = { reviewDate: today, reason: '等试用反馈' };
const project: Project = {
  ...seed.projects[0], id: 'app', title: '流沙', pinned: true, status: 'active', startDate: '2026-11-01',
  createdAt: old, updatedAt: old, milestones: [], deliverables: [], attentionPause: pause,
};
const paper: Project = { ...project, id: 'paper', title: '论文', attentionPause: undefined, pinned: false };
const task: Task = {
  ...seed.tasks[0], id: 'first', projectId: 'app', isFocus: false, dueDate: today, scheduledDate: today,
  done: false, waitingFor: null, personalTodoLane: null, updatedAt: old,
};
const other = { ...task, id: 'second', projectId: 'paper' };
const reminders = (p: Project, day = today) => computeAttention(computeProjectHealth([p], [], [], now), [], day, 3);

describe('项目关注安排', () => {
  it('暂缓与手动恢复不催进度，跨日只回看一次，过期仍等本人决定', () => {
    expect(computeProjectHealth([project], [], [], now)[0].stagnant).toBe(false);
    expect(reminders(project, '2026-12-17')).toEqual([]);
    expect(reminders({ ...project, attentionPause: { ...pause, reviewDate: null } })).toEqual([]);
    for (const day of [today, '2026-12-21']) {
      expect(reminders(project, day)[0].reasons.map(r => r.kind)).toEqual(['revisit']);
    }
    expect(reminders({ ...project, status: 'done' })).toEqual([]);
    expect(reminders({ ...project, status: 'planned' })[0].reasons[0].kind).toBe('revisit');
  });

  it('回看与返工、验收、阻塞跟进合在一行，原来的事项优先', () => {
    const card = seed.projects[0].deliverables[0];
    const items = reminders({ ...project, status: 'blocked', blockedFollowUpDate: '2026-12-17',
      deliverables: [{ ...card, status: 'rework' }, { ...card, id: 'two', status: 'review' }] });
    expect(items).toHaveLength(1);
    expect(items[0].reasons.map(r => r.kind)).toEqual(['rework', 'blocked', 'review', 'revisit']);
  });

  it('自动推荐跳过暂缓项目，保留清单、手选、主推和已经开始的专注', () => {
    const timer = { ...useSandglassStore.getState().timer, taskId: task.id, targetSelected: false };
    const projects = [project, paper];
    expect(isTodayTodo(task, today)).toBe(true);
    expect(focusTarget([task, other], projects, timer)).toBe(other);
    expect(focusTarget([task], projects, { ...timer, taskId: null })).toBeNull();
    expect(focusTarget([task, other], projects, { ...timer, targetSelected: true })).toBe(task);
    expect(focusTarget([task, other], projects, { ...timer, running: true })).toBe(task);
    expect(focusTarget([{ ...task, isFocus: true }, other], projects, { ...timer, taskId: null })?.id).toBe(task.id);
  });

  it('备份往返保留安排，旧规划中、归档或非法日期不产生永久暂缓', () => {
    const projects = [project, { ...paper, status: 'planned' as const }, { ...project, status: 'done' as const },
      { ...project, attentionPause: { ...pause, reviewDate: '2026-02-30' } }, { ...project, attentionPause: { ...pause, reviewDate: null } }];
    const restored = normalizeSnapshot(JSON.parse(backupPayload({ ...seed, projects })));
    expect(restored.projects.map(p => p.attentionPause)).toEqual([pause, undefined, undefined, undefined, { ...pause, reviewDate: null }]);
  });
});

describe('周复盘的重点提醒', () => {
  const active = { ...project, attentionPause: undefined };
  const days: RangeDay[] = Array.from({ length: 7 }, (_, i) => ({
    date: shiftIso('2026-12-14', i), grade: null, mood: null, minutes: i < 2 ? 25 : 0,
    strata: i < 2 ? [{ projectId: paper.id, color: paper.color, label: paper.title, minutes: 25 }] : [],
  }));
  const available: Task = { ...task, scheduledDate: null };
  const check = (patch: Partial<Project> = {}, tasks = [available], range = days, day = today, focus: string | null = null) =>
    weeklyAttention({ projects: [{ ...active, ...patch }, paper], tasks }, range, day, focus);

  it('跨两天的投入才询问，本周初、历史周、未来记录和自由专注不催', () => {
    expect(check().prompts).toEqual([active]);
    expect(check().rows[0]).toMatchObject({ projectId: 'paper', completed: 0, minutes: 50 });
    expect(check({}, [], days).prompts).toEqual([]);
    expect(check({}, [available], days, '2026-12-15').prompts).toEqual([]);
    expect(check({}, [available], days, '2026-12-21').prompts).toEqual([]);
    const sparse = days.map((d, i) => i === 1 ? { ...d, strata: d.strata.map(s => ({ ...s, projectId: null })) } : d);
    expect(check({}, [available], sparse).prompts).toEqual([]);
    const future = days.map((d, i) => i === 1 ? { ...d, strata: [] } : i === 5 ? { ...d, strata: days[1].strata } : d);
    expect(check({}, [available], future).prompts).toEqual([]);
  });

  it('只有任务完成也算记录，不把当天已恢复、刚建立、暂缓、阻塞、在等或正在专注的项目列为提醒', () => {
    const finished = { ...available, id: 'finished', done: true, completedAt: +now };
    const result = check({}, [available, finished]);
    expect(result.prompts).toEqual([]);
    expect(result.rows[1]).toMatchObject({ projectId: 'app', minutes: 0, completed: 1 });
    for (const patch of [{ attentionPause: pause }, { pinned: false }, { status: 'blocked' as const }, { status: 'done' as const },
      { createdAt: +now }, { updatedAt: +now }, { deliverables: [{ ...seed.projects[0].deliverables[0], updatedAt: +now }] }]) {
      expect(check(patch).prompts).toEqual([]);
    }
    expect(check({}, [{ ...available, waitingFor: '审批' }]).prompts).toEqual([]);
    expect(check({}, [{ ...available, scheduledDate: '2026-12-21' }]).prompts).toEqual([]);
    expect(check({}, [available], days, today, active.id).prompts).toEqual([]);
  });
});
