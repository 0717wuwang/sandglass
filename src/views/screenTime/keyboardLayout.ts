import type { Counter } from '../../platform/screenTime';

export type KeyboardPlatform = 'mac' | 'windows';
export type KeyboardLayoutId = 'mac-compact' | 'win-87' | 'win-104';
export type KeyZone = 'main' | 'function' | 'modifier' | 'navigation' | 'arrows' | 'numpad';
export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface KeySpec {
  code: string;
  label: string;
  subLabel?: string;
  name: string;
  zone: KeyZone;
  weight?: number;
}

export interface KeyboardLayoutConfig {
  id: KeyboardLayoutId;
  platform: KeyboardPlatform;
  label: string;
  rows: KeySpec[][];
  nav: KeySpec[];
  arrows: KeySpec[];
  pad: KeySpec[];
  hasNav: boolean;
  hasPad: boolean;
  macArrows: boolean;
  allKeys: KeySpec[];
  byCode: ReadonlyMap<string, KeySpec>;
}

const ZONE_LABELS: Record<KeyZone, string> = {
  main: '主键区',
  function: '功能键',
  modifier: '修饰键',
  navigation: '导航区',
  arrows: '方向键',
  numpad: '数字小键盘',
};

const HEAT_LABELS: Record<HeatLevel, string> = {
  0: '未使用',
  1: '低频',
  2: '较常用',
  3: '高频',
  4: '峰值',
};

export function zoneLabel(zone: KeyZone): string {
  return ZONE_LABELS[zone];
}

export function heatLevelLabel(level: HeatLevel): string {
  return HEAT_LABELS[level];
}

function key(
  code: string,
  label: string,
  zone: KeyZone = 'main',
  opts?: { name?: string; weight?: number; subLabel?: string },
): KeySpec {
  return {
    code,
    label,
    subLabel: opts?.subLabel,
    name: opts?.name ?? label,
    zone,
    weight: opts?.weight,
  };
}

function chars(text: string): KeySpec[] {
  return Array.from(text, (c) => key(/[0-9]/.test(c) ? 'Digit' + c : 'Key' + c, c, 'main'));
}

const FUNCTION_KEYS: KeySpec[] = Array.from({ length: 12 }, (_, i) =>
  key('F' + (i + 1), 'F' + (i + 1), 'function'),
);

const ARROWS: KeySpec[] = [
  key('ArrowUp', '↑', 'arrows', { name: '上方向键 ↑' }),
  key('ArrowLeft', '←', 'arrows', { name: '左方向键 ←' }),
  key('ArrowDown', '↓', 'arrows', { name: '下方向键 ↓' }),
  key('ArrowRight', '→', 'arrows', { name: '右方向键 →' }),
];

const NAVIGATION: KeySpec[] = [
  key('PrintScreen', 'PrtSc', 'navigation', { name: 'Print Screen' }),
  key('ScrollLock', 'ScrLk', 'navigation', { name: 'Scroll Lock' }),
  key('Pause', 'Pause', 'navigation', { name: 'Pause / Break' }),
  key('Insert', 'Ins', 'navigation', { name: 'Insert' }),
  key('Home', 'Home', 'navigation', { name: 'Home' }),
  key('PageUp', 'PgUp', 'navigation', { name: 'Page Up' }),
  key('Delete', 'Del', 'navigation', { name: 'Delete' }),
  key('End', 'End', 'navigation', { name: 'End' }),
  key('PageDown', 'PgDn', 'navigation', { name: 'Page Down' }),
];

const NUMPAD: KeySpec[] = [
  key('NumLock', 'Num', 'numpad', { name: '数字区 NumLock' }),
  key('NumpadDivide', '/', 'numpad', { name: '数字区 /' }),
  key('NumpadMultiply', '×', 'numpad', { name: '数字区 ×' }),
  key('NumpadSubtract', '−', 'numpad', { name: '数字区 −' }),
  key('Numpad7', '7', 'numpad', { name: '数字区 7' }),
  key('Numpad8', '8', 'numpad', { name: '数字区 8' }),
  key('Numpad9', '9', 'numpad', { name: '数字区 9' }),
  key('NumpadAdd', '+', 'numpad', { name: '数字区 +' }),
  key('Numpad4', '4', 'numpad', { name: '数字区 4' }),
  key('Numpad5', '5', 'numpad', { name: '数字区 5' }),
  key('Numpad6', '6', 'numpad', { name: '数字区 6' }),
  key('Numpad1', '1', 'numpad', { name: '数字区 1' }),
  key('Numpad2', '2', 'numpad', { name: '数字区 2' }),
  key('Numpad3', '3', 'numpad', { name: '数字区 3' }),
  key('NumpadEnter', '↵', 'numpad', { name: '数字区 Enter' }),
  key('Numpad0', '0', 'numpad', { name: '数字区 0' }),
  key('NumpadDecimal', '.', 'numpad', { name: '数字区 .' }),
];

function buildRows(platform: KeyboardPlatform): KeySpec[][] {
  const win = platform === 'windows';
  return [
    [key('Escape', 'Esc', 'function', { name: 'Esc', weight: win ? 1 : 1.5 }), ...FUNCTION_KEYS],
    [
      key('Backquote', '~', 'main', { name: '` / ~' }),
      ...chars('1234567890'),
      key('Minus', '−', 'main', { name: '− / _' }),
      key('Equal', '=', 'main', { name: '= / +' }),
      key('Backspace', win ? 'Backspace' : 'delete', 'main', {
        name: win ? 'Backspace' : 'Delete',
        weight: 2,
      }),
    ],
    [
      key('Tab', win ? 'Tab' : 'tab', 'main', { name: 'Tab', weight: 1.5 }),
      ...chars('QWERTYUIOP'),
      key('BracketLeft', '[', 'main'),
      key('BracketRight', ']', 'main'),
      key('Backslash', '\\', 'main', { weight: 1.5 }),
    ],
    [
      key('CapsLock', 'Caps', 'modifier', { name: 'Caps Lock', weight: 1.8 }),
      ...chars('ASDFGHJKL'),
      key('Semicolon', ';', 'main'),
      key('Quote', "'", 'main'),
      key('Enter', win ? 'Enter' : 'return', 'main', {
        name: win ? 'Enter' : 'Return',
        weight: 2.2,
      }),
    ],
    [
      key('ShiftLeft', 'Shift', 'modifier', { name: '左 Shift', weight: 2.25 }),
      ...chars('ZXCVBNM'),
      key('Comma', ',', 'main'),
      key('Period', '.', 'main'),
      key('Slash', '/', 'main'),
      key('ShiftRight', 'Shift', 'modifier', { name: '右 Shift', weight: 2.75 }),
    ],
    win
      ? [
          key('ControlLeft', 'Ctrl', 'modifier', { name: '左 Ctrl', weight: 1.25 }),
          key('MetaLeft', 'Win', 'modifier', { name: '左 Win', weight: 1.25 }),
          key('AltLeft', 'Alt', 'modifier', { name: '左 Alt', weight: 1.25 }),
          key('Space', '空格', 'main', { name: '空格', weight: 6.25 }),
          key('AltRight', 'Alt', 'modifier', { name: '右 Alt', weight: 1.25 }),
          key('MetaRight', 'Win', 'modifier', { name: '右 Win', weight: 1.25 }),
          key('ContextMenu', 'Menu', 'modifier', { name: '菜单键', weight: 1.25 }),
          key('ControlRight', 'Ctrl', 'modifier', { name: '右 Ctrl', weight: 1.25 }),
        ]
      : [
          key('Fn', 'fn', 'modifier', { name: 'Fn', weight: 1 }),
          key('ControlLeft', '⌃', 'modifier', { subLabel: 'ctrl', name: 'Control (⌃)', weight: 1 }),
          key('AltLeft', '⌥', 'modifier', { subLabel: 'opt', name: '左 Option (⌥)', weight: 1 }),
          key('MetaLeft', '⌘', 'modifier', { subLabel: 'cmd', name: '左 Command (⌘)', weight: 1.4 }),
          key('Space', '空格', 'main', { name: '空格', weight: 5 }),
          key('MetaRight', '⌘', 'modifier', { subLabel: 'cmd', name: '右 Command (⌘)', weight: 1.4 }),
          key('AltRight', '⌥', 'modifier', { subLabel: 'opt', name: '右 Option (⌥)', weight: 1 }),
        ],
  ];
}

function createLayout(id: KeyboardLayoutId): KeyboardLayoutConfig {
  const platform: KeyboardPlatform = id === 'mac-compact' ? 'mac' : 'windows';
  const rows = buildRows(platform);
  const hasNav = platform === 'windows';
  const hasPad = id === 'win-104';
  const macArrows = platform === 'mac';
  const label =
    id === 'mac-compact' ? 'Mac 紧凑键盘' : id === 'win-87' ? 'Windows 87 键' : 'Windows 104 键';
  const allKeys = [
    ...rows.flat(),
    ...(hasNav ? NAVIGATION : []),
    ...ARROWS,
    ...(hasPad ? NUMPAD : []),
  ];
  return {
    id,
    platform,
    label,
    rows,
    nav: hasNav ? NAVIGATION : [],
    arrows: ARROWS,
    pad: hasPad ? NUMPAD : [],
    hasNav,
    hasPad,
    macArrows,
    allKeys,
    byCode: new Map(allKeys.map((k) => [k.code, k])),
  };
}

const LAYOUTS: Record<KeyboardLayoutId, KeyboardLayoutConfig> = {
  'mac-compact': createLayout('mac-compact'),
  'win-87': createLayout('win-87'),
  'win-104': createLayout('win-104'),
};

const EXTRA_FALLBACK_KEYS: ReadonlyMap<string, KeySpec> = new Map([
  ...NAVIGATION.map((k) => [k.code, k] as const),
  ...NUMPAD.map((k) => [k.code, k] as const),
  ['ControlRight', key('ControlRight', '⌃', 'modifier', { name: '右 Control (⌃)' })],
  ['ContextMenu', key('ContextMenu', 'Menu', 'modifier', { name: '菜单键' })],
  ['Fn', key('Fn', 'fn', 'modifier', { name: 'Fn' })],
]);

export function getKeyboardLayout(id: KeyboardLayoutId): KeyboardLayoutConfig {
  return LAYOUTS[id];
}

export function defaultLayoutId(platform: KeyboardPlatform): KeyboardLayoutId {
  return platform === 'windows' ? 'win-104' : 'mac-compact';
}

export function resolveKeySpec(code: string, layout: KeyboardLayoutConfig): KeySpec {
  const direct = layout.byCode.get(code) ?? EXTRA_FALLBACK_KEYS.get(code);
  if (direct) return direct;
  const label = code.replace(/^(Key|Digit)/, '');
  return key(code, label, 'main', { name: label });
}

export function computeHeatLevel(count: number, peak: number): HeatLevel {
  if (count <= 0 || peak <= 0) return 0;
  const scaled = Math.ceil(Math.sqrt(count / peak) * 4);
  return Math.max(1, Math.min(4, scaled)) as HeatLevel;
}

export function formatShare(count: number, total: number): string {
  if (count <= 0 || total <= 0) return '0%';
  const pct = (count / total) * 100;
  if (pct < 0.1) return '< 0.1%';
  return (pct >= 10 ? pct.toFixed(1) : pct.toFixed(1)).replace(/\.0$/, '') + '%';
}

export interface RankedKey {
  spec: KeySpec;
  count: number;
  share: string;
  level: HeatLevel;
  rank: number;
}

export interface KeyHeatSummary {
  total: number;
  peak: number;
  activeKeys: number;
  topKeys: RankedKey[];
  rankByCode: ReadonlyMap<string, number>;
  extraKeys: KeySpec[];
}

export function computeKeySummary(heat: Counter, layout: KeyboardLayoutConfig): KeyHeatSummary {
  const entries = Object.entries(heat)
    .filter(([, n]) => typeof n === 'number' && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  let total = 0;
  let peak = 0;
  for (const [, n] of entries) {
    total += n;
    if (n > peak) peak = n;
  }

  const rankByCode = new Map<string, number>();
  const topKeys: RankedKey[] = [];
  entries.forEach(([code, count], idx) => {
    const rank = idx + 1;
    rankByCode.set(code, rank);
    if (topKeys.length < 5) {
      topKeys.push({
        spec: resolveKeySpec(code, layout),
        count,
        share: formatShare(count, total),
        level: computeHeatLevel(count, peak),
        rank,
      });
    }
  });

  const extraKeys = entries
    .filter(([code]) => !layout.byCode.has(code))
    .map(([code]) => resolveKeySpec(code, layout));

  return {
    total,
    peak,
    activeKeys: entries.length,
    topKeys,
    rankByCode,
    extraKeys,
  };
}

const SHORTCUT_NAMES: Record<string, string> = {
  KeyC: '复制',
  KeyV: '粘贴',
  KeyZ: '撤销',
  KeyS: '保存',
  KeyF: '查找',
  KeyX: '剪切',
  KeyA: '全选',
  KeyN: '新建',
  KeyW: '关闭',
  KeyK: '命令面板',
  KeyB: '切换侧栏',
};

const CORE_SHORTCUT_ORDER = ['KeyC', 'KeyV', 'KeyZ', 'KeyS', 'KeyF', 'KeyX'] as const;

export interface ShortcutRow {
  code: string;
  comboLabel: string;
  actionName: string;
  count: number;
  share: string;
  ratio: number;
}

export interface ShortcutSummary {
  total: number;
  items: ShortcutRow[];
}

export function formatShortcutCombo(code: string, platform: KeyboardPlatform): string {
  const suffix = code.startsWith('Key') ? code.slice(3) : code.startsWith('Digit') ? code.slice(5) : code;
  return (platform === 'windows' ? 'Ctrl + ' : '⌘ ') + suffix;
}

export function computeShortcutSummary(
  combos: Counter,
  platform: KeyboardPlatform,
): ShortcutSummary {
  const known = new Set<string>(CORE_SHORTCUT_ORDER);
  for (const [code, n] of Object.entries(combos)) {
    if (typeof n === 'number' && n > 0) known.add(code);
  }
  const codes = Array.from(known).sort(
    (a, b) => (combos[b] ?? 0) - (combos[a] ?? 0) || a.localeCompare(b),
  );
  const total = codes.reduce((sum, code) => sum + (combos[code] ?? 0), 0);
  const peak = Math.max(1, ...codes.map((code) => combos[code] ?? 0));
  const items: ShortcutRow[] = codes
    .filter((code) => (combos[code] ?? 0) > 0 || (CORE_SHORTCUT_ORDER as readonly string[]).includes(code))
    .slice(0, 8)
    .map((code) => {
      const count = combos[code] ?? 0;
      return {
        code,
        comboLabel: formatShortcutCombo(code, platform),
        actionName: SHORTCUT_NAMES[code] ?? '常用组合键',
        count,
        share: formatShare(count, total),
        ratio: total > 0 ? count / peak : 0,
      };
    });
  return { total, items };
}
