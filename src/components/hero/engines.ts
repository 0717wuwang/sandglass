/**
 * 高分辨率细点阵主视觉引擎（流沙 / 潮汐 / 星轨 / 墨稿）。
 *
 * 一切都在一张方形点阵上采样绘制：每个格子要么空，要么画一个小方点（保留像素基因）。
 * 引擎状态（沙粒、气泡、卫星相位）只存在引擎实例里，与画布尺寸无关（坐标均为 [-1, 1] 归一化），
 * 因此同一个实例可以在首页意境态的大画布与推进态的小画布之间无缝延续。
 */
import type { MotifKey } from '../../domain/types';

export interface SandPalette {
  sand: [string, string, string, string];
  glass: string;
  cap: string;
  faint: string;
  spark: string;
}
export interface TidePalette {
  water: [string, string, string, string, string];
  foam: string;
  rim: string;
  mist: string;
}
export interface MeridianPalette {
  planet: [string, string, string, string, string];
  orbit: string;
  star: string;
  trail: string;
}
export interface InkPalette { solid: string; draft: string }
export type HeroPalette = SandPalette | TidePalette | MeridianPalette | InkPalette;

export interface Satellite {
  color: string;
  /** 0..1+，今日投入权重（决定亮度 / 尺寸） */
  weight: number;
  /** 0..1，近期活跃度（决定转速） */
  activity: number;
}

export interface HeroInput {
  running: boolean;
  paused?: boolean;
  reducedMotion?: boolean;
  /** 0..1，今日累计或当前专注轮次 */
  progress: number;
  palette: HeroPalette;
  satellites: Satellite[];
}

const hash = (i: number, j: number) => {
  const s = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export class DotCanvas {
  private ctx: CanvasRenderingContext2D;
  private buckets = new Map<string, Path2D>();
  size = 0;
  N = 48;
  p = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  /** cssSize：CSS 像素边长；dpr：设备像素比 */
  resize(cssSize: number, dpr: number) {
    const device = Math.max(24, Math.round(cssSize * dpr));
    // 宽高都要比：画布默认是 300×150，若目标恰好 300 只比宽度会漏掉高度，下半截被裁掉
    if (this.canvas.width !== device || this.canvas.height !== device) {
      this.canvas.width = device;
      this.canvas.height = device;
    }
    this.size = device;
    // 约 3.4 CSS 像素一个点：大画布细腻，小画布仍可辨认
    this.N = Math.max(24, Math.min(96, Math.round(cssSize / 3.4)));
    this.p = device / this.N;
  }

  begin() {
    this.buckets.clear();
  }

  dot(i: number, j: number, color: string, scale = 0.64) {
    if (i < 0 || j < 0 || i >= this.N || j >= this.N) return;
    let path = this.buckets.get(color);
    if (!path) {
      path = new Path2D();
      this.buckets.set(color, path);
    }
    const s = this.p * Math.max(0.2, scale);
    const o = (this.p - s) / 2;
    path.rect(i * this.p + o, j * this.p + o, s, s);
  }

  end() {
    this.ctx.clearRect(0, 0, this.size, this.size);
    for (const [color, path] of this.buckets) {
      this.ctx.fillStyle = color;
      this.ctx.fill(path);
    }
  }

  u(i: number) {
    return ((i + 0.5) / this.N) * 2 - 1;
  }

  cell(u: number) {
    return Math.floor(((u + 1) / 2) * this.N);
  }
}

export interface HeroEngine {
  draw(d: DotCanvas, t: number, input: HeroInput): void;
  burst(): void;
  readonly bursting: boolean;
}

// ------------------------------------------------------------------ 流沙
class SandEngine implements HeroEngine {
  private grains: Array<{ u: number; v: number; vv: number; amount: number }> = [];
  private previous: { progress: number; time: number } | null = null;
  private sparks: Array<{ u: number; v: number; vu: number; vv: number; life: number }> = [];
  private peak = 0.5;
  get bursting() { return this.sparks.length > 0; }

  burst() {
    for (let k = 0; k < 46; k++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
      const sp = 0.012 + Math.random() * 0.022;
      this.sparks.push({ u: (Math.random() - 0.5) * 0.06, v: this.peak - 0.02, vu: Math.cos(a) * sp, vv: Math.sin(a) * sp, life: 1 });
    }
  }

  draw(d: DotCanvas, t: number, input: HeroInput) {
    const pal = input.palette as SandPalette;
    const p = Math.max(0, Math.min(1, input.progress));
    const previous = this.previous;
    this.previous = { progress: p, time: t };
    const dt = previous ? t - previous.time : 0;
    const released = previous ? p - previous.progress : 0;
    const pileAt = (settled: number, u: number) => 0.84 - 0.77 * settled + Math.abs(u) * (0.95 - 0.45 * settled);
    let falling = 0;
    if (input.reducedMotion || (!input.running && !input.paused) || released < 0 || dt < 0 || dt > 0.25) {
      // 换轮、结束或离屏后回来时，直接按计时进度还原沙量。
      this.grains = [];
    } else {
      if (input.running && released > 0) {
        this.grains.push({ u: (Math.random() - 0.5) * 0.06, v: 0, vv: 0.14 + Math.random() * 0.1, amount: released });
      }
      const unsettled = this.grains.reduce((sum, grain) => sum + grain.amount, 0);
      this.grains = this.grains.filter((grain) => {
        if (input.running && dt > 0) {
          grain.vv += 1.55 * dt;
          grain.v += grain.vv * dt;
          grain.u += (Math.random() - 0.5) * dt * 0.12;
          if (grain.v >= pileAt(p - unsettled, grain.u)) return false;
        }
        falling += grain.amount;
        return true;
      });
    }
    const settled = Math.max(0, p - falling);
    if (input.reducedMotion) this.sparks = [];
    const N = d.N;
    const w = (v: number) => {
      const a = Math.abs(v);
      if (a > 0.84) return 0;
      return 0.055 + 0.53 * Math.pow(a / 0.84, 0.82);
    };
    const topSurf = -0.84 * Math.pow(1 - p, 1 / 1.7);
    const pile = (u: number) => pileAt(settled, u);
    const cellW = 2 / N;
    const animateSand = !input.paused && !input.reducedMotion;
    this.peak = pile(0);

    d.begin();
    for (let j = 0; j < N; j++) {
      const v = d.u(j);
      const av = Math.abs(v);
      const wv = w(v);
      for (let i = 0; i < N; i++) {
        const u = d.u(i);
        const au = Math.abs(u);
        if (av >= 0.86 && av < 0.93 && au < 0.64) {
          d.dot(i, j, pal.cap, 0.78);
          continue;
        }
        if (av < 0.86 && Math.abs(au - wv - cellW * 0.6) < cellW * 0.55) {
          d.dot(i, j, pal.glass, 0.52);
          continue;
        }
        if (au >= wv) {
          if ((i + j) % 4 === 0 && av < 0.95 && au < 0.95) d.dot(i, j, pal.faint, 0.4);
          continue;
        }
        let isSand = false;
        if (v < -0.025) {
          const dip = 0.06 * p * (1 - p) * Math.max(0, 1 - au / 0.28);
          isSand = p < 1 && v > topSurf + dip;
        } else if (v > 0.02) {
          isSand = settled > 0 && v > pile(u);
        }
        if (!isSand) continue;
        const h = hash(i, j);
        const shimmer = animateSand && hash(j, i) < 0.07 ? Math.floor(t * (input.running ? 6 : 2) + h * 9) : 0;
        const surfaceBand = v < 0 ? v - topSurf < 0.05 : v - pile(u) < 0.05;
        const tone = surfaceBand ? 0 : (Math.floor(h * 4) + shimmer) % 4;
        d.dot(i, j, pal.sand[tone], 0.7);
      }
    }

    if (animateSand && !input.running && p < 1) {
      // 待机落沙只画在沙丘上方，不进入计时产生的沙量。
      for (let i = 0; i < 3; i++) {
        const phase = (t * 0.75 + i / 3) % 1;
        const u = (i - 1) * 0.035 + 0.012 * Math.sin(phase * 2.6 + i);
        const v = Math.min(0.8, pile(u) - cellW / 2) * phase ** 2;
        d.dot(d.cell(u), d.cell(v), pal.sand[3], 0.56);
      }
    }
    for (const grain of this.grains) d.dot(d.cell(grain.u), d.cell(grain.v), pal.sand[3], 0.72);
    this.sparks = this.sparks.filter((b) => {
      b.vv += 0.0011;
      b.u += b.vu;
      b.v += b.vv;
      b.life -= 0.012;
      if (b.life <= 0 || b.v > pile(b.u)) return false;
      d.dot(d.cell(b.u), d.cell(b.v), b.life > 0.5 ? pal.spark : pal.sand[0], 0.78);
      return true;
    });
    d.end();
  }
}

// ------------------------------------------------------------------ 潮汐
class TideEngine implements HeroEngine {
  private bubbles: Array<{ u: number; v: number; sp: number }> = [];
  private ripples: Array<{ r: number; life: number }> = [];
  get bursting() { return this.ripples.length > 0; }

  burst() {
    this.ripples.push({ r: 0.02, life: 1 }, { r: -0.12, life: 1.2 });
  }

  draw(d: DotCanvas, t: number, input: HeroInput) {
    const pal = input.palette as TidePalette;
    const N = d.N;
    const p = Math.max(0, Math.min(1, input.progress));
    const R = 0.88;
    const level = R - p * (2 * R);
    const amp = input.reducedMotion ? 0 : input.running ? 1.5 : 0.65;
    const surf = (u: number) =>
      level + amp * (0.032 * Math.sin(u * 5.2 + t * 1.25) + 0.018 * Math.sin(u * 11.5 - t * 2.05) + 0.008 * Math.sin(u * 23 + t * 3.3));
    const cellW = 2 / N;
    const surface = Array.from({ length: N }, (_, i) => surf(d.u(i)));
    if (!p || input.reducedMotion) {
      this.bubbles = [];
      this.ripples = [];
    }

    d.begin();
    for (let j = 0; j < N; j++) {
      const v = d.u(j);
      for (let i = 0; i < N; i++) {
        const u = d.u(i);
        const r = Math.hypot(u, v);
        if (Math.abs(r - R) < cellW * 0.6) {
          if ((i + j) % 2 === 0) d.dot(i, j, pal.rim, 0.55);
          continue;
        }
        if (r > R - cellW) continue;
        const sv = surface[i];
        if (p > 0 && (p === 1 || v >= sv)) {
          const depth = v - sv;
          if (depth < cellW * 1.2) {
            d.dot(i, j, pal.foam, 0.62);
            continue;
          }
          const caustic = Math.sin(u * 9 + t * 0.9) * Math.sin(v * 7.5 - t * 0.7 + u * 2);
          let idx = Math.min(4, Math.floor(depth * 3.2 + 0.6));
          idx = Math.max(0, Math.min(4, idx - (caustic > 0.55 ? 1 : 0)));
          let lit = false;
          for (const rp of this.ripples) {
            if (rp.r > 0 && Math.abs(Math.hypot(u, (v - level) * 1.8) - rp.r) < 0.035) lit = true;
          }
          d.dot(i, j, lit ? pal.foam : pal.water[idx], caustic > 0.55 ? 0.72 : 0.6);
        } else if (!input.reducedMotion && v > R - 0.18 && r >= R - cellW * 1.6) {
          // 水位很低时让波纹贴着底部流动，填充仍由基准水位决定。
          const intensity = (1 + Math.sin(u * 15 - t * 2.1)) / 2;
          d.dot(i, j, pal.water[2], 0.28 + 0.16 * intensity);
        } else {
          if (hash(i, Math.floor(j + t * 0.6)) < 0.06) d.dot(i, j, pal.mist, 0.42);
          for (const rp of this.ripples) {
            if (rp.r > 0 && Math.abs(v - sv) < 0.09 && Math.abs(Math.abs(u) - rp.r) < 0.03) d.dot(i, j, pal.foam, 0.6);
          }
        }
      }
    }
    if (p > 0 && input.running && !input.reducedMotion && Math.random() < 0.35) {
      this.bubbles.push({ u: (Math.random() - 0.5) * 1.3, v: 0.86, sp: 0.004 + Math.random() * 0.006 });
    }
    this.bubbles = this.bubbles.filter((b) => {
      b.v -= b.sp;
      b.u += Math.sin(t * 3 + b.v * 20) * 0.002;
      if (b.v < surf(b.u) + 0.03 || Math.hypot(b.u, b.v) > R - 0.05) return false;
      d.dot(d.cell(b.u), d.cell(b.v), pal.foam, 0.5);
      return true;
    });
    this.ripples = this.ripples.filter((rp) => {
      rp.r += 0.012;
      rp.life -= 0.011;
      return rp.life > 0 && rp.r < 1.1;
    });
    d.end();
  }
}

// ------------------------------------------------------------------ 星轨
interface Orbit {
  a: number;
  b: number;
  rot: number;
  phase: number;
}

class MeridianEngine implements HeroEngine {
  private stars = Array.from({ length: 70 }, () => ({
    u: Math.random() * 2 - 1,
    v: Math.random() * 2 - 1,
    ph: Math.random() * 6.28,
    sp: 0.6 + Math.random() * 1.6,
  }));
  private meteor: { u: number; v: number; life: number } | null = null;
  private flash = 0;
  get bursting() { return this.meteor !== null || this.flash > 0; }
  /** 每颗卫星累计相位：转速变化时不跳变 */
  private angles: number[] = [];
  private lastT = 0;

  burst() {
    this.meteor = { u: -1.05, v: -0.7, life: 1 };
    this.flash = 1;
  }

  private orbit(k: number): Orbit {
    return { a: 0.46 + k * 0.12, b: 0.15 + k * 0.042, rot: -0.42 + k * 0.17, phase: k * 1.7 };
  }

  private pos(o: Orbit, th: number) {
    const x = o.a * Math.cos(th);
    const y = o.b * Math.sin(th);
    return {
      u: x * Math.cos(o.rot) - y * Math.sin(o.rot),
      v: x * Math.sin(o.rot) + y * Math.cos(o.rot),
      front: Math.sin(th) > 0,
    };
  }

  draw(d: DotCanvas, t: number, input: HeroInput) {
    const pal = input.palette as MeridianPalette;
    const N = d.N;
    const PR = 0.3;
    const speedMul = input.running ? 1.7 : 1;
    const dt = this.lastT === 0 ? 0 : Math.min(0.2, t - this.lastT);
    this.lastT = t;
    const sats = input.satellites.slice(0, 5);
    const orbits = sats.map((_, k) => this.orbit(k));
    sats.forEach((s, k) => {
      if (this.angles[k] === undefined) this.angles[k] = orbits[k].phase;
      this.angles[k] += dt * (0.18 + s.activity * 0.5) * speedMul;
    });
    const occluded = (u: number, v: number) => Math.hypot(u, v) < PR;

    d.begin();
    for (const st of this.stars) {
      const b = 0.5 + 0.5 * Math.sin(t * st.sp + st.ph);
      if (b > 0.35 && Math.hypot(st.u, st.v) > PR + 0.05) d.dot(d.cell(st.u), d.cell(st.v), pal.star, 0.28 + b * 0.32);
    }
    const drawOrbit = (o: Orbit, front: boolean) => {
      const steps = Math.round(o.a * N * 2.4);
      for (let k = 0; k < steps; k += 2) {
        const q = this.pos(o, (k / steps) * Math.PI * 2);
        if (q.front !== front) continue;
        if (!front && occluded(q.u, q.v)) continue;
        d.dot(d.cell(q.u), d.cell(q.v), pal.orbit, 0.45);
      }
    };
    orbits.forEach((o) => drawOrbit(o, false));

    const L = [-0.55, -0.55, 0.63];
    for (let j = 0; j < N; j++) {
      const v = d.u(j);
      for (let i = 0; i < N; i++) {
        const u = d.u(i);
        const r2 = (u * u + v * v) / (PR * PR);
        if (r2 > 1) continue;
        const z = Math.sqrt(1 - r2);
        const nx = u / PR;
        const ny = v / PR;
        const shade = Math.max(0, nx * L[0] + ny * L[1] + z * L[2]);
        const lat = Math.asin(Math.max(-1, Math.min(1, ny)));
        const lon = Math.atan2(nx, z) + t * 0.22 * speedMul;
        const band = Math.sin(lat * 9 + 0.7 * Math.sin(lon * 2.3));
        const idx = Math.max(0, Math.min(4, Math.round(shade * 3.4 + band * 0.55 + this.flash * 1.2)));
        d.dot(i, j, pal.planet[idx], 0.66);
      }
    }
    orbits.forEach((o) => drawOrbit(o, true));

    sats.forEach((s, k) => {
      const o = orbits[k];
      const th = this.angles[k];
      for (let tr = 9; tr >= 0; tr--) {
        if (tr !== 0 && tr % 2) continue;
        const q = this.pos(o, th - tr * 0.05);
        if (!q.front && occluded(q.u, q.v)) continue;
        if (tr === 0) {
          const w = Math.min(1.4, s.weight);
          d.dot(d.cell(q.u), d.cell(q.v), s.color, 0.7 + Math.min(1, w) * 0.3);
          if (w > 0.6) {
            d.dot(d.cell(q.u) + 1, d.cell(q.v), s.color, 0.6);
            d.dot(d.cell(q.u), d.cell(q.v) + 1, s.color, 0.6);
          }
        } else {
          d.dot(d.cell(q.u), d.cell(q.v), pal.orbit, 0.5 - tr * 0.035);
        }
      }
    });
    if (this.meteor) {
      const m = this.meteor;
      m.u += 0.045;
      m.v += 0.022;
      m.life -= 0.02;
      for (let k = 0; k < 14; k++) d.dot(d.cell(m.u - k * 0.025), d.cell(m.v - k * 0.0125), k < 2 ? pal.trail : pal.star, 0.75 - k * 0.04);
      if (m.life <= 0 || m.u > 1.2) this.meteor = null;
    }
    this.flash = Math.max(0, this.flash - 0.03);
    d.end();
  }
}

// 墨稿：山形用网点疏密区分远近，从左到右按进度加深墨色。
class InkEngine implements HeroEngine {
  private sweep = -1;
  private last?: { canvas: DotCanvas; size: number; step: number; palette: HeroPalette };
  get bursting() { return this.sweep >= 0; }
  burst() { this.sweep = 0; }

  draw(d: DotCanvas, time: number, input: HeroInput) {
    const { palette, progress, reducedMotion, paused } = input;
    const ink = palette as InkPalette;
    const n = d.N;
    const step = Math.round(Math.max(0, Math.min(1, progress)) * n);
    if (reducedMotion || paused) this.sweep = -1;
    if (this.sweep === 0) this.sweep = time + 0.55;
    const wave = this.sweep > time ? 1 - (this.sweep - time) / 0.55 : -1;
    if (wave < 0) this.sweep = -1;
    // 小卡、暂停及进度未跨过下一列时保持原画布。
    if (this.last?.canvas === d && this.last.size === d.size && this.last.step === step && this.last.palette === palette && wave < 0) return;
    this.last = wave < 0 ? { canvas: d, size: d.size, step, palette } : undefined;
    d.begin();
    const margin = Math.round(n * 0.08);
    for (let i = margin; i < n - margin; i++) {
      const x = (i - margin) / (n - 2 * margin - 1);
      const ridge = 0.61 - Math.abs(Math.sin(x * 5.7 + 0.4)) * 0.26 + Math.sin(24 * x) * 0.034;
      const middle = 0.53 + 0.13 * Math.sin(x * 5.5 - 0.6) + 0.03 * Math.cos(28 * x);
      const front = 0.7 - Math.sin(x * 6.2 + 1) * 0.09;
      const printed = x < step / n;
      const flash = wave >= 0 && Math.abs(x - wave) < 0.045;
      for (let j = margin; j < n - margin; j++) {
        const y = j / n;
        const sun = ((i / n - 0.65) ** 2 + (y - 0.28) ** 2) < 0.014;
        const tone = y > front ? 3 : y > middle ? 2 : y > ridge ? 1 : sun ? 4 : 0;
        if (!tone || y > 0.83) continue;
        const size = tone === 4 ? 0.94 : 0.24 + tone * 0.2 + hash(i, j) * 0.13;
        d.dot(i, j, flash ? ink.solid : printed || sun ? ink.solid : ink.draft, flash ? 1 : size);
      }
    }
    // 四角套准标记和页脚进度线。
    for (const x of [1, n - 2]) for (const y of [1, n - 2]) {
      for (let k = 0; k < margin; k++) {
        d.dot(x + (x === 1 ? k : -k), y, ink.solid, 0.72);
        if (k) d.dot(x, y + (y === 1 ? k : -k), ink.solid, 0.72);
      }
    }
    for (let i = margin; i < n - margin; i++) {
      const done = i - margin < (n - 2 * margin) * step / n;
      d.dot(i, Math.round(n * 0.89), done ? ink.solid : ink.draft, done ? 0.95 : 0.4);
    }
    d.end();
  }
}

export function createEngine(motif: MotifKey): HeroEngine {
  if (motif === 'ink') return new InkEngine();
  if (motif === 'tide') return new TideEngine();
  if (motif === 'meridian') return new MeridianEngine();
  return new SandEngine();
}

export const HERO_PALETTES: Record<MotifKey, Record<'light' | 'dark', HeroPalette>> = {
  sandglass: {
    light: { sand: ['#d9b27a', '#c8965a', '#b37a3e', '#9b632c'], glass: 'rgba(74,52,26,0.32)', cap: '#3b2f22', faint: 'rgba(74,52,26,0.08)', spark: '#f6e2bd' },
    dark: { sand: ['#a87a46', '#c6935a', '#ddb07a', '#f0cf9e'], glass: 'rgba(241,220,190,0.30)', cap: '#e9dcc6', faint: 'rgba(241,220,190,0.07)', spark: '#fff1d6' },
  },
  tide: {
    light: { water: ['#bfe6df', '#7fcdc3', '#3fa9a2', '#13807d', '#0d5d63'], foam: '#f4fffd', rim: 'rgba(14,60,66,0.22)', mist: 'rgba(14,90,96,0.10)' },
    dark: { water: ['#174a52', '#1f6b70', '#2b9893', '#45cbbf', '#9be9de'], foam: '#e2fffb', rim: 'rgba(150,220,215,0.25)', mist: 'rgba(150,220,215,0.09)' },
  },
  ink: {
    light: { solid: '#40585b', draft: '#899893' },
    dark: { solid: '#bccfc8', draft: '#839592' },
  },
  meridian: {
    light: { planet: ['#c9cbe8', '#9aa0d6', '#6b71c0', '#3b3fb4', '#23266f'], orbit: 'rgba(30,34,90,0.30)', star: 'rgba(30,34,90,0.35)', trail: '#3b3fb4' },
    dark: { planet: ['#1d2148', '#33397a', '#5a62b8', '#8f99ee', '#d6dbff'], orbit: 'rgba(170,182,255,0.32)', star: 'rgba(231,233,246,0.9)', trail: '#e7e9f6' },
  },
};
