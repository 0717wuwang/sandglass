import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OverdueTriageDialog } from '../components/OverdueTriageDialog';
import { PhaseSlipDialog } from '../components/PhaseSlipDialog';
import { TaskDialog } from '../components/TaskDialog';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { CalendarView } from '../views/CalendarView';

const now = new Date(2026, 10, 28, 10);
const initialStore = useSandglassStore.getState();
const snapshot = createSeedSnapshot(now);
const project = {
  ...snapshot.projects[0],
  milestones: [
    { id: 'first', title: '调研', startDate: '2026-11-18', date: '2026-11-25', done: false, goal: '', summary: '' },
    { id: 'next', title: '实验', startDate: '2026-11-27', date: '2026-12-07', done: false, goal: '', summary: '' },
  ],
};
const overdue = {
  ...snapshot.tasks[0],
  title: '复核草稿',
  projectId: project.id,
  milestoneId: 'first',
  dueDate: '2026-11-25',
  done: false,
  deferCount: 3,
};

beforeEach(() => {
  vi.setSystemTime(now);
  useSandglassStore.setState({
    ...snapshot,
    projects: [project],
    tasks: [overdue],
    persist: async () => {},
    showToast: () => {},
  });
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initialStore, true);
  vi.useRealTimers();
});

describe('逾期任务整理', () => {
  it.each(['复核草稿', /已经顺延 3 次/])('从 %s 打开任务编辑，退出后回到整理', (name) => {
    useSandglassStore.getState().setTriageOpen(true);
    render(<><TaskDialog /><OverdueTriageDialog /></>);

    fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: '编辑任务' })]);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '整理逾期任务' })).toBeInTheDocument();
    expect(useSandglassStore.getState().taskDialog.open).toBe(false);
  });

  it('长列表按需显示，全部改期仍包含未显示的任务', { timeout: 15_000 }, () => {
    const tasks = Array.from({ length: 120 }, (_, i) => ({ ...overdue, id: `overdue-${i}`, title: `逾期任务 ${i}` }));
    useSandglassStore.setState({ tasks, triageOpen: true });
    render(<OverdueTriageDialog />);

    expect(screen.queryByRole('button', { name: '逾期任务 119' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /显示更多/ }));
    expect(screen.getByRole('button', { name: '逾期任务 50' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '今天' })[0]);

    expect(useSandglassStore.getState().tasks.every((t) => t.dueDate === '2026-11-28')).toBe(true);
  });
});

describe('超期阶段', () => {
  it('拒绝提前、原截止日、以及仍然超期的延期，允许改到今天', () => {
    useSandglassStore.getState().openPhaseSlip(project.id, 'first');
    render(<PhaseSlipDialog />);
    const date = screen.getByLabelText('新的截止日');
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: '延期' });

    for (const value of ['2026-11-23', '2026-11-25', '2026-11-27']) {
      fireEvent.change(date, { target: { value } });
      fireEvent.blur(date);
      fireEvent.submit(submit.form!);
      expect(useSandglassStore.getState().projects[0].milestones).toEqual(project.milestones);
      expect(submit).toBeDisabled();
    }

    fireEvent.change(date, { target: { value: '2026-11-28' } });
    fireEvent.blur(date);
    fireEvent.click(submit);
    expect(useSandglassStore.getState().projects[0].milestones).toMatchObject([
      { startDate: '2026-11-18', date: '2026-11-28' },
      { startDate: '2026-11-30', date: '2026-12-10' },
    ]);
  });
});

function pointer(target: HTMLElement, type: string, clientX: number) {
  fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX }), { pointerId: 1 }));
}

function startBarDrag(edge = false) {
  render(<CalendarView />);
  const bar = screen.getByTitle(/^2026-11-18 ~ 2026-11-25/);
  const track = bar.parentElement!;
  let captureTarget: HTMLElement | undefined;
  Object.defineProperty(track, 'clientWidth', { value: 280 });
  for (const target of [bar, track]) {
    target.setPointerCapture = () => { captureTarget = target; };
    target.releasePointerCapture = () => {};
  }
  pointer(edge ? bar.querySelector<HTMLElement>('[data-edge="end"]')! : bar, 'pointerdown', 10);
  expect(captureTarget).toBeDefined();
  return captureTarget!;
}

describe('甘特图阶段条', () => {
  it('拖出时间窗口仍能预览并按松开位置保存', () => {
    const target = startBarDrag();
    pointer(target, 'pointermove', 410);
    expect(target).toBeInTheDocument();
    expect(screen.getByText('12-28–01-04')).toBeInTheDocument();

    pointer(target, 'pointerup', 440);
    expect(useSandglassStore.getState().projects[0].milestones).toContainEqual(expect.objectContaining({
      id: 'first',
      startDate: '2026-12-31',
      date: '2027-01-07',
    }));

    const label = screen.getByText('调研');
    pointer(label, 'pointerdown', 0);
    fireEvent.click(label, { detail: 1 });
    expect(screen.getByRole('complementary', { name: '阶段检查' })).toBeInTheDocument();
  });

  it.each(['pointercancel', 'lostpointercapture'])('%s 后恢复原始阶段条', (type) => {
    const target = startBarDrag(true);
    pointer(target, 'pointermove', 40);
    expect(screen.getByText('11-18–11-28')).toBeInTheDocument();

    pointer(target, type, 40);
    pointer(target, 'pointerup', 40);
    expect(screen.queryByText('11-18–11-28')).not.toBeInTheDocument();
    expect(useSandglassStore.getState().projects[0].milestones).toEqual(project.milestones);
  });
});
