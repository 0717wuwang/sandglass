import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { buildTask } from '../domain/taskPatch';
import { planCalendar, timePlan, type PlanMode } from '../domain/timePlan';
import type { Task } from '../domain/types';
import { timerService } from '../platform/timerService';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { PlanPanel } from '../views/today/PlanPanel';
import { TodayTodo } from '../views/today/TodayTodo';
import { useHomeModel } from '../views/today/useHomeModel';

const initial = store.getState();
const today = '2026-12-20';
const seed = createSeedSnapshot();
const projects = ['流沙', '毕业论文', '组会'].map((title, i) => ({
  ...seed.projects[0], id: 'p' + i, title, pinned: i === 1, status: 'active' as const,
  resumeTaskId: i === 1 ? 'paper' : null, resumeNote: '上次写到图 4', attentionPause: undefined,
}));
const make = (id: string, projectId: string, minutes: number, overrides?: Partial<Task>): Task =>
  ({ ...buildTask({ title: id, projectId, estimatedMinutes: minutes, scheduledDate: today }, id, 100), ...overrides });
const paper = make('paper', 'p1', 45, { isFocus: true });
const feedback = make('feedback', 'p0', 5, { dueDate: today });
const waiter = (id: string) => make(id, 'p0', 20, { waitingFor: '反馈', waitingOn: { kind: 'task', projectId: 'p0', id: 'feedback' } });
const tasks = [paper, feedback, make('slides', 'p2', 15), waiter('doc'), waiter('download')];
const plan = (minutes = 45, mode: PlanMode = 'balance', selected: string | null = null, offset = 0) =>
  timePlan(tasks, projects, [], today, minutes, mode, selected, offset);
const rows = (p: ReturnType<typeof plan>) => p.items.map(i => [i.task.id, i.minutes]);
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 14));
  store.setState({ ...seed, tasks, projects, focusSessions: [], phase: 'ready', persist: vi.fn(async () => {}) });
});
afterEach(() => {
  cleanup();
  store.setState(initial, true);
  vi.useRealTimers();
});

it('均衡让两项等待先解除，深度保留主推和推迟的代价，手选焦点始终优先', () => {
  expect(rows(plan())).toEqual([['feedback', 5], ['paper', 40]]);
  expect(plan().items[0].waiters.map(t => t.id)).toEqual(['doc', 'download']);
  expect(rows(plan(45, 'deep'))).toEqual([['paper', 45]]);
  expect(plan(45, 'deep').risks[0].task).toBe(feedback);
  expect(rows(plan(15))).toEqual([['feedback', 5], ['paper', 10]]);
  expect(rows(plan(45, 'balance', 'paper'))).toEqual([['paper', 45]]);
  expect(rows(plan(45, 'balance', null, 1))).toEqual([['paper', 45]]);
  expect(rows(plan(45, 'balance', null, 2))).toEqual([['slides', 15]]);
  expect(rows(plan(181))).toEqual([]);
  expect(rows(plan(0))).toEqual([]);
});

it('不会把名称、跨项目同 ID、已完成任务和无效关联当作等待证据', () => {
  const fake = [make('a', 'p0', 5, { waitingFor: '反馈' }), { ...waiter('b'), done: true },
    make('c', 'p0', 5, { waitingFor: '反馈', waitingOn: { kind: 'task', id: 'feedback', projectId: 'p2' } })];
  const p = timePlan([feedback, ...fake], projects, [], today, 45, 'balance', null);
  expect(p.items[0].waiters).toHaveLength(0);
  expect(rows(p)).toEqual([['feedback', 5]]);
});

it('跳过暂缓、归档、阻塞、完成、在等、临时待办和未来项', () => {
  const unavailable = [{ ...projects[0], status: 'done' as const }, { ...projects[1], attentionPause: { reviewDate: null, reason: '' } },
    { ...projects[2], status: 'blocked' as const }];
  expect(timePlan(tasks, unavailable, [], today, 45, 'balance', 'paper').count).toBe(0);
  expect(timePlan([waiter('waiting'), { ...paper, done: true }, { ...paper, personalTodoLane: 'today', projectId: null },
    make('later', 'p0', 10, { scheduledDate: '2027-01-01' })], projects, [], today, 45, 'deep', null).count).toBe(0);
});

it('手填、默认和旧数据经快照往返仍可区分，不按默认值承诺完成', () => {
  const old = { ...paper, estimateSource: undefined };
  const automatic = buildTask({ title: '新建', scheduledDate: today }, 'auto', 123);
  const saved = normalizeSnapshot({ ...seed, projects, tasks: [feedback, old, automatic] });
  expect(saved.tasks.map(t => t.estimateSource)).toEqual(['manual', undefined, 'default']);
  expect(rows(timePlan([automatic], projects, [], today, 60, 'deep', null))).toEqual([['auto', 15]]);
  store.setState({ tasks: [old] });
  render(<PlanPanel today={today}/>);
  fireEvent.click(button(/paper/));
  expect(screen.getByText(/旧预估，来源未知/)).toBeTruthy();
});

it('同样条件下优先照顾近期没投入的重点项目', () => {
  const pinned = projects.map(p => ({ ...p, pinned: true }));
  const sessions = [{ ...seed.focusSessions[0], projectId: 'p0', endedAt: Date.now(), durationMinutes: 25 }];
  const p = timePlan([make('one', 'p0', 30), make('two', 'p2', 30)], pinned, sessions, today, 30, 'deep', null);
  expect(p.items[0].task.id).toBe('two');
});

it('同一天冲突给出连续空档，不把跨日时间截成 23:59', () => {
  const busy = [make('a', 'p1', 10, { scheduledStart: '14:15' }), make('b', 'p1', 30, { scheduledStart: '14:30' })];
  const cal = planCalendar(busy, projects, plan().items, today, 840);
  expect(cal.conflict?.task.id).toBe('a');
  expect(cal.next).toBe('15:00');
  expect(planCalendar(busy, projects, plan().items, today, 900).conflict).toBeUndefined();
  expect(planCalendar([], projects, plan().items, today, 1395)).toMatchObject({ overflow: true, slots: [], next: null });
});

it('确认时重新检查候选与时段，不能只写入第一项', () => {
  const s = store.getState();
  expect(s.schedulePlan(plan().items, today, 839)).toBe(false);
  store.setState({ tasks: [feedback, { ...paper, waitingFor: '在等' }] });
  expect(s.schedulePlan(plan().items, today, 840)).toBe(false);
  store.setState({ tasks: [...tasks, make('busy', 'p0', 15, { scheduledStart: '14:30' })] });
  expect(s.schedulePlan(plan().items, today, 840)).toBe(false);
  expect(s.persist).not.toHaveBeenCalled();
});

it('查看、切换、自定、展开、取消均不写入，证据可以回到原任务', () => {
  render(<PlanPanel today={today}/>);
  fireEvent.click(button('深度专注'));
  expect(button('开始 45 分钟')).toBeTruthy();
  expect(screen.getByText(/仍有 2 项在等/)).toBeTruthy();
  fireEvent.click(button('均衡推进'));
  fireEvent.click(button('自定'));
  const input = screen.getByLabelText('自定分钟');
  fireEvent.change(input, { target: { value: '3' } });
  expect(screen.queryByText('安排到日历')).toBeNull();
  fireEvent.change(input, { target: { value: '38' } });
  expect(screen.getByText(/毕业论文 33 分/)).toBeTruthy();
  fireEvent.click(button('安排到日历'));
  fireEvent.click(button('取消'));
  fireEvent.click(button(/feedback/));
  fireEvent.click(button(/doc/));
  expect(store.getState().taskDialog.taskId).toBe('doc');
  expect(store.getState().persist).not.toHaveBeenCalled();
});

it('可取消主推，撤销只恢复主推字段', () => {
  render(<PlanPanel today={today}/>);
  fireEvent.click(button(/feedback/));
  fireEvent.click(button('设为今日主推'));
  expect(store.getState().tasks[1].isFocus).toBe(true);
  act(() => store.getState().toastAction?.run());
  expect(store.getState().tasks[1].isFocus).toBe(false);
});

it('冲突时需用户改时，连续安排一次保存，撤销保留后续内容修改', () => {
  store.setState({ tasks: [...tasks, make('busy', 'p2', 30, { scheduledStart: '14:05', scheduledEnd: '14:30' })] });
  render(<PlanPanel today={today}/>);
  fireEvent.click(button('安排到日历'));
  expect((button('确认排期') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button('改到 14:30'));
  fireEvent.click(button('确认排期'));
  const s = store.getState();
  expect(s.persist).toHaveBeenCalledTimes(1);
  expect(s.tasks[1]).toMatchObject({ scheduledStart: '14:30', scheduledEnd: '14:35', dueDate: today });
  expect(s.tasks[0]).toMatchObject({ scheduledStart: '14:35', scheduledEnd: '15:15', estimatedMinutes: 45 });
  act(() => {
    store.setState({ tasks: s.tasks.map(t => ({ ...t, notes: '新笔记' })) });
    s.toastAction?.run();
  });
  expect(store.getState().tasks[1]).toMatchObject({ scheduledStart: null, notes: '新笔记', dueDate: today });
  expect(store.getState().tasks[0].scheduledStart).toBeNull();
});

it('输错时间后不能静默用旧时段提交，改正后再确认', () => {
  render(<PlanPanel today={today}/>);
  fireEvent.click(button('安排到日历'));
  const input = screen.getByLabelText('安排开始时间') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '24:12' } });
  fireEvent.blur(input);
  fireEvent.click(button('确认排期'));
  expect(input.value).toBe('24:12');
  expect(screen.getByText(/时间无效/)).toBeTruthy();
  expect(store.getState().persist).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '1505' } });
  fireEvent.blur(input);
  fireEvent.click(button('确认排期'));
  expect(store.getState().tasks[1].scheduledStart).toBe('15:05');
});

it('已改动一段后不允许撤销覆盖新排期', () => {
  store.getState().schedulePlan(plan().items, today, 840);
  const s = store.getState();
  store.setState({ tasks: s.tasks.map(t => t.id === 'paper' ? { ...t, scheduledStart: '16:00' } : t) });
  s.toastAction?.run();
  expect(store.getState().tasks[0].scheduledStart).toBe('16:00');
  expect(store.getState().tasks[1].scheduledStart).toBe('14:00');
});

it('仅启动第一项，正在计时、暂停及其他窗口已切换时均不会抢占', async () => {
  const service = timerService();
  await service.reset();
  const unsub = await store.getState().initTimer();
  try {
    const ui = render(<PlanPanel today={today}/>);
    const panel = within(ui.container);
    await act(async () => fireEvent.click(panel.getByText('先做 5 分钟')));
    expect(store.getState().timer).toMatchObject({ taskId: 'feedback', running: true, targetSeconds: 300 });
    expect(store.getState().settings.pomodoroMinutes).toBe(seed.settings.pomodoroMinutes);
    await act(async () => { await store.getState().setFocusRunning(false); });
    expect((button('先做 5 分钟') as HTMLButtonElement).disabled).toBe(true);
    const rev = store.getState().timer.revision;
    await expect(service.start('paper', 'pomodoro', 2700, undefined, rev)).rejects.toThrow('计时器已变化');
    await act(async () => { await service.reset(); });
    await expect(service.start('paper', 'pomodoro', 2700, undefined, rev)).rejects.toThrow('计时器已变化');
  } finally {
    unsub();
    await service.reset();
  }
});

it('跨项目排期拒绝旧数据里的重复标识，不写入另一个项目的日程', () => {
  const duplicate = make('paper', 'p2', 15, { scheduledDate: '2026-12-21', scheduledStart: '16:00' });
  const ambiguous = [...tasks, duplicate];
  const s = store.getState();
  store.setState({ tasks: ambiguous });
  expect.soft(timePlan(ambiguous, projects, [], today, 45, 'deep', null).items.some(t => t.task.id === 'paper')).toBe(false);
  expect.soft(s.schedulePlan(plan().items, today, 840)).toBe(false);
  expect(store.getState().tasks.at(-1)).toEqual(duplicate);
});

it('跨项目同号任务在排期后才出现时，撤销不会改动新记录', () => {
  store.getState().schedulePlan(plan().items, today, 840);
  const s = store.getState();
  const duplicate = make('paper', 'p2', 15, { scheduledStart: '16:00' });
  store.setState({ tasks: [...s.tasks, duplicate] });
  s.toastAction?.run();
  expect(store.getState().tasks.at(-1)).toEqual(duplicate);
});

it('首页现在做什么默认隐藏，设置开启后默认展开', () => {
  function Home() { const m = useHomeModel(); return <TodayTodo m={m} />; }
  render(<Home />);
  expect(screen.queryByRole('button', { name: /现在做什么/ })).toBeNull();
  expect(screen.queryByRole('region', { name: '跨项目安排' })).toBeNull();
  act(() => { store.setState(s => ({ settings: { ...s.settings, showPlanPanel: true } })); });
  const trigger = screen.getByRole('button', { name: /现在做什么/ });
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('region', { name: '跨项目安排' })).toBeTruthy();
  expect(screen.getByRole('group', { name: '可用时间' })).toBeTruthy();
  act(() => { fireEvent.click(trigger); });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  act(() => { store.setState(s => ({ settings: { ...s.settings, showPlanPanel: false } })); });
  expect(screen.queryByRole('button', { name: /现在做什么/ })).toBeNull();
  expect(screen.getAllByText('待开始').length).toBeGreaterThan(0);
  expect(screen.queryByRole('region', { name: '跨项目安排' })).toBeNull();
});
