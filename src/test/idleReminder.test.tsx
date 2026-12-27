import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FocusIdlePrompt, IdleReminderRow } from '../components/FocusIdlePrompt';
import { createSeedSnapshot } from '../data/seed';
import type { CompletedFocus } from '../domain/types';
import { restoreIdleReminder, useIdleReminder } from '../platform/idleReminder';
import { useSandglassStore as store } from '../store/useSandglassStore';

const start = store.getState();
const invoke = vi.fn();
const persist = vi.fn(async () => {});
const startedAt = 1000;
const round: CompletedFocus = {
  id: 'fs-1000', taskId: 'paper', mode: 'pomodoro', auto: true,
  startedAt, endedAt: startedAt + 1500000, elapsedSeconds: 1500,
  distractions: 0, distractionReasons: [], idleSeconds: 310,
};

function setup() {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  const task = { ...createSeedSnapshot().tasks[0], id: 'paper', actualMinutes: 31 };
  store.setState({
    phase: 'ready', tasks: [task], persist, flushPersist: vi.fn(async () => {}),
    showToast: vi.fn(), focusFeedback: round, focusSessions: [{
      id: round.id, taskId: task.id, projectId: null, taskTitle: task.title, mode: round.mode,
      startedAt, endedAt: round.endedAt, distractions: 0, distractionReasons: [], durationMinutes: 25,
    }],
  });
}

afterEach(() => {
  cleanup();
  store.setState(start, true);
  useIdleReminder.setState({ enabled: false, busy: false, error: '' });
  localStorage.removeItem('sg.focusIdleReminder');
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  invoke.mockReset();
  persist.mockClear();
});

it('默认不启用，只有主动开启后才向桌面端订阅，关闭后隐藏', async () => {
  setup();
  restoreIdleReminder();
  render(<><IdleReminderRow /><FocusIdlePrompt /></>);
  expect(invoke).not.toHaveBeenCalled();
  expect(screen.queryByText('保留时间')).toBeNull();
  const toggle = screen.getByRole('switch');
  fireEvent.click(toggle);
  await screen.findByText('保留时间');
  expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['timer_watch_idle', { enabled: true }]);
  expect(localStorage.getItem('sg.focusIdleReminder')).toBe('1');
  fireEvent.click(toggle);
  await waitFor(() => expect(screen.queryByText('保留时间')).toBeNull());
  expect(localStorage.getItem('sg.focusIdleReminder')).toBeNull();
});

it('进行中的扣除交给桌面计时器处理，不改已保存的记录', async () => {
  setup();
  useIdleReminder.setState({ enabled: true });
  const timer = { ...start.timer, startedAt: 9999, running: true, idleSeconds: 312 };
  store.setState({ timer, focusFeedback: null });
  invoke.mockResolvedValue({ ...timer, revision: 1, idleSeconds: 0 });
  render(<FocusIdlePrompt />);
  fireEvent.click(screen.getByText('扣除空闲'));
  await waitFor(() => expect(screen.queryByText('扣除空闲')).toBeNull());
  expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['timer_review_idle', { startedAt: 9999, seconds: 312, choice: 'deduct' }]);
  expect(persist).not.toHaveBeenCalled();
});

it('到点后扣除按整轮重新取整，任务和记录同步且不可扣两次', async () => {
  setup();
  useIdleReminder.setState({ enabled: true });
  render(<FocusIdlePrompt />);
  fireEvent.click(screen.getByText('扣除空闲'));
  await waitFor(() => expect(store.getState().tasks[0].actualMinutes).toBe(26));
  await store.getState().reviewIdle(startedAt, 310, true, 'deduct');
  expect(store.getState().focusSessions[0].durationMinutes).toBe(20);
  expect(store.getState().focusFeedback?.elapsedSeconds).toBe(1190);
  expect(persist).toHaveBeenCalledTimes(1);
});

it('扣除后不足一分钟会明确说明不计本轮，保留任务原有时长', async () => {
  setup();
  useIdleReminder.setState({ enabled: true });
  store.setState({ focusFeedback: { ...round, idleSeconds: 1470 } });
  render(<FocusIdlePrompt />);
  fireEvent.click(screen.getByText('不计本轮'));
  await waitFor(() => expect(store.getState().focusSessions).toHaveLength(0));
  expect(store.getState().tasks[0].actualMinutes).toBe(6);
});

it('保留和记分心都不扣时间，下一轮开始后过期的选择丢弃', async () => {
  setup();
  useIdleReminder.setState({ enabled: true });
  await store.getState().reviewIdle(startedAt, 310, true, 'keep');
  expect(persist).not.toHaveBeenCalled();
  store.setState({ focusFeedback: round });
  await store.getState().reviewIdle(startedAt, 310, true, 'distract');
  expect(store.getState().focusSessions[0]).toMatchObject({ durationMinutes: 25, distractions: 1, distractionReasons: ['暂时离开'] });
  store.setState({ focusFeedback: round, flushPersist: async () => { store.setState({ timer: { ...start.timer, startedAt: 9999, running: true } }); } });
  await store.getState().reviewIdle(startedAt, 310, true, 'deduct');
  expect(store.getState().tasks[0].actualMinutes).toBe(31);
  expect(persist).toHaveBeenCalledTimes(1);
});
