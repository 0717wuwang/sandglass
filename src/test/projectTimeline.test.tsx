import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeliveryCheckDialog } from '../components/DeliveryCheckDialog';
import { AgentHistory, ProjectTimeline } from '../components/ProjectTimeline';
import { normalizeSnapshot } from '../data/normalize';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { activity, projectTimeline } from '../domain/activity';
import { handleAgentRequest } from '../platform/agentService';
import { backupPayload, backupService } from '../platform/backupService';
import { useSandglassStore } from '../store/useSandglassStore';
import { todayIso } from '../utils/date';

const store = useSandglassStore.getState;
const original = store();
const seed = createSeedSnapshot();
const phase = { ...seed.projects[0].milestones[0], done: false, id: 'post', title: '后期制作' };
const card = { ...seed.projects[0].deliverables[0], id: 'cover', title: '视频封面', status: 'review' as const, milestoneId: phase.id,
  statusHistory: [{ status: 'review' as const, date: todayIso() }], records: [], materialRefs: [], criteria: [], outcomeNote: '' };
const project = { ...seed.projects[0], id: 'movie', title: '发布视频', status: 'active' as const, deliverables: [card], milestones: [phase] };
const task = { ...seed.tasks[0], id: 'preview', projectId: project.id, title: '发布预告', milestoneId: phase.id, subtasks: [],
  done: false, boardStatus: 'todo' as const, waitingOn: null, dueDate: '2026-12-16' };
const timeline = () => projectTimeline(store().projects[0], store().activity, store().pendingActivity);
const save = (status: 'rework' | 'review', outcomeNote: string) => store().updateDeliverable(project.id, card.id, { status, outcomeNote });
const confirm = (note: string) => store().updateDeliverable(project.id, card.id, { status: 'delivered', confirmation: { note, files: [] } });
const changeDate = () => handleAgentRequest('update_task', { task_id: task.id, due_date: '2026-12-18' }, { client: 'codex-cli', generation: 1, expiresAt: Date.now() + 5000 });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
beforeEach(() => {
  useSandglassStore.setState({ ...seed, projects: [project], tasks: [task], notes: [], activity: [], pendingActivity: [], phase: 'ready' });
});
afterEach(async () => {
  cleanup();
  await store().flushPersist();
  vi.restoreAllMocks();
  useSandglassStore.setState(original, true);
});

it('两次返工、两次确认只显示各自的说明和对应清单，备份恢复或重复读取不增加事件', async () => {
  await save('rework', '标题小');
  await save('review', '加粗');
  await save('rework', '留白不足');
  await save('review', '已留白');
  await confirm('横版');
  await confirm('竖版');
  const before = timeline();
  expect(before.map(e => e.action)).toEqual(['deliver', 'deliver', 'resubmit', 'reject', 'resubmit', 'reject', 'submit']);
  expect(before.filter(e => e.action === 'reject').map(e => e.note)).toEqual(['留白不足', '标题小']);
  const raw = JSON.parse(backupPayload(store()));
  raw.activity.push(raw.activity[0]);
  const restored = normalizeSnapshot(raw);
  expect(projectTimeline(restored.projects[0], restored.activity!)).toEqual(before);
  useSandglassStore.setState({ timeline: { projectId: project.id, cardId: card.id } });
  render(<ProjectTimeline/>);
  fireEvent.click(button(/确认交付.*横版/));
  fireEvent.click(button('查看当次清单'));
  await waitFor(() => expect(screen.getByText(/第 1 \/ 2 次/)).toBeVisible());
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.click(button(/只看退回 2/));
  fireEvent.click(button(/退回修改.*标题小/));
  expect(within(screen.getByLabelText('记录详情')).getByText('标题小')).toBeVisible();
  fireEvent.click(button(/后续改动/));
  expect(within(screen.getByLabelText('记录详情')).getByText('加粗')).toBeVisible();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(button(/只看退回 2/)).toHaveAttribute('aria-pressed', 'true');
});

it('手动退回可以取消，保存后再次提交不会把前一次原因当作新的修改说明', async () => {
  await store().updateDeliverable(project.id, card.id, { outcomeNote: '发给客户' });
  await store().chooseDeliverableStatus(project.id, card.id, 'rework');
  render(<DeliveryCheckDialog/>);
  fireEvent.click(button('取消'));
  expect(store().projects[0].deliverables[0].status).toBe('review');
  await act(() => store().chooseDeliverableStatus(project.id, card.id, 'rework'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '字太小' } });
  await act(async () => fireEvent.click(button('退回修改')));
  expect(timeline()[0].note).toBe('字太小');
  await act(() => store().chooseDeliverableStatus(project.id, card.id, 'review'));
  expect(screen.getByRole('textbox')).toHaveValue('');
  await act(async () => fireEvent.click(button('再次提交')));
  expect(timeline()[0].action).toBe('resubmit');
  expect(timeline()[0].note).toBeFalsy();
  expect(timeline()[1].note).toBe('字太小');
  expect(store().projects[0].deliverables[0].outcomeNote).toBe('发给客户');
});

it('旧清单与同日的已交付状态去重，阶段收尾没有依据时不借用计划日期', () => {
  const p = { ...project, milestones: [{ ...phase, done: true }], deliverables: [{ ...card, status: 'delivered' as const,
    statusHistory: [{ status: 'delivered' as const, date: todayIso() }],
    records: [{ id: 'v1', title: '旧版', confirmedAt: Date.now(), materials: [], notes: [], note: '' }] }] };
  const rows = projectTimeline(p, []);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ legacy: true, recordId: 'v1' });
  expect(rows[1]).toMatchObject({ action: 'finish', legacy: true, at: 0, date: '' });
});

it('后来仅标记已交付，不会覆盖旧版保留的无时间清单，也不重复计数', async () => {
  const old = { id: 'v1', title: '旧版', confirmedAt: null, materials: [], notes: [], note: '' };
  const receipt = { ...old, id: 'v2', confirmedAt: Date.now() };
  useSandglassStore.setState({ projects: [{ ...project, deliverables: [{ ...card, status: 'delivered',
    statusHistory: [old, receipt].map(() => ({ status: 'delivered', date: todayIso() })), records: [old, receipt] }] }] });
  await save('rework', '标题');
  await handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, status: 'delivered' });
  const deliveries = timeline().filter(r => r.action === 'deliver');
  expect(deliveries.map(r => r.recordId)).toEqual([undefined, 'v2', 'v1']);
  // 部分旧备份只有清单，没有与之对应的日期或状态流水。
  const current = store().projects[0].deliverables[0];
  const restored = { ...project, deliverables: [{ ...current, statusHistory: current.statusHistory.slice(2) }] };
  const recent = store().activity.map(e => ({ ...e, statusIndex: e.statusIndex! - 2 }));
  expect(projectTimeline(restored, recent).filter(r => r.action === 'deliver').map(r => r.recordId)).toEqual([undefined, 'v2', 'v1']);
});

it('助手新建默认状态交付物记为新建，首次重交不会给之前的交付再加一条记录', async () => {
  const result = await handleAgentRequest('add_deliverable', { project_id: project.id, title: '主片' }) as { id: string };
  expect(store().activity[0]).toMatchObject({ action: 'create', objectId: result.id });
  await handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, status: 'delivered' });
  await confirm('定稿');
  expect(timeline().filter(r => r.action === 'deliver')).toHaveLength(2);
});

it('写盘失败时不显示成功事件，保留的任务改动重试成功后只有一条，交付回退后不留下假清单', async () => {
  const saver = vi.spyOn(sandglassRepository, 'save').mockRejectedValueOnce(new Error('写盘失败'));
  await expect(changeDate()).rejects.toThrow('写盘失败');
  expect(store().activity).toEqual([]);
  await store().flushPersist(true);
  expect(store().activity).toHaveLength(1);
  saver.mockRejectedValueOnce(new Error('已满'));
  await expect(confirm('不应留下')).rejects.toThrow('已满');
  await store().flushPersist(true);
  expect(timeline().some(e => e.action === 'deliver')).toBe(false);
  await confirm('最终稿');
  expect(timeline().filter(e => e.action === 'deliver')).toHaveLength(1);
});

it('来源随操作绑定，未落盘不发布，同期本人修改留在下一批，不写进上次回执', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const saver = vi.spyOn(sandglassRepository, 'save').mockImplementationOnce(() => gate);
  const request = changeDate();
  await vi.waitFor(() => expect(saver).toHaveBeenCalledTimes(1));
  expect(store().activity).toEqual([]);
  await store().updateTask(task.id, { dueDate: '2026-12-17' });
  release();
  await request;
  expect(store().activity).toHaveLength(1);
  await store().flushPersist(true);
  expect(store().activity.map(e => [e.agent, e.changes[0].before, e.changes[0].after])).toEqual([
    [undefined, '2026-12-18', '2026-12-17'], ['Codex', '2026-12-16', '2026-12-18'],
  ]);
  render(<><AgentHistory/><ProjectTimeline/></>);
  fireEvent.click(button(/修改截止日期.*发布预告/));
  expect(button(/后续改动/)).toHaveTextContent('本人');
  fireEvent.click(button(/后续改动/));
  await waitFor(() => expect(within(screen.getByLabelText('记录详情')).getByText('2026-12-17')).toBeVisible());
});

it('无项目任务也能从助手改动追到本人后来修改的截止日', async () => {
  useSandglassStore.setState({ tasks: [{ ...task, projectId: null, milestoneId: null }] });
  await changeDate();
  await store().updateTask(task.id, { dueDate: '2026-12-17' });
  await store().flushPersist(true);
  render(<><AgentHistory/><ProjectTimeline/></>);
  fireEvent.click(button(/修改截止日期.*发布预告/));
  fireEvent.click(button(/后续改动.*本人/));
  await waitFor(() => expect(within(screen.getByLabelText('记录详情')).getByText('2026-12-17')).toBeVisible());
});

it('退回写盘失败时保留同时修改的项目名称，不能把失败的退回显示成旧记录', async () => {
  let fail!: (e: Error) => void;
  const saving = new Promise<void>((_, reject) => { fail = reject; });
  const saver = vi.spyOn(sandglassRepository, 'save').mockImplementationOnce(() => saving);
  const result = store().updateDeliverable(project.id, card.id, { status: 'rework', transitionNote: '放大标题' });
  await vi.waitFor(() => expect(saver).toHaveBeenCalledOnce());
  await store().updateProject(project.id, { title: '视频终稿' });
  fail(new Error('写盘失败'));
  await expect(result).rejects.toThrow('写盘失败');
  await store().flushPersist(true);
  const snapshot = saver.mock.calls.at(-1)![0];
  expect(snapshot.projects[0].title).toBe('视频终稿');
  expect(snapshot.projects[0].deliverables[0].status).toBe('review');
  expect(projectTimeline(snapshot.projects[0], snapshot.activity!)).toEqual(timeline());
  expect(timeline().map(e => e.action)).toEqual(['submit']);
});

it('备份等待写盘期间又有修改时，交付状态和说明来自同一批数据', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const saver = vi.spyOn(sandglassRepository, 'save').mockImplementationOnce(() => gate);
  const backup = vi.spyOn(backupService, 'manual').mockResolvedValue(undefined);
  await save('rework', '标题太小');
  const result = store().createManualBackup();
  await vi.waitFor(() => expect(saver).toHaveBeenCalledOnce());
  await store().agentActions('Codex').updateDeliverable(project.id, card.id, { status: 'review', outcomeNote: '加大字号' });
  release();
  await result;
  const snapshot = backup.mock.calls[0][0];
  expect(snapshot.projects[0].deliverables[0].status).toBe('review');
  expect(snapshot.activity).toMatchObject([{ action: 'resubmit', agent: 'Codex', note: '加大字号' }, { action: 'reject' }]);
});

it('助手切换同名阶段和同名等待对象时保留可区分的修改前后值', async () => {
  const next = { ...phase, id: 'second' };
  const a = { ...task, id: 'a', title: '取素材' }, b = { ...a, id: 'b' };
  useSandglassStore.setState({ projects: [{ ...project, milestones: [phase, next] }], tasks: [
    { ...task, waitingOn: { kind: 'task', id: a.id, projectId: project.id }, waitingFor: a.title }, a, b,
  ] });
  await handleAgentRequest('update_task', { task_id: task.id, phase_id: next.id, waiting_on: { kind: 'task', id: b.id } });
  await handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, phase_id: next.id });
  expect(store().activity.map(r => r.object)).toEqual(['delivery', 'task']);
  for (const event of store().activity) {
    expect(event.changes).toContainEqual({ field: '所属阶段', before: '阶段1 · 后期制作', after: '阶段2 · 后期制作' });
  }
  const waiting = store().activity[1].changes.find(c => c.field === '等待事项')!;
  expect(waiting.before).not.toEqual(waiting.after);
});

it('新增的子步骤即使叫「未设置」也不和空值混淆', async () => {
  await handleAgentRequest('add_subtasks', { task_id: task.id, steps: ['未设置'] });
  expect(store().activity).toMatchObject([{ action: 'steps', changes: [{ field: '子步骤', after: '未设置' }] }]);
});

it('一次追加多个步骤只记一条，重复请求不新增，后续编辑与助手来源分开', async () => {
  const args = { task_id: task.id, steps: ['对照标题', '检查链接'] };
  await handleAgentRequest('add_subtasks', args);
  await handleAgentRequest('add_subtasks', args);
  expect(store().activity).toHaveLength(1);
  expect(store().activity[0]).toMatchObject({ action: 'steps', agent: '本地 Agent', changes: [{ after: '对照标题' }, { after: '检查链接' }] });
  const [a, b] = store().tasks[0].subtasks;
  await store().updateTask(task.id, { subtasks: [{ ...a, title: '检查裁切' }, b] });
  await store().flushPersist(true);
  expect(store().activity[0].changes).toEqual([{ field: '子步骤', before: '对照标题', after: '检查裁切' }]);
  expect(store().activity[0].agent).toBeUndefined();
});

it('取消助手请求不产生日志，复盘和笔记不复制正文、令牌或未经识别的客户端名', async () => {
  useSandglassStore.setState({ requestConfirm: async () => false });
  await handleAgentRequest('delete_task', { task_id: task.id });
  expect(store().activity).toHaveLength(0);
  await handleAgentRequest('write_note', { title: 'token=private', content: '保密原文', project_id: project.id },
    { client: 'private-unknown', generation: 0, expiresAt: Date.now() + 5000 });
  await handleAgentRequest('write_review', { win: '敏感内容样例' });
  expect(store().activity).toHaveLength(2);
  expect(JSON.stringify(store().activity)).not.toMatch(/private|保密原文|敏感内容样例/);
});

it('项目历程按需显示下一页，筛选和选中不改写数据', async () => {
  const rows = Array.from({ length: 61 }, (_, i) => activity({ object: 'task', objectId: task.id, phaseId: phase.id, projectId: project.id,
    action: 'edit', changes: [], title: '任务' + i }, Date.now() - i));
  useSandglassStore.setState({ activity: rows, timeline: { projectId: project.id } });
  render(<ProjectTimeline/>);
  expect(screen.queryByText(/任务60/)).toBeNull();
  fireEvent.click(button(/加载更早记录/));
  await waitFor(() => expect(button(/任务60/)).toBeVisible());
  expect(store().activity).toBe(rows);
});


it('旧交付物首次改状态时只知道原来的状态，不把补记日期当成实际发生时间', async () => {
  useSandglassStore.setState({ projects: [{ ...project, deliverables: [{ ...card, statusHistory: [] }] }] });
  await save('rework', '标题过小');
  await store().flushPersist(true);
  expect(timeline()).toHaveLength(2);
  expect(timeline().at(-1)).toMatchObject({ legacy: true, date: '', at: 0 });
  expect(timeline()[0]).toMatchObject({ action: 'reject', note: '标题过小' });
});

it('退回保存失败会还原状态，改写说明后可以重试。阶段收尾保留操作时进度', async () => {
  vi.spyOn(sandglassRepository, 'save').mockRejectedValueOnce(new Error('写盘失败'));
  await expect(store().updateDeliverable(project.id, card.id, { status: 'rework', transitionNote: '第一次' })).rejects.toThrow('写盘失败');
  expect(store().projects[0].deliverables[0].status).toBe('review');
  expect(timeline().some(e => e.action === 'reject')).toBe(false);
  await store().updateDeliverable(project.id, card.id, { status: 'rework', transitionNote: '第二次' });
  await store().finishPhase(project.id, phase.id, null);
  await store().flushPersist(true);
  expect(timeline().filter(e => e.action === 'reject').map(r => r.note)).toEqual(['第二次']);
  expect(timeline().filter(e => e.action === 'finish')).toHaveLength(1);
  expect(timeline()[0]).toMatchObject({ action: 'finish', note: '收尾时任务完成 0/1' });
});

it('助手修改材料和退回原因时保留来源，日志不复制本地路径。没有实质变更时不记第二次', async () => {
  const params = { project_id: project.id, deliverable_id: card.id, materials: [{ name: '封面', kind: 'file', value: '/private/users/me/cover.png' }] };
  await handleAgentRequest('update_deliverable', params);
  await handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, status: 'rework', outcome_note: '标题过小' });
  await handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, status: 'rework', outcome_note: '标题过小' });
  expect(store().activity).toHaveLength(2);
  expect(store().activity[0]).toMatchObject({ agent: '本地 Agent', action: 'reject', note: '标题过小' });
  expect(store().activity[1].changes).toEqual([{ field: '关联材料', before: '0 项', after: '1 项' }]);
  expect(JSON.stringify(store().activity)).not.toContain('/private/');
});

it('等待用户确认归档时不会误标手动修改，归档确认后才产生助手记录', async () => {
  const res = await handleAgentRequest('update_project', { project_id: project.id, status: 'done' });
  expect(res).toMatchObject({ pending: expect.any(String) });
  expect(store().activity).toHaveLength(0);
  await save('rework', '保留手动记录');
  await store().flushPersist(true);
  expect(store().activity[0].agent).toBeUndefined();
  store().resolveConfirm(true);
  await vi.waitFor(() => expect(store().activity[0].agent).toBe('本地 Agent'));
  expect(store().activity.map(e => e.object)).toEqual(['project', 'delivery']);
});

it('恢复或替换数据后只展示对应快照中的记录，重复事件 ID 仅保留一次', async () => {
  await changeDate();
  const backup = JSON.parse(backupPayload(store()));
  backup.activity.push(backup.activity[0]);
  await save('rework', '不属于旧快照');
  await store().flushPersist(true);
  expect(store().activity).toHaveLength(2);
  expect(await store().importSnapshot(backup)).toMatchObject({ ok: true });
  expect(store().activity).toHaveLength(1);
  expect(store().activity[0].agent).toBe('Codex');
  expect(await store().importSnapshot(seed)).toMatchObject({ ok: true });
  expect(store().activity).toHaveLength(0);
  expect(store().pendingActivity).toHaveLength(0);
});
