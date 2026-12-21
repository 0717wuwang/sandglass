import { parseNoteLink } from '../domain/noteLinks';
import type { SandglassSnapshot } from '../domain/types';
import { createSeedSnapshot, DEMO_VERSION } from './seed';

// 旧版没有标记，按内置项目的创建时间偏移或示例到期事项的原始创建时间还原。
// 这些线索只用来选择模板，删除还要核对整条记录。
const reference = createSeedSnapshot(new Date(0));
function seedTime(s: SandglassSnapshot) {
  if (s.demoSeed) return s.demoSeed.version === DEMO_VERSION ? s.demoSeed.createdAt : undefined;
  for (const original of reference.projects) {
    const p = s.projects.find(item => item.id === original.id);
    if (p) return p.createdAt - original.createdAt;
  }
  return s.dueItems.find(item => reference.dueItems.some(original => original.id === item.id))?.createdAt;
}

// 新建数据和读回的数据字段顺序可能不同。保留全部字段，包括时间、付款和子步骤。
function fingerprint(value: unknown) {
  return JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : v);
}

function matches<T extends { id: string }>(current: T[], original: T) {
  const rows = current.filter(item => item.id === original.id);
  return rows.length === 1 && fingerprint(rows[0]) === fingerprint(original);
}

function unchangedGroup<T extends { id: string; projectId: string | null }>(rows: T[], originals: T[], projectId: string) {
  const expected = originals.filter(item => item.projectId === projectId);
  return rows.filter(item => item.projectId === projectId).length === expected.length &&
    expected.every(item => matches(rows, item));
}

export function demoCleanup(s: SandglassSnapshot) {
  const time = seedTime(s);
  if (time === undefined || !Number.isFinite(new Date(time).getTime())) return null;
  const seed = createSeedSnapshot(new Date(time));
  const projects = seed.projects.filter(p => {
    if (!matches(s.projects, p) || !unchangedGroup(s.tasks, seed.tasks, p.id) ||
        !unchangedGroup(s.notes, seed.notes, p.id) || !unchangedGroup(s.focusSessions, seed.focusSessions, p.id)) return false;
    // 跨项目依赖、无项目笔记里的链接或其他项目的专注记录也会用到这些对象。
    const ids = new Set([...p.milestones, ...p.deliverables, ...seed.tasks.filter(t => t.projectId === p.id)].map(item => item.id));
    if (s.tasks.some(t => t.waitingOn && (t.waitingOn.projectId === p.id || ids.has(t.waitingOn.id)))) return false;
    if (s.focusSessions.some(f => f.projectId !== p.id && f.taskId && ids.has(f.taskId))) return false;
    return !s.notes.some(n => {
      if (n.projectId === p.id) return false;
      if (typeof n.content !== 'string' || n.refs.some(r => ids.has(r.id))) return true;
      for (const match of n.content.matchAll(/#sg\/\w+\/[\w%-]+/g)) {
        const link = parseNoteLink(match[0]);
        if (link && ids.has(link.id)) return true;
      }
      return false;
    });
  });
  const due = seed.dueItems.filter(item => matches(s.dueItems, item));
  const reviews = seed.dailyReviews.filter(r => {
    const rows = s.dailyReviews.filter(item => item.date === r.date);
    return rows.length === 1 && fingerprint(rows[0]) === fingerprint(r);
  });
  if (!(projects.length || due.length || reviews.length)) return null;
  const removed = new Set(projects.map(p => p.id));
  const belongs = (item: { projectId: string | null }) => !!item.projectId && removed.has(item.projectId);
  const keep = seed.projects.filter(p => !removed.has(p.id) && s.projects.some(current => current.id === p.id));
  const summary = [
    projects.length && `示例项目（${projects.length}） ${projects.map(p => p.title).join('、')}`,
    projects.length && `含 ${s.tasks.filter(belongs).length} 个任务、${s.notes.filter(belongs).length} 篇笔记和 ${s.focusSessions.filter(belongs).length} 条专注记录`,
    due.length && `到期事项（${due.length}） ${due.map(item => item.title).join('、')}`,
    reviews.length && `每日复盘 ${reviews.map(r => r.date).join('、')}`,
    keep.length && `另有 ${keep.length} 个示例项目有变动或关联，整组保留。`,
  ].filter(Boolean).join('\n');
  return {
    summary, removed,
    selection: JSON.stringify([time, [...removed], due.map(d => d.id), reviews.map(r => r.date)]),
    projects: s.projects.filter(p => !removed.has(p.id)),
    tasks: s.tasks.filter(t => !belongs(t)),
    notes: s.notes.filter(n => !belongs(n)),
    focusSessions: s.focusSessions.filter(f => !belongs(f)),
    dailyReviews: s.dailyReviews.filter(r => !reviews.some(item => r.date === item.date)),
    dueItems: s.dueItems.filter(item => !due.some(d => d.id === item.id)),
  };
}
