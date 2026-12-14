import { imageType } from '../../../domain/delivery';
import { deliveryKey, taskKey, waiting, type DeliveryBranch, type Leaf, type MapItem, type MapLayout, type PhaseBranch } from '../../../domain/panorama';

export type Box = { item: MapItem; x: number; y: number; w: number; h: number };
type Edge = { d: string; tone: 'active' | 'done' | 'future' | 'normal' | 'wait' };
const phaseHeight = 58;
const groupHeight = (g: DeliveryBranch) => g.blocked ? 108 : 60;
const leafHeight = (item: Leaf, w: number) => {
  if (item.kind === 'task') return w < 340 && waiting(item.task) ? 54 : 30;
  if (imageType(item.material)) return w < 245 ? 178 : w < 290 ? 164 : 82;
  return item.material.kind === 'link' ? 30 : 52;
};
const listHeight = (items: Leaf[], w: number) => items.reduce((n, item) => n + leafHeight(item, w) + 8, 0);
const center = (box: Box) => box.x + box.w / 2;
const middle = (box: Box) => box.y + box.h / 2;

function chunk<T>(list: T[], size: number) {
  const rows: T[][] = [];
  for (let i = 0; i < list.length; i += size) rows.push(list.slice(i, i + size));
  return rows;
}

/** 画布坐标不含缩放。只排已展开节点，分支在实际可用宽度内换行。 */
export function arrange(phases: PhaseBranch[], open: ReadonlySet<string>, mode: MapLayout, available: number) {
  const boxes: Box[] = [], edges: Edge[] = [];
  const width = Math.max(mode === 'side' ? 660 : 320, Math.floor(available));
  let right = width, bottom = 0;
  const put = (item: MapItem, x: number, y: number, w: number, h: number) => {
    const box = { item, x, y, w, h };
    boxes.push(box);
    right = Math.max(right, x + w + 16);
    bottom = Math.max(bottom, y + h + 28);
    return box;
  };
  function line(d: string, phase?: PhaseBranch) {
    const tone = phase?.current ? 'active' : phase?.phase?.done ? 'done' : phase?.phase ? 'future' : 'normal';
    edges.push({ d, tone });
  }
  const branch = (from: Box, to: Box) => {
    const x = from.x + from.w, y = middle(from), end = middle(to);
    line(`M${x} ${y} C${(x + to.x) / 2} ${y} ${(x + to.x) / 2} ${end} ${to.x} ${end}`);
  };
  const kids = (phase: PhaseBranch) => open.has(phase.key) ? phase.children : [];
  const leaves = (group: DeliveryBranch) => open.has(group.key) ? group.children : [];
  function stack(group: DeliveryBranch, x: number, y: number, w: number) {
    const g = put(group, x, y, w, groupHeight(group));
    let stem = y + g.h, top = stem + 18;
    const children = leaves(group);
    const pair = mode === 'down' && w >= 268 && children.length >= 2 &&
      children.slice(0, 2).every(child => child.kind === 'material' && imageType(child.material));
    if (pair) {
      const half = (w - 10) / 2;
      for (const [i, child] of children.slice(0, 2).entries()) {
        const box = put(child, x + i * (half + 10), top + 12, half, leafHeight(child, half));
        line(`M${center(g)} ${stem} V${stem + 16} H${center(box)} V${box.y}`);
      }
      if (children.length > 2) line(`M${x} ${middle(g)} H${x - 5} V${stem}`);
      top += leafHeight(children[0], half) + 22;
    }
    for (const leaf of pair ? children.slice(2) : children) {
      const b = put(leaf, x + 16, top, w - 16, leafHeight(leaf, w - 16));
      if (pair) line(`M${x - 5} ${stem} V${middle(b) - 5} q0 5 5 5 h16`);
      else line(`M${x + 6} ${stem} V${middle(b) - 5} q0 5 5 5 h5`);
      stem = middle(b) - 5;
      top += b.h + 8;
    }
    return g;
  }
  let root: { x: number; y: number; w: number } | undefined;
  if (mode === 'down') {
    const rootWidth = Math.min(370, width - 46);
    if (phases.length !== 1) root = { x: (width - rootWidth) / 2, y: 18, w: rootWidth };
    const cols = Math.max(1, Math.floor((width - 22) / 205));
    const oneRow = phases.length <= cols && phases.filter(p => kids(p).length).length <= 1;
    let top = root ? 102 : 18;
    for (let i = 0; i < phases.length;) {
      let count = 1;
      if (oneRow) count = phases.length;
      else if (!kids(phases[i]).length) {
        while (count < cols && phases[i + count] && !kids(phases[i + count]).length) count++;
      }
      const stride = Math.min(304, (width - 36) / count);
      const phaseWidth = Math.min(272, stride - 21);
      const mid = width / 2 + (oneRow ? 0 : 6);
      for (let j = 0; j < count; j++) {
        const phase = phases[i + j];
        const cx = mid + (j - (count - 1) / 2) * stride;
        const p = put(phase, cx - phaseWidth / 2, top, phaseWidth, phaseHeight);
        if (root && oneRow) line(`M${mid} 60 C${mid} 82 ${cx} 80 ${cx} ${top}`, phase);
        else if (root) line(`M${root.x} 39 H12 V${middle(p)} H${p.x}`, phase);
        let y = top + phaseHeight + 46;
        const rows = chunk(kids(phase), Math.max(1, Math.floor((width - 42) / 194)));
        for (const [n, row] of rows.entries()) {
          const step = Math.min(432, (width - 62) / row.length);
          const feature = row.find(g => leaves(g).filter(c => c.kind === 'material' && imageType(c.material)).length >= 2);
          const wide = feature && row.length === 3 && width >= 675 && width < 1030;
          const gap = 16;
          const centerWidth = Math.min(428, width - 406);
          const otherWidth = (width - 62 - 2 * gap - centerWidth) / 2;
          const w = Math.min(row.length === 1 ? 412 : 308, step - 18);
          const first = mid - (row.length - 1) * step / 2;
          let cursor = mid - (width - 62) / 2;
          if (rows.length > 1) line(`M${cx} ${top + phaseHeight} V${top + phaseHeight + 21} H26 V${y - 18} H${first}`);
          for (const [k, group] of row.entries()) {
            const size = wide ? (group === feature ? centerWidth : otherWidth) : w;
            const gx = wide ? cursor + size / 2 : first + k * step;
            cursor += size + gap;
            stack(group, gx - size / 2, y, size);
            if (rows.length > 1) line(`M${first} ${y - 18} H${gx} V${y}`);
            else line(`M${cx} ${top + phaseHeight} C${cx} ${y - 15} ${gx} ${y - 34} ${gx} ${y}`);
          }
          if (n < rows.length - 1) y = bottom + 14;
        }
      }
      i += count;
      top = bottom + 12;
    }
  } else if (mode === 'side') {
    const stride = Math.min(360, (width - 32) / 3), w = stride - 42;
    const x = (width - stride * 3) / 2 + 15;
    let top = 22;
    for (const phase of phases) {
      const groups = kids(phase);
      const height = Math.max(82, groups.reduce((n, g) => n + Math.max(groupHeight(g) + 24, listHeight(leaves(g), w) + 10), 0));
      const p = put(phase, x, top + (height - phaseHeight) / 2, w, phaseHeight);
      let y = top;
      for (const group of groups) {
        const list = leaves(group), size = listHeight(list, w), h = Math.max(groupHeight(group) + 24, size + 10);
        const g = put(group, x + stride, y + (h - groupHeight(group)) / 2, w, groupHeight(group));
        branch(p, g);
        let top = y + (h - size) / 2;
        for (const leaf of list) {
          const b = put(leaf, x + stride * 2, top, w, leafHeight(leaf, w));
          branch(g, b);
          top += b.h + 8;
        }
        y += h;
      }
      if (top > 22) line(`M${x - 12} ${top - 2} V${middle(p)} H${x}`, phase);
      top += height + 8;
      if (phase !== phases[phases.length - 1]) line(`M${x} ${middle(p)} h-12 V${top - 2}`);
    }
  } else if (mode === 'across') {
    let last: Box | undefined;
    const stride = Math.max(266, Math.min(376, (width - 14) / phases.length));
    for (const [i, phase] of phases.entries()) {
      const x = 22 + i * stride;
      const p = put(phase, x, 24, stride - 36, phaseHeight);
      if (last) line(`M${last.x + last.w} ${middle(last)} H${x}`, phase);
      last = p;
      let y = 124;
      for (const group of kids(phase)) {
        const g = stack(group, x + 18, y, stride - 54);
        line(`M${x + 6} ${p.y + p.h} V${middle(g)} h12`);
        y += groupHeight(group) + 36 + listHeight(leaves(group), stride - 70);
      }
    }
  } else {
    const w = Math.min(840, width - 40), x = (width - w) / 2;
    let y = 16;
    for (const phase of phases) {
      put(phase, x, y, w, 42);
      y += 50;
      for (const group of kids(phase)) {
        const groupBox = put(group, x + 24, y, w - 24, group.blocked ? 92 : 40);
        y += groupBox.h + 6;
        for (const leaf of leaves(group)) {
          const b = put(leaf, x + 56, y, w - 56, leafHeight(leaf, w - 56));
          y += b.h + 6;
        }
      }
      y += 8;
    }
  }

  const byKey = new Map(boxes.map(b => [b.item.key, b]));
  for (const a of boxes) {
    if (a.item.kind !== 'task' || a.item.task.done) continue;
    const on = a.item.task.waitingOn;
    if (!on || on.projectId !== a.item.task.projectId) continue;
    const b = byKey.get(on.kind === 'task' ? taskKey(on.id) : deliveryKey(on.id));
    if (!b) continue;
    const d = a.x === b.x || mode !== 'down'
      ? `M${a.x + a.w} ${middle(a)} H${right - 7} V${middle(b)} H${b.x + b.w + 2}`
      : `M${center(a)} ${a.y + a.h} V${bottom - 12} H${center(b)} V${b.y + b.h + 2}`;
    edges.push({ d, tone: 'wait' });
  }
  return { boxes, byKey, edges, root, width: right, height: bottom };
}
