import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FocusSession } from '../domain/types';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { desktopBridge } from '../platform/desktop';
import type { DeviceDay } from '../platform/screenTime';
import { compareScreen, previousDates, screenHistory } from '../views/screenTime/compare';
import { dateList, summarize } from '../views/screenTime/model';
import { reportSnapshot, renderReport } from '../views/screenTime/report';
import { ScreenReport } from '../views/screenTime/ScreenReport';

const day = (date: string, n: number): DeviceDay => ({
  date, apps: n ? { 540: { Writer: n } } : {}, keys: [], clicks: [], travel: [], scroll: [],
  mouseUnavailable: false, keyboardUnavailable: false, keymapUnavailable: false,
  keyHeat: {}, combos: {},
});

const initial = useSandglassStore.getState();
afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  vi.restoreAllMocks();
});

it('按本地日历跨年和跨闰月，周从星期一开始', () => {
  expect(previousDates('day', '2026-01-01')).toEqual(['2025-12-31']);
  expect(previousDates('week', '2026-01-05').slice(-1)).toEqual(['2026-01-04']);
  expect(previousDates('month', '2024-03-01')).toHaveLength(29);
});

it('今天只与昨天同一时刻之前的完整分钟比较，半夜不借用昨天后续数据', () => {
  const a = day('2026-01-01', 20), b = day('2025-12-31', 50);
  a.apps[541] = { Editor: 4 };
  b.apps[541] = { Editor: 50 };
  b.apps[1210] = { Editor: 60 };
  expect(compareScreen('day', [a], screenHistory([b]), new Date(2026, 0, 1, 9, 1, 30))).toEqual({
    text: '比昨天少 30 秒', basis: '截至 09:01',
  });
  expect(compareScreen('day', [a], screenHistory([b]), new Date(2026, 0, 1))).toEqual({ text: '暂无可对比的同期记录', basis: '', available: false });
});

it('上周同期只比到同一星期几，缺记录的日子两侧都跳过', () => {
  const week = dateList('week', '2026-01-07').map(d => day(d, 60));
  const last = previousDates('week', week[0].date).map(d => day(d, 30));
  last[1].apps = {};
  last[2].apps[601] = { Editor: 60 };
  expect(compareScreen('week', week, screenHistory(last), new Date(2026, 0, 7, 10, 0))).toEqual({
    text: '比上周同期多 1 分', basis: '仅比较双方有记录的 2 天 · 截至 10:00',
  });
});

it('比较三月与二月时不多算最后两天，历史月份同样只比共有日期', () => {
  const month = dateList('month', '2024-03-31').map(d => day(d, 60));
  const last = previousDates('month', month[0].date).map(d => day(d, 60));
  for (const now of [new Date(2024, 2, 31, 8), new Date(2024, 3, 1)]) {
    expect(compareScreen('month', month, screenHistory(last), now)).toEqual({ text: '与上月同期持平', basis: '前 29 天' });
  }
});

function fixture() {
  const d = day('2026-03-17', 45);
  d.apps[90] = { '/private/secret': 30 };
  const session = {
    startedAt: +new Date(2026, 2, 16, 23, 50), endedAt: +new Date(2026, 2, 17, 0, 10),
    projectId: 'p', durationMinutes: 20, taskTitle: 'private task',
  } as FocusSession;
  const data = summarize([d], [session]);
  return { scope: 'day' as const, dates: [d.date], data, comparison: { text: '比昨天多 1 分', basis: '' }, preview: false };
}

function mockDrawing() {
  const fillText = vi.fn();
  const ctx = { fillRect: vi.fn(), fillText };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => 'data:image/png;base64,' + fillText.mock.calls.length);
  return fillText;
}

it('跨日专注按比例归入项目，隐藏数值后不出现时长或换算文案', () => {
  const text = mockDrawing();
  const card = reportSnapshot(fixture(), [{ id: 'p', title: '山野纸刊' }]);
  expect(card.projects).toEqual([['山野纸刊', 600]]);
  expect(card.apps).toEqual([['Writer', 45]]);
  expect(JSON.stringify(card)).not.toMatch(/private|keyHeat|combos|taskTitle|projectId/);
  const opts = { motif: 'sandglass' as const, apps: false, projects: [], inputs: false, numbers: true };
  renderReport(card, opts);
  const printed = () => text.mock.calls.map(c => c[0]).join(' ');
  expect(printed()).toContain('比昨天多 1 分');
  expect(printed()).not.toMatch(/山野纸刊|Writer/);
  text.mockClear();
  renderReport(card, { ...opts, numbers: false, projects: [0] });
  expect(printed()).toContain('山野纸刊');
  expect(printed()).not.toMatch(/Writer|昨天|分钟|10 分|沙漏/);
});

it('勾选未计时项目和前三以外的项目，长图只画选中的名称，未计时不补时长', () => {
  const text = mockDrawing();
  const props = fixture();
  const base = createSeedSnapshot().projects[0];
  const projects = ['甲', '乙', '丙', '丁', '未计时'].map((title, i) => ({ ...base, id: String(i), title }));
  props.data.projectFocus = { 0: 900, 1: 800, 2: 700, 3: 600 };
  useSandglassStore.setState({ projects });
  render(<ScreenReport {...props}/>);
  fireEvent.click(screen.getByRole('button', { name: '分享长图' }));
  expect(screen.queryByText(/仅在本机生成/)).toBeNull();
  expect(text.mock.calls.flat()).not.toContain('甲');
  fireEvent.click(screen.getByRole('checkbox', { name: '丁' }));
  text.mockClear();
  fireEvent.click(screen.getByRole('checkbox', { name: '未计时' }));
  const labels = text.mock.calls.map(c => c[0]);
  expect(labels).toEqual(expect.arrayContaining(['丁', '未计时']));
  expect(labels).not.toContain('甲');
  expect(labels.slice(labels.indexOf('未计时') + 1)).not.toContain('0 秒');
  expect(labels.join(' ')).not.toMatch(/可重叠|仅展示相对分布/);
});

it('长图可显示键鼠汇总，隐藏数字后保留趋势，不带键位和快捷键', () => {
  const text = mockDrawing();
  const props = fixture();
  Object.assign(props.data, { keys: 1234, clicks: 89, scroll: 456, travel: 1920, keyHeat: { KeyX: 99 }, combos: { CmdX: 4 } });
  const card = reportSnapshot(props, []);
  expect(JSON.stringify(card)).not.toMatch(/KeyX|CmdX|keyHeat|combos/);
  render(<ScreenReport {...props}/>);
  fireEvent.click(screen.getByRole('button', { name: '分享长图' }));
  const printed = () => text.mock.calls.map(c => c[0]).join(' ');
  expect(printed()).not.toContain('键盘敲击');
  fireEvent.click(screen.getByRole('switch', { name: '键鼠统计' }));
  for (const label of ['键盘敲击', '1,234 次', '鼠标点击', '89 次', '滚动事件', '456 次', '光标行程', '51 cm']) {
    expect(printed()).toContain(label);
  }
  text.mockClear();
  fireEvent.click(screen.getByRole('switch', { name: '具体数值' }));
  expect(printed()).toContain('键盘敲击');
  expect(printed()).not.toMatch(/1,234|89 次|456 次|51 cm|仅展示相对分布/);
});

it('只记录键鼠时以首个有记录的指标作图，保留 Windows 敲击估算标记，跳过缺失的同期提示', () => {
  const text = mockDrawing();
  const d = day('2026-03-17', 0);
  d.keys = [13, 40];
  d.scroll = [3, 4];
  const props = { ...fixture(), data: summarize([d], []), estimatedKeys: true,
    comparison: { available: false, text: '暂无可对比的同期记录', basis: '' } };
  const options = { motif: 'forest' as const, inputs: true, apps: false, numbers: true, projects: [] };
  renderReport(reportSnapshot(props, []), options);
  const labels = text.mock.calls.map(c => c[0]);
  expect(labels).toEqual(expect.arrayContaining(['键鼠日报', '约 53 次', '键盘敲击', '滚动事件', '7 次']));
  expect(labels.join(' ')).not.toMatch(/同期记录|鼠标点击|屏幕时间|0 秒/);
  text.mockClear();
  renderReport(reportSnapshot({ ...props, data: fixture().data }, []), options);
  expect(text.mock.calls.flat()).not.toContain('暂无可对比的同期记录');
});

it('取消保存保留选择，实际保存用同一张预览图，重新打开恢复隐藏名称', async () => {
  mockDrawing();
  const save = vi.spyOn(desktopBridge, 'savePngDataUrl').mockResolvedValueOnce(null).mockResolvedValue('ok.png');
  render(<ScreenReport {...fixture()}/>);
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  click('分享长图');
  fireEvent.click(screen.getByRole('switch', { name: '应用名称' }));
  click('松林');
  const png = screen.getByRole('img').getAttribute('src');
  click('放大长图预览');
  click('查看完整长图');
  expect(screen.getByRole('img')).toHaveAttribute('src', png);
  click('保存 PNG');
  await waitFor(() => expect(screen.getByRole('button', { name: '保存 PNG' })).toBeEnabled());
  expect(save).toHaveBeenCalledWith('sandglass-day-2026-03-17.png', png);
  expect(screen.getByRole('switch', { name: '应用名称' })).toHaveAttribute('aria-checked', 'true');
  click('保存 PNG');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  click('分享长图');
  expect(screen.getByRole('switch', { name: '应用名称' })).toHaveAttribute('aria-checked', 'false');
});
