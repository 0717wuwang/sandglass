import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import App from '../App';
import { OrbView } from '../orb/OrbView';
import { LegacyInput } from '../views/screenTime/Keyboard';
import { orbFace } from '../orb/orbFace';
import { IDLE_TIMER } from '../platform/timerService';
import '../views/SettingsView'; // Preload the real lazy route before timing the UI assertion.
import { useSandglassStore } from '../store/useSandglassStore';
import { afterEach, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { materialKey, materialName, setMaterialHomeDirectory, writeDeliverable } from '../domain/deliverables';
import { isLocalPath } from '../domain/localPath';
import type { AgentClientInfo, AgentEnv } from '../platform/agentService';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));
vi.hoisted(() => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
});

const initial = useSandglassStore.getState();

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  setMaterialHomeDirectory(null);
  vi.unstubAllGlobals();
});

it('保留中文路径原文，统一盘符和两种分隔符，支持主目录及网络共享', () => {
  setMaterialHomeDirectory('D:\\用户\\甲\\');
  const value = 'd:\\用户\\甲\\项目 A\\验收.pdf';
  for (const path of ['D:/用户/甲/项目 A/验收.pdf', '~\\项目 A\\验收.pdf', '~/项目 A\\验收.pdf']) {
    expect(materialKey('file', path)).toBe(materialKey('file', value));
  }
  expect(materialName('file', value)).toBe('验收.pdf');
  expect(materialName('folder', '\\\\server\\共享\\报告\\')).toBe('报告');
  expect(materialName('file', '/tmp/a\\b')).toBe('a\\b');
  for (const invalid of ['D:report.pdf', '\\report.pdf', '\\\\server', '..\\a']) {
    expect(isLocalPath(invalid)).toBe(false);
  }
  const seed = createSeedSnapshot();
  const p = seed.projects.find(p => p.deliverables.length)!;
  const paths = [value, '\\\\files\\资料\\Plan.txt', '//files/资料/plan.txt'];
  const changed = writeDeliverable(p, seed.notes, p.deliverables[0].id, {
    materials: paths.map(value => ({ kind: 'file', value, name: materialName('file', value), evidence: true })),
  }).project;
  const reloaded = normalizeSnapshot({ ...seed, projects: [changed] }).projects[0];
  expect(reloaded.localPaths.map(p => p.path)).toEqual(expect.arrayContaining(paths));
  expect(new Set(reloaded.deliverables[0].materialRefs.map(r => r.id)).size).toBe(3);
});

it('Windows 提示使用 Ctrl 和资源管理器，MCP 登记保留空格、单引号与反斜杠', async () => {
  const { keys, fileManager } = await import('../platform/system');
  expect(keys).toEqual({ search: 'Ctrl+K', create: 'Ctrl+N', submit: 'Ctrl+Enter', sidebar: 'Ctrl+B' });
  expect(fileManager).toBe('文件资源管理器');
  const { setupFor } = await import('../platform/agentSetup');
  const env: AgentEnv = {
    node: { ok: true, path: 'C:\\Program Files\\nodejs\\node.exe', version: 'v22.14.0' },
    dataDir: 'C:\\用户\\沙盒 目录', clients: [], bridgePath: "D:\\流沙\\Sam's Data\\sandglass-mcp.mjs",
  };
  const client: AgentClientInfo = {
    id: 'codex', name: 'Codex', configPath: 'D:\\用户\\.codex\\config.toml', installed: true,
    commandPath: 'D:\\用户\\codex.cmd', setupBlocker: null, registered: false, stale: false,
    localOnly: [], registrations: [],
  };
  const cli = setupFor(client, env)!;
  expect(cli.language).toBe('powershell');
  expect(cli.text).toBe("& 'D:\\用户\\codex.cmd' mcp add sandglass -- 'C:\\Program Files\\nodejs\\node.exe' 'D:\\流沙\\Sam''s Data\\sandglass-mcp.mjs' '--data-dir' 'C:\\用户\\沙盒 目录'");
  expect(setupFor({ ...client, commandPath: null }, env)?.text).toContain(JSON.stringify(env.bridgePath));
  const json = setupFor({ ...client, id: 'cursor' }, env)!;
  expect(JSON.parse(json.text).mcpServers.sandglass.args).toEqual([env.bridgePath, '--data-dir', env.dataDir]);
  expect(setupFor({ ...client, commandPath: null }, env)?.text).toContain(JSON.stringify(env.dataDir));
});

it('键鼠采用 Windows 104 / 87 键布局，区分主键区、导航区和数字区', () => {
  const date = '2026-12-25';
  const hours = Array(24).fill(0);
  localStorage.setItem('sandglass.device.input.' + date, JSON.stringify({
    keys: hours, clicks: hours, heat: { Digit0: 2, Numpad0: 7, MetaRight: 4, PageUp: 3 }, combos: { KeyC: 2 },
  }));
  render(<LegacyInput dates={[date]} />);
  const board = screen.getByRole('group', { name: 'Windows 104 键' });
  expect(board.querySelectorAll('[data-code]')).toHaveLength(104);
  expect(screen.getByText('Ctrl + C')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /右 Win · 4 次/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Page Up · 3 次/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^0 · 2 次/ })).toHaveAttribute('data-code', 'Digit0');
  fireEvent.click(screen.getByRole('button', { name: /数字区 0 · 7 次/ }));
  expect(screen.getByText('第 1 位')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '87 键' }));
  expect(screen.getByRole('group', { name: 'Windows 87 键' }).querySelectorAll('[data-code]')).toHaveLength(87);
});

it('按住计时数字首帧就移出小条仍能拖动，失去捕获后不误展开', () => {
  const timer = { ...IDLE_TIMER, running: true, startedAt: 1, resumedAt: 1, targetSeconds: 1500 };
  const restore = vi.fn();
  const drag = vi.fn();
  const menu = vi.fn();
  render(<OrbView face={orbFace(timer, 0, 'auto', 1)} motif="sandglass" onRestore={restore} onDragStart={drag} onMenu={menu} />);
  const bar = screen.getByRole('button');
  const digits = screen.getByText('25');
  let target = document.body;
  bar.setPointerCapture = () => { target = bar; };
  function pointer(el: HTMLElement, type: string, x = 40, y = 16) {
    fireEvent(el, Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }), { pointerId: 1 }));
  }
  pointer(digits, 'pointerdown');
  pointer(target, 'pointermove', 75, 41);
  pointer(target, 'pointermove', 82, 46);
  pointer(target, 'pointerup', 82, 46);
  expect(drag).toHaveBeenCalledTimes(1);
  for (const type of ['lostpointercapture', 'pointercancel']) {
    pointer(digits, 'pointerdown');
    pointer(bar, type);
    pointer(bar, 'pointerup');
  }
  expect(restore).not.toHaveBeenCalled();
  pointer(digits, 'pointerdown');
  pointer(bar, 'pointerup');
  expect(restore).toHaveBeenCalledTimes(1);
  fireEvent.contextMenu(digits);
  expect(menu).toHaveBeenCalledTimes(1);
});

it('Windows 设置提供独立的更新检查，Ctrl+B 切换侧栏且不抢输入法按键', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const snapshot = createSeedSnapshot();
  useSandglassStore.setState({
    ...snapshot, phase: 'ready', view: 'settings', hydrate: async () => {},
    initTimer: async () => () => {}, persist: async () => {},
    settings: { ...snapshot.settings, onboarded: true, autoCheckUpdates: true },
  });
  render(<App />);
  expect(await screen.findByText('启动时自动检查更新', {}, { timeout: 3000 })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '检查更新' })).toBeInTheDocument();
  expect(screen.getByText('Ctrl+K')).toBeInTheDocument();
  const sidebar = screen.getByLabelText('收起侧栏');
  const key = { key: 'b', code: 'KeyB', ctrlKey: true };
  fireEvent.keyDown(window, { ...key, isComposing: true });
  expect(sidebar).toHaveAttribute('aria-label', '收起侧栏');
  fireEvent.keyDown(window, key);
  expect(sidebar).toHaveAttribute('aria-label', '展开侧栏');
});
