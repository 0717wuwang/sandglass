import { writingField } from './writing';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { parseWriteReview } from '../domain/agentWrite';
import { AgentInputError, runAgentRead } from '../domain/agentApi';
import { dailyLayer } from '../domain/dailyLayer';
import { reviewRange } from '../domain/reviewRange';
import { computeTodayStats } from '../domain/telemetry';
import type { DailyReview, DayGrade, Deliverable, FocusSession, Project, SandglassSnapshot, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildMarkdownDailyReport } from '../utils/artifactExport';
import { computeWeeklyReport, weeklyReportMarkdown } from '../utils/weeklyReport';
import { TelemetryView } from '../views/TelemetryView';

const seed = createSeedSnapshot(new Date(2026, 11, 8, 10));
const at = (day: number, hour = 10) => +new Date(2026, 11, day, hour);
const project: Project = {
  ...seed.projects[0],
  id: 'p',
  title: '论文',
  color: '#123456',
  deliverables: [{
    ...seed.projects[0].deliverables[0],
    title: '主表',
    status: 'delivered',
    updatedAt: at(8),
    statusHistory: [{ status: 'review', date: '2026-12-01' }, { status: 'delivered', date: '2026-12-08' }],
  }],
};
const session = (day: number, minutes: number, manual = false): FocusSession => ({
  ...seed.focusSessions[0], id: `s${day}`, projectId: 'p', taskId: null, durationMinutes: minutes,
  startedAt: at(day) - minutes * 60_000, endedAt: at(day), source: manual ? 'manual' : undefined,
});
const done = (day: number): Task => ({ ...seed.tasks[0], id: `t${day}`, title: `第 ${day} 天的事`, projectId: 'p', done: true, completedAt: at(day), personalTodoLane: undefined });
const review = (date: string, o: Partial<DailyReview> = {}): DailyReview => ({ date, winNote: '', blockerNote: '', nextStepNote: '', mood: null, emotions: [], updatedAt: 0, ...o });
const recordA: DayGrade = { date: '2026-12-07', grade: 'A', score: 70, focusMinutes: 60, manualMinutes: 0, goalMinutes: 180, planned: 1, done: 1, plannedWeight: 3, doneWeight: 1, progress: 0, progressNote: '' };
const data: Pick<SandglassSnapshot, 'projects' | 'tasks' | 'focusSessions' | 'dailyReviews' | 'dayGrades' | 'notes'> = {
  projects: [project],
  tasks: [done(1), done(7)],
  focusSessions: [session(2, 45), session(7, 60), session(8, 30, true)],
  dailyReviews: [review('2026-12-07', { mood: 2, emotions: ['疲惫'] }), review('2026-12-08', { winNote: '交了主表', mood: 4, emotions: ['专注', '疲惫'] })],
  dayGrades: [recordA],
  notes: [],
};
const live = computeTodayStats(data.tasks, data.projects, data.focusSessions, 3, new Date(2026, 11, 8, 21));
const past = computeTodayStats(data.tasks, data.projects, data.focusSessions, 3, new Date(2026, 11, 7, 23, 59));

describe('复盘的数据', () => {
  it('2.10.0 以前的复盘心情是自动填的，读进来时清掉；新的原样保留', () => {
    const old = { date: '2026-12-01', winNote: '旧的', blockerNote: '', nextStepNote: '', mood: 4, updatedAt: 1 } as unknown as DailyReview;
    const agent = { ...old, mood: 2 };
    expect(normalizeSnapshot({ dailyReviews: [agent] }).dailyReviews).toEqual([{ ...agent, emotions: [] }]);
    const kept = review('2026-12-02', { mood: 5, emotions: ['平静'] });
    expect(normalizeSnapshot({ dailyReviews: [old, kept] }).dailyReviews).toEqual([{ ...old, mood: null, emotions: [] }, kept]);
  });

  it('Agent 写情绪：只收那 8 个，按固定顺序去重，[] 清空', () => {
    expect(parseWriteReview({ emotions: ['疲惫', '专注', '疲惫'] }).patch.emotions).toEqual(['专注', '疲惫']);
    expect(parseWriteReview({ emotions: [] }).patch.emotions).toEqual([]);
    expect(() => parseWriteReview({ emotions: ['开心'] })).toThrow(AgentInputError);
  });

  it('周 / 月：每天的时长、评级、心情，合计和上一段比；今天用实时统计', () => {
    const r = reviewRange(data, '2026-12-07', '2026-12-13', { start: '2026-11-30', end: '2026-12-06' }, live);
    expect(r.days.map((d) => [d.date, d.minutes, d.grade?.grade ?? '-', d.mood])).toEqual([
      ['2026-12-07', 60, 'A', 2], ['2026-12-08', 30, live.grade.grade ?? '-', 4],
      ...['09', '10', '11', '12', '13'].map((d) => [`2026-12-${d}`, 0, '-', null]),
    ]);
    expect(r.days[1].grade).toBe(live.grade);
    expect(r).toMatchObject({ focusMinutes: 90, manualMinutes: 30, prevFocusMinutes: 45, completed: 1, prevCompleted: 1, delivered: 1, prevDelivered: 0, projectCount: 1, moodDays: [0, 1, 0, 1, 0] });
    expect(r.projects).toEqual([{ projectId: 'p', label: '论文', color: '#123456', minutes: 90 }]);
    expect(r.gradeDays).toContainEqual({ grade: 'A', days: 1 });
  });

  it('过去某天的沙层卡：一句结论和前 7 天比，交付变化写那天的状态', () => {
    const card = dailyLayer(past, data.projects, 3, { sessions: data.focusSessions, grade: recordA, today: false });
    expect(card.summary).toBe('推进了 1 个项目、完成 1 项；专注比前 7 天平均多 54 分钟');
    const dec1 = computeTodayStats(data.tasks, data.projects, data.focusSessions, 3, new Date(2026, 11, 1, 23, 59));
    expect(dailyLayer(dec1, data.projects, 3, { sessions: data.focusSessions, grade: null, today: false }).metrics[3].detail).toBe('「主表」· 待验收');
    const md = buildMarkdownDailyReport(past, data.projects, data.dailyReviews[0], 'sandglass', { grade: recordA });
    expect(md).toContain('- **推进评级**：A · 70 分');
    expect(md).toContain('- **完成任务**：1 项');
    expect(md).toContain('## 当天完成清单');
    expect(md).toContain('- **心情**：较差 · 疲惫');
  });

  it('勾验收条件算推进，日卡和周卡一致；旧交付物退回返工不算验收；过去的目标按日结画', () => {
    const checked: Deliverable = { ...project.deliverables[0], status: 'in_progress', statusHistory: [{ status: 'in_progress', date: '2026-11-20' }], criteria: [{ id: 'c', title: '对齐口径', checkedOn: '2026-12-07' }], updatedAt: at(8) };
    // 2.9.0 以前没有状态记录的旧稿，12-07 退回返工：写入时先补记原状态「已交付」
    const reworked: Deliverable = { ...project.deliverables[0], id: 'old', title: '旧稿', status: 'rework', statusHistory: [{ status: 'delivered', date: '2026-12-07' }, { status: 'rework', date: '2026-12-07' }], updatedAt: at(7) };
    const s = { ...data, projects: [{ ...project, deliverables: [checked, reworked] }], tasks: [], focusSessions: [] };
    const day7 = computeTodayStats([], s.projects, [], 1, new Date(2026, 11, 7, 23, 59));
    const card = dailyLayer(day7, s.projects, 1, { sessions: [], grade: recordA, today: false });
    expect(card.goalMinutes).toBe(180); // 那天日结的目标是 3 小时，现在改成了 1 小时
    expect(card.metrics.slice(2)).toEqual([
      { label: '推进的项目', value: '1 个', detail: '' },
      { label: '交付变化', value: '2 项', detail: '「主表」· 推进中，还有 1 项' },
    ]);
    const r = reviewRange(s, '2026-12-07', '2026-12-13', { start: '2026-11-30', end: '2026-12-06' }, live);
    expect(r).toMatchObject({ projectCount: 1, delivered: 0 });
  });

  it('周报：心情概况可以关；只选了心情也算写了复盘', () => {
    const r = computeWeeklyReport(data, '2026-12-07', '2026-12-08');
    expect(r.reviewDays).toBe(2);
    expect(r.reviews.map((x) => x.date)).toEqual(['2026-12-08']);
    expect(weeklyReportMarkdown(r)).toContain('- **心情**：不错 1 天 · 较差 1 天；常见情绪：疲惫、专注');
    expect(weeklyReportMarkdown(r, { mood: false })).not.toContain('**心情**');
  });
});

describe('复盘页的日 / 周 / 月', () => {
  const initial = useSandglassStore.getState();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 8, 21));
    vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
    useSandglassStore.setState({ ...seed, ...data, phase: 'ready' });
  });
  afterEach(() => {
    cleanup();
    useSandglassStore.setState(initial, true);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const saved = (date: string) => useSandglassStore.getState().dailyReviews.find((r) => r.date === date);

  it('选心情（再点取消）和情绪，翻回昨天补写；往后翻不过今天', async () => {
    render(<TelemetryView />);
    expect(screen.getByRole('button', { name: '后一天' })).toBeDisabled();
    const mood = within(screen.getByRole('group', { name: '心情' }));
    fireEvent.click(mood.getByRole('button', { name: '很好' }));
    expect(saved('2026-12-08')?.mood).toBe(5);
    fireEvent.click(mood.getByRole('button', { name: '很好' }));
    expect(saved('2026-12-08')?.mood).toBeNull();
    const emotions = within(screen.getByRole('group', { name: '情绪' }));
    fireEvent.click(emotions.getByRole('button', { name: '兴奋' }));
    fireEvent.click(emotions.getByRole('button', { name: '平静' }));
    expect(saved('2026-12-08')?.emotions).toEqual(['平静', '专注', '兴奋', '疲惫']);

    fireEvent.click(screen.getByRole('button', { name: '前一天' }));
    expect(screen.getByText('12 月 7 日 周一 · 昨天')).toBeVisible();
    expect(within(screen.getByRole('group', { name: '心情' })).getByRole('button', { name: '较差' })).toHaveAttribute('aria-pressed', 'true');
    (await writingField('收获')).write('补写昨天');
    expect(saved('2026-12-07')).toMatchObject({ winNote: '补写昨天', mood: 2 });
    const card = screen.getByRole('complementary', { name: '当日沙层' });
    expect(card).toHaveTextContent('推进评级 · 70 分');
    expect(card).toHaveTextContent('推进了 1 个项目、完成 1 项');
    fireEvent.click(screen.getByRole('button', { name: '前一天' }));
    expect(screen.getByRole('complementary', { name: '当日沙层' })).toHaveTextContent('这天没有评级记录');
  });

  it('月复盘按专注天数和每日目标汇总，补写心情不会增加专注天数', () => {
    useSandglassStore.setState({
      settings: { ...seed.settings, dailyGoalHours: 1 },
      dailyReviews: [...data.dailyReviews, review('2026-12-05', { mood: 5 })],
    });
    render(<TelemetryView />);
    fireEvent.click(screen.getByRole('button', { name: '月' }));
    const month = within(screen.getByRole('region', { name: '这个月' }));
    expect(month.getByRole('heading')).toHaveTextContent('专注 3 天');
    expect(month.getByText('达标 1 天 · 每日目标 1h')).toBeVisible();
    expect(month.getByRole('button', { name: /12 月 5 日.*心情很好/ })).toBeVisible();
    expect(month.getByRole('button', { name: /12 月 7 日.*心情较差/ })).toHaveTextContent('已达标');
    expect(month.getByRole('button', { name: /12 月 8 日/ })).toHaveAttribute('aria-current', 'date');
    expect(month.queryByRole('button', { name: /12 月 9 日/ })).toBeNull();
  });

  it('周四截止时，投入、翻页、复制和 Agent 都按周五至周四统计', () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const copy = vi.fn().mockResolvedValue(undefined);
    const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
    try {
      render(<TelemetryView />);
      fireEvent.click(screen.getByRole('button', { name: '周' }));
      fireEvent.click(screen.getByRole('combobox', { name: '周报截止日' }));
      fireEvent.click(screen.getByRole('option', { name: /周四截止/ }));
      expect(screen.getByText('12 月 4 日 – 10 日 · 本周')).toBeVisible();
      expect(screen.getByText(/12-04 – 12-08/)).toBeVisible();
      const snap = normalizeSnapshot(useSandglassStore.getState());
      expect(snap.settings.weeklyReportEndDay).toBe(4);
      const report = runAgentRead(snap, 'get_report', { kind: 'week' }, new Date()) as { markdown: string };
      expect(report.markdown).toContain('2026-12-04 ~ 2026-12-10');
      fireEvent.click(within(screen.getByRole('region', { name: '周报' })).getByRole('button', { name: '复制' }));
      expect(copy).toHaveBeenCalledWith(report.markdown);
      fireEvent.click(screen.getByRole('button', { name: '上一周' }));
      expect(screen.getByText('11 月 27 日 – 12 月 3 日 · 上周')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '下一周' }));
      expect(screen.getByRole('button', { name: '下一周' })).toBeDisabled();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
      if (old) Object.defineProperty(navigator, 'clipboard', old);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('周：周报带心情的开关记住；点一天进「日」。月：点一格进那天', () => {
    render(<TelemetryView />);
    fireEvent.click(screen.getByRole('button', { name: '周' }));
    const report = screen.getByRole('region', { name: '周报' });
    expect(report).toHaveTextContent('心情：不错 1 天 · 较差 1 天');
    fireEvent.click(screen.getByRole('checkbox', { name: '带上心情' }));
    expect(useSandglassStore.getState().settings.weeklyReportMood).toBe(false);
    expect(report).not.toHaveTextContent('心情：');
    const week = within(screen.getByRole('region', { name: '这一周' }));
    expect(week.getByRole('button', { name: /12\/9/ })).toBeDisabled();
    expect(screen.getByRole('complementary', { name: '本周沙层' })).toHaveTextContent('交付验收1上周 0');
    fireEvent.click(week.getByRole('button', { name: /12\/7/ }));
    expect(screen.getByText('12 月 7 日 周一 · 昨天')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '月' }));
    expect(screen.getByRole('button', { name: '下个月' })).toBeDisabled();
    const cells = within(screen.getByRole('region', { name: '这个月' })).getAllByRole('button');
    expect(cells).toHaveLength(8);
    fireEvent.click(cells[1]);
    expect(screen.getByText('12 月 2 日 周三')).toBeVisible();
    expect(screen.getByRole('button', { name: '日' })).toHaveAttribute('aria-pressed', 'true');
  });
});
