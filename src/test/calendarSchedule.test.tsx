import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { createSeedSnapshot } from '../data/seed';
import type { Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { CalendarView } from '../views/CalendarView';
import { ReviewDay } from '../views/review/ReviewDay';

const st = useSandglassStore.getState;
const seed = createSeedSnapshot(new Date(2026, 11, 8, 10));
const project = { ...seed.projects[0], id: 'p', title: '论文', status: 'active' as const };
const task = (id: string, o: Partial<Task>): Task => ({
  ...seed.tasks[0], id, title: id, projectId: 'p', personalTodoLane: undefined, done: false, completedAt: null,
  dueDate: null, scheduledDate: null, scheduledStart: null, scheduledEnd: null, estimatedMinutes: 45, ...o,
});
const status = document.createElement('div');
const renderCalendar = () =>
  render(<PageHeaderSlotsContext.Provider value={{ title: null, status, action: null }}><CalendarView /></PageHeaderSlotsContext.Provider>);
const block = (title: string) => screen.getByRole('button', { name: new RegExp(`^${title}，`) });
const press = (key: string) => fireEvent.keyDown(window, { key });

const pointer = (target: EventTarget, type: string, x: number, id = 1, y = 50) => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(e, { isPrimary: { value: id === 1 }, pointerId: { value: id } });
  fireEvent(target as Element, e);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  document.body.append(status);
  useSandglassStore.setState({
    ...seed,
    phase: 'ready',
    persist: async () => {},
    projects: [project],
    tasks: [
      task('补跑消融', { scheduledDate: '2026-12-09', scheduledStart: '09:30', scheduledEnd: '11:00', dueDate: '2026-12-10' }),
      task('回导师邮件', { scheduledDate: '2026-12-08' }),
      task('组会周报', { dueDate: '2026-12-11' }),
      task('整理对照组', { scheduledDate: '2026-12-07', scheduledStart: '09:00', scheduledEnd: '10:00', done: true, completedAt: +new Date(2026, 11, 7, 10) }),
      task('月底写总结', { scheduledDate: '2026-12-29', scheduledStart: '14:00', scheduledEnd: '15:00' }),
    ],
  });
});
afterEach(() => {
  cleanup();
  status.remove();
  vi.useRealTimers();
});
const get = (id: string) => st().tasks.find((t) => t.id === id)!;

it.each(['周', '月'])('%s历已完成任务只在原安排日留痕，满格时未完成任务优先', view => {
  const date = '2026-12-08';
  const done = { done: true, scheduledDate: date, completedAt: +new Date(2026, 11, 8, 9) };
  useSandglassStore.setState({
    projects: [{ ...project, deadline: null, deliverables: [] }],
    tasks: [
      task('已完成周五交', { ...done, dueDate: '2026-12-11' }),
      task('已完成当天交', { ...done, dueDate: date }),
      task('已完成跨日', { ...done, scheduledEndDate: '2026-12-09', dueDate: date }),
      ...['整理', '校对', '归档'].map(title => task(title, { scheduledDate: date })),
    ],
  });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: view }));
  const cell = document.querySelector<HTMLElement>(`[data-date="${date}"]`)!;
  expect([...cell.querySelectorAll('[data-plan-id]')].map(el => el.getAttribute('data-plan-id'))).toEqual(['整理', '校对', '归档']);
  expect(cell.querySelector('.sg-day-more')).toHaveAttribute('title', '另 3 项，含 0 个期限');
  expect(screen.queryByRole('button', { name: /^截止：已完成周五交/ })).toBeNull();
  expect(status).toHaveTextContent('期限 0 个');
  fireEvent.click(cell.querySelector('.sg-day-more')!);
  const panel = within(screen.getByRole('complementary'));
  expect(panel.getByText('已完成当天交')).toHaveClass('line-through');
  expect(panel.queryByText('当天截止')).toBeNull();
});

it('已完成跨日安排可以在期限和未完成单日安排之后留痕', () => {
  const date = '2026-12-08';
  useSandglassStore.setState({
    projects: [{ ...project, deadline: date, deliverables: [] }],
    tasks: [
      task('校对', { scheduledDate: date }),
      task('已归档样稿', { scheduledDate: date, scheduledEndDate: '2026-12-09', dueDate: date, done: true }),
    ],
  });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  const cell = document.querySelector<HTMLElement>(`[data-date="${date}"]`)!;
  expect([...cell.querySelectorAll('[data-plan-id]')].map(el => el.getAttribute('data-plan-id'))).toEqual(['校对', '已归档样稿']);
  expect(cell.querySelector('.sg-day-more')).toBeNull();
  expect(cell.querySelector('.sg-plan-flag')).toBeNull();
});

describe('日历 · 周', () => {
  it('单日从右端拉长，跨周分段，整条移动后截止不动，支持撤销', () => {
    const t = task('排版', { scheduledDate: '2026-12-08', dueDate: '2026-12-11', recurrence: 'none' });
    useSandglassStore.setState({ tasks: [t] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '月' }));
    const handle = block('排版').querySelector('[data-end-grip]')!;
    const cell = document.querySelector<HTMLElement>('[data-drop="day"][data-date="2026-12-14"]')!;
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [cell] });
    try {
      pointer(handle,'pointerdown',100);
      pointer(document,'pointermove',180);
      pointer(document,'pointerup',180);
    } finally {
      act(() => vi.runOnlyPendingTimers());
      Reflect.deleteProperty(document, 'elementsFromPoint');
    }
    expect(get('排版')).toMatchObject({ scheduledDate: '2026-12-08', scheduledEndDate: '2026-12-14', dueDate: '2026-12-11' });
    expect(screen.getAllByRole('button', { name: /^排版，/ })).toHaveLength(2);
    expect(status).toHaveTextContent('排了 1 项');
    fireEvent.keyDown(screen.getAllByRole('button', { name: /^排版，/ })[1], { key:' ' });
    press('ArrowRight');
    press('Enter');
    expect(get('排版')).toMatchObject({ scheduledDate: '2026-12-09', scheduledEndDate: '2026-12-15', dueDate: '2026-12-11' });
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    expect(block('排版')).toHaveAccessibleName(/晚于截止/);
    act(() => st().toastAction?.run());
    expect(get('排版').scheduledEndDate).toBe('2026-12-14');
  });
  it('时间块、未定时、只有截止日的任务各在各的位置；页头写本周排了几项', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    expect(status).toHaveTextContent('12-07 → 12-13 · 本周排了 3 项');
    expect(block('补跑消融')).toHaveAccessibleName('补跑消融，12-09 周三 09:30–11:00');
    expect(block('回导师邮件')).toHaveAccessibleName('回导师邮件，12-08 周二 未定时');
    expect(block('组会周报')).toHaveAccessibleName('组会周报，12-11 周五，仅截止');
  });

  it('键盘：空格拿起，→ 一天、↓ 15 分钟，空格放下；时长不变，截止日不动，晚于截止要标出来', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    block('补跑消融').focus();
    fireEvent.keyDown(block('补跑消融'), { key: ' ' });
    press('ArrowRight');
    press('ArrowDown');
    expect(screen.getByText('周四 09:45–11:15')).toBeInTheDocument();
    expect(screen.queryByText('晚于截止 12-10')).toBeNull(); // 截止那天还不算晚
    press('ArrowRight');
    expect(screen.getByText('晚于截止 12-10')).toBeInTheDocument();
    press(' ');
    expect(get('补跑消融')).toMatchObject({ scheduledDate: '2026-12-11', scheduledStart: '09:45', scheduledEnd: '11:15', dueDate: '2026-12-10' });
    expect(block('补跑消融')).toHaveFocus();
    expect(st().toast).toBe('「补跑消融」改到 12-11 周五 09:45–11:15');
  });

  it('拖到日末时，预览和放下后的区块显示同一个结束时间', () => {
    useSandglassStore.setState({ tasks: [task('晚上写作', { scheduledDate: '2026-12-08', scheduledStart: '22:15', scheduledEnd: '23:45' })] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    fireEvent.keyDown(block('晚上写作'), { key: ' ' });
    press('ArrowDown');
    expect(screen.getByText('周二 22:29–23:59')).toBeInTheDocument();
    press('Enter');
    expect(block('晚上写作')).toHaveAccessibleName(/22:29–23:59/);
  });

  it('23:59 开始且没有结束时间的任务，向下已经无处可移', () => {
    useSandglassStore.setState({ tasks: [task('日末', { scheduledDate: '2026-12-08', scheduledStart: '23:59' })] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    fireEvent.keyDown(block('日末'), { key: ' ' });
    press('ArrowDown');
    press('Enter');
    expect(get('日末')).toMatchObject({ scheduledStart: '23:59', scheduledEnd: null });
  });

  it.each([0, 4, -4])('横移到隔天并纵向偏移 %i 像素，保留非整刻开始时间和空结束时间', (dy) => {
    useSandglassStore.setState({ tasks: [task('短会', { scheduledDate: '2026-12-08', scheduledStart: '09:35' })] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    const chip = block('短会');
    const grid = chip.parentElement!.parentElement!;
    const top = parseFloat(chip.style.top);
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 700, 960));
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, top, 100, 27));
    const prev = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [grid] });
    try {
      pointer(chip, 'pointerdown', 150, 1, top + 5);
      pointer(document, 'pointermove', 250, 1, top + 5 + dy);
      pointer(document, 'pointerup', 250, 1, top + 5 + dy);
      expect(get('短会')).toMatchObject({ scheduledDate: '2026-12-09', scheduledStart: '09:35', scheduledEnd: null });
    } finally {
      act(() => vi.runOnlyPendingTimers());
      if (prev) Object.defineProperty(document, 'elementsFromPoint', prev);
      else Reflect.deleteProperty(document, 'elementsFromPoint');
    }
  });

  it('Esc 放回原处；已完成的拿不起来', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    fireEvent.keyDown(block('补跑消融'), { key: ' ' });
    press('ArrowLeft');
    press('Escape');
    expect(get('补跑消融').scheduledDate).toBe('2026-12-09');
    fireEvent.keyDown(block('整理对照组'), { key: ' ' });
    press('ArrowRight');
    press(' ');
    expect(get('整理对照组').scheduledDate).toBe('2026-12-07');
  });

  it('只有截止日的任务换一天：设上排期日，截止日不变，仍然未定时', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    fireEvent.keyDown(block('组会周报'), { key: ' ' });
    press('ArrowLeft');
    press('Enter');
    expect(get('组会周报')).toMatchObject({ scheduledDate: '2026-12-10', dueDate: '2026-12-11', scheduledStart: null });
  });

  it('挪过周日自动翻到下一周', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    fireEvent.keyDown(block('补跑消融'), { key: ' ' });
    for (let i = 0; i < 5; i++) press('ArrowRight');
    expect(screen.getByText(/12 月 14 日 – 20 日/)).toBeInTheDocument();
    press(' ');
    expect(get('补跑消融').scheduledDate).toBe('2026-12-14');
  });
});

describe('日历 · 连续改期', () => {
  it.each(['周', '月'])('%s视图键盘移到排满的日期，仍能连续改期同一任务', view => {
    useSandglassStore.setState({ tasks: [
      ...['08:00', '09:00', '10:00', '11:00'].map(time => task(time, { scheduledDate: '2026-12-09', scheduledStart: view === '周' ? null : time })),
      task('整理资料', { scheduledDate: '2026-12-08' })] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: view }));
    block('整理资料').focus();
    for (const date of ['2026-12-09', '2026-12-10']) {
      fireEvent.keyDown(document.activeElement!, { key: ' ' });
      press('ArrowRight');
      press('Enter');
      expect(get('整理资料').scheduledDate).toBe(date);
      expect(block('整理资料')).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: ' ' });
      press('ArrowLeft');
      press('Escape');
      expect(block('整理资料')).toHaveFocus();
      expect(get('整理资料').scheduledDate).toBe(date);
    }
  });

});

describe('日历 · 月', () => {
  it('月分布计入截止日，不重复统计另有排期的任务，方向键逐日查看并打开面板', () => {
    useSandglassStore.setState({ projects: [{ ...project, deadline: '2026-12-10', milestones: [], deliverables: [] }] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '月' }));
    const chart = within(screen.getByRole('group', { name: '本月日程分布' }));
    const bars = chart.getAllByRole('button');
    expect(bars).toHaveLength(31);
    expect(bars.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    expect(bars[8]).toHaveAccessibleName('12-09 周三，1 项安排，0 个期限');
    expect(bars[9]).toHaveAccessibleName('12-10 周四，0 项安排，2 个期限');
    expect(bars[10]).toHaveAccessibleName('12-11 周五，0 项安排，1 个期限');
    fireEvent.pointerEnter(bars[8]);
    expect(chart.getByText('9 日 · 1 项')).toBeVisible();
    fireEvent.keyDown(bars[8], { key: 'ArrowRight' });
    expect(bars[9]).toHaveFocus();
    expect(chart.getByText('10 日 · 2 项')).toBeVisible();
    fireEvent.click(bars[9]);
    expect(screen.getByRole('complementary', { name: '12 月 10 日 周四的安排' })).toBeVisible();
    expect(bars[9]).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByLabelText('关闭这天的安排'));
    fireEvent.click(screen.getByLabelText('下个月'));
    expect(screen.queryByText('10 日 · 2 项')).toBeNull();
    expect(screen.getByText('本月暂无安排')).toBeVisible();
  });


  it.each([
    { immediate: false, id: 1, cancel: '' },
    { immediate: true, id: 1, cancel: '' },
    { immediate: false, id: 2, cancel: '' },
    { immediate: true, id: 1, cancel: 'Escape' },
    { immediate: false, id: 1, cancel: 'unmount' },
    { immediate: false, id: 1, cancel: '', spaceWhileDragging: true },
  ])('按松手位置改期 %j', ({ immediate, id, cancel, spaceWhileDragging }) => {
    const page = renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '月' }));
    const chip = block('月底写总结');
    const source = chip.closest('[data-drop="day"]')!;
    const dest = screen.getByRole('button', { name: '12-30 周三，查看这天的安排' }).closest('[data-drop="day"]')!;
    const previous = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: (x: number) => [x < 100 ? source : dest] });
    try {
      pointer(chip, 'pointerdown', 50);
      const drop = () => {
        pointer(document, 'pointermove', 150);
        if (spaceWhileDragging) fireEvent.keyDown(chip, { key: ' ' });
        if (cancel === 'unmount') {
          pointer(document, 'pointermove', 152);
          page.unmount();
        }
        if (cancel === 'Escape') fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
        pointer(document, 'pointerup', 150, id);
      };
      if (immediate) act(drop);
      else drop();
      expect(document.body.style.cursor).not.toBe('grabbing');
      if (id !== 1 || cancel) {
        expect(get('月底写总结').scheduledDate).toBe('2026-12-29');
        return;
      }
      expect(get('月底写总结')).toMatchObject({ scheduledDate: '2026-12-30', scheduledStart: '14:00', scheduledEnd: '15:00' });
      expect(block('月底写总结')).toHaveAccessibleName(/12-30/);
    } finally {
      act(() => vi.runOnlyPendingTimers());
      if (previous) Object.defineProperty(document, 'elementsFromPoint', previous);
      else Reflect.deleteProperty(document, 'elementsFromPoint');
    }
  });

  it('↓ 一周、保留时段；格子里带着的下月初直接放，再往后翻到下个月', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '月' }));
    expect(status).toHaveTextContent('2026 年 12 月 · 排了 4 项');
    fireEvent.keyDown(block('月底写总结'), { key: ' ' });
    press('ArrowDown');
    expect(screen.getByText('2026 年 12 月')).toBeInTheDocument();
    press('ArrowDown');
    expect(screen.getByText('2027 年 1 月')).toBeInTheDocument();
    press(' ');
    expect(get('月底写总结')).toMatchObject({ scheduledDate: '2027-01-12', scheduledStart: '14:00', scheduledEnd: '15:00' });
  });
});

describe('当天的安排和复盘互相跳', () => {
  it('点日期在右边打开那天，「看这天的复盘」打开那天的复盘页，能回来', () => {
    useSandglassStore.setState({ view: 'calendar', backStack: [] });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    fireEvent.click(screen.getByRole('button', { name: '12-09 周三，查看这天的安排' }));
    const panel = screen.getByRole('complementary', { name: '12 月 9 日 周三的安排' });
    expect(within(panel).getByText('排了 1 项 · 完成 0')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '补跑消融' })).toBeInTheDocument();
    const day = screen.getByRole('button', { name: '12-09 周三，查看这天的安排' });
    fireEvent.click(day);
    expect(day).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(day);
    fireEvent.click(screen.getByRole('button', { name: /看这天的复盘/ }));
    expect(st()).toMatchObject({ view: 'telemetry', reviewTab: 'day', reviewScope: 'day', reviewDate: '2026-12-09' });
    expect(st().backStack.at(-1)?.view).toBe('calendar');
  });

  it('复盘「看这天的安排」打开日历那一周，右边是那天', () => {
    render(<ReviewDay date="2026-12-09" isToday={false} />);
    fireEvent.click(screen.getByRole('button', { name: /看这天的安排/ }));
    expect(st().view).toBe('calendar');
    cleanup();
    renderCalendar();
    expect(screen.getByRole('button', { name: '周' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('complementary', { name: '12 月 9 日 周三的安排' })).toBeInTheDocument();
  });
});

it.each([['周', '下一周'], ['月', '下个月']])('%s翻页不保留屏外旧日期的新建入口', (tab, next) => {
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: tab }));
  fireEvent.click(screen.getByLabelText('12-08 周二，查看这天的安排'));
  expect(screen.getByText('在这天新建任务')).toBeVisible();
  fireEvent.click(screen.getByLabelText(next));
  expect(screen.queryByText('在这天新建任务')).toBeNull();
});

it('从阶段页回到日历后保持展开', () => {
  const phase = { ...project.milestones[0], title: '测试阶段', date: '2026-12-08', done: false, goal: '检查验收' };
  useSandglassStore.setState({ projects: [{ ...project, milestones: [phase] }],
    tasks: [task('校稿', { scheduledDate: phase.date, milestoneId: phase.id })] });
  const view = renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  fireEvent.click(screen.getByLabelText('12-08 周二，查看这天的安排'));
  fireEvent.click(screen.getByRole('button', { name: /^测试阶段/ }));
  fireEvent.click(screen.getByText('去阶段页 →'));
  view.unmount();
  act(() => st().goBack());
  renderCalendar();
  expect(screen.getByText(/目标 · 检查验收/)).toBeVisible();
});

it('关闭日详情时焦点回到原日期，切换周月以选中日为中心', () => {
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '月' }));
  const label = '12-29 周二，查看这天的安排';
  fireEvent.click(screen.getByLabelText(label));
  expect(screen.getByLabelText('关闭这天的安排')).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  expect(screen.getByLabelText(label)).toHaveAttribute('aria-pressed', 'true');
  press('Escape');
  expect(screen.queryByText('在这天新建任务')).toBeNull();
  expect(screen.getByLabelText(label)).toHaveFocus();
});

it('周历选定日期后共用新建入口，关掉当天面板后不再带入该日期', () => {
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  const day = document.getElementById('calendar-date-2026-12-09')!;
  fireEvent.click(day);
  act(() => st().openTaskDialog());
  expect(st().taskDialog.defaultScheduledDate).toBe('2026-12-09');
  act(() => st().closeTaskDialog());
  fireEvent.click(day);
  act(() => st().openTaskDialog());
  expect(st().taskDialog.defaultScheduledDate).toBeNull();
  act(() => st().closeTaskDialog());
});

it('周历短任务拖过截止日，预览和放下后都能看见警告', () => {
  useSandglassStore.setState({ tasks: [
    task('发稿', { scheduledDate: '2026-12-08', scheduledStart: '10:00', scheduledEnd: '10:30', dueDate: '2026-12-08' }),
  ] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  fireEvent.keyDown(block('发稿'), { key: ' ' });
  press('ArrowRight');
  expect(screen.getByLabelText('晚于截止 12-08')).toBeVisible();
  expect(screen.getByText(/发稿.*现在.*晚于截止 12-08/)).toHaveAttribute('aria-live', 'polite');
  press(' ');
  expect(within(block('发稿')).getByLabelText('晚于截止 12-08')).toBeVisible();
  expect(screen.getByText(/发稿.*改到.*晚于截止 12-08/)).toHaveAttribute('aria-live', 'polite');
  expect(block('发稿').title).toContain('晚于截止 12-08');
  expect(get('发稿').dueDate).toBe('2026-12-08');
});

it('当天面板区分只有截止日和已排期但未定时的任务', () => {
  useSandglassStore.setState({ tasks: [get('组会周报'), task('读材料', { scheduledDate: '2026-12-11' })] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '月' }));
  const chart = within(screen.getByRole('group', { name: '本月日程分布' }));
  fireEvent.click(chart.getAllByRole('button')[10]);
  const day = within(screen.getByRole('complementary', { name: '12 月 11 日 周五的安排' }));
  expect(day.getByText('仅截止')).toBeVisible();
  expect(day.getByText('未定时')).toBeVisible();
});

it.each(['周', '月'])('%s历的截止旗帜只读，键盘改两端，取消恢复，末日合并', (nameOfView) => {
  const t = task('排版', { scheduledDate: '2026-12-08', scheduledEndDate: '2026-12-10', dueDate: '2026-12-11', recurrence: 'none' });
  useSandglassStore.setState({ tasks: [t] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '月' }));
  if (nameOfView === '周') fireEvent.click(screen.getByRole('button', { name: '周' }));
  const due = () => screen.queryByRole('button', { name: /^截止：排版/ });
  expect(due()).not.toHaveAttribute('data-drag-item');
  const move = (edge: string, arrow: string, end = 'Enter') => {
    fireEvent.keyDown(block('排版'), {key: ' '});
    press(edge);
    press(arrow);
    press(end);
  };
  move('Home', 'ArrowLeft', 'Escape');
  expect(get('排版').scheduledDate).toBe(t.scheduledDate);
  move('Home', 'ArrowLeft');
  expect(get('排版').scheduledDate).toBe('2026-12-07');
  move('End', 'ArrowRight');
  expect(due()).toBeNull();
  expect(block('排版')).toHaveAccessibleName(/2026-12-11 截止/);
  move('End', 'ArrowRight');
  expect(block('排版')).toHaveAccessibleName(/晚于截止/);
  expect(get('排版')).toMatchObject({ scheduledEndDate: '2026-12-12', dueDate: t.dueDate, deferCount: t.deferCount });
});

it('从周日伸长到下周时，取消回原周，放下后可接着操作续段', () => {
  const t = task('跨周', { scheduledDate: '2026-12-13', recurrence: 'none' });
  useSandglassStore.setState({ tasks: [t] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  for (const key of ['Escape','Enter']) {
    block('跨周').focus();
    fireEvent.keyDown(block('跨周'), {key:' '});
    press('End');
    press('ArrowRight');
    press(key);
    expect(block('跨周')).toHaveFocus();
  }
  expect(get(t.id).scheduledEndDate).toBe('2026-12-14');
});

it('安排与期限同日仅一份柱高，按当天可见事项排序', () => {
  const tasks = [1,2,3].map(i => task('计划'+i, { scheduledDate:'2026-12-08' }));
  const same = [1,2].map(i => task('限期'+i, { scheduledDate:'2026-12-09', dueDate:'2026-12-09' }));
  useSandglassStore.setState({ tasks: [...tasks,...same], projects: [{...project,deadline:null,deliverables:[]}] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', {name: '月'}));
  const bars = document.querySelectorAll<HTMLElement>('.sg-load-bar');
  expect(parseFloat(bars[8].style.height)).toBeLessThan(parseFloat(bars[7].style.height));
});

it('拿起原位不挤走期限，取消后恢复排序，日期面板拦住背后的落点', () => {
  const t = task('排版', { scheduledDate: '2026-12-08', recurrence:'none' });
  useSandglassStore.setState({ tasks: [t,task('交稿', {dueDate:t.scheduledDate})],
    projects: [{...project,deadline:t.scheduledDate,deliverables:[]}] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button',{name:'月'}));
  const row = () => block('排版').parentElement;
  const original = row();
  fireEvent.keyDown(block('排版'), {key:' '});
  expect(row()).toBe(original);
  press('ArrowRight');
  press('Escape');
  expect(row()).toBe(original);
  const cell = document.querySelector<HTMLElement>('[data-drop="day"][data-date="2026-12-11"]')!;
  fireEvent.click(cell.querySelector('button')!);
  const panel = screen.getByRole('complementary');
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [panel,cell] });
  try {
    pointer(block('排版').querySelector('[data-end-grip]')!, 'pointerdown', 100);
    pointer(document, 'pointermove', 260);
    pointer(document, 'pointerup', 260);
  } finally {
    act(() => vi.runOnlyPendingTimers());
    Reflect.deleteProperty(document, 'elementsFromPoint');
  }
  expect(get(t.id)).toEqual(t);
});

it.each(['周','月'])('%s历第二格左缘垂直移动不会平移整条，三个跨日条能用满三行', view => {
  const tasks = ['图表', '统计', '讨论'].map(title => task(title, {
    scheduledDate:'2026-12-08', scheduledEndDate:'2026-12-10', recurrence:'none',
  }));
  useSandglassStore.setState({ tasks, projects:[{...project,deadline:null,deliverables:[]}] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button', { name:view }));
  const item = block('图表');
  const left = item.closest('[data-drop]')!;
  const middle = document.querySelector('[data-date="2026-12-09"]')!;
  expect(left.querySelectorAll('[data-plan-id]')).toHaveLength(3);
  vi.spyOn(left, 'getBoundingClientRect').mockReturnValue(new DOMRect(100,0,100,100));
  vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(107,42,287,19));
  Object.defineProperty(document,'elementsFromPoint',{ configurable:true,value:() => [item,middle] });
  try {
    pointer(item,'pointerdown',202);
    pointer(document,'pointermove',202,1,56);
    pointer(document,'pointerup',202,1,56);
  } finally {
    act(() => vi.runOnlyPendingTimers());
    Reflect.deleteProperty(document,'elementsFromPoint');
  }
  expect(get('图表')).toEqual(tasks[0]);
});

it('仅截止任务拿起不改变行序，Tab 换控件不会误提交日期', () => {
  const t = task('初稿', { dueDate:'2026-12-08' });
  useSandglassStore.setState({ tasks:[t], projects:[{...project,deadline:t.dueDate,deliverables:[]}] });
  renderCalendar();
  fireEvent.click(screen.getByRole('button',{name:'月'}));
  const original = block(t.id).parentElement;
  fireEvent.keyDown(block(t.id), { key:' ' });
  expect(block(t.id).parentElement).toBe(original);
  expect(block(t.id)).toHaveAccessibleName(/仅截止/);
  press('ArrowRight');
  press('Tab');
  fireEvent.keyDown(document.getElementById('calendar-date-2026-12-11')!, {key:'Enter'});
  expect(get(t.id)).toEqual(t);
});
