import { imageFormat } from '../../domain/delivery';
import { type Point, type Row, type Settings } from './model';

export type Box = Point & { w: number; h: number; row: Row; parent?: Box; rail?: number };

export function arrange(rows: Row[], mode: Settings['mode'], offsets: Settings['offsets']) {
  const boxes: Box[] = [];
  const parents: Box[] = [];
  const side = mode === 'side';
  const columns = Math.min(4, rows.filter(r => r.depth === 1).length);
  const ends = Array<number>(columns).fill(112);
  // 同列固定按磁盘顺序分组。先量各列最深的缩进，深目录不会盖住相邻列。
  const widths = Array<number>(columns).fill(220);
  let column = -1, y = 0;
  if (!side) for (const { depth } of rows) {
    if (depth === 1) column = (column + 1) % columns;
    if (depth) widths[column] = Math.max(widths[column], 220 + (depth - 1) * 24);
  }
  const starts = widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, 0));
  column = -1;
  for (const row of rows) {
    const depth = row.depth;
    const parent = parents[depth - 1];
    const w = depth === 0 ? 190 : 178;
    const h = row.action ? 32 : !row.folder && imageFormat(row.name) ? 118 : depth === 0 ? 52 : row.folder ? 46 : 42;
    if (!side && depth === 1) column = (column + 1) % columns;
    const box: Box = { row, parent, w, h, x: 0, y: 0 };
    if (side) {
      box.x = depth * 234;
      box.y = y;
      y += h + 14;
    } else if (depth) {
      box.x = starts[column] + (depth - 1) * 24;
      box.y = ends[column];
      ends[column] += h + 16;
      if (depth === 1 && box.y > 112) box.rail = starts[column] - 13;
    } else box.x = Math.max(0, (starts.at(-1) ?? 0) / 2 - 6);
    boxes.push(box);
    parents[depth] = box;
  }
  // 侧向分支以子节点中心对齐；向下导图的深层子树改用缩进，避免横向无限铺开。
  if (side) {
    const ranges = new Map<Box, [number, number]>();
    for (let i = boxes.length - 1; i >= 0; i--) {
      const box = boxes[i], range = ranges.get(box);
      if (range) box.y = (range[0] + range[1] - box.h) / 2;
      if (!box.parent) continue;
      const middle = box.y + box.h / 2;
      ranges.set(box.parent, [middle, ranges.get(box.parent)?.[1] ?? middle]);
    }
  }
  const shifts: Point[] = [];
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const b of boxes) {
    const depth = b.row.depth;
    const shift = offsets[mode + ':' + b.row.key], ancestor = shifts[depth - 1];
    const x = (shift?.x ?? 0) + (ancestor?.x ?? 0), y = (shift?.y ?? 0) + (ancestor?.y ?? 0);
    shifts[depth] = { x, y };
    b.x += x; b.y += y;
    if (b.rail !== undefined) b.rail += ancestor?.x ?? 0;
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return { boxes, left, top, width: right - left, height: bottom - top };
}

export function wire(b: Box, side: boolean) {
  const a = b.parent!;
  const end = b.y + b.h / 2;
  if (side) {
    const x = a.x + a.w, y = a.y + a.h / 2, mid = (x + b.x) / 2;
    return 'M' + x + ' ' + y + 'C' + mid + ' ' + y + ' ' + mid + ' ' + end + ' ' + b.x + ' ' + end;
  }
  const y = a.y + a.h;
  if (!a.row.depth) {
    const x = a.x + a.w / 2, target = b.rail ?? b.x + b.w / 2;
    const mid = y + 30;
    return 'M' + x + ' ' + y + 'C' + x + ' ' + mid + ' ' + target + ' ' + mid + ' ' + target + ' ' +
      (b.rail === undefined ? b.y : (mid + 18) + 'V' + end + 'H' + b.x);
  }
  const x = a.x + 10;
  return 'M' + x + ' ' + y + 'V' + (end - 10) + 'Q' + x + ' ' + end + ' ' + b.x + ' ' + end;
}
