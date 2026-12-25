import { beforeEach, describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/repository';
import { AgentInputError, focusStats, getProject, getToday, listDeliverables, listProjects, runAgentRead } from '../domain/agentApi';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 10, 26, 13, 42, 0);
const seed = createSeedSnapshot(now);

describe('Agent 读接口', () => {
  it('列项目带状态、阶段进度与当前阶段，默认不含已归档', () => {
    const done = { ...seed.projects[3], status: 'done' as const, completedAt: now.getTime() };
    const snap = { ...seed, projects: [...seed.projects.slice(0, 3), done] };
    const list = listProjects(snap, {}, now);
    expect(list).toHaveLength(3);
    expect(list[0].progress).toMatch(/^阶段 \d+\/\d+/);
    expect(list[0].currentPhase?.id).toBeTruthy();
    expect(listProjects(snap, { includeArchived: true }, now)).toHaveLength(4);
  });

  it('项目详情可以用名称查，找不到时给出可读的错误', () => {
    const p = getProject(seed, seed.projects[0].title, now);
    expect(p.id).toBe(seed.projects[0].id);
    expect(p.phases.length).toBe(seed.projects[0].milestones.length);
    expect(() => getProject(seed, 'nope', now)).toThrow(AgentInputError);
  });

  it('今天、交付物、专注统计', () => {
    const today = getToday(seed, now);
    expect(today.date).toBe('2026-11-26');
    expect(today.focusMinutes).toBe(152);
    expect(today.todo.length).toBeGreaterThan(0);
    expect(listDeliverables(seed, {}, now).every((d, i, arr) => i === 0 || (arr[i - 1].targetDate ?? '9999') <= (d.targetDate ?? '9999'))).toBe(true);
    const stats = focusStats(seed, { days: 7 }, now);
    expect(stats.daily).toHaveLength(7);
    expect(stats.totalMinutes).toBe(stats.daily.reduce((a, d) => a + d.minutes, 0));
  });

  it('今天与项目详情按页返回任务，同时保留完整总数', () => {
    const project = seed.projects[0];
    const tasks = Array.from({ length: 120 }, (_, index) => ({
      ...seed.tasks[0],
      id: `page-${index}`,
      projectId: project.id,
      done: false,
      dueDate: '2026-11-25',
    }));
    const snap = { ...seed, tasks };
    expect(getToday(snap, now)).toMatchObject({ overdueCount: 120, paging: { todo: { total: 120, nextOffset: 50 } } });
    expect(getProject(snap, project.id, now).openTasks).toHaveLength(50);
    const next = runAgentRead(snap, 'get_project', { project_id: project.id, limit: 25, offset: 110 }, now);
    expect(next).toMatchObject({
      openTasks: tasks.slice(110).map((t) => expect.objectContaining({ id: t.id })),
      paging: { openTasks: { total: 120, nextOffset: null } },
    });
  });

  it('桥读的是数据库里的原始 JSON：经过 normalizeSnapshot 后同样能读', () => {
    const raw = JSON.parse(JSON.stringify(seed));
    const snap = normalizeSnapshot(raw);
    expect(runAgentRead(snap, 'list_projects', {}, now)).toEqual(runAgentRead(seed, 'list_projects', {}, now));
  });
});

describe('Agent 写接口（应用内）', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(), phase: 'ready' });
  });

  it('新建任务默认挂到项目当前阶段', async () => {
    const p = useSandglassStore.getState().projects[0];
    const res = (await handleAgentRequest('add_task', { title: '  补一张消融表 ', project_id: p.title, due_date: '2026-12-01' })) as {
      id: string;
      phaseId: string;
    };
    const task = useSandglassStore.getState().tasks.find((t) => t.id === res.id)!;
    expect(task.title).toBe('补一张消融表');
    expect(task.projectId).toBe(p.id);
    expect(task.milestoneId).toBe(p.milestones.find((m) => !m.done)?.id);
    expect(task.dueDate).toBe('2026-12-01');
  });

  it('参数不对时报错，不改数据', async () => {
    const before = useSandglassStore.getState().tasks.length;
    await expect(handleAgentRequest('add_task', { title: '' })).rejects.toThrow('title');
    await expect(handleAgentRequest('add_task', { title: 'x', due_date: '12/01' })).rejects.toThrow('YYYY-MM-DD');
    await expect(handleAgentRequest('add_task', { title: 'x', project_id: 'nope' })).rejects.toThrow('找不到项目');
    await expect(handleAgentRequest('drop_all', {})).rejects.toThrow('未知');
    expect(useSandglassStore.getState().tasks.length).toBe(before);
  });

  it('完成任务、补记计划外产出、写复盘', async () => {
    const open = useSandglassStore.getState().tasks.find((t) => !t.done && t.recurrence === 'none')!;
    useSandglassStore.setState((s) => ({ tasks: s.tasks.map((t) => t.id === open.id ? { ...t, subtasks: [] } : t) }));
    await handleAgentRequest('update_task', { task_id: open.id, board_status: 'review' });
    await handleAgentRequest('complete_task', { task_id: open.id });
    expect(useSandglassStore.getState().tasks.find((t) => t.id === open.id)!.done).toBe(true);
    expect(await handleAgentRequest('complete_task', { task_id: open.id })).toMatchObject({ alreadyDone: true });

    const sessions = useSandglassStore.getState().focusSessions.length;
    await handleAgentRequest('log_unplanned', { title: '帮同学看了代码', minutes: 30 });
    expect(useSandglassStore.getState().focusSessions.length).toBe(sessions + 1);
    expect(useSandglassStore.getState().tasks[0]).toMatchObject({ title: '帮同学看了代码', isQuickWin: true, done: true });

    await handleAgentRequest('write_review', { date: '2026-11-20', win: '跑通了基线', mood: 4 });
    const r = useSandglassStore.getState().dailyReviews.find((x) => x.date === '2026-11-20')!;
    expect(r.winNote).toBe('跑通了基线');
    expect(r.mood).toBe(4);
    await expect(handleAgentRequest('write_review', { mood: 9 })).rejects.toThrow('mood');
  });
});
