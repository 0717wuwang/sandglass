import { expect, it } from 'vitest';
import { dateList, summarize, timeStory, travelMeters } from '../views/screenTime/model';
import { periodStories, storyLines } from '../views/screenTime/stories';
import type { DeviceDay } from '../platform/screenTime';

function sample(date: string, active = true): DeviceDay {
  const hours = (a: number, b: number) => Array.from({ length: 24 }, (_, i) =>
    !active ? 0 : i === 9 ? a : i === 19 ? b : 0);
  const apps: DeviceDay['apps'] = {};
  if (active) for (let i = 0; i < 60; i++) {
    apps[540 + i] = { Figma: 60 };
    apps[720 + i] = { Safari: 60 };
    apps[1140 + i] = { Figma: 60 };
  }
  return {
    date, apps, keys: hours(155, 321), clicks: hours(70, 442),
    scroll: hours(201, 19), travel: hours(1_500_000, 420_000),
    keyHeat: {}, combos: {}, mouseUnavailable: false, keyboardUnavailable: false, keymapUnavailable: false,
  };
}

const date = '2024-02-29';
const day = { ...summarize([sample(date)], []), overlap: 1800 };
const week = summarize(dateList('week', date).map((d, i) => sample(d, i === 3 || i === 4)), []);

it('5 个指标各有 5 种可显示的短句，日与跨月周覆盖全部 25 条手记', () => {
  const daily = storyLines(day, 'day');
  const weekly = storyLines(week, 'week');
  const shortTrip = { ...day, travel: 48_000 };
  const shortLines = storyLines(shortTrip, 'day').cards.travel;
  const travel = daily.cards.travel.map((line, i) => line || shortLines[i]);
  const allCards = Object.values({ ...daily.cards, travel }).flat();
  expect(allCards).toHaveLength(25);
  const shown = new Set<string>();
  for (let n = 1; n <= 5; n++) {
    for (const data of [day, shortTrip]) {
      const { captions } = periodStories(data, 'day', '2024-03-0' + n);
      Object.values(captions).forEach(line => shown.add(line));
    }
  }
  expect(shown).toEqual(new Set(allCards));
  const notes = daily.notes.map((line, i) => line || weekly.notes[i]);
  expect(notes).toHaveLength(25);
  expect(new Set([...allCards, ...notes]).size).toBe(50);
  for (const line of [...allCards, ...notes]) {
    expect(line).toBeTruthy();
    expect(line).not.toMatch(/NaN|undefined|Infinity|\b0 (张|分钟|遍|圈|天)/);
  }
});

it('低计数和空数据不凑整，不编造相遇、专注或里程', () => {
  const empty = summarize([sample(date, false)], []);
  expect(periodStories(empty, 'day', date).notes).toEqual([]);
  const small = { ...empty, keys: 1, clicks: 1, travel: 1, scroll: 1 };
  const { notes, captions } = periodStories(small, 'day', date);
  expect(captions.keys).toContain('1 秒');
  expect(captions.clicks).toContain('1 格');
  expect(captions.travel).toContain('还不到');
  expect(notes.map(n => n.text).join('')).not.toMatch(/专注|陪了|\b0 /);
  expect(timeStory(1799)).toContain('1 秒');
  expect(timeStory(1800)).toContain('1 轮');
});

it('月累计过大时跳过失去参照意义的比喻，保留可用短句', () => {
  const large = { ...day, travel: 40_000_000, scroll: 120_000, clicks: 35_000, keys: 170_000 };
  for (let i = 1; i <= 5; i++) {
    const { captions } = periodStories(large, 'day', '2024-03-0' + i);
    for (const line of Object.values(captions)) {
      expect(line).toBeTruthy();
      expect(line).not.toMatch(/北斗七星|A4|四拍小节|本 200 页/);
    }
  }
});

it('每条手记都只解释已显示的汇总，零头与单位正确', () => {
  expect(travelMeters(day.travel)).toBeCloseTo(508);
  const { notes, cards } = storyLines(day, 'day');
  expect(cards.travel).toContain('换成 400 米跑道，约能绕 1.3 圈');
  expect(notes.join('')).toContain('最后一格也刚好点亮');
  expect(notes.join('')).toContain('上午和 Figma 打过照面');
  expect(notes.join('')).toContain('30 分钟，屏幕和专注计时器一起走着');
  const later = storyLines({ ...day, clicks: 513, overlap: 0 }, 'day').notes.join('');
  expect(later).toContain('下一张也亮了 1 格');
  expect(later).not.toContain('专注');
});

it('自然周用同一个起点挑文案，日均排除空白日，周月不套用单日时刻', () => {
  const start = dateList('week', date)[0];
  const stories = periodStories(week, 'week', start);
  expect(periodStories(week, 'week', dateList('week', '2024-03-01')[0])).toEqual(stories);
  const lines = stories.notes.map(n => n.text).join('');
  expect(lines).toContain('2 枚');
  expect(lines).toContain('平均每天有 3 小时');
  expect(lines).not.toMatch(/午前|上午|这一天|夜色/);
  const month = summarize(dateList('month', date).map((d, i) => sample(d, i === 0 || i === 28)), []);
  const text = periodStories(month, 'month', '2024-02-01').notes.map(n => n.text).join('');
  expect(text).toContain('这个月');
  expect(text).not.toMatch(/这一周|这一天|午后/);
});
