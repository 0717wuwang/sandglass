import type { Counter, DeviceDay } from '../../platform/screenTime';
import type { KeyboardLayoutId, KeyboardPlatform } from './keyboardLayout';

const BASE_KEY_WEIGHTS: ReadonlyArray<[string, number]> = [
  ['Space', 340],
  ['KeyE', 186],
  ['Backspace', 152],
  ['KeyA', 144],
  ['KeyN', 132],
  ['KeyI', 128],
  ['KeyS', 124],
  ['KeyT', 118],
  ['KeyO', 112],
  ['Enter', 106],
  ['MetaLeft', 98],
  ['ControlLeft', 96],
  ['ShiftLeft', 92],
  ['KeyR', 88],
  ['KeyC', 82],
  ['KeyH', 76],
  ['KeyL', 74],
  ['KeyD', 70],
  ['KeyU', 68],
  ['KeyG', 62],
  ['KeyV', 58],
  ['KeyM', 54],
  ['KeyP', 49],
  ['KeyW', 45],
  ['KeyF', 44],
  ['KeyB', 41],
  ['KeyK', 38],
  ['KeyY', 36],
  ['KeyZ', 32],
  ['Tab', 30],
  ['Period', 29],
  ['Comma', 27],
  ['KeyX', 21],
  ['KeyJ', 19],
  ['KeyQ', 14],
  ['ArrowDown', 34],
  ['ArrowUp', 28],
  ['ArrowLeft', 22],
  ['ArrowRight', 24],
  ['Escape', 26],
  ['Digit1', 22],
  ['Digit2', 19],
  ['Digit3', 16],
  ['Digit0', 18],
  ['Slash', 15],
  ['Minus', 12],
  ['Equal', 11],
  ['Semicolon', 10],
  ['AltLeft', 25],
  ['AltRight', 9],
  ['MetaRight', 14],
  ['CapsLock', 6],
  ['Fn', 8],
  ['BracketLeft', 9],
  ['BracketRight', 9],
  ['Delete', 17],
  ['Home', 8],
  ['End', 9],
  ['PageDown', 13],
  ['PageUp', 11],
  ['Numpad0', 21],
  ['Numpad1', 16],
  ['Numpad2', 14],
  ['Numpad3', 12],
  ['Numpad5', 11],
  ['NumpadEnter', 15],
];

const BASE_COMBOS: ReadonlyArray<[string, number]> = [
  ['KeyC', 48],
  ['KeyV', 44],
  ['KeyZ', 23],
  ['KeyS', 21],
  ['KeyF', 14],
  ['KeyX', 8],
];

const HOURLY_PROFILE = [
  0, 0, 0, 0, 0, 0, 0, 0, 42, 165, 290, 240, 88, 64, 215, 345, 310, 260, 145, 95, 190, 230, 120, 28,
];

function hashDate(date: string): number {
  let h = 2166136261;
  for (let i = 0; i < date.length; i++) {
    h ^= date.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

export function previewKeyboardOverride(): { platform: KeyboardPlatform; layoutId: KeyboardLayoutId } | undefined {
  if (typeof window === 'undefined') return undefined;
  const kb = new URLSearchParams(window.location.search).get('kb');
  if (kb === 'mac') return { platform: 'mac', layoutId: 'mac-compact' };
  if (kb === 'win87') return { platform: 'windows', layoutId: 'win-87' };
  if (kb === 'win104') return { platform: 'windows', layoutId: 'win-104' };
  return undefined;
}

export function previewDeviceDays(dates: string[]): DeviceDay[] {
  return dates.map((date) => {
    const seed = hashDate(date);
    const scale = 0.72 + (seed % 56) / 100;
    const keys = HOURLY_PROFILE.map((n, h) => (n ? Math.round(n * scale * (0.85 + ((seed + h * 17) % 30) / 100)) : 0));
    const clicks = keys.map((n, h) => (n ? Math.round(n * (0.34 + ((seed + h * 7) % 12) / 100)) : 0));
    const scroll = keys.map((n) => (n ? Math.round(n * 0.65) : 0));
    const travel = keys.map((n) => (n ? Math.round(n * 420) : 0));
    return {
      date,
      apps: {
        540: { 'VS Code': 42, Safari: 18 },
        600: { 'VS Code': 50, Sandglass: 10 },
        900: { Figma: 45, Sandglass: 15 },
        960: { 'VS Code': 52, Terminal: 8 },
      },
      keys,
      clicks,
      scroll,
      travel,
      keyHeat: {},
      combos: {},
      mouseUnavailable: false,
      keyboardUnavailable: false,
      keymapUnavailable: false,
    };
  });
}

export function previewKeyAggregate(dates: string[], platform: KeyboardPlatform): { heat: Counter; combos: Counter } {
  const heat: Counter = Object.create(null);
  const combos: Counter = Object.create(null);
  for (const date of dates) {
    const seed = hashDate(date);
    const scale = 0.75 + (seed % 50) / 100;
    for (const [code, base] of BASE_KEY_WEIGHTS) {
      if (platform === 'mac' && (code.startsWith('Numpad') || code === 'Delete' || code === 'Home' || code === 'End' || code === 'PageUp' || code === 'PageDown')) {
        continue;
      }
      if (platform === 'windows' && code === 'Fn') continue;
      const jitter = 0.8 + ((seed + code.length * 13 + code.charCodeAt(0)) % 40) / 100;
      const value = Math.max(1, Math.round(base * scale * jitter));
      heat[code] = (heat[code] ?? 0) + value;
    }
    for (const [code, base] of BASE_COMBOS) {
      const jitter = 0.8 + ((seed + code.charCodeAt(3) * 11) % 40) / 100;
      combos[code] = (combos[code] ?? 0) + Math.max(1, Math.round(base * scale * jitter));
    }
  }
  return { heat, combos };
}
