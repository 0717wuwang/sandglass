import { MOTIFS } from '../../domain/motifs';
import type { MotifKey, Project } from '../../domain/types';
import type { compareScreen } from './compare';
import { distance, duration, number, timeStory, type Scope, type Totals } from './model';

export interface ReportProps {
  scope: Scope;
  dates: string[];
  data: Totals;
  comparison?: ReturnType<typeof compareScreen>;
  preview: boolean;
  estimatedKeys?: boolean;
}

export interface ReportOptions {
  motif: MotifKey;
  apps: boolean;
  projects: number[];
  inputs: boolean;
  numbers: boolean;
}

const names = { day: '日报', week: '周报', month: '月报' };
const palettes = {
  sandglass: ['#fff7e9', '#352719', '#846b50', '#ad5125', '#f5ab46', '#f2cd90', '#d88a51'],
  tide: ['#eefaf9', '#103b45', '#50737a', '#08797d', '#f6b368', '#a2ddd9', '#56b7bb'],
  forest: ['#f4f7eb', '#203a30', '#587260', '#21624d', '#eac76e', '#b8d3ae', '#659878'],
  meridian: ['#171d36', '#f5f5ff', '#b5bddc', '#b6adff', '#ffdda7', '#323865', '#535496'],
};

function safeName(name: string) {
  return !/(?:[\\/]|:\/\/|[\r\n])/.test(name) && !!name.trim();
}

// Keep the drawing input independent of device records and task content.
export function reportSnapshot({ scope, dates, data, comparison, preview, estimatedKeys }: ReportProps, projects: Pick<Project, 'id' | 'title'>[]) {
  const projectTimes = projects.flatMap(({ id, title }): [string, number][] =>
    safeName(title) ? [[title, data.projectFocus[id] ?? 0]] : []);
  const inputs = ([['keys', '键盘敲击'], ['clicks', '鼠标点击'], ['scroll', '滚动事件'], ['travel', '光标行程']] as const)
    .filter(([field]) => data[field] > 0)
    .map(([field, label]) => ({
      label, bins: data.bins.map(b => b[field]),
      value: field === 'travel' ? distance(data.travel)
        : (field === 'keys' && estimatedKeys ? '约 ' : '') + number(data[field]) + ' 次',
    }));
  const date = scope === 'week' ? dates[0] + ' — ' + dates[6] : dates[0].slice(0, scope === 'month' ? 7 : 10);
  return {
    date, scope, comparison, preview, inputs, focus: data.focus, seconds: data.seconds, overlap: data.overlap,
    bins: data.bins.map(b => b.seconds),
    apps: data.apps.filter(([name]) => safeName(name)).slice(0, 3),
    projects: projectTimes.sort((a, b) => b[1] - a[1]),
  };
}
type Report = ReturnType<typeof reportSnapshot>;

export function renderReport(card: Report, options: ReportOptions) {
  const { motif, numbers } = options;
  const [paper, ink, muted, accent, sun, hill, ridge] = palettes[motif];
  // With only input tracking enabled, give the first recorded metric the full chart.
  const primary = card.seconds ? undefined : card.inputs[0];
  const inputs = primary ? card.inputs.slice(1) : options.inputs ? card.inputs : [];
  const comparison = !primary && numbers && card.comparison?.available !== false ? card.comparison : undefined;
  const focus = numbers && card.focus > 0;
  const sections = [
    { label: '常用应用', rows: options.apps ? card.apps : [] },
    { label: '相关项目', rows: card.projects.filter((_, i) => options.projects.includes(i)), project: true },
  ].filter(s => s.rows.length);
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 1042 + (comparison?.basis ? 48 : 0) + (focus ? 170 : 0) + inputs.length * 86
    + sections.reduce((n, s) => n + 94 + s.rows.length * 55, 0);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const text = (s: string, x: number, y: number, size: number, color = ink, weight = 500, right = false, width = 828) => {
    ctx.font = weight + ' ' + size + 'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillStyle = color;
    ctx.fillText(s, x, y, width);
  };
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const rule = (y: number) => rect(66, y, 828, 2, muted + '42');
  rect(0, 0, 960, canvas.height, paper);
  text('S A N D G L A S S    /    ' + MOTIFS[motif].name, 66, 84, 24, accent, 700);
  text(card.date, 894, 84, 26, muted, 500, true);
  rule(120);
  text((primary ? '键鼠' : '屏幕时间') + names[card.scope] + (card.preview ? ' · 模拟数据' : ''), 66, 191, 34, ink, 600);
  text(numbers ? primary?.value ?? duration(card.seconds) : '时间留下的纹理', 62, 307, numbers ? 92 : 70, ink, 650, false, 650);
  text(numbers ? primary?.label ?? timeStory(card.seconds) : MOTIFS[motif].exportTagline, 66, 374, 28, muted, 500, false, 690);

  // A small pixel landscape extends across the page under the title.
  for (let x = 0; x < 120; x++) {
    const half = Math.floor(Math.sqrt(Math.max(0, 100 - (x - 101) ** 2)));
    rect(x * 8, 344 - half * 8, 8, half * 16, sun);
    const wave = motif === 'tide' ? 0.24 : 0.068;
    for (let i = 0; i < 3; i++) {
      const y = 54 + i * 5 + Math.round((motif === 'tide' ? 2 : 4) * Math.sin(x * wave + i * 2));
      rect(x * 8, y * 8, 8, (70 - y) * 8, [hill, ridge, motif === 'meridian' ? '#786fb2' : accent][i]);
    }
  }
  if (motif === 'forest') {
    for (const x of [70, 124, 604, 650, 734, 892]) {
      for (let i = 0; i < 9; i++) rect(x - i * 4, 408 + x % 48 + i * 10, 8 + i * 8, 10, accent);
      const trunk = 486 + x % 48;
      rect(x, trunk, 8, 560 - trunk, accent);
    }
  }
  if (motif === 'meridian') {
    for (const [x, y] of [[723, 223], [874, 182], [893, 289], [237, 442], [575, 401]]) {
      rect(x, y - 8, 4, 20, sun);
      rect(x - 8, y, 20, 4, sun);
    }
  }
  text(primary && !numbers ? primary.label : '使用节奏', 66, 646, 32, ink, 600);
  if (comparison) text(comparison.text, 894, 646, 28, accent, 600, true, 600);
  const bars = (bins: number[], x: number, bottom: number, width: number, height: number) => {
    const peak = Math.max(1, ...bins), step = width / bins.length;
    bins.forEach((n, i) => {
      const h = Math.max(n ? 6 : 3, Math.round(height * n / peak));
      rect(x + step * (i + 0.09), bottom - h, step * 0.82, h, n === peak ? accent : n ? ridge : muted + '42');
    });
  };
  bars(primary?.bins ?? card.bins, 66, 844, 828, 150);
  const labels = card.scope === 'day' ? ['0 时', '12 时', '24 时']
    : card.scope === 'week' ? ['周一', '周四', '周日'] : ['1 日', '15 日', card.bins.length + ' 日'];
  labels.forEach((label, i) => text(label, [66, 450, 894][i], 889, 24, muted, 500, i === 2));
  let y = 946;
  if (comparison?.basis) {
    text(comparison.basis, 66, y, 23, muted);
    y += 48;
  }
  if (focus) {
    rule(y);
    for (const [i, value] of (primary ? [card.focus] : [card.focus, card.overlap]).entries()) {
      text(i ? '与屏幕重合' : '专注时间', 66 + i * 422, y + 58, 26, muted);
      text((i && value ? '约 ' : '') + duration(value), 66 + i * 422, y + 122, 44, ink, 600, false, 390);
    }
    y += 170;
  }
  if (inputs.length) rule(y);
  for (const input of inputs) {
    text(input.label, 66, y + 54, 27);
    bars(input.bins, 240, y + 63, numbers ? 380 : 654, 40);
    if (numbers) text(input.value, 894, y + 54, 30, accent, 600, true, 250);
    y += 86;
  }
  for (const section of sections) {
    rule(y);
    text(section.label, 66, y + 54, 30, ink, 600);
    if (section.project && section.rows[0][1]) text('专注时间', 894, y + 54, 24, muted, 500, true);
    y += 56;
    for (const [name, value] of section.rows) {
      y += 55;
      const chars = Array.from(name);
      text(chars.length > 20 ? chars.slice(0, 19).join('') + '…' : name, 66, y, 27, ink, 500, false, 538);
      if (value && numbers) text(duration(value), 894, y, 27, accent, 600, true);
      else if (value) rect(628, y - 15, Math.max(3, 263 * value / section.rows[0][1]), 9, ridge);
    }
    y += 38;
  }
  rule(y);
  text('流沙', 66, y + 58, 23, muted);
  text('sandglass.moclab.top', 894, y + 58, 23, muted, 500, true);
  return canvas.toDataURL('image/png');
}
