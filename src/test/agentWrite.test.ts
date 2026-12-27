import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { createStressSnapshot } from '../data/stressSeed';
import { AgentInputError, getProject, getToday, runAgentRead } from '../domain/agentApi';
import { AGENT_INSTRUCTIONS, AGENT_TOOLS, AGENT_WRITE_METHODS } from '../domain/agentTools';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';
import { daysFromToday, shiftIso } from '../utils/date';

const now = new Date(2026, 10, 28, 10, 30);
const st = () => useSandglassStore.getState();
const requestConfirm = st().requestConfirm;
const call = (m: string, a: Record<string, unknown>) => handleAgentRequest(m, a) as Promise<Record<string, unknown>>;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('MCP 写入回执', () => {
  it('保存失败时返回错误，下一次写入仍能保存最新快照', async () => {
    const snap = createSeedSnapshot(now);
    useSandglassStore.setState(snap);
    const save = vi.spyOn(sandglassRepository, 'save').mockRejectedValueOnce(new Error('SQLite 写入失败'));
    const id = snap.projects[0].id;
    try {
      await expect(call('update_project', { project_id: id, title: '第一次' })).rejects.toThrow('SQLite 写入失败');
      await expect(call('update_project', { project_id: id, title: '第二次' })).resolves.toMatchObject({ title: '第二次' });
      expect(save.mock.calls.at(-1)?.[0].projects[0].title).toBe('第二次');
    } finally {
      await st().flushPersist();
      save.mockRestore();
    }
  });

  it('超时的排队请求不会在稍后新建任务', async () => {
    const snap = createSeedSnapshot(now);
    useSandglassStore.setState(snap);
    let release!: () => void;
    let signal!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const save = vi.spyOn(sandglassRepository, 'save').mockImplementationOnce(async () => {
      signal();
      await waiting;
    });
    let clock = Date.now();
    const time = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const first = call('update_project', { project_id: snap.projects[0].id, title: '先保存' });
      await started;
      const late = handleAgentRequest('add_task', { title: '已超时的请求' }, { generation: 1, expiresAt: clock + 20 });
      clock += 30;
      release();
      await first;
      await expect(late).rejects.toThrow('超时');
      expect(st().tasks.some((t) => t.title === '已超时的请求')).toBe(false);
    } finally {
      release();
      time.mockRestore();
      save.mockRestore();
    }
  });

  it('保存过程中收到旧快照，不会覆盖已经确认的改动', async () => {
    const snap = createSeedSnapshot(now);
    useSandglassStore.setState({ ...snap, phase: 'ready' });
    let finish!: (value: typeof snap) => void;
    const load = vi.spyOn(sandglassRepository, 'load').mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    try {
      const incoming = st().hydrate();
      await call('update_project', { project_id: snap.projects[0].id, title: '已写入的新名称' });
      finish(snap);
      await incoming;
      expect(st().projects[0].title).toBe('已写入的新名称');
    } finally {
      load.mockRestore();
    }
  });
});

describe('工具清单', () => {
  it('每个工具都有实现：空参数时报参数错误，而不是「未知的操作」', async () => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready' } as never);
    const acceptsEmpty = new Set(['list_projects', 'get_today', 'list_deliverables', 'focus_stats', 'search_notes']);
    for (const t of AGENT_TOOLS) {
      const result = handleAgentRequest(t.name, {});
      if (acceptsEmpty.has(t.name)) {
        await expect(result, t.name).resolves.not.toBeNull();
      } else {
        await expect(result, t.name).rejects.toBeInstanceOf(AgentInputError);
        await expect(result, t.name).rejects.not.toThrow(/未知/);
      }
    }
    expect(AGENT_TOOLS).toHaveLength(27);
    expect(AGENT_INSTRUCTIONS).toContain('先读后写');
  });

  it('读结果带算好的结论：逾期天数、阶段超期、顺延次数', () => {
    const s = createStressSnapshot(now);
    const today = getToday(s, now);
    const late = today.todo.find((t) => t.overdueDays);
    expect(late?.overdueDays).toBeGreaterThan(0);
    expect(today.todo.some((t) => (t.deferCount ?? 0) >= 3)).toBe(true);
    expect(today.lateStages.length).toBeGreaterThan(0);
    const p = getProject(s, today.lateStages[0].projectId, now);
    expect(p.phases.find((m) => m.id === today.lateStages[0].phaseId)?.overdueDays).toBe(today.lateStages[0].overdueDays);
  });

  it('汇报与笔记能读；周报默认本周', () => {
    const s = createSeedSnapshot(now);
    const week = runAgentRead(s, 'get_report', { kind: 'week' }, now) as { markdown: string; weekStart: string };
    expect(week.weekStart).toBe('2026-11-23');
    expect(week.markdown).toContain('周报');
    const proj = runAgentRead(s, 'get_report', { kind: 'project', project_id: s.projects[0].title }, now) as { markdown: string };
    expect(proj.markdown.length).toBeGreaterThan(20);
    const found = runAgentRead(s, 'search_notes', {}, now) as Array<{ id: string }>;
    expect(found.length).toBeGreaterThan(0);
    expect((runAgentRead(s, 'get_note', { note_id: found[0].id }, now) as { content: string }).content).toBeTypeOf('string');
  });
});

describe('写：任务', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready', requestConfirm: async () => true } as never);
  });
  const openTask = () => st().tasks.find((t) => !t.done && t.recurrence === 'none' && t.projectId)!;

  it('接取、完成和重开保留原任务，允许直接完成，不能把已完成任务直接接走', async () => {
    const t = openTask();
    const args = { task_id: t.id };
    await expect(call('claim_task', { ...args, start_focus: 'yes' })).rejects.toThrow('start_focus');
    await expect(call('reopen_task', args)).rejects.toThrow('还没有完成');
    expect(await call('claim_task', args)).toMatchObject({ boardStatus: 'doing', focusStarted: false });
    await call('complete_task', args);
    await expect(call('claim_task', args)).rejects.toThrow('reopen_task');
    await expect(call('reopen_task', { ...args, board_status: 'done' })).rejects.toThrow('board_status');
    const reopened = await call('reopen_task', { ...args, board_status: 'review' });
    expect(reopened).toMatchObject({ id: t.id, boardStatus: 'review', done: false });
    expect(st().tasks.find(x => x.id === t.id)).toMatchObject({ completedAt: null, done: false, subtasks: t.subtasks });
    await call('complete_task', args);
    expect(await call('reopen_task', args)).toMatchObject({ boardStatus: 'doing' });
  });

  it('接取时不抢占已有计时，计时器没启动时不会报成功', async () => {
    const t = openTask();
    const timer = st().timer;
    const startFocus = st().startFocus;
    const start = vi.fn(async () => {});
    useSandglassStore.setState({ startFocus: start, timer: { ...timer, running: true, taskId: 'other' } });
    try {
      const claim = () => call('claim_task', { task_id: t.id, start_focus: true });
      expect(await claim()).toMatchObject({ focusStarted: false, warning: expect.any(String) });
      expect(start).not.toHaveBeenCalled();
      useSandglassStore.setState({ timer: { ...timer, running: false, startedAt: null, resumedAt: null, accumulatedMs: 0 } });
      expect(await claim()).toMatchObject({ focusStarted: false, warning: expect.any(String) });
      expect(start).toHaveBeenCalledTimes(1);
      start.mockImplementationOnce(async () => {
        useSandglassStore.setState({ timer: { ...st().timer, running: true, taskId: t.id, revision: timer.revision + 1 } });
      });
      expect(await claim()).toMatchObject({ focusStarted: true });
      expect(start).toHaveBeenLastCalledWith(t.id, undefined, undefined, timer.revision);
      expect(st().activity[0]).toMatchObject({ object: 'focus', objectId: t.id });
    } finally {
      useSandglassStore.setState({ startFocus, timer });
    }
  });

  it('子步骤按 ID 幂等更新，主任务完成后仍能补勾，保留完成时间', async () => {
    const t = openTask();
    const args = { task_id: t.id };
    await call('add_subtasks', { ...args, steps: ['复核成本', '确认报价'] });
    const detail = await call('get_task', args);
    const [a, b] = (detail.subtaskList as typeof t.subtasks).slice(-2);
    expect(a.id).toBeTruthy();
    const setStep = (id: string, done: unknown) => call('update_subtask', { ...args, subtask_id: id, done });
    await expect(setStep('missing', true)).rejects.toThrow('找不到子步骤');
    await expect(setStep(a.id, 'false')).rejects.toThrow('true 或 false');
    await setStep(a.id, true);
    await setStep(a.id, true);
    const result = await call('complete_task', args);
    expect(result).toMatchObject({ done: true, warning: expect.stringContaining('确认报价') });
    expect(result.warning).not.toContain('复核成本');
    const read = () => st().tasks.find(x => x.id === t.id)!;
    const completedAt = read().completedAt;
    expect(completedAt).toBeTruthy();
    expect(await setStep(b.id, true)).toMatchObject({ progress: expect.stringMatching(/^\d+\/\d+$/) });
    await setStep(a.id, false);
    expect(read().subtasks.slice(-2)).toEqual([{ ...a, done: false }, { ...b, done: true }]);
    expect(read()).toMatchObject({ done: true, completedAt });
    expect(await call('complete_task', args)).toMatchObject({ alreadyDone: true, warning: expect.stringContaining('复核成本') });
  });

  it('add_subtasks：追加、跳过重名，数量有上限', async () => {
    const t = openTask();
    const before = t.subtasks.length;
    const res = await call('add_subtasks', { task_id: t.id, steps: ['打开数据目录', '打开数据目录', '列出三个指标'] });
    expect(res.added).toEqual(['打开数据目录', '列出三个指标']);
    expect(st().tasks.find((x) => x.id === t.id)!.subtasks.length).toBe(before + 2);
    await expect(call('add_subtasks', { task_id: t.id, steps: Array(9).fill('x') })).rejects.toThrow('1–8');
  });

  it('update_task：往后挪记顺延；空串清空；改阶段与看板列', async () => {
    const t = openTask();
    useSandglassStore.setState((s) => ({ tasks: s.tasks.map((x) => (x.id === t.id ? { ...x, dueDate: '2026-11-25', deferCount: 0, scheduledDate: '2026-11-28', scheduledStart: '09:00' } : x)) }));
    await call('update_task', { task_id: t.id, due_date: '2026-12-02' });
    expect(st().tasks.find((x) => x.id === t.id)).toMatchObject({ dueDate: '2026-12-02', deferCount: 1, scheduledDate: '2026-11-28' });
    const p = st().projects.find((x) => x.id === t.projectId)!;
    const other = p.milestones.find((m) => m.id !== t.milestoneId)!;
    await call('update_task', { task_id: t.id, due_date: '', scheduled_date: '', board_status: 'review', phase_id: other.id, title: '改个名' });
    expect(st().tasks.find((x) => x.id === t.id)).toMatchObject({ dueDate: null, scheduledDate: null, scheduledStart: null, boardStatus: 'review', milestoneId: other.id, title: '改个名' });
    await expect(call('update_task', { task_id: t.id })).rejects.toThrow('至少改一项');
    await expect(call('update_task', { task_id: t.id, board_status: 'done' })).rejects.toThrow('board_status');
  });

  it('delete_task：弹确认、立即返回，用户确认后才删', async () => {
    const t = openTask();
    useSandglassStore.setState({ requestConfirm });
    try {
      const res = await call('delete_task', { task_id: t.id });
      expect(res.pending).toBe(true);
      expect(st().tasks.some((x) => x.id === t.id)).toBe(true);
      st().resolveConfirm(false);
      await flush();
      expect(st().tasks.some((x) => x.id === t.id)).toBe(true);
      await call('delete_task', { task_id: t.id });
      st().resolveConfirm(true);
      await flush();
      expect(st().tasks.some((x) => x.id === t.id)).toBe(false);
    } finally {
      st().resolveConfirm(false);
    }
  });

  it('新设截止不记顺延，普通编辑和逾期整理遵守相同规则', async () => {
    const t = openTask();
    useSandglassStore.setState((s) => ({ tasks: s.tasks.map((x) => x.id === t.id ? { ...x, dueDate: null, deferCount: 0 } : x) }));
    await expect(call('update_task', { task_id: t.id, due_date: '2026-11-25' })).resolves.toMatchObject({ deferCount: 0 });
    await st().updateTask(t.id, { dueDate: '2026-11-26' });
    await st().rescheduleTasks([t.id], '2026-11-27');
    await expect(call('update_task', { task_id: t.id, due_date: '2026-11-27' })).resolves.toMatchObject({ deferCount: 2 });
  });
});

describe('写：项目、阶段、交付物', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready', requestConfirm: async () => true } as never);
  });

  it('主推满额时不重新启用或改名', async () => {
    const snap = createStressSnapshot(now);
    snap.projects.slice(0, 3).forEach((p) => { p.pinned = true; });
    const archived = snap.projects[4];
    archived.status = 'done';
    useSandglassStore.setState(snap);
    await expect(call('update_project', { project_id: archived.id, status: 'active', title: '不应改名', pinned: true })).rejects.toThrow('重点项目最多');
    expect(st().projects.find((p) => p.id === archived.id)).toMatchObject({ title: archived.title, status: 'done' });
  });

  it('归档组合改动等用户确认，后续的确认请求不会挤掉它', async () => {
    useSandglassStore.setState({ requestConfirm });
    const p = st().projects[0];
    const t = st().tasks.find((x) => x.projectId === p.id)!;
    try {
      await expect(call('update_project', { project_id: p.id, status: 'done', title: '确认后才改名' })).resolves.toHaveProperty('pending');
      expect(st().projects[0]).toMatchObject({ title: p.title, status: p.status });
      const first = st().confirmDialog;
      expect(first?.confirmLabel).toBe('标为已完成');
      await expect(call('delete_task', { task_id: t.id })).rejects.toThrow('待确认');
      expect(st().confirmDialog).toBe(first);
      st().resolveConfirm(false);
      await flush();
      expect(st().projects[0]).toMatchObject({ title: p.title, status: p.status });
      await call('update_project', { project_id: p.id, status: 'done', title: '确认后才改名' });
      st().resolveConfirm(true);
      await flush();
      expect(st().projects[0]).toMatchObject({ title: '确认后才改名', status: 'done', pinned: false });
      expect(st().tasks.some((x) => x.id === t.id)).toBe(true);
    } finally {
      st().resolveConfirm(false);
    }
  });

  it('同时改起止日期和收尾时，按原顺序级联，再按最终顺序迁移任务', async () => {
    const snap = createStressSnapshot(now);
    const p = snap.projects.find((p) => p.id === 'stress-p0')!;
    const [a, b, c] = p.milestones;
    Object.assign(a, { startDate: '2026-11-01', date: '2026-11-10', done: false });
    Object.assign(b, { startDate: '2026-11-11', date: '2026-11-20', done: false });
    Object.assign(c, { startDate: '2026-11-21', date: '2026-12-03', done: false });
    p.deadline = '2026-12-03';
    const task = snap.tasks.find((t) => t.projectId === p.id && !t.done)!;
    task.milestoneId = a.id;
    useSandglassStore.setState(snap);
    const result = await call('update_phase', { project_id: p.id, phase_id: a.id, start_date: '2026-11-12', end_date: '2026-11-25', done: true });
    expect(result).toMatchObject({ start: '2026-11-12', end: '2026-11-25', done: true, projectDeadline: '2026-12-18' });
    expect(st().projects.find((x) => x.id === p.id)?.milestones).toEqual([
      expect.objectContaining({ id: a.id, startDate: '2026-11-12', done: true }),
      expect.objectContaining({ id: b.id, startDate: '2026-11-26', date: '2026-12-05' }),
      expect.objectContaining({ id: c.id, startDate: '2026-12-06', date: '2026-12-18' }),
    ]);
    expect(st().tasks.find((t) => t.id === task.id)?.milestoneId).toBe(b.id);
  });

  it('拒绝已完成的迁移目标和重名阶段，stay 显式保留任务', async () => {
    const snap = createStressSnapshot(now);
    const p = snap.projects.find((p) => p.id === 'stress-p0')!;
    const [closed, a, b] = p.milestones;
    a.title = '实验';
    b.title = '实验';
    const task = snap.tasks.find((t) => t.projectId === p.id && t.milestoneId === a.id && !t.done)!;
    useSandglassStore.setState(snap);
    await expect(call('update_phase', { project_id: p.id, phase_id: '实验', title: '错对象' })).rejects.toThrow('阶段 id');
    await expect(call('update_phase', { project_id: p.id, phase_id: a.id, done: true, move_open_tasks_to: closed.id })).rejects.toThrow('已完成');
    await expect(call('update_phase', { project_id: p.id, phase_id: a.id, done: true, move_open_tasks_to: 'stay' })).resolves.toMatchObject({ movedTasks: 0, done: true });
    expect(st().tasks.find((t) => t.id === task.id)?.milestoneId).toBe(a.id);
  });

  it('create_project 套模板；update_project 改停手现场、阻塞要原因、标完成要确认', async () => {
    const tpl = st().settings.projectTemplates[0];
    const res = await call('create_project', { title: '新课题', template: tpl.name, start_date: '2026-12-01', deadline: '2027-03-01' });
    expect((res.phases as unknown[]).length).toBe(tpl.phases.length);
    await expect(call('create_project', { title: 'x', template: '没有的模板' })).rejects.toThrow('可用的有');

    const id = res.id as string;
    await call('update_project', { project_id: id, resume_note: ' 停在 3.2 节，下次先补图 ' });
    expect(st().projects.find((p) => p.id === id)!.resumeNote).toBe('停在 3.2 节，下次先补图');
    await expect(call('update_project', { project_id: id, status: 'blocked' })).rejects.toThrow('blocked_reason');
    await call('update_project', { project_id: id, status: 'blocked', blocked_reason: '等数据' });
    expect(st().projects.find((p) => p.id === id)).toMatchObject({ status: 'blocked', blockedReason: '等数据' });
    const done = await call('update_project', { project_id: id, status: 'done' });
    expect(done.pending).toBeTruthy();
    await flush();
    expect(st().projects.find((p) => p.id === id)!.status).toBe('done');
    await expect(call('add_task', { title: 'x', project_id: id })).rejects.toThrow('归档');
    await call('update_project', { project_id: id, status: 'active' });
    expect(st().projects.find((p) => p.id === id)!.status).toBe('active');
  });

  it('update_project 写停手现场关联最近一轮的可用任务，清空同时解除关联', async () => {
    const project = st().projects[0];
    const task = { ...st().tasks[0], projectId: project.id, done: false };
    const older = { ...task, id: 'older-resume-task' };
    const session = { ...st().focusSessions[0], projectId: project.id };
    useSandglassStore.setState({
      tasks: [older, task], timer: { ...st().timer, taskId: older.id },
      focusSessions: [{ ...session, taskId: older.id, endedAt: 1 }, { ...session, taskId: task.id, endedAt: 2 }],
    });
    await call('update_project', { project_id: project.id, resume_note: '明天从这里继续' });
    expect(st().projects[0]).toMatchObject({ resumeNote: '明天从这里继续', resumeTaskId: task.id });
    await call('update_project', { project_id: project.id, resume_note: '' });
    expect(st().projects[0]).toMatchObject({ resumeNote: '', resumeTaskId: null });
  });

  it('update_phase：延期默认顺延后续阶段；收尾把任务移到下一阶段', async () => {
    const p = st().projects.find((x) => x.milestones.filter((m) => !m.done).length >= 2)!;
    const [cur, next] = p.milestones.filter((m) => !m.done);
    const newEnd = '2027-01-20';
    const r = await call('update_phase', { project_id: p.id, phase_id: cur.id, end_date: newEnd });
    expect(r.end).toBe(newEnd);
    const after = st().projects.find((x) => x.id === p.id)!;
    expect(after.milestones.find((m) => m.id === next.id)!.date).toBe(shiftIso(next.date, daysFromToday(newEnd, cur.date)));

    const open = st().tasks.filter((t) => t.projectId === p.id && t.milestoneId === cur.id && !t.done).map((t) => t.id);
    const fin = await call('update_phase', { project_id: p.id, phase_id: cur.id, done: true });
    expect(fin.done).toBe(true);
    expect(fin.movedTasks).toBe(open.length);
    expect(st().tasks.filter((t) => open.includes(t.id)).map((t) => t.milestoneId)).toEqual(open.map(() => next.id));
    expect(st().tasks.filter((t) => t.projectId === p.id && t.milestoneId === cur.id && !t.done)).toHaveLength(0);
    await expect(call('update_phase', { project_id: p.id, phase_id: cur.id, start_date: '2030-01-01' })).rejects.toThrow('开始日');
  });

  it('add_phase / add_deliverable / update_deliverable', async () => {
    const p = st().projects[0];
    const ph = await call('add_phase', { project_id: p.id, title: '投稿', start_date: '2027-02-01', end_date: '2027-02-20' });
    expect(ph.title).toBe('投稿');
    await expect(call('add_phase', { project_id: p.id, title: 'x', start_date: '2027-02-10', end_date: '2027-02-01' })).rejects.toThrow('早于');
    const d = await call('add_deliverable', { project_id: p.id, title: '投稿版 PDF', phase_id: '投稿', target_date: '2027-02-20' });
    expect(d.phaseId).toBe(ph.id);
    const waiter = st().tasks.find(t => t.projectId === p.id && !t.done)!;
    await call('update_task', { task_id: waiter.id, waiting_on: { kind: 'deliverable', id: d.id, project_id: p.id } });
    const u = await call('update_deliverable', { project_id: p.id, deliverable_id: d.id, status: 'delivered', outcome_note: '已提交' });
    expect(u).toMatchObject({ status: 'delivered', outcomeNote: '已提交' });
    expect(st().toast).toContain(waiter.title + ' 可以开始了');
  });
});

describe('写：笔记与专注', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready' } as never);
  });

  it('保留 Markdown 的空白，并拒绝追加归档项目的笔记', async () => {
    const snap = createSeedSnapshot(now);
    const p = snap.projects[0];
    const n = snap.notes[0];
    n.projectId = p.id;
    n.content = '原文末尾  ';
    useSandglassStore.setState(snap);
    await call('write_note', { note_id: n.id, content: '    缩进代码\n' });
    expect(st().notes.find((note) => note.id === n.id)?.content).toBe('原文末尾  \n\n    缩进代码\n');
    useSandglassStore.setState({ projects: snap.projects.map((x) => x.id === p.id ? { ...x, status: 'done' } : x) });
    await expect(call('write_note', { note_id: n.id, content: '不可追加' })).rejects.toThrow('归档');
  });

  it('write_note：新建带关联；给 note_id 追加不覆盖', async () => {
    const p = st().projects[0];
    const ms = p.milestones[0];
    const n = await call('write_note', { content: '# 组会纪要\n- 结论 A', project_id: p.id, template: 'meeting', refs: [{ kind: 'milestone', id: ms.id }] });
    const note = st().notes.find((x) => x.id === n.id)!;
    expect(note).toMatchObject({ title: '组会纪要', template: 'meeting', projectId: p.id, refs: [{ kind: 'milestone', id: ms.id }] });
    await call('write_note', { note_id: n.id, content: '- 补充 B' });
    expect(st().notes.find((x) => x.id === n.id)!.content).toBe('# 组会纪要\n- 结论 A\n\n- 补充 B');
    await expect(call('write_note', { content: 'x', refs: [{ kind: 'task', id: 'nope' }] })).rejects.toThrow('project_id');
  });

  it('focus：没在计时时暂停会报错', async () => {
    await expect(call('focus', { action: 'pause' })).rejects.toThrow('没有在计时');
    await expect(call('focus', { action: 'jump' })).rejects.toThrow('action');
  });

  it('写方法清单与说明一致', () => {
    for (const m of AGENT_WRITE_METHODS) expect(AGENT_TOOLS.find((t) => t.name === m)!.description).toContain('需要流沙正在运行');
  });
});
