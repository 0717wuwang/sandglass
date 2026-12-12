import { describe, expect, it } from 'vitest';
import { dueGroup, dueSpend, dueStats, inRemindWindow, nextDueDate, rollAutoRenew, settleDueItem } from '../domain/dueItems';
import { dueReminders } from '../domain/reminders';
import type { DueItem } from '../domain/types';

const item = (o: Partial<DueItem>): DueItem => ({
  id: 'x', title: '视频会员', category: 'member', dueDate: '2026-12-11', anchorDay: 11, cycle: 'month', everyDays: 30,
  remindDays: 3, amount: 25, currency: 'CNY', autoRenew: false, url: '', note: '', payments: [], endedAt: null, createdAt: 0, ...o,
});
const today = '2026-12-08';

describe('到期事项 · 滚到下一期', () => {
  it('按月滚动记着几号：31 号的过了 2 月还是 31 号；季、年、每 N 天', () => {
    const jan = item({ dueDate: '2027-01-31', anchorDay: 31 });
    const feb = nextDueDate(jan)!;
    expect(feb).toBe('2027-02-28');
    expect(nextDueDate({ ...jan, dueDate: feb })).toBe('2027-03-31');
    expect(nextDueDate(item({ cycle: 'quarter' }))).toBe('2027-03-11');
    expect(nextDueDate(item({ dueDate: '2028-02-29', anchorDay: 29, cycle: 'year' }))).toBe('2029-02-28');
    expect(nextDueDate(item({ cycle: 'days', everyDays: 10 }))).toBe('2026-12-21');
    expect(nextDueDate(item({ cycle: 'none' }))).toBeNull();
  });

  it('点「已续费」：从原到期日往后推一期，记在今天；金额不填只滚不记；不重复的移到已结束', () => {
    const late = settleDueItem(item({ dueDate: '2026-12-06', anchorDay: 6, amount: 119 }), today);
    expect(late).toMatchObject({ dueDate: '2027-01-06', payments: [{ date: today, amount: 119 }] });
    expect(settleDueItem(item({ amount: null }), today, null)).toMatchObject({ dueDate: '2027-01-11', payments: [] });
    expect(settleDueItem(item({ amount: null }), today, 3286.4).payments).toEqual([{ date: today, amount: 3286.4 }]);
    expect(settleDueItem(item({ cycle: 'none', amount: null }), today)).toMatchObject({ dueDate: '2026-12-11', endedAt: today });
  });

  it('自动续费的过了到期日自己滚走，漏开几期就补记几笔，记在各自的到期日；没变化时原样返回', () => {
    const items = [item({ autoRenew: true, dueDate: '2026-10-20', anchorDay: 20 }), item({ id: 'y' })];
    const rolled = rollAutoRenew(items, today);
    expect(rolled[0]).toMatchObject({ dueDate: '2026-12-20', payments: [{ date: '2026-10-20', amount: 25 }, { date: '2026-11-20', amount: 25 }] });
    expect(rolled[1]).toBe(items[1]);
    expect(rollAutoRenew(rolled, today)).toBe(rolled);
  });
});

describe('到期事项 · 分组、提醒窗口和统计', () => {
  it('过期单列；7 天内；本月；以后。过期没处理的算进提醒窗口，自动续费的到期前几天才算', () => {
    expect(dueGroup(item({ dueDate: '2026-12-06' }), today)).toBe('overdue');
    expect(dueGroup(item({ dueDate: today }), today)).toBe('soon');
    expect(dueGroup(item({ dueDate: '2026-12-20' }), today)).toBe('month');
    expect(dueGroup(item({ dueDate: '2027-01-03' }), today)).toBe('later');
    expect(inRemindWindow(item({ dueDate: '2026-12-06' }), today)).toBe(true);
    expect(inRemindWindow(item({ dueDate: '2026-12-06', autoRenew: true }), today)).toBe(false);
    expect(inRemindWindow(item({ dueDate: '2026-12-12' }), today)).toBe(false);
    expect(inRemindWindow(item({ dueDate: '2026-12-12', remindDays: 5 }), today)).toBe(true);
    expect(inRemindWindow(item({ endedAt: today }), today)).toBe(false);
  });

  it('每月固定按周期折成人民币；本月还要付含过期的、不含金额不固定的；已结束的不算', () => {
    const stats = dueStats([
      item({ id: 'a', dueDate: '2026-12-06', amount: 119, category: 'bill' }),
      item({ id: 'b', amount: 20, currency: 'USD', category: 'subscription' }),
      item({ id: 'c', dueDate: '2027-03-15', cycle: 'year', amount: 3180, category: 'insurance' }),
      item({ id: 'd', dueDate: '2026-12-12', amount: null, category: 'loan' }),
      item({ id: 'e', endedAt: '2026-12-01', amount: 999 }),
    ], today);
    expect(Math.round(stats.monthly)).toBe(119 + 144 + 265);
    expect(Math.round(stats.yearly)).toBe((119 + 144 + 265) * 12);
    expect(stats).toMatchObject({ monthCny: 119 + 144, monthCount: 3, variable: 1 });
    expect(stats.byCategory.map((x) => x.category)).toEqual(['insurance', 'subscription', 'bill']);
  });

  it('一个月实际付了多少来自付款记录，外币折成人民币', () => {
    const items = [item({ payments: [{ date: '2026-11-11', amount: 25 }, { date: '2026-12-11', amount: 25 }] }), item({ currency: 'USD', payments: [{ date: '2026-11-14', amount: 20 }] })];
    expect(dueSpend(items, '2026-11-01', '2026-11-30')).toEqual({ cny: 25 + 144, count: 2 });
  });

  it('系统通知：提前 N 天一条、到期当天一条；自动续费的提醒去取消', () => {
    const auto = item({ autoRenew: true, url: 'https://example.com' });
    expect(dueReminders([auto], '2026-12-08')).toEqual([
      { id: 'due:x:2026-12-11:ahead', title: '视频会员 3 天后自动续费', body: '¥25 / 月。不想续，记得去取消' },
    ]);
    expect(dueReminders([item({ title: '信用卡还款', amount: null, note: '招行尾号 2041' })], '2026-12-11')).toEqual([
      { id: 'due:x:2026-12-11:day', title: '信用卡还款今天到期', body: '招行尾号 2041' },
    ]);
    expect(dueReminders([auto], '2026-12-09')).toEqual([]);
  });
});
