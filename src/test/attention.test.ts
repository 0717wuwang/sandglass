import { describe, expect, it } from 'vitest';
import { pickFocusTask } from '../domain/projectStatus';
import { computeAttention, dueLabel, focusDeliveryLine, todayPickCount } from '../domain/attention';
import { createSeedSnapshot } from '../data/seed';
import { computeProjectHealth } from '../domain/telemetry';
import type { Deliverable, Milestone, Project, Task } from '../domain/types';

const today = '2026-12-02';
const now = new Date(2026, 11, 2, 12);
const seed = createSeedSnapshot(now);
const project = (patch: Partial<Project> = {}): Project => ({
  ...seed.projects[0], id: 'p', status: 'active', updatedAt: +now, milestones: [], deliverables: [], ...patch,
});
const phase = (id: string, date = today, done = false): Milestone => ({ id, date, done, title: id, startDate: today, goal: '', summary: '' });
const delivery = (id: string, targetDate: string | null, status: Deliverable['status'] = 'in_progress', milestoneId: string | null = 'stage'): Deliverable =>
  ({ id, title: id, status, milestoneId, targetDate, outcomeNote: '', materialRefs: [], criteria: [], statusHistory: [], updatedAt: +now });
const task = (patch: Partial<Task> = {}): Task =>
  ({ ...seed.tasks[0], id: 't', projectId: 'p', done: false, isFocus: true, personalTodoLane: null, recurrence: 'none', ...patch });
const attention = (projects: Project[], tasks: Task[] = [], days = 3) =>
  computeAttention(computeProjectHealth(projects, tasks, [], now), tasks, today, days);

describe('需要注意', () => {
  it('每个超期阶段各一条，按项目内编号并统计所有未完成任务', () => {
    const p = project({ milestones: [phase('closed', '2026-11-20', true), phase('a', '2026-11-29'), phase('b', '2026-12-01')] });
    const reasons = attention([p], [task({ milestoneId: 'a' }), task({ milestoneId: 'a', recurrence: 'daily' })])[0].reasons;
    expect(reasons).toEqual([
      { kind: 'phase_overdue', milestoneId: 'a', head: '第 2 阶段超期 3 天', tail: '，还有 2 项没做完', tone: 'danger', urgency: 3 },
      { kind: 'phase_overdue', milestoneId: 'b', head: '第 3 阶段超期 1 天', tail: '，任务都做完了，可以收尾', tone: 'danger', urgency: 1 },
    ]);
  });

  it('超期阶段只剩一条未完成的每日任务时仍提示还有一项', () => {
    const p = project({ milestones: [phase('stage', '2026-12-01')] });
    const tasks = [task({ milestoneId: 'stage', recurrence: 'daily' }), task({ milestoneId: 'stage', done: true })];
    expect(attention([p], tasks)[0].reasons[0].tail).toBe('，还有 1 项没做完');
  });

  it('过期交付只统计关联的未完成任务', () => {
    const p = project({ deliverables: [delivery('终稿', '2026-11-29')] });
    const reasons = attention([p], [task({ deliverableId: '终稿' }), task({ deliverableId: '终稿', done: true }), task()])[0].reasons;
    expect(reasons).toEqual([{ kind: 'deliverable_overdue', head: '交付「终稿」已过 3 天', tail: '，还有 1 项任务没做完', deliverableId: '终稿', tone: 'danger', urgency: 3 }]);
  });

  it('阻塞显示所填原因或缺省提示', () => {
    for (const text of ['等回信', '']) {
      expect(attention([project({ status: 'blocked', blockedReason: text })])[0].reasons[0])
        .toMatchObject({ kind: 'blocked', head: '阻塞', tail: '：' + (text || '还没写原因'), tone: 'danger' });
    }
  });

  it('临近含今天和第 N 天，排除第 N+1 天，提前 0 天仍显示今天', () => {
    const p = project({ deliverables: [delivery('边界', '2026-12-05'), delivery('今天', today), delivery('之外', '2026-12-06')] });
    expect(attention([p])[0].reasons.map((r) => [r.kind, r.head, r.tone])).toEqual([
      ['deliverable_due', '交付「今天」今天到期', 'warning'], ['deliverable_due', '交付「边界」3 天后到期', 'warning'],
    ]);
    expect(attention([p], [], 0)[0].reasons.map((r) => r.deliverableId)).toEqual(['今天']);
    expect([0, 1, 2, 4].map(dueLabel)).toEqual(['今天到期', '明天到期', '后天到期', '4 天后到期']);
  });

  it('待验收只算一次，已交付和无日期的推进中交付不算', () => {
    const p = project({ deliverables: [delivery('验收', today, 'review'), delivery('已交', '2026-11-25', 'delivered'), delivery('未定', null)] });
    expect(attention([p])[0].reasons).toEqual([{ kind: 'review', head: '交付「验收」待验收', tail: '', tone: 'accent', urgency: 0, deliverableId: '验收' }]);
  });

  it('停滞写出天数，有停手现场时带上原文', () => {
    for (const resumeNote of ['', '实验二']) {
      const p = project({ resumeNote, updatedAt: +now - 6 * 86400000 });
      expect(attention([p])[0].reasons[0]).toEqual({ kind: 'stale', head: '6 天没动', tone: 'warning', urgency: 6, tail: resumeNote ? '，上次停在：实验二' : '' });
    }
  });

  it('项目内外均先比原因种类再比紧急度，同级项目保持原顺序', () => {
    const old = +now - 9 * 86400000;
    const a = project({ id: 'a', updatedAt: old, milestones: [phase('x', '2026-12-01')] });
    const b = project({ id: 'b', milestones: [phase('y', '2026-11-28')] });
    const items = attention([project({ id: 'stale', updatedAt: old }), a, b, { ...b, id: 'tied' }]);
    expect(items.map((i) => i.health.project.id)).toEqual(['b', 'tied', 'a', 'stale']);
    expect(items[2].reasons.map((r) => r.kind)).toEqual(['phase_overdue', 'stale']);
  });

  it('规划中和已归档项目即使超期也不出现，正常项目返回空数组', () => {
    const overdue = [phase('x', '2026-11-15')];
    expect(attention([project({ status: 'planned', milestones: overdue }), project({ status: 'done', milestones: overdue }), project()])).toEqual([]);
  });

  it('今日主推只计未完成和今天完成的星标任务，排除临时待办和已归档项目', () => {
    const yesterday = +new Date(2026, 11, 1, 12);
    expect(todayPickCount([task(), task({ done: true, completedAt: +now }), task({ done: true, completedAt: yesterday }),
      task({ projectId: 'archived' }), task({ personalTodoLane: 'today', projectId: null }), task({ isFocus: false })],
    [project(), project({ id: 'archived', status: 'done' })], today)).toEqual({ done: 1, total: 2 });
  });
});

describe('焦点带的交付行', () => {
  const linked = delivery('关联交付', null, 'in_progress', 'other');
  const early = delivery('最早', '2026-12-03');
  const p = project({ milestones: [phase('previous', today, true), phase('stage'), phase('other')],
    deliverables: [delivery('稍后', '2026-12-12'), linked, delivery('已交', '2026-11-01', 'delivered'), early, delivery('前一阶段', '2026-11-30', 'in_progress', 'previous')] });

  it('直接关联优先，按交付所在阶段算验收，无日期时不显示日期', () => {
    expect(focusDeliveryLine(p, task({ deliverableId: linked.id }), today, 3)).toEqual({
      kind: 'deliverable', deliverable: linked, when: '', tone: 'muted', acceptance: { delivered: 0, total: 1 },
    });
  });

  it('关联已交付或未关联时，选当前阶段最早到期的未交付项', () => {
    for (const t of [task({ deliverableId: '已交' }), null]) {
      expect(focusDeliveryLine(p, t, today, 3)).toEqual({ kind: 'deliverable', deliverable: early, when: '明天到期', tone: 'warning', acceptance: { delivered: 1, total: 3 } });
    }
  });

  it('交付待验收时优先显示状态；无阶段的关联交付用当前阶段验收数', () => {
    const review = delivery('待验收', '2026-11-30', 'review', null);
    expect(focusDeliveryLine({ ...p, deliverables: [...p.deliverables, review] }, task({ deliverableId: review.id }), today, 3))
      .toMatchObject({ when: '待验收', tone: 'accent', acceptance: { delivered: 1, total: 3 } });
  });

  it('过期和远期用各自的日期文案与颜色，没有阶段交付时省略验收数', () => {
    for (const [date, when, tone] of [['2026-11-30', '已过 2 天', 'danger'], ['2026-12-08', '6 天后到期', 'muted']]) {
      const d = delivery('X', date, 'in_progress', null);
      expect(focusDeliveryLine(project({ deliverables: [d] }), task({ deliverableId: 'X' }), today, 3))
        .toMatchObject({ when, tone, acceptance: null });
    }
  });

  it('无交付时显示阶段状态，没有可用阶段状态或项目时为空', () => {
    expect(focusDeliveryLine({ ...p, deliverables: [] }, null, today, 3)).toEqual({ kind: 'phase', text: '第 2 阶段，今天到期' });
    expect(focusDeliveryLine(project(), null, today, 3)).toBeNull();
    expect(focusDeliveryLine(null, null, today, 3)).toBeNull();
  });
});

it('自动推荐跳过阻塞项目，主动选择和正在计时仍保留', () => {
  const projects = [project({ status: 'blocked' }), project({ id: 'ready' })];
  const blocked = task();
  const active = task({ id: 'work', projectId: 'ready', isFocus: false, dueDate: null, scheduledDate: null });
  expect(pickFocusTask([blocked, active], projects)).toBe(active);
  expect(pickFocusTask([blocked], projects)).toBeNull();
  expect(pickFocusTask([blocked, active], projects, blocked.id, true)).toBe(blocked);
});

it('需返工优先提示，保留过期天数，也包含没填日期的卡', () => {
  const p = project({ deliverables: [delivery('输出', null, 'rework'), delivery('封面', '2026-11-30', 'rework')] });
  const reasons = attention([p])[0].reasons;
  expect(reasons.map(r => r.kind)).toEqual(['rework', 'rework']);
  expect(reasons[0].head).toContain('已过 2 天');
  expect(focusDeliveryLine(p, task({ deliverableId: '输出' }), today, 3)).toMatchObject({ when: '需返工', tone: 'danger' });
});
