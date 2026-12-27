import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as repository from '../data/repository';
import { DeviceSummary } from '../components/DeviceSummary';
import { DeviceSettings } from '../components/DeviceSettings';
import { clearDevice, defaults, legacyInput, loadDevice, setDevice, startDevice, useDevice, type DeviceDay } from '../platform/screenTime';
import { useSandglassStore } from '../store/useSandglassStore';
import { ScreenTimeView } from '../views/ScreenTimeView';
import { clickStory, dateList, distance, summarize, timeStory } from '../views/screenTime/model';
import { todayIso } from '../utils/date';
import type { FocusSession } from '../domain/types';

const start = useSandglassStore.getState();
const invoke = vi.fn();
const inputKey = 'sandglass.device.input.' + todayIso();
const day: DeviceDay = {
  date: '2026-12-26', mouseUnavailable: false, keyboardUnavailable: false, keymapUnavailable: false,
  keyHeat: {}, combos: {}, apps: { 540: { Figma: 40, Safari: 20 }, 541: { Figma: 50 } },
  travel: [1920, ...Array(23).fill(0)], scroll: [7, ...Array(23).fill(0)], keys: [...Array(9).fill(0), 12, ...Array(14).fill(0)], clicks: [3, ...Array(23).fill(0)],
};
const oldDay = { ...day, heat: { Space: 3 }, combos: { KeyC: 2 } };
beforeEach(() => {
  useDevice.setState({ prefs: { ...defaults }, range: undefined, error: '', nativeError: '' });
  invoke.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  useDevice.setState({ prefs: { ...defaults } });

  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  useSandglassStore.setState(start, true);
});
function desktop() {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
}

it('屏幕时间的空白页与概览都随工作台主题切换插画', async () => {
  const { container } = render(<ScreenTimeView/>);
  async function scenes(panel: string) {
    const graphics = new Set<string>();
    for (const motif of ['sandglass', 'tide', 'forest', 'meridian'] as const) {
      await act(async () => useSandglassStore.setState({ settings: { ...start.settings, motif } }));
      const art = container.querySelector(panel + ' > .device-scene');
      expect(art).toBeTruthy();
      graphics.add(art!.outerHTML);
    }
    expect(graphics.size).toBe(4);
  }
  await scenes('.device-empty');
  mac();
  invoke.mockResolvedValue({ [todayIso()]: day });
  await act(async () => useDevice.setState({ prefs: { ...defaults, enabled: true } }));
  await screen.findByRole('button', { name: '分享长图' });
  await scenes('.device-hero');
});

it('只记录键鼠时也能分享有统计的时段', async () => {
  mac();
  useDevice.setState({ prefs: { ...defaults, enabled: true, screen: false, clicks: true } });
  invoke.mockResolvedValue({ [todayIso()]: day });
  render(<ScreenTimeView/>);
  await screen.findByRole('button', { name: /鼠标点击 · 全电脑/ });
  expect(screen.getByRole('button', { name: '分享长图' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '上一时段' }));
  await screen.findByText('这段时间暂无记录');
  expect(screen.queryByRole('button', { name: '分享长图' })).toBeNull();
});

it('默认关闭时不启动原生采样，摘要隐藏。暂停、关闭和恢复分开传递', async () => {
  desktop();
  startDevice();
  const view = render(<DeviceSummary place="review" date={todayIso()} scope="day"/>);
  expect(view.container).toBeEmptyDOMElement();
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => { await setDevice({ enabled: true }); });
  expect(invoke.mock.calls.at(-1)?.slice(0, 2)).toEqual(['screen_configure', { authorize: false, options: { screen: true, keys: false, keymap: false, clicks: false, scroll: false, travel: false, paused: false } }]);
  await act(async () => { await setDevice({ paused: true }); });
  expect(invoke.mock.calls.at(-1)?.slice(0, 2)).toEqual(['screen_configure', { authorize: false, options: { screen: true, keys: false, keymap: false, clicks: false, scroll: false, travel: false, paused: true } }]);
  await act(async () => { await setDevice({ enabled: false }); });
  expect(useDevice.getState().prefs.paused).toBe(false);
  expect(view.container).toBeEmptyDOMElement();

});

it('本机输入和前台用时分别读取，清空不碰工作台或偏好', async () => {
  desktop();
  localStorage.setItem(inputKey, JSON.stringify(oldDay));
  localStorage.setItem('sandglass.snapshot.v3', '保留');
  await setDevice({ enabled: true });
  invoke.mockResolvedValueOnce({ [todayIso()]: day });
  const [saved] = await loadDevice([todayIso()], useDevice.getState().prefs);
  expect(legacyInput([todayIso()])).toMatchObject({ heat: { Space: 3 }, combos: { KeyC: 2 } });
  expect(saved).not.toHaveProperty('heat');
  expect(saved.keys).toEqual([]);
  expect(saved.apps).toEqual(day.apps);
  await clearDevice();
  expect(localStorage.getItem(inputKey)).toBeNull();
  expect(localStorage.getItem('sandglass.snapshot.v3')).toBe('保留');
  expect(useDevice.getState().prefs.enabled).toBe(true);
  expect(invoke.mock.calls.at(-1)?.[0]).toBe('screen_clear');
});

it('按月和自然周聚合，日均排除空白日期，补记不计重合', () => {
  expect(dateList('month', '2024-02-15')).toHaveLength(29);
  expect(dateList('week', '2026-12-27')[0]).toBe('2026-12-21');
  const startedAt = +new Date(2026, 11, 26, 9, 0);
  const session = { startedAt, endedAt: startedAt + 60000, durationMinutes: 1 } as FocusSession;
  const stats = summarize([day], [session, { ...session, source: 'manual', endedAt: startedAt + 120000 }]);
  expect(stats).toMatchObject({ focus: 120, overlap: 60, seconds: 110, keys: 12, clicks: 3, scroll: 7 });
  expect(stats.apps[0]).toEqual(['Figma', 90]);
  expect(stats.bins[9].seconds).toBe(110);
  expect(distance(0)).toBe('0 m');
  expect(distance(stats.travel)).toBe('51 cm');
  expect(distance(summarize([day, day], []).travel)).toBe('1 m');
  expect(summarize([day, { ...day, date: '2026-12-27', apps: {} }], []).screenDays).toBe(1);
  expect(timeStory(340 * 60)).toContain('11 轮');
  expect(clickStory(1280)).toContain('5 张');
});

it('旧版键帽和快捷键按主窗口范围展示，不再混入新总量', async () => {
  desktop();
  invoke.mockResolvedValue({});
  localStorage.setItem(inputKey, JSON.stringify(oldDay));
  await setDevice({ enabled: true });
  render(<ScreenTimeView />);
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  click('键鼠');
  const board = await screen.findByRole('group', { name: 'Mac 紧凑键盘' });
  expect(board.querySelectorAll('[data-code]')).toHaveLength(77);
  const space = screen.getByRole('button', { name: /空格 · 3 次/ });
  expect(screen.getByText('⌘ C')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /左 Command \(⌘\) · 0 次/ })).toHaveAttribute('data-code', 'MetaLeft');
  expect(screen.getByRole('button', { name: /右 Option \(⌥\) · 0 次/ })).toHaveAttribute('data-code', 'AltRight');
  expect(screen.queryByText('Num')).toBeNull();
  fireEvent.click(space);
  expect(space).toHaveAttribute('aria-pressed', 'true');
  click('月');
  await screen.findByText('复制');
  await act(async () => { await setDevice({ enabled: false }); });
  expect(screen.queryByText('复制')).toBeNull();
});

it('复盘摘要承接日期，前台应用明细支持筛选并返回同期复盘', async () => {
  desktop();
  await setDevice({ enabled: true, review: true });
  invoke.mockResolvedValue({ [day.date]: day });
  const startedAt = +new Date(2026, 11, 26, 9);
  const session = { startedAt, endedAt: startedAt + 60000, durationMinutes: 1 } as FocusSession;
  useSandglassStore.setState({ focusSessions: [session, { ...session, source: 'manual', endedAt: startedAt + 120000 }] });
  const view = render(<DeviceSummary place="review" date={day.date} scope="week"/>);
  await screen.findByText(/专注 2 分.*约重合 1 分/);
  expect(screen.getByText(/屏幕数据不参与评级/)).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /屏幕 1 分/ }));
  expect(useDevice.getState().range).toEqual({ date: day.date, scope: 'week' });
  view.unmount();
  render(<ScreenTimeView/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Figma' }));
  await screen.findByRole('button', { name: '恢复全部' });
  fireEvent.click(screen.getByRole('button', { name: '概览' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看同期复盘' }));
  await waitFor(() => expect(useSandglassStore.getState()).toMatchObject({ view: 'telemetry', reviewScope: 'week' }));
});


it('关闭时写满存储仍移除上次开启偏好，畸形统计隔离', async () => {
  await setDevice({ enabled: true, keys: true });
  localStorage.setItem(inputKey, JSON.stringify({ ...day, keys: Array(25).fill(0) }));
  expect(legacyInput([todayIso()])).toBe('invalid');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
  await setDevice({ enabled: false });
  expect(localStorage.getItem('sandglass.device.settings')).toBeNull();
  expect(useDevice.getState().prefs.enabled).toBe(false);
});

it.each(['isStressPreview','isPerfPreview'] as const)('%s 不读取、写入或清空正常记录', async mode => {
  localStorage.setItem(inputKey, JSON.stringify(oldDay));
  vi.spyOn(repository, mode).mockReturnValue(true);
  await setDevice({ enabled: true });
  expect(legacyInput([todayIso()])).toBeUndefined();
  await clearDevice();
  expect(localStorage.getItem(inputKey)).toBe(JSON.stringify(oldDay));
  expect(localStorage.getItem('sandglass.device.settings')).toBeNull();
});

function mac() {
  desktop();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X)');
  invoke.mockResolvedValue(true);
}

it('Mac 检测失败才提示移除旧授权，重新检测通过后隐藏', async () => {
  mac();
  useDevice.setState({ prefs: { ...defaults, enabled: true, keymap: true }, keymapGranted: undefined });
  invoke.mockResolvedValueOnce(false);
  render(<DeviceSettings/>);
  const hint = await screen.findByText(/移除流沙.*重新添加/);
  expect(hint).toHaveTextContent('输入监控');
  fireEvent.click(screen.getByRole('button', { name: '重新检测' }));
  await waitFor(() => expect(hint).not.toBeInTheDocument());
});

it('Mac 首项等待系统确认，取消不落盘，不关闭已有前台用时', async () => {
  mac();
  await setDevice({ enabled: true });
  render(<DeviceSettings/>);
  let finish!: (v: boolean) => void;
  invoke.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const toggle = screen.getByRole('switch', { name: '键盘敲击次数' });
  fireEvent.click(toggle);
  expect(toggle).toBeDisabled();
  expect(toggle).not.toBeChecked();
  expect(screen.getByRole('status')).toHaveTextContent('macOS');
  expect(invoke.mock.calls.at(-1)?.[1].authorize).toBe(true);
  expect(JSON.parse(localStorage.getItem('sandglass.device.settings')!).keys).toBe(false);
  await act(async () => finish(false));
  expect(toggle).not.toBeChecked();
  expect(screen.getByRole('alert')).toHaveTextContent('保持关闭');
  expect(useDevice.getState().prefs).toMatchObject({ enabled: true, screen: true, keys: false });
  invoke.mockRejectedValueOnce('系统身份验证不可用');
  fireEvent.click(toggle);
  await screen.findByText('系统身份验证不可用');
  expect(toggle).not.toBeChecked();
});

it('已许可时切换类别与暂停均不重复请求，关闭全部或总开关后重新验证', async () => {
  mac();
  await setDevice({ enabled: true });
  await setDevice({ keys: true });
  await setDevice({ scroll: true });
  await setDevice({ paused: true });
  await setDevice({ paused: false });
  await setDevice({ keys: false, scroll: false });
  await setDevice({ clicks: true });
  await setDevice({ enabled: false });
  expect(useDevice.getState().prefs.clicks).toBe(false);
  await setDevice({ enabled: true });
  await setDevice({ keys: true });
  expect(invoke.mock.calls.map(c => c[1].authorize)).toEqual([false, true, false, false, false, false, true, false, false, true]);
  expect(invoke.mock.calls[3][1].options).toMatchObject({paused: true, keys: true, scroll: true});
});

it('重启缺少原生许可时只保留屏幕用时，不自动弹验证', async () => {
  mac();
  useDevice.setState({ prefs: { ...defaults, enabled: true, keys: true } });
  invoke.mockResolvedValueOnce(false);
  startDevice();
  await waitFor(() => expect(useDevice.getState().prefs.keys).toBe(false));
  expect(invoke.mock.calls[0][1].authorize).toBe(false);
  expect(useDevice.getState().prefs.screen).toBe(true);
});

it('全电脑汇总不会叠加主窗口旧记录，分时图切换滚动事件', async () => {
  mac();
  localStorage.setItem(inputKey, JSON.stringify(oldDay));
  await setDevice({ enabled: true, keys: true, clicks: true, scroll: true });
  invoke.mockResolvedValue({ [todayIso()]: day });
  const stats = summarize(await loadDevice([todayIso()], useDevice.getState().prefs), []);
  expect(stats).toMatchObject({keys: 12, clicks: 3, scroll: 7});
  render(<ScreenTimeView />);
  fireEvent.click(screen.getByRole('button', {name: '键鼠'}));
  fireEvent.click(await screen.findByRole('button', {name: '滚动事件'}));
  expect(screen.getByText('0 时 · 滚动事件 7 次')).toBeInTheDocument();
  expect(screen.getByText(/敲击只读系统总数/)).toBeInTheDocument();
});

function windowsDesktop() {
  desktop();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  invoke.mockResolvedValue(true);
}

it('Windows 默认只记录屏幕，拒绝键盘授权不影响已有鼠标统计', async () => {
  windowsDesktop();
  const listen = vi.spyOn(window, 'addEventListener');
  await setDevice({ enabled: true });
  expect(invoke.mock.calls[0][1]).toEqual({ authorize:false, options:{ screen:true, keys:false, keymap:false, clicks:false, scroll:false, travel:false, paused:false } });
  invoke.mockResolvedValueOnce(false);
  await setDevice({ clicks: true });
  expect(useDevice.getState().prefs.clicks).toBe(false);
  invoke.mockResolvedValueOnce(true);
  await setDevice({ travel: true });
  expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ authorize:true, options:{ travel:true, keys:false, clicks:false, scroll:false } });
  invoke.mockResolvedValueOnce({ [todayIso()]: day });
  const [saved] = await loadDevice([todayIso()], useDevice.getState().prefs);
  expect(saved).toMatchObject({ travel:day.travel, keys:[], clicks:[], scroll:[] });
  expect(listen.mock.calls.some(([name]) => name === 'keydown' || name === 'mousedown')).toBe(false);
  render(<DeviceSettings/>);
  expect(screen.getByRole('switch', { name:'光标行程' })).toBeChecked();
  const keys = screen.getByRole('switch', { name: '键盘敲击次数' });
  expect(keys).not.toBeChecked();
  invoke.mockResolvedValueOnce(false);
  fireEvent.click(keys);
  await screen.findByText(/未确认/);
  expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ authorize:true, options:{ keys:true, travel:true } });
  expect(keys).not.toBeChecked();
  expect(screen.getByRole('switch', {name:'光标行程'})).toBeChecked();
  expect(JSON.parse(localStorage.getItem('sandglass.device.settings')!)).toMatchObject({ keys:false, travel:true });
});

it('Windows 键盘和鼠标分开确认，暂停和恢复沿用许可，关闭键盘后再次启用重新确认', async () => {
  windowsDesktop();
  await setDevice({ enabled:true, screen:false });
  await setDevice({ keys:true });
  expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ authorize:true, options:{ keys:true, screen:false, clicks:false } });
  await setDevice({ paused:true });
  await setDevice({ paused:false });
  await setDevice({ clicks:true });
  await setDevice({ scroll:true });
  await setDevice({ keys:false });
  await setDevice({ keys:true });
  expect(invoke.mock.calls.map(c => c[1].authorize)).toEqual([false, true, false, false, true, false, false, true]);
  await setDevice({ enabled:false });
  expect(invoke.mock.calls.at(-1)?.[1].options).toMatchObject({ keys:false, clicks:false, scroll:false });
});

it('Windows 敲击估算支持只开键盘、按小时展示和首页摘要，不叠加历史键位', async () => {
  windowsDesktop();
  localStorage.setItem(inputKey, JSON.stringify(oldDay));
  await setDevice({ enabled:true, keys:true, screen:false, home:true });
  invoke.mockResolvedValue({ [todayIso()]: day });
  const summary = render(<DeviceSummary place="home" date={todayIso()} scope="day"/>);
  await screen.findByText('敲击约 12 次');
  summary.unmount();
  render(<ScreenTimeView/>);
  fireEvent.click(screen.getByRole('button', { name:'键鼠' }));
  await screen.findByText('9 时 · 敲击约 12 次');
  expect(screen.getByRole('button', { name: /09:00.*敲击约 12 次/ })).toHaveAttribute('data-heat', '4');
  fireEvent.click(screen.getByRole('button', { name: '柱状图' }));
  expect(screen.getByRole('button', { name: '9 时 · 约 12 次' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '热力图' }));
  expect(screen.getByText('约').parentElement).toHaveTextContent('约12次');
  expect(screen.queryByText('Figma')).toBeNull();
});

it('跨月周视图保留每天每小时的敲击，键盘导航、点击和月视图切换不串日期', async () => {
  mac();
  await setDevice({ enabled: true, keys: true, screen: false });
  useDevice.setState({ range: { date: '2024-02-29', scope: 'week' } });
  const late = Array(24).fill(0);
  late[23] = 960;
  invoke.mockResolvedValue({ '2024-02-29': { keys: late }, '2024-03-01': { keys: day.keys } });
  render(<ScreenTimeView/>);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  const grid = await screen.findByRole('group', { name: '全电脑敲击时段热力图' });
  expect(grid.querySelectorAll('[data-heat]')).toHaveLength(7 * 24);
  const peak = screen.getByRole('button', { name: /02-29.*23:00.*敲击 960 次/ });
  expect(peak).toHaveAttribute('aria-pressed', 'true');
  expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  fireEvent.keyDown(peak, { key: 'ArrowRight' });
  expect(document.activeElement).toHaveAccessibleName(/03-01.*00:00.*暂无记录/);
  const next = screen.getByRole('button', { name: /03-01.*09:00.*敲击 12 次/ });
  fireEvent.mouseEnter(next);
  expect(screen.getByRole('tooltip')).toHaveTextContent('敲击 12 次');
  fireEvent.click(next);
  expect(next).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '月' }));
  const month = await screen.findByRole('group', { name: '全电脑敲击时段热力图' });
  expect(month.querySelectorAll('[data-heat]')).toHaveLength(29 * 24);
  expect(month.querySelector('[aria-pressed=true]')).toHaveAccessibleName(/02-29.*23:00/);
  expect(month.querySelector('[aria-label^="03-01"]')).toBeNull();
});

it('只有鼠标或键盘暂无数据时，不拿旧版键位补全时段', async () => {
  mac();
  localStorage.setItem(inputKey, JSON.stringify(oldDay));
  await setDevice({ enabled: true, keys: true, clicks: true });
  invoke.mockResolvedValue({ [todayIso()]: { clicks: day.clicks } });
  render(<ScreenTimeView/>);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  await screen.findByText('这段时间暂无敲击记录');
  expect(screen.queryByRole('group', { name: '全电脑敲击时段热力图' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '点击' }));
  await screen.findByText('0 时 · 点击 3 次');
  expect(screen.queryByRole('button', { name: '热力图' })).toBeNull();
});

it('概览的日周月手记都能换一句，换句不重读数据，空白月份不出现手记', async () => {
  mac();
  await setDevice({ enabled: true, keys: true, clicks: true, scroll: true, travel: true });
  useDevice.setState({ range: { date: '2024-02-29', scope: 'day' } });
  invoke.mockResolvedValue({ '2024-02-29': day, '2024-02-28': day });
  render(<ScreenTimeView/>);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  for (const period of ['日', '周', '月']) {
    if (period !== '日') press(period);
    const note = await screen.findByLabelText('流沙手记');
    const before = note.textContent;
    const reads = invoke.mock.calls.length;
    press('换一句');
    expect(note.textContent).not.toEqual(before);
    expect(invoke).toHaveBeenCalledTimes(reads);
  }
  press('上一时段');
  await screen.findByText('这一段还没有屏幕记录');
  expect(screen.queryByLabelText('流沙手记')).toBeNull();
});

it('柱状图和输入类型在日周月、翻页和切回键鼠时保留，重新定位本期峰值', async () => {
  mac();
  await setDevice({ enabled: true, keys: true, clicks: true });
  useDevice.setState({ range: { date: '2024-02-29', scope: 'day' } });
  invoke.mockResolvedValue({ '2024-02-29': day, '2024-01-31': day });
  render(<ScreenTimeView/>);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  press('键鼠');
  fireEvent.click(await screen.findByRole('button', { name: '柱状图' }));
  press('23 时 · 0 次');
  for (const [name, count] of [['周', 7], ['月', 29], ['上一时段', 31], ['下一时段', 29], ['日', 24]] as const) {
    press(name);
    expect(await screen.findByRole('button', { name: '柱状图' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('.device-bars button')).toHaveLength(count);
    expect(document.querySelector('.device-bars [aria-pressed=true]')).toHaveAccessibleName(/12 次/);
  }
  press('点击');
  press('周');
  expect(await screen.findByRole('button', { name: '点击' })).toHaveAttribute('aria-pressed', 'true');
  press('应用');
  press('键鼠');
  expect(await screen.findByRole('button', { name: '点击' })).toHaveAttribute('aria-pressed', 'true');
  press('敲击');
  expect(screen.getByRole('button', { name: '柱状图' })).toHaveAttribute('aria-pressed', 'true');
});

it('从概览点鼠标摘要进入相应指标，趋势与柱状图显示同一时段的次数', async () => {
  mac();
  await setDevice({ enabled: true, keys: true, clicks: true });
  invoke.mockResolvedValue({ [todayIso()]: day });
  render(<ScreenTimeView/>);
  fireEvent.click(await screen.findByRole('button', { name: /鼠标点击 · 全电脑/ }));
  expect(screen.getByRole('button', { name: '点击' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '趋势图' }));
  const slot = screen.getByRole('button', { name: '0 时 · 3 次' });
  fireEvent.mouseEnter(slot);
  expect(screen.getByRole('tooltip')).toHaveTextContent('3 次');
  fireEvent.click(slot);
  fireEvent.click(screen.getByRole('button', { name: '柱状图' }));
  expect(screen.getByRole('button', { name: '0 时 · 3 次' })).toHaveAttribute('aria-pressed', 'true');
});

it('跨月周保留用户点选的小时，换选日期后热力图定位那天的峰值', async () => {
  mac();
  await setDevice({ enabled: true, keys: true, screen: false });
  useDevice.setState({ range: { date: '2024-02-29', scope: 'week' } });
  const hours = Array(24).fill(0);
  hours[10] = 3;
  hours[16] = 5;
  invoke.mockResolvedValue({ '2024-02-29': day, '2024-03-01': { keys: hours } });
  render(<ScreenTimeView/>);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  press('键鼠');
  fireEvent.click(await screen.findByRole('button', { name: /03-01.*10:00.*敲击 3 次/ }));
  press('柱状图');
  expect(screen.getByRole('button', { name: '03-01 · 8 次' })).toHaveAttribute('aria-pressed', 'true');
  press('热力图');
  expect(screen.getByRole('button', { name: /03-01.*10:00.*敲击 3 次/ })).toHaveAttribute('aria-pressed', 'true');
  press('趋势图');
  press('02-29 · 12 次');
  press('热力图');
  expect(screen.getByRole('button', { name: /02-29.*09:00.*敲击 12 次/ })).toHaveAttribute('aria-pressed', 'true');
});

it('热力图选到未来时段再换图，不把尚未发生的时间写成零次', async () => {
  vi.setSystemTime(new Date(2024, 2, 4, 12));
  mac();
  await setDevice({ enabled: true, keys: true });
  invoke.mockResolvedValue({ [todayIso()]: day });
  render(<ScreenTimeView/>);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  fireEvent.click(await screen.findByRole('button', { name: /^23:00.*还没到这个时段/ }));
  for (const chart of ['柱状图', '趋势图']) {
    fireEvent.click(screen.getByRole('button', { name: chart }));
    expect(screen.getByText('23 时 · 还没到这个时段')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '23 时 · 还没到这个时段' })).toBeDisabled();
  }
  expect(document.querySelectorAll('.device-plot.trend i')).toHaveLength(13);
});

it('概览的环图按用时归并前五以外的应用，选中应用后可对照趋势和堆叠图', async () => {
  mac();
  await setDevice({ enabled: true });
  useDevice.setState({ range: { date: '2023-02-26', scope: 'month' } });
  invoke.mockResolvedValue({ '2023-02-26': { ...day, apps: { 0: { Figma: 30, A: 9, B: 8, C: 6, D: 4, E: 2, F: 1 } } } });
  render(<ScreenTimeView/>);
  const other = await screen.findByRole('button', { name: '其他 2 个' });
  expect(other).toHaveTextContent('3 秒5%');
  fireEvent.mouseEnter(other);
  expect(document.querySelector('.device-ring')).toHaveTextContent('5%其他 2 个');
  fireEvent.click(screen.getByRole('button', { name: 'Figma' }));
  fireEvent.click(screen.getByRole('button', { name: '趋势图' }));
  expect(screen.getByRole('heading', { name: /Figma.*30 秒/ })).toBeInTheDocument();
  expect(document.querySelector('.device-date-axis span:last-child')).toHaveTextContent('02-28');
  fireEvent.click(screen.getByRole('button', { name: '02-26 · 30 秒' }));
  fireEvent.click(screen.getByRole('button', { name: '柱状图' }));
  expect(screen.getByRole('button', { name: '02-26 · 30 秒' })).toHaveAttribute('aria-pressed', 'true');
});

it('Windows 键盘异常单独提示，其他统计仍可查看', async () => {
  windowsDesktop();
  await setDevice({ enabled:true, keys:true, clicks:true });
  invoke.mockResolvedValue({ [todayIso()]: { ...day, keyboardUnavailable:true } });
  render(<ScreenTimeView/>);
  await screen.findByText(/键盘统计暂时不可用/);
  expect(await screen.findByRole('button', { name:'Figma' })).toBeInTheDocument();
});
