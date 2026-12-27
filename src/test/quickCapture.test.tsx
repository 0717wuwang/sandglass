import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PopoverApp } from '../components/PopoverApp';
import { CaptureShortcutRow } from '../components/CaptureShortcutRow';
import { TodayView } from '../views/TodayView';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { parseQuickCapture } from '../domain/quickCapture';
import { replayWindowOps } from '../domain/windowOps';
import { restoreCaptureShortcut, useCaptureShortcut } from '../platform/captureShortcut';
import { desktopBridge } from '../platform/desktop';
import { useSandglassStore } from '../store/useSandglassStore';

const rpc = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn<(event: string, fn: () => void) => Promise<() => void>>());
vi.mock('@tauri-apps/api/core', async importOriginal => ({ ...await importOriginal<object>(), invoke: rpc }));
vi.mock('@tauri-apps/api/event', async importOriginal => ({ ...await importOriginal<object>(), listen }));
vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));

const now = new Date(2026, 11, 31, 10);
const seed = createSeedSnapshot(now);
const project = { ...seed.projects.find(p => p.status !== 'done')!, title: '论文' };
const original = '跑实验 @论文 明天 45m !高';
const initial = useSandglassStore.getState();
const tasks = () => useSandglassStore.getState().tasks;
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

beforeEach(() => {
  listen.mockResolvedValue(() => {});
  vi.setSystemTime(now);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  useSandglassStore.setState({
    ...seed, tasks: [], projects: [project], focusSessions: [], phase: 'ready', persist: async () => {},
    settings: { ...seed.settings, homeMode: 'detail' },
  });
});

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useSandglassStore.setState(initial, true);
  useCaptureShortcut.setState(useCaptureShortcut.getInitialState());
  rpc.mockReset();
});

it('快捷面板可改原输入，跨年排期按提交时的预览入队，重放不重复建任务', async () => {
  history.replaceState({}, '', '/?window=popover');
  const append = vi.spyOn(sandglassRepository, 'appendOp').mockResolvedValue();
  render(<PopoverApp />);
  const input = screen.getByRole('textbox');
  change(input, original);
  await waitFor(() => expect(screen.getByText(/排期 2027-01-01 · 45 分钟 · 高优先级/)).toBeVisible());
  expect(screen.getByText('@论文')).toBeVisible();
  change(input, original.replace('45m', '1h'));
  expect(screen.getByText(/60 分钟/)).toBeVisible();
  await act(async () => fireEvent.submit(input));
  expect(append).toHaveBeenCalledTimes(1);
  const op = append.mock.calls[0][0];
  const base = { ...seed, tasks: [], projects: [project] };
  const replay = replayWindowOps(base, [op, op]);
  expect(replay.tasks).toEqual(tasks());
  expect(tasks()).toHaveLength(1);
  expect(tasks()[0]).toMatchObject({ title: '跑实验', projectId: project.id, scheduledDate: '2027-01-01',
    dueDate: null, estimatedMinutes: 60, estimateSource: 'manual', priority: 'high' });
  const fallback = replayWindowOps({ ...base, projects: [] }, [op]);
  expect(fallback.tasks[0]).toMatchObject({ title: original.replace('45m', '1h'), personalTodoLane: 'today', projectId: null });
});

it('首页输入法选词期间不提交，保留原文只对当前这一条生效', async () => {
  render(<TodayView />);
  const input = screen.getByLabelText('记一条临时待办');
  fireEvent.compositionStart(input);
  change(input, original);
  fireEvent.submit(input);
  expect(tasks()).toHaveLength(0);
  expect(screen.queryByText('保留原文')).toBeNull();
  fireEvent.compositionEnd(input);
  expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(false);
  fireEvent.click(screen.getByText('保留原文'));
  expect(input).toHaveValue(original);
  await act(async () => fireEvent.submit(input));
  expect(tasks()[0]).toMatchObject({ title: original, personalTodoLane: 'today' });
  change(input, '校对 2028-02-29 ３０分钟 ！低');
  await act(async () => fireEvent.submit(input));
  expect(tasks()[0]).toMatchObject({ title: '校对', scheduledDate: '2028-02-29', priority: 'low', estimatedMinutes: 30 });
});

it('普通句子、日期数字、空标题、冲突、重名或归档项目不吞字', () => {
  const parse = (value: string, projects = [project]) => parseQuickCapture(value, projects, '2026-12-31');
  for (const value of ['计划明天跑45m', '关于 明天 的讨论', '回复 a@论文', '校对 1212', '明天 45m', '论文 2027-02-29',
    '散步 0m', '研究 9h', '实验 今天 明天', '测试 45m 30m', '回复 @未知 !高', '任务 !高 !低', '任务 @论文 @论文']) {
    expect(parse(value), value).toBeNull();
  }
  expect(parse(original, [project, { ...project, id: 'other' }])).toBeNull();
  expect(parse(original, [project, { ...project, id: 'past', status: 'done' }])).toBeNull();
  expect(parse(original, [{ ...project, status: 'done' }])).toBeNull();
  expect(parse('复查  两份 ＠论文 后天')?.title).toBe('复查  两份');
});

it('面板写入失败保留输入，仍可按原文重试', async () => {
  history.replaceState({}, '', '/?window=popover');
  vi.spyOn(sandglassRepository, 'appendOp').mockRejectedValueOnce(new Error('failed')).mockResolvedValue();
  render(<PopoverApp />);
  const input = screen.getByRole('textbox');
  change(input, original);
  await act(async () => fireEvent.submit(input));
  expect(input).toHaveValue(original);
  expect(tasks()).toHaveLength(0);
  fireEvent.click(screen.getByText('保留原文'));
  await act(async () => fireEvent.submit(input));
  expect(tasks()[0].title).toBe(original);
});

it('收到托盘或快捷键的唤起事件，原草稿仍在同一个输入框里并自动聚焦', async () => {
  vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
  render(<PopoverApp />);
  const input = screen.getByRole('textbox');
  change(input, original);
  const open = listen.mock.calls.find(([event]) => event === 'sandglass:popover-capture')![1];
  act(() => open());
  await waitFor(() => expect(input).toHaveFocus());
  expect(input).toHaveValue(original);
  expect(tasks()).toHaveLength(0);
});

it('再次唤起快捷面板时，不把正在补记的成果变成待办', async () => {
  vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
  render(<PopoverApp />);
  fireEvent.click(screen.getByText('补记已完成'));
  const input = screen.getByPlaceholderText('记录刚完成的计划外事项…');
  change(input, '校对第一稿');
  change(screen.getByLabelText('补记时长（分钟）'), '30');
  const open = listen.mock.calls.find(([event]) => event === 'sandglass:popover-capture')![1];
  act(() => open());
  await waitFor(() => expect(input).toHaveFocus());
  expect(screen.getByLabelText('补记时长（分钟）')).toHaveValue('30');
  expect(input).toHaveValue('校对第一稿');
});

it('全局快捷键默认不注册，冲突不记作开启，重启恢复，关闭失败可重试', async () => {
  vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
  restoreCaptureShortcut();
  expect(rpc).not.toHaveBeenCalled();
  render(<CaptureShortcutRow />);
  const toggle = screen.getByRole('switch');
  rpc.mockRejectedValueOnce('conflict');
  await act(async () => fireEvent.click(toggle));
  expect(toggle).not.toBeChecked();
  expect(screen.getByRole('status')).toHaveTextContent('占用');
  await act(async () => fireEvent.click(toggle));
  expect(toggle).toBeChecked();
  act(() => { useCaptureShortcut.setState({ enabled: false }); restoreCaptureShortcut(); });
  await waitFor(() => expect(toggle).toBeChecked());
  rpc.mockRejectedValueOnce('busy');
  await act(async () => fireEvent.click(toggle));
  expect(toggle).toBeChecked();
  await act(async () => fireEvent.click(toggle));
  expect(toggle).not.toBeChecked();
  restoreCaptureShortcut();
  expect(rpc.mock.calls).toEqual([true, true, true, false, false].map(enabled => ['set_capture_shortcut', { enabled }]));
});
