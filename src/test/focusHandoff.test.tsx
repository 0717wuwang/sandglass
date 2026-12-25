import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { getToday } from '../domain/agentApi';
import { computeTodayStats } from '../domain/telemetry';
import { computeWeeklyReport } from '../utils/weeklyReport';
import { PopoverApp } from '../components/PopoverApp';
import { HyperfocusOverlay } from '../components/HyperfocusOverlay';
import { SoundscapePicker } from '../components/Soundscapes';
import { soundEngine } from '../utils/soundEngine';
import { CommandPalette } from '../components/CommandPalette';
import { timerService } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';
import { TodayView } from '../views/TodayView';
import { TelemetryView } from '../views/TelemetryView';
import { setCompletionPlaying } from '../theme/completionMotion';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));
vi.mock('../components/PixelClock', () => ({ PixelClock: () => null }));

const store = useSandglassStore;
const initial = store.getState();
let unsubscribe: () => void;
beforeAll(() => vi.useFakeTimers());
afterAll(() => vi.useRealTimers());
beforeEach(async () => {
  vi.setSystemTime(new Date(2026, 11, 6, 9));
  const seed = createSeedSnapshot();
  const project = { ...seed.projects[0], title: '论文' };
  const task = { ...seed.tasks[0], id: 'paper', projectId: project.id, title: '写论文', isFocus: true, done: false, boardStatus: 'review' as const, subtasks: [], completedAt: null };
  store.setState({ ...seed, projects: [project, seed.projects[1]], tasks: [task], focusSessions: [], phase: 'ready',
    settings: { ...seed.settings, motion: 'reduce', homeMode: 'detail', pomodoroMinutes: 25 },
  });
  await timerService().reset();
  await timerService().configure(null, 'pomodoro', 25 * 60);
  unsubscribe = await store.getState().initTimer();
});
afterEach(async () => {
  cleanup();
  unsubscribe();
  await store.getState().flushPersist(true);
  await timerService().reset();
  store.setState(initial, true);
});

async function expire() {
  const started = store.getState().timer.resumedAt!;
  vi.setSystemTime(started + 25 * 60_000);
  await act(() => vi.advanceTimersByTimeAsync(500));
}

function review(done: number, minutes: number, rounds: number) {
  const s = store.getState();
  expect(computeTodayStats(s.tasks, s.projects, s.focusSessions, 4, new Date(), s.timer)).toMatchObject({ doneCount: done, focusMinutes: minutes });
  expect(s.focusSessions).toHaveLength(rounds);
  expect(s.focusSessions.every(r => r.taskId === 'paper' && r.projectId === s.projects[0].id)).toBe(true);
}

it('从设置进入全屏时结束试听，即使设置页仍挂在全屏下方', () => {
  const end = vi.spyOn(soundEngine, 'endPreview');
  try {
    render(<><SoundscapePicker /><HyperfocusOverlay /></>);
    end.mockClear();
    act(() => store.getState().setHyperfocusOpen(true));
    expect(end).toHaveBeenCalledOnce();
  } finally {
    end.mockRestore();
  }
});

it('上滑到意境态可先选音景，推进态和全屏接着切换，不打断同一轮专注', async () => {
  render(<main><TodayView /><HyperfocusOverlay /></main>);
  fireEvent.keyDown(window, { key: 'ArrowUp' });
  expect(store.getState().settings.homeMode).toBe('calm');
  const menu = () => within(screen.getByRole('dialog', { name: '专注音景' }));
  fireEvent.click(screen.getByRole('button', { name: '专注音景 · 静音' }));
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  expect(store.getState().settings.homeMode).toBe('calm');
  await act(async () => fireEvent.click(menu().getByRole('button', { name: '轻钢琴' })));
  expect(store.getState().timer.running).toBe(false);
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '开始专注' })));
  const timer = store.getState().timer;
  expect(timer.running).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '专注音景 · 轻钢琴' }));
  await act(async () => fireEvent.click(menu().getByRole('button', { name: '壁炉' })));
  fireEvent.click(screen.getByRole('button', { name: '全屏专注' }));
  const full = within(screen.getByRole('dialog', { name: '全屏专注' }));
  fireEvent.click(full.getByRole('button', { name: '专注音景 · 壁炉' }));
  fireEvent.change(menu().getByRole('slider'), { target: { value: '25' } });
  await act(async () => fireEvent.click(menu().getByRole('button', { name: '静音' })));
  expect(store.getState().settings).toMatchObject({ soundMode: 'off', preferredSound: 'fire', soundVolume: 0.25 });
  expect(store.getState().timer).toEqual(timer);
});

it.each(['全屏结束反馈', '任务列表'])('写论文两次自然到点后，由%s勾选只增加完成数', async (source) => {
  store.setState({ hyperfocusOpen: true });
  render(<><TodayView /><HyperfocusOverlay /></>);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  await expire();
  review(0, 25, 1);
  expect(store.getState().resumePrompt).toBeNull();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始下一轮' })));
  await expire();
  review(0, 50, 2);
  expect(store.getState().resumePrompt).toBeNull();
  if (source === '全屏结束反馈') {
    await act(async () => fireEvent.click(chamber.getByRole('button', { name: '标记任务完成' })));
    expect(chamber.queryByRole('button', { name: '标记任务完成' })).toBeNull();
    await store.getState().completeFocusedTask('paper');
  } else {
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '完成任务：写论文' })));
  }
  review(1, 50, 2);
  cleanup();
  render(<TelemetryView />);
  const card = within(screen.getByRole('complementary', { name: '今日沙层' }));
  expect(card.getByText('论文').parentElement).toHaveTextContent('50 分钟');
  expect(card.getByText('专注').parentElement).toHaveTextContent('50 分钟');
});

it('首页手动结束暂停的轮次只记时，主动收工等动画结束后提问，跳过仍进入整理', async () => {
  render(<TodayView />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '开始专注' })));
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '暂停' })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '结束专注' })));
  review(0, 2, 1);
  expect(screen.queryByRole('textbox', { name: /上次停在/ })).toBeNull();
  const canvas = document.createElement('canvas');
  act(() => setCompletionPlaying(canvas, true));
  fireEvent.click(screen.getByRole('button', { name: '收工' }));
  expect(screen.queryByRole('textbox', { name: /上次停在/ })).toBeNull();
  act(() => setCompletionPlaying(canvas, false));
  const input = screen.getByRole('textbox', { name: '论文 · 上次停在' });
  expect(input).toHaveFocus();
  expect(input).toHaveValue(createSeedSnapshot().projects[0].resumeNote);
  fireEvent.keyDown(input, { key: 'Escape' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '全部挪到明天' })));
  fireEvent.click(screen.getByRole('button', { name: '写今天的复盘' }));
  expect(store.getState().view).toBe('telemetry');
  expect(store.getState().projects[0].resumeNote).toBe(createSeedSnapshot().projects[0].resumeNote);
});

it('切换到另一个项目的专注目标才询问原项目，保存后两边的计时归属各自独立', async () => {
  const projects = store.getState().projects;
  const [task] = store.getState().tasks;
  store.setState({ tasks: [task, { ...task, id: 'another', projectId: projects[1].id }] });
  const s = store.getState();
  await s.startFocus('paper', 'stopwatch');
  vi.setSystemTime(Date.now() + 60_000);
  await s.setFocusTarget('another');
  expect(store.getState().resumePrompt).toMatchObject({ projectId: projects[0].id, resumeTaskId: task.id, reason: 'switch' });
  expect(store.getState().timer.taskId).toBe('another');
  s.editResumeDraft('明天补图二');
  s.resolveResumePrompt(true);
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  expect(store.getState().focusSessions.map(r => [r.projectId, r.durationMinutes])).toEqual([[projects[1].id, 2], [projects[0].id, 1]]);
  expect(store.getState().resumePrompt).toBeNull();
});

it('全屏手动结束自由专注，沿用自由目标继续，不会误勾推荐任务', async () => {
  store.setState({ hyperfocusOpen: true });
  await store.getState().startFocus(null, 'stopwatch');
  vi.setSystemTime(Date.now() + 60_000);
  render(<HyperfocusOverlay />);
  const dialog = within(screen.getByRole('dialog', { name: '全屏专注' }));
  await act(async () => fireEvent.click(dialog.getByRole('button', { name: '结束专注' })));
  expect(store.getState().focusSessions).toMatchObject([{ taskId: null, projectId: null, durationMinutes: 1 }]);
  expect(dialog.queryByRole('button', { name: '标记任务完成' })).toBeNull();
  await act(async () => fireEvent.click(dialog.getByRole('button', { name: '开始下一轮' })));
  expect(store.getState().timer).toMatchObject({ taskId: null, running: true });
  expect(store.getState().resumePrompt).toBeNull();
});

it('收工只问今天最近一轮的项目；只有补记或昨天的记录时直接整理', () => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const old = { ...createSeedSnapshot().focusSessions[0], projectId: paper.id, taskId: 'paper', source: undefined };
  store.setState({ focusSessions: [{ ...old, endedAt: Date.now(), source: 'manual' }, { ...old, id: 'yesterday', endedAt: Date.now() - 86_400_000 }] });
  s.beginEndDay();
  expect(store.getState()).toMatchObject({ endDay: true, resumePrompt: null });
  s.closeEndDay();
  store.setState({ focusSessions: [...store.getState().focusSessions, { ...old, id: 'today', projectId: dev.id, taskId: null, endedAt: Date.now() - 60_000 }] });
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: dev.id, draft: null, reason: 'end-day' });
  s.editResumeDraft('整理最新笔记');
  s.resolveResumePrompt(true);
  expect(store.getState()).toMatchObject({ endDay: true, resumePrompt: null });
  expect(store.getState().projects[1].resumeNote).toBe('整理最新笔记');
});

it('收工时没改过的换项目提示换成最后一轮的项目，保存只改它；改过的草稿留着', async () => {
  const [a, b] = store.getState().projects;
  const [task] = store.getState().tasks;
  const second = { ...task, id: 'second', projectId: b.id, isFocus: false };
  store.setState({ tasks: [task, second] });
  const s = store.getState();
  const next = () => vi.setSystemTime(Date.now() + 60_000);
  await s.startFocus(task.id);
  next();
  await s.startFocus(second.id);
  expect(store.getState().resumePrompt).toMatchObject({ projectId: a.id, reason: 'switch' });
  next();
  await s.finishFocusSession();
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: b.id, draft: null, reason: 'end-day' });
  s.resolveResumePrompt(false);
  expect(store.getState().projects.map(p => p.resumeNote)).toEqual([a.resumeNote, b.resumeNote]);
  s.closeEndDay();
  s.beginEndDay();
  s.editResumeDraft('乙的说明');
  s.resolveResumePrompt(true);
  expect(store.getState().projects.map(p => p.resumeNote)).toEqual([a.resumeNote, '乙的说明']);
  s.closeEndDay();
  next();
  await s.startFocus(task.id);
  s.editResumeDraft('乙还没写完');
  next();
  await s.finishFocusSession();
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: b.id, draft: '乙还没写完' });
});

it('换项目的提示没动过时，在项目头改了说明：提示跟着显示新文，收工问最后一轮的项目，不写回旧文', async () => {
  const [a, b] = store.getState().projects;
  const [task] = store.getState().tasks;
  store.setState({ tasks: [task, { ...task, id: 'second', projectId: b.id, isFocus: false }] });
  const s = store.getState();
  await s.startFocus(task.id);
  vi.setSystemTime(Date.now() + 60_000);
  await s.startFocus('second');
  expect(store.getState().resumePrompt).toMatchObject({ projectId: a.id, draft: null });
  await s.updateProject(a.id, { resumeNote: '项目头里的新说明' });
  render(<TodayView />);
  expect(screen.getByRole('textbox', { name: a.title + ' · 上次停在' })).toHaveValue('项目头里的新说明');
  cleanup();
  vi.setSystemTime(Date.now() + 60_000);
  await s.finishFocusSession();
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: b.id, draft: null });
  s.resolveResumePrompt(true);
  expect(store.getState().projects.map(p => p.resumeNote)).toEqual(['项目头里的新说明', b.resumeNote]);
});

it('收工时把上次停在删空再保存，清掉这句和关联；跳过保留原文', async () => {
  const [a, b] = store.getState().projects;
  store.setState({ projects: [{ ...a, resumeNote: '原文', resumeTaskId: 'paper' }, b] });
  const s = store.getState();
  await s.startFocus('paper');
  vi.setSystemTime(Date.now() + 60_000);
  await s.finishFocusSession();
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: a.id, draft: null });
  s.editResumeDraft('');
  s.resolveResumePrompt(false);
  expect(store.getState().projects[0]).toMatchObject({ resumeNote: '原文', resumeTaskId: 'paper' });
  s.closeEndDay();
  s.beginEndDay();
  s.editResumeDraft('  ');
  s.resolveResumePrompt(true);
  expect(store.getState().projects[0]).toMatchObject({ resumeNote: '', resumeTaskId: null, resumeNoteId: null, resumeDeliverableId: null });
});

it('切换页面和整理任务都不问；新一轮换了项目才问上一轮的项目，改过的草稿不被下一次切换替换', async () => {
  const [a, b] = store.getState().projects;
  const [task] = store.getState().tasks;
  const second = { ...task, id: 'second', projectId: b.id, isFocus: false };
  store.setState({ view: 'projects', selectedProjectId: a.id, tasks: [task, second] });
  const s = store.getState();
  await s.startFocus(task.id);
  s.openProject(b.id);
  await s.moveTaskBoardStatus(second.id, 'review');
  s.openProjectContext(a.id);
  expect(store.getState().resumePrompt).toBeNull();
  vi.setSystemTime(Date.now() + 60_000);
  await s.startFocus(second.id);
  expect(store.getState().resumePrompt).toMatchObject({ projectId: a.id, draft: null, resumeTaskId: task.id, reason: 'switch' });
  s.editResumeDraft('继续第二段');
  vi.setSystemTime(Date.now() + 60_000);
  await s.startFocus(task.id);
  expect(store.getState().resumePrompt).toMatchObject({ projectId: a.id, draft: '继续第二段' });
  s.resolveResumePrompt(true);
  expect(store.getState().projects[0]).toMatchObject({ resumeNote: '继续第二段', resumeTaskId: task.id });
  expect(store.getState().projects[1].resumeNote).toBe(b.resumeNote);
});

it('另一窗口先领取到点记录时，全屏仍能完成刚结束那轮的任务', async () => {
  unsubscribe();
  const svc = timerService();
  const firstWindow = await svc.onComplete(() => { void svc.takeCompletion(); });
  // 原生到点通知与状态通知可以在两个窗口里先后到达。
  const lateChange = vi.spyOn(svc, 'onChange').mockResolvedValue(() => {});
  try {
    unsubscribe = await store.getState().initTimer();
    await store.getState().startFocus('paper');
    store.setState({ hyperfocusOpen: true });
    render(<HyperfocusOverlay />);
    await expire();
    expect(store.getState().focusSessions).toHaveLength(0); // 记录由先领取的窗口写入队列
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '标记任务完成' })));
    expect(store.getState().tasks[0].done).toBe(true);
    expect(store.getState().focusSessions).toHaveLength(0);
  } finally { firstWindow(); lateChange.mockRestore(); }
});

it('空闲时从首页进全屏，确认两个项目的每次开始前所示目标与重载记录一致', async () => {
  const s = store.getState();
  const [paper] = s.tasks;
  const dev = { ...paper, id: 'deploy', title: '部署 CRM', projectId: s.projects[1].id, isFocus: false };
  store.setState({ tasks: [paper, dev] });
  render(<><TodayView/><HyperfocusOverlay/></>);
  fireEvent.click(screen.getByRole('button', { name: '全屏专注' }));
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  expect(chamber.getByText(s.projects[0].title)).toBeInTheDocument();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  await expire();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '标记任务完成' })));
  expect(chamber.getByRole('heading')).toHaveTextContent('部署 CRM');
  expect(screen.getByRole('button', { name: '下一轮 · 部署 CRM' })).toBeInTheDocument();
  expect(chamber.getByText(s.projects[1].title)).toBeInTheDocument();
  expect(chamber.queryByRole('button', { name: '标记任务完成' })).toBeNull();
  await act(async () => fireEvent.keyDown(window, { key: ' ', code: 'Space' }));
  await expire();
  await store.getState().flushPersist(true);
  const saved = await sandglassRepository.load();
  expect(saved.focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes])).toEqual([
    [dev.id, dev.projectId, 25], [paper.id, paper.projectId, 25],
  ]);
  expect(saved.tasks.find(t => t.id === dev.id)?.done).toBe(false);
});

it.each(['手动结束', '自然到点'])('%s的全屏反馈显示刚结束一轮的两次分心，下一轮为零', async (end) => {
  store.setState({ hyperfocusOpen: true, tasks: [] });
  render(<HyperfocusOverlay/>);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  expect(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  for (const name of ['+ 回消息', '+ 临时打断']) await act(async () => fireEvent.click(chamber.getByRole('button', { name })));
  if (end === '手动结束') {
    vi.setSystemTime(Date.now() + 120_000);
    await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  } else await expire();
  expect(chamber.getByText('分心 2')).toBeInTheDocument();
  act(() => store.setState({ tasks: [{ ...createSeedSnapshot().tasks[0], title: '候选任务' }] }));
  expect(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始下一轮' })));
  expect(chamber.getByText('分心 0')).toBeInTheDocument();
  await expire();
  await store.getState().flushPersist(true);
  expect((await sandglassRepository.load()).focusSessions).toMatchObject([
    { taskId: null, projectId: null, distractions: 0 }, { taskId: null, projectId: null, distractions: 2 },
  ]);
});

it.each(['任务完成', '项目完成'])('菜单栏手选目标后%s，全屏按最新可用目标开始和记账', async reason => {
  const s = store.getState();
  const [paper] = s.tasks;
  const other = { ...paper, id: 'dev', title: '开发回归', projectId: s.projects[1].id };
  store.setState({ tasks: reason === '任务完成' ? [paper, other] : [paper], hyperfocusOpen: true });
  render(<><div data-testid="menu"><PopoverApp /></div><HyperfocusOverlay /></>);
  const menu = within(screen.getByTestId('menu'));
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  await act(async () => fireEvent.click(menu.getByRole('button', { name: '写论文' })));
  expect(store.getState().timer).toMatchObject({ taskId: paper.id, targetSelected: true });
  await act(async () => {
    if (reason === '任务完成') await s.toggleTaskDone(paper.id);
    else await s.updateProject(paper.projectId!, { status: 'done' });
  });
  const next = reason === '任务完成' ? other : null;
  expect.soft(chamber.getByRole('heading')).toHaveTextContent(next?.title ?? '自由专注');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  expect.soft(store.getState().timer).toMatchObject({ taskId: next?.id ?? null, running: true });
  if (next) await act(async () => { await s.updateProject(next.projectId!, { status: 'done' }); });
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  await s.flushPersist(true);
  expect((await sandglassRepository.load()).focusSessions).toMatchObject([
    { taskId: next?.id ?? null, projectId: next?.projectId ?? null, durationMinutes: 2 },
  ]);
});

it.each(['主窗口', '菜单栏'])('自由专注自然结束，从%s续开仍为自由，重新手选后两处均采用新目标', async entry => {
  const s = store.getState();
  store.setState({ hyperfocusOpen: true });
  render(<><div data-testid="menu"><PopoverApp /></div><HyperfocusOverlay /></>);
  const menu = within(screen.getByTestId('menu'));
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  await act(async () => { await s.startFocus(null, 'pomodoro'); });
  await expire();
  expect(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  expect.soft(menu.queryByText('自由专注')).toBeInTheDocument();
  // 晚打开的窗口只能读到共享计时器快照，可能没有收到本轮的完成通知。
  act(() => store.setState({ focusFeedback: null }));
  expect.soft(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  await act(async () => fireEvent.click((entry === '主窗口' ? chamber : menu).getByRole('button', { name: '开始专注' })));
  expect.soft(store.getState().timer).toMatchObject({ taskId: null, running: true });
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await act(async () => { await s.finishFocusSession(); });
  await s.flushPersist(true);
  expect.soft((await sandglassRepository.load()).focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes]))
    .toEqual([[null, null, 2], [null, null, 25]]);
  await act(async () => fireEvent.click(menu.getByRole('button', { name: '写论文' })));
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  expect(menu.getByText('论文')).toBeInTheDocument();
  await act(async () => fireEvent.click(menu.getByRole('button', { name: '开始专注' })));
  expect(store.getState().timer).toMatchObject({ running: true, taskId: 'paper' });
});

it.each(['手动结束', '自然到点'])('移动任务后%s，本轮反馈、下一轮目标与重载后的项目记时一致', async ending => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const initialMinutes = s.tasks[0].actualMinutes;
  await s.startFocus('paper', ending === '手动结束' ? 'stopwatch' : 'pomodoro', 2);
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await s.updateTask('paper', { projectId: dev.id });
  const moved = store.getState();
  expect.soft(computeTodayStats(moved.tasks, moved.projects, [], 4, new Date(), moved.timer).strata)
    .toMatchObject([{ projectId: paper.id, minutes: 2 }]);
  store.setState({ hyperfocusOpen: true });
  render(<><TodayView /><HyperfocusOverlay /></>);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  if (ending === '自然到点') await act(() => vi.advanceTimersByTimeAsync(500));
  else await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  expect.soft(chamber.getByText(/^本轮专注/)).toHaveTextContent(paper.title);
  expect.soft(chamber.getByRole('heading')).toHaveTextContent(/下一轮\s*写论文/);
  expect(chamber.getByText(dev.title)).toBeInTheDocument();
  expect.soft(screen.queryByRole('button', { name: '下一轮 · 写论文' })).toBeInTheDocument();
  expect.soft(screen.queryByText('本轮 · ' + paper.title)).toBeInTheDocument();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始下一轮' })));
  expect(chamber.getByText(dev.title)).toBeInTheDocument();
  expect.soft(store.getState().resumePrompt).toMatchObject({ projectId: paper.id, reason: 'switch', resumeTaskId: null });
  vi.setSystemTime(Date.now() + 3 * 60_000);
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  expect(chamber.getByRole('heading')).toHaveTextContent(/^写论文$/);
  expect(chamber.getByText(/^本轮专注/)).toHaveTextContent(/^本轮专注已结束$/);
  expect(screen.queryByRole('button', { name: '下一轮 · 写论文' })).not.toBeInTheDocument();
  await s.flushPersist(true);
  const saved = await sandglassRepository.load();
  expect.soft(saved.focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes]))
    .toEqual([['paper', dev.id, 3], ['paper', paper.id, 2]]);
  expect(saved.tasks[0].actualMinutes).toBe(initialMinutes + 5);
  const report = computeWeeklyReport(saved, '2026-11-30', '2026-12-06');
  expect(report.focusMinutes).toBe(5);
  expect(report.projects.filter(p => p.minutes).map(p => [p.project.id, p.minutes])).toEqual([[dev.id, 3], [paper.id, 2]]);
});

it.each([
  ['收工', true], ['收工', false], ['切换专注', true], ['切换专注', false],
] as const)('计时中移动任务后%s，保存=%s 只处理原项目及其关联', async (entry, save) => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const lab = { ...dev, id: 'lab', title: '丙实验', resumeNote: '丙原文' };
  const [task] = s.tasks;
  const report = paper.deliverables[0];
  const note = { ...createSeedSnapshot().notes[0], id: 'paper-note', projectId: paper.id, refs: [{ kind: 'deliverable' as const, id: report.id }] };
  store.setState({
    projects: [{ ...paper, resumeNote: '甲原文' }, { ...dev, resumeNote: '乙原文' }, lab],
    tasks: [task, { ...task, id: 'lab-task', projectId: lab.id }],
    notes: [note, { ...note, id: 'dev-note', projectId: dev.id, updatedAt: note.updatedAt + 1 }],
  });
  await s.startFocus(task.id, 'stopwatch');
  vi.setSystemTime(Date.now() + 120_000);
  await s.updateTask(task.id, { projectId: dev.id });
  if (entry === '收工') s.beginEndDay();
  else await s.startFocus('lab-task', 'stopwatch');
  expect.soft(store.getState().resumePrompt).toMatchObject({
    projectId: paper.id, resumeTaskId: null, resumeNoteId: note.id, resumeDeliverableId: report.id,
  });
  s.editResumeDraft('甲的下一步');
  s.resolveResumePrompt(save);
  await s.flushPersist(true);
  const saved = await sandglassRepository.load();
  expect(saved.projects.map(p => p.resumeNote)).toEqual([save ? '甲的下一步' : '甲原文', '乙原文', '丙原文']);
  if (save) expect(saved.projects[0]).toMatchObject({ resumeTaskId: null, resumeNoteId: note.id, resumeDeliverableId: report.id });
});

it('明确传入已归档、已完成或已删除的任务，正在运行的另一轮完全保留', async () => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const task = s.tasks[0];
  const active = { ...task, id: 'dev', projectId: dev.id };
  const done = { ...active, id: 'done', done: true, boardStatus: 'done' as const };
  store.setState({ projects: [{ ...paper, status: 'done' }, dev], tasks: [task, active, done] });
  await s.startFocus(active.id, 'stopwatch');
  const running = await timerService().get();
  vi.setSystemTime(Date.now() + 2 * 60_000);
  for (const id of [task.id, done.id, 'removed']) {
    await s.startFocus(id, 'pomodoro');
    expect.soft(await timerService().get()).toEqual(running);
    expect.soft(store.getState().focusSessions).toHaveLength(0);
  }
  await s.finishFocusSession();
  expect(store.getState().focusSessions).toMatchObject([{ taskId: active.id, projectId: dev.id, durationMinutes: 2 }]);
});

it('归档前开始的轮次正常结算，另一窗口迟到的暂停不会重新启动归档任务', async () => {
  const s = store.getState();
  const svc = timerService();
  await s.startFocus('paper', 'stopwatch');
  const running = await svc.get();
  await s.updateProject(s.projects[0].id, { status: 'done' });
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  // 模拟读取共享状态与提交暂停之间，原来的一轮已被结束。
  const read = vi.spyOn(svc, 'get').mockResolvedValueOnce(running);
  try {
    await s.toggleFocusRunning();
  } finally {
    read.mockRestore();
  }
  expect((await svc.get()).running).toBe(false);
  expect(store.getState().focusSessions).toMatchObject([{ taskId: 'paper', projectId: s.projects[0].id, durationMinutes: 2 }]);
});

it.each(['全屏专注', '首页焦点带'])('2.9.1 在%s点「换任务」：已专注的时间记给原任务，新任务从头计时', async (where) => {
  const s = store.getState();
  const other = { ...s.tasks[0], id: 'slides', title: '做组会幻灯片', isFocus: false };
  const finished = { ...s.tasks[0], id: 'old', title: '已经做完的事', done: true, boardStatus: 'done' as const };
  store.setState({ tasks: [...s.tasks, other, finished], hyperfocusOpen: where === '全屏专注' });
  render(<>{where === '全屏专注' ? <HyperfocusOverlay /> : <TodayView />}<CommandPalette /></>);
  await act(() => s.startFocus('paper', 'pomodoro'));
  vi.setSystemTime(Date.now() + 10 * 60_000);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '换任务' })));

  const picker = within(screen.getByRole('dialog', { name: '换任务' }));
  expect(picker.getAllByRole('option').map(o => o.textContent)).toEqual([expect.stringContaining('做组会幻灯片')]);
  expect(picker.getByText('已专注的时间记给原任务，新任务从头计时')).toBeInTheDocument();
  await act(async () => fireEvent.click(picker.getByRole('option')));

  const after = store.getState();
  expect(after.focusSessions).toMatchObject([{ taskId: 'paper', durationMinutes: 10 }]);
  expect(after.timer).toMatchObject({ taskId: 'slides', mode: 'pomodoro', running: true, accumulatedMs: 0, resumedAt: Date.now() });
  expect(after.cmdkOpen).toBe(false);
});

it('自由专注结束后可以预选进行中项目的任务，计时保持空闲', async () => {
  const s = store.getState();
  const active = { ...s.projects[0], status: 'active' as const };
  const planned = { ...s.projects[1], status: 'planned' as const };
  store.setState({ projects: [active, planned], tasks: [s.tasks[0], { ...s.tasks[0], id: 'future', projectId: planned.id }] });
  await s.startFocus(null);
  vi.setSystemTime(Date.now() + 60_000);
  await s.finishFocusSession();
  render(<><TodayView /><CommandPalette /></>);
  fireEvent.click(screen.getByRole('button', { name: '换任务' }));
  const picker = within(screen.getByRole('dialog', { name: '换任务' }));
  expect(picker.getByRole('option')).toHaveTextContent('选择');
  await act(async () => fireEvent.click(picker.getByRole('option')));
  expect(store.getState().timer).toMatchObject({ taskId: 'paper', running: false, targetSelected: true });
});

it('短专注结束后菜单栏显示下一轮默认时长，暂停时仍保留本轮时长', async () => {
  const s = store.getState();
  render(<PopoverApp />);
  await act(async () => { await s.startFocus('paper', 'pomodoro', 5, s.timer.revision); });
  await act(async () => { await s.setFocusRunning(false); });
  expect(screen.getByText('05:00')).toBeInTheDocument();
  const readTimer = () => getToday(store.getState(), new Date(), { timer: store.getState().timer }).timer;
  expect(readTimer()).toMatchObject({ state: 'paused', targetMinutes: 5 });
  await act(async () => { await s.finishFocusSession(); });
  expect(screen.getByText('25:00')).toBeInTheDocument();
  expect(readTimer()).toMatchObject({ state: 'idle', targetMinutes: 25 });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '开始专注' })));
  expect(store.getState().timer.targetSeconds).toBe(1500);
});

it('菜单栏「接下来」只显示今日要做，不混入未来排期的待办', async () => {
  const s = store.getState();
  const base = s.tasks[0];
  const common = { isFocus: false, done: false, boardStatus: 'todo' as const, dueDate: null, scheduledDate: null, waitingFor: null, waitingOn: null, followUpDate: null, personalTodoLane: undefined };
  const today = ['一', '二', '三', '四', '五'].map((n, i) => ({
    ...base, ...common, id: `today-${i}`, title: `今日待办${n}`, scheduledDate: '2026-12-06',
  }));
  const detailed = {
    ...base, ...common, id: 'detail', title: '验收任务', scheduledDate: '2026-12-06', boardStatus: 'review' as const,
    subtasks: [{ id: 's1', title: '一', done: true }, { id: 's2', title: '二', done: false }],
  };
  store.setState({ tasks: [
    ...today, detailed,
    { ...base, ...common, id: 'future', title: '未来任务', scheduledDate: '2026-12-29', dueDate: '2026-12-30' },
  ] });
  render(<PopoverApp />);
  for (const t of today) expect(screen.getAllByText(t.title).length).toBeGreaterThan(0);
  expect(screen.getAllByText('待验收').length).toBeGreaterThan(0);
  expect(screen.getByText('· 子步骤 1/2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /子步骤 1\/2/ }));
  await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: '完成子步骤：二' })); });
  expect(store.getState().tasks.find((t) => t.id === 'detail')!.subtasks.find((s) => s.id === 's2')!.done).toBe(true);
  expect(screen.getByText('· 子步骤 2/2')).toBeInTheDocument();
  expect(screen.queryByText('未来任务')).toBeNull();
});
