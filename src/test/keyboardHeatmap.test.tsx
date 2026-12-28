import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  computeHeatLevel,
  computeKeySummary,
  computeShortcutSummary,
  formatShare,
  getKeyboardLayout,
} from '../views/screenTime/keyboardLayout';
import { KeyboardSection } from '../views/screenTime/Keyboard';
import { ScreenTimeView } from '../views/ScreenTimeView';
import { checkKeymapPermission, defaults, setDevice, useDevice } from '../platform/screenTime';
import { shiftIso, todayIso } from '../utils/date';

const invoke = vi.fn();

beforeEach(() => {
  localStorage.clear();
  useDevice.setState({ prefs: { ...defaults }, range: undefined, keymapGranted: undefined, error: '', nativeError: '' });
  invoke.mockReset().mockResolvedValue({});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  useDevice.setState({ prefs: { ...defaults } });
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

it('三套键盘布局配置键数、分区与五档热度计算准确', () => {
  const mac = getKeyboardLayout('mac-compact');
  const win87 = getKeyboardLayout('win-87');
  const win104 = getKeyboardLayout('win-104');

  expect(mac.allKeys).toHaveLength(77);
  expect(mac.macArrows).toBe(true);
  expect(mac.hasNav).toBe(false);
  expect(mac.hasPad).toBe(false);
  expect(mac.byCode.get('MetaLeft')?.name).toContain('Command');
  expect(mac.byCode.get('AltLeft')?.name).toContain('Option');
  expect(mac.byCode.get('ControlLeft')?.name).toContain('Control');
  expect(mac.byCode.get('Fn')?.label).toBe('fn');

  expect(win87.allKeys).toHaveLength(87);
  expect(win87.hasNav).toBe(true);
  expect(win87.hasPad).toBe(false);
  expect(win87.byCode.has('PageUp')).toBe(true);
  expect(win87.byCode.has('Numpad0')).toBe(false);

  expect(win104.allKeys).toHaveLength(104);
  expect(win104.hasNav).toBe(true);
  expect(win104.hasPad).toBe(true);
  expect(win104.byCode.has('Numpad0')).toBe(true);
  expect(win104.byCode.get('MetaLeft')?.label).toBe('Win');

  expect(computeHeatLevel(0, 100)).toBe(0);
  expect(computeHeatLevel(1, 100)).toBe(1);
  expect(computeHeatLevel(12, 100)).toBe(2);
  expect(computeHeatLevel(40, 100)).toBe(3);
  expect(computeHeatLevel(100, 100)).toBe(4);
  expect(formatShare(0, 100)).toBe('0%');
  expect(formatShare(1, 2000)).toBe('< 0.1%');
  expect(formatShare(25, 100)).toBe('25%');

  const summary = computeKeySummary(
    { Space: 100, KeyE: 60, KeyA: 40, Enter: 30, Backspace: 20, KeyZ: 10, Numpad0: 5 },
    win87,
  );
  expect(summary.total).toBe(265);
  expect(summary.topKeys).toHaveLength(5);
  expect(summary.topKeys.map((k) => k.spec.code)).toEqual([
    'Space',
    'KeyE',
    'KeyA',
    'Enter',
    'Backspace',
  ]);
  expect(summary.extraKeys.map((k) => k.code)).toEqual(['Numpad0']);

  const macShortcuts = computeShortcutSummary({ KeyC: 12, KeyV: 8 }, 'mac');
  expect(macShortcuts.total).toBe(20);
  expect(macShortcuts.items[0]).toMatchObject({ comboLabel: '⌘ C', actionName: '复制', count: 12, share: '60%' });

  const winShortcuts = computeShortcutSummary({ KeyC: 12, KeyV: 8 }, 'windows');
  expect(winShortcuts.items[0]).toMatchObject({ comboLabel: 'Ctrl + C', actionName: '复制', count: 12, share: '60%' });
});

it('Mac 布局支持悬停浮层、点击键帽查看详情、Top 5 联动选中与快捷键频率', () => {
  const date = '2026-12-26';
  const hours = Array(24).fill(0);
  localStorage.setItem(
    'sandglass.device.input.' + date,
    JSON.stringify({
      keys: hours,
      clicks: hours,
      heat: { Space: 50, KeyE: 25, Backspace: 15, Enter: 6, KeyA: 3, KeyZ: 1 },
      combos: { KeyC: 12, KeyV: 8, KeyZ: 4 },
    }),
  );

  render(<KeyboardSection dates={[date]} platform="mac" />);
  const board = screen.getByRole('group', { name: 'Mac 紧凑键盘' });
  expect(board.querySelectorAll('[data-code]')).toHaveLength(77);
  expect(screen.queryByRole('group', { name: 'Windows 键盘布局' })).toBeNull();

  // 悬停显示键名、次数、占比与热度
  const spaceKey = within(board).getByRole('button', { name: /空格 · 50 次 · 50%/ });
  expect(spaceKey).toHaveAttribute('data-heat', '4');
  const unusedKey = within(board).getByRole('button', { name: /Q · 0 次 · 0%/ });
  expect(unusedKey).toHaveAttribute('data-heat', '0');

  fireEvent.mouseEnter(spaceKey);
  const tip = screen.getByRole('tooltip');
  expect(tip).toHaveTextContent('空格');
  expect(tip).toHaveTextContent('50 次');
  expect(tip).toHaveTextContent('50%');
  fireEvent.mouseLeave(spaceKey);
  expect(screen.queryByRole('tooltip')).toBeNull();

  // 点击键帽选中并查看详情，Esc 或清除按钮取消选中
  fireEvent.click(spaceKey);
  expect(spaceKey).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('第 1 位')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '清除选中键位' }));
  expect(spaceKey).toHaveAttribute('aria-pressed', 'false');

  // Top 5 仅展示 5 个最高频键，且点击联动选中键盘对应键帽
  const topButtons = screen.getAllByRole('button').filter((el) => el.classList.contains('device-top-key'));
  expect(topButtons).toHaveLength(5);
  expect(topButtons[0]).toHaveTextContent('空格');
  expect(topButtons[1]).toHaveTextContent('E');
  fireEvent.click(topButtons[1]);
  expect(within(board).getByRole('button', { name: /E · 25 次 · 25%/ })).toHaveAttribute('aria-pressed', 'true');

  // 常用快捷键展示 Mac 符号与频率
  const copyRow = screen.getByText('⌘ C').closest('.device-shortcut-row')!;
  expect(copyRow).toHaveTextContent('复制');
  expect(copyRow).toHaveTextContent('50%');
});

it('Windows 支持 87 键与 104 键布局切换，缺少数据时明确提示不可用', () => {
  const date = '2026-12-26';
  const hours = Array(24).fill(0);
  const { rerender } = render(<KeyboardSection dates={[date]} platform="windows" />);
  expect(screen.getByText('数据不可用')).toBeInTheDocument();
  expect(screen.getByText(/当前时段暂无已授权的键位聚合数据/)).toBeInTheDocument();

  localStorage.setItem(
    'sandglass.device.input.' + date,
    JSON.stringify({
      keys: hours,
      clicks: hours,
      heat: { Space: 40, Numpad0: 10, PageUp: 5, MetaLeft: 8 },
      combos: { KeyS: 6 },
    }),
  );
  rerender(<KeyboardSection dates={[date, '2026-12-27']} platform="windows" />);

  const board104 = screen.getByRole('group', { name: 'Windows 104 键' });
  expect(board104.querySelectorAll('[data-code]')).toHaveLength(104);
  expect(screen.getByText('Ctrl + S')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '87 键' }));
  const board87 = screen.getByRole('group', { name: 'Windows 87 键' });
  expect(board87.querySelectorAll('[data-code]')).toHaveLength(87);
  expect(screen.getByText('其他已记录键位')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /数字区 0 · 10 次/ })).toBeInTheDocument();
});

it('屏幕时间键鼠页同时保留实体按键热力图与全电脑敲击时段热力图，并支持日周月与历史日期切换', async () => {
  // 固定为周五，确保昨天和今天同周，且覆盖闰日跨月。
  vi.setSystemTime(new Date(2024, 2, 1, 12));
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X)');
  invoke.mockResolvedValue(true);
  await setDevice({ enabled: true, keys: true, clicks: true, screen: false });

  const today = todayIso();
  const yesterday = shiftIso(today, -1);
  const hours = Array(24).fill(0);
  hours[10] = 88;
  localStorage.setItem(
    'sandglass.device.input.' + today,
    JSON.stringify({ keys: Array(24).fill(0), clicks: Array(24).fill(0), heat: { Space: 12, KeyE: 6 }, combos: { KeyC: 3 } }),
  );
  localStorage.setItem(
    'sandglass.device.input.' + yesterday,
    JSON.stringify({ keys: Array(24).fill(0), clicks: Array(24).fill(0), heat: { KeyA: 9 }, combos: {} }),
  );
  invoke.mockResolvedValue({
    [today]: { apps: {}, keys: hours, clicks: hours, scroll: Array(24).fill(0), travel: Array(24).fill(0) },
    [yesterday]: { apps: {}, keys: hours, clicks: hours, scroll: Array(24).fill(0), travel: Array(24).fill(0) },
  });

  render(<ScreenTimeView />);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));

  const kbBoard = await screen.findByRole('group', { name: 'Mac 紧凑键盘' });
  const hourGrid = await screen.findByRole('group', { name: '全电脑敲击时段热力图' });
  expect(kbBoard).toBeInTheDocument();
  expect(hourGrid).toBeInTheDocument();
  // 实体键盘热力图位于摘要之后、敲击时段热力图之前
  expect(Boolean(kbBoard.compareDocumentPosition(hourGrid) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  // 不冒充全电脑统计
  expect(screen.getByText(/仅流沙主窗口 · 18 次/)).toBeInTheDocument();

  // 切换到历史日期（昨天）
  fireEvent.click(screen.getByRole('button', { name: '上一时段' }));
  await screen.findByText(/仅流沙主窗口 · 9 次/);
  expect(screen.getByRole('button', { name: '今天' })).toBeInTheDocument();

  // 切换到周视图合并两天键位聚合数据（18 + 9 = 27 次）
  fireEvent.click(screen.getByRole('button', { name: '今天' }));
  fireEvent.click(screen.getByRole('button', { name: '周' }));
  await screen.findByText(/仅流沙主窗口 · 27 次/);
});

it('周一当天记录异常不遮住上周和本月已有的键位汇总', async () => {
  vi.setSystemTime(new Date(2026, 11, 28, 0, 5));
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
  useDevice.setState({ prefs: { ...defaults, enabled: true, keys: true, keymap: true, screen: false } });
  invoke.mockResolvedValue({
    '2026-12-27': { keyHeat: { Space: 9 } },
    '2026-12-28': { keys: [12], keymapUnavailable: true },
  });
  render(<ScreenTimeView />);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  press('键鼠');
  await screen.findByText('暂不可用');
  press('周');
  await screen.findByText('暂不可用');
  press('上一时段');
  await screen.findByText(/全电脑 · 9 次/);
  expect(screen.queryByText(/当前键位统计暂不可用/)).toBeNull();
  press('月');
  await screen.findByText(/当前键位统计暂不可用/);
  expect(screen.getByText(/全电脑 · 9 次/)).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Mac 紧凑键盘' })).toBeInTheDocument();
});

it('开启全电脑键位与常用快捷键后展示全电脑热力图，缺少 macOS 输入监控权限时显示引导入口', async () => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X)');
  invoke.mockResolvedValue(true);
  await setDevice({ enabled: true, keymap: true, screen: false });

  const today = todayIso();
  invoke.mockResolvedValue({
    [today]: {
      apps: {},
      keys: Array(24).fill(0),
      clicks: Array(24).fill(0),
      keyHeat: { Space: 42, KeyE: 18, MetaLeft: 10 },
      combos: { KeyC: 7, KeyV: 5 },
    },
  });

  const view = render(<ScreenTimeView />);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  await screen.findByText(/全电脑 · 70 次/);
  expect(screen.getByText('⌘ C')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /空格 · 42 次/ })).toBeInTheDocument();

  // 只有检测结果明确为未授权，才显示权限引导。
  view.unmount();
  invoke.mockResolvedValueOnce(false);
  await checkKeymapPermission();
  invoke.mockResolvedValue({
    [today]: {
      apps: {},
      keys: Array(24).fill(0),
      clicks: Array(24).fill(0),
      keymapUnavailable: true,
    },
  });
  render(<ScreenTimeView />);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  await screen.findByText('需要输入监控权限');
  expect(screen.getByText(/移除流沙.*重新添加/)).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '打开输入监控设置' }));
  });
  expect(
    invoke.mock.calls.some(
      (c) => c[0] === 'screen_keymap_permission' && c[1]?.request === true && c[1]?.openSettings === true,
    ),
  ).toBe(true);
});

it('午夜后有敲击总量但键位暂不可用，保留布局，不误报权限或沿用昨天的次数', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 28, 23, 59, 59));
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
  useDevice.setState({ prefs: { ...defaults, enabled: true, keys: true, keymap: true }, keymapGranted: true });
  invoke.mockResolvedValueOnce(false);
  await checkKeymapPermission();
  invoke.mockClear();
  const days = {
    '2026-12-28': { keyHeat: { Space: 9 } },
    '2026-12-29': { keys: [12], keymapUnavailable: true, keyHeat: {} as Record<string, number> },
  };
  invoke.mockResolvedValue(days);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => { render(<ScreenTimeView />); });
  press('键鼠');
  expect(screen.getByText(/全电脑 · 9 次/)).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(screen.queryByText(/全电脑 · 9 次/)).toBeNull();
  expect(screen.queryByText('需要输入监控权限')).toBeNull();
  expect(screen.getByText('暂不可用')).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Mac 紧凑键盘' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /空格 · 0 次/ })).toBeNull();
  await act(async () => { press('查看昨天'); });
  expect(screen.getByText(/全电脑 · 9 次/)).toBeInTheDocument();
  await act(async () => { press('今天'); });
  expect(screen.getByText('暂不可用')).toBeInTheDocument();
  days['2026-12-29'].keymapUnavailable = false;
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByText('等待记录')).toBeInTheDocument();
  days['2026-12-29'].keyHeat = { Space: 3 };
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByText(/全电脑 · 3 次/)).toBeInTheDocument();
  expect(screen.queryByText('查看昨天')).toBeNull();
  expect(invoke.mock.calls.every(([command]) => command === 'screen_read')).toBe(true);
});

it('从今天的摘要打开，睡眠跨天后跟随今天，查看过往日期时保持原选择', async () => {
  vi.setSystemTime(new Date(2026, 11, 31, 23, 0));
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT');
  useDevice.setState({ prefs: { ...defaults, enabled: true, keymap: true },
    range: { date: '2026-12-31', scope: 'day' } });
  invoke.mockResolvedValue({
    '2026-12-31': { keyHeat: { Space: 9 } },
    '2027-01-01': { keymapUnavailable: true },
  });
  render(<ScreenTimeView />);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  await screen.findByText(/全电脑 · 9 次/);
  vi.setSystemTime(new Date(2027, 0, 1, 9));
  fireEvent.focus(window);
  await screen.findByText('暂不可用');
  expect(screen.queryByText(/输入监控/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看昨天' }));
  await screen.findByText(/全电脑 · 9 次/);
  vi.setSystemTime(new Date(2027, 0, 2, 9));
  await act(async () => { fireEvent.focus(window); });
  expect(screen.getByText(/全电脑 · 9 次/)).toBeInTheDocument();
});

it('重新检测异常时不沿用旧的拒绝结果，读取失败时仍能回看昨天', async () => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
  useDevice.setState({ prefs: { ...defaults, enabled: true, keymap: true } });
  invoke.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('检测失败'));
  await checkKeymapPermission();
  await checkKeymapPermission();
  expect(useDevice.getState().keymapGranted).toBeUndefined();
  invoke.mockRejectedValueOnce(new Error('读取失败')).mockResolvedValue({
    [shiftIso(todayIso(), -1)]: { keyHeat: { Space: 4 } },
  });
  render(<ScreenTimeView />);
  fireEvent.click(screen.getByRole('button', { name: '键鼠' }));
  await screen.findByText('读取失败');
  expect(screen.getByRole('group', { name: 'Mac 紧凑键盘' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查看昨天' }));
  await screen.findByText(/全电脑 · 4 次/);
});
