import type { DotCanvas, HeroEngine, HeroInput } from './engines';

export interface ForestPalette {
  trees: [string, string, string, string];
  sun: string;
  light: string;
  leaf: string;
}

// 同一片松林由远到近分层，树干固定，风越过山谷时树梢先动。
const pines = [
  [0.05, 0.77, 0.42], [0.32, 0.78, 0.39], [0.71, 0.8, 0.42], [0.96, 0.78, 0.51],
  [0.17, 0.85, 0.7], [0.81, 0.85, 0.63], [0.42, 0.86, 0.31], [0.63, 0.87, 0.24],
];

export class ForestEngine implements HeroEngine {
  private time = 0;
  private last?: number;
  private gust = 0;
  get bursting() { return this.gust > 0; }
  burst() { this.gust = 1; }

  draw(d: DotCanvas, now: number, input: HeroInput) {
    const { running, reducedMotion, paused } = input;
    const p = input.palette as ForestPalette;
    const dt = this.last === undefined ? 0 : Math.min(0.15, Math.max(0, now - this.last));
    this.last = now;
    if (reducedMotion || paused) this.gust = 0;
    else {
      this.gust = Math.max(0, this.gust - dt / 1.4);
      this.time += dt * ((running ? 1.35 : 1) + 2 * this.gust);
    }
    const t = reducedMotion ? 0 : this.time;
    const progress = Math.max(0, Math.min(1, input.progress));
    const n = d.N;
    const sunY = 0.415 - progress * 0.235;
    const wind = Math.sin(t * 1.65);
    d.begin();
    // 光盘随本轮进度升起。远山留出一条向谷底收窄的光路。
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n;
      const dx = x - 0.55;
      const radius = Math.sqrt(Math.max(0, 0.115 ** 2 - dx ** 2));
      for (let j = Math.ceil((sunY - radius) * n); j < (sunY + radius) * n; j++) {
        d.dot(i, j, p.sun, 0.79);
      }
      const ridge = 0.56 - 0.17 * Math.abs(dx) + 0.045 * Math.sin(14 * x) - 0.025 * Math.cos(23 * x);
      const near = 0.81 - 0.35 * Math.abs(dx) + 0.023 * Math.sin(18 * x);
      const edge = 0.925 - 0.38 * dx * dx;
      for (let j = Math.ceil(ridge * n); j < edge * n; j++) {
        const y = j / n;
        const path = Math.abs(dx + 0.045 * Math.sin(27 * y)) < (y - 0.55) * 0.19;
        const layer = y > near ? 1 : 0;
        d.dot(i, j, path && y > 0.57 ? p.light : p.trees[layer], layer ? 0.62 : 0.51);
      }
    }
    pines.forEach(([x, base, h], index) => {
      const sway = (0.022 + this.gust * 0.034) * h * (Math.sin(2.2 * t - 5 * x) + 0.42 * wind);
      const rows = Math.round(h * n);
      for (let j = 0; j <= rows; j++) {
        const v = j / rows;
        const cx = (x + sway * (1 - v) ** 2) * n;
        const y = Math.round(base * n) - rows + j;
        const branch = (v * 5) % 1;
        const width = v < 0.81 ? (0.015 + v * 0.24) * (0.47 + 0.53 * branch) * rows : 0;
        const color = p.trees[index < 4 ? 2 : 3];
        for (let i = -Math.floor(width); i <= width; i++) {
          const lit = Math.sign(i) === Math.sign(0.55 - x) && Math.abs(i) > width * (0.98 - 0.38 * progress);
          d.dot(cx + i, y, lit ? p.leaf : color, index < 4 ? 0.77 : 0.9);
        }
      }
    });
    // 林间落叶随风斜落，完成任务时一阵风吹过树冠。
    if (!reducedMotion) for (let k = 0; k < 9; k++) {
      const v = (t * (0.103 + 0.018 * (k % 4)) + k * 0.618) % 1;
      const x = (k * 0.41 + v * 0.34 + 0.061 * Math.sin(13 * v + k) + 0.06) % 1;
      const size = (0.6 + 0.45 * Math.abs(Math.cos(t * 2.3 + k))) * Math.sin(Math.PI * v);
      d.dot(x * n, v * n * 0.86, k % 2 ? p.sun : p.leaf, size);
      if (n > 48) d.dot(x * n + 0.85, v * n * 0.86 - 0.52, p.leaf, size * 0.64);
    }
    d.end();
  }
}
