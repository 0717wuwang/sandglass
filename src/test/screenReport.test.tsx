import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FocusSession } from '../domain/types';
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

afterEach(() => {
  cleanup();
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
  expect(compareScreen('day', [a], screenHistory([b]), new Date(2026, 0, 1))).toEqual({ text: '暂无可对比的同期记录', basis: '' });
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

it('长图只取时长与可选名称，跨日专注按比例归入项目，隐藏数值后不出现时长或换算文案', () => {
  const text = mockDrawing();
  const card = reportSnapshot(fixture(), [{ id: 'p', title: '山野纸刊' }]);
  expect(card.projects).toEqual([['山野纸刊', 600]]);
  expect(card.apps).toEqual([['Writer', 45]]);
  expect(JSON.stringify(card)).not.toMatch(/private|keyHeat|combos|taskTitle|projectId/);
  const opts = { motif: 'sandglass' as const, apps: false, projects: false, numbers: true };
  renderReport(card, opts);
  const printed = () => text.mock.calls.map(c => c[0]).join(' ');
  expect(printed()).toContain('比昨天多 1 分');
  expect(printed()).not.toMatch(/山野纸刊|Writer/);
  text.mockClear();
  renderReport(card, { ...opts, numbers: false, projects: true });
  expect(printed()).toContain('山野纸刊');
  expect(printed()).not.toMatch(/Writer|昨天|分钟|10 分|沙漏/);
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
  click('保存 PNG');
  await waitFor(() => expect(screen.getByRole('button', { name: '保存 PNG' })).toBeEnabled());
  expect(save).toHaveBeenCalledWith('sandglass-day-2026-03-17.png', png);
  expect(screen.getByRole('switch', { name: '应用名称' })).toHaveAttribute('aria-checked', 'true');
  click('保存 PNG');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  click('分享长图');
  expect(screen.getByRole('switch', { name: '应用名称' })).toHaveAttribute('aria-checked', 'false');
});
