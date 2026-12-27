import { materialKey, relocatedName } from './deliverables';
import { pathKey } from './localPath';
import type { LocalResource, Project } from './types';

export type Binding = { project: Project; item: LocalResource };
export type Relocation = Binding & { path: string };

function relocationPath(value: string) {
  // 保留盘符根目录的分隔符。盘符大小写不影响匹配，文件名仍精确比较。
  const path = pathKey(value.startsWith('~\\') ? value.replaceAll('\\', '/') : value, null);
  return /^(?:[A-Z]:|~)$/.test(path) ? path + '/' : path;
}

// 旧目录可能已不存在。从绑定本身列出可替换的前缀，优先选择能覆盖最多资料的最深目录。
export function relocationRoots(entries: Binding[]) {
  const counts = new Map<string, number>();
  for (const { item } of entries) {
    const path = relocationPath(item.path);
    const base = path.match(/^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+|~\/|\/)/)?.[0];
    if (!base) continue;
    const roots = [base];
    for (let i = path.indexOf('/', base.length); i >= 0; i = path.indexOf('/', i + 1)) {
      if (i > base.length) roots.push(path.slice(0, i));
    }
    if (item.kind === 'folder' && path !== base) roots.push(path);
    for (const root of roots) counts.set(root, (counts.get(root) ?? 0) + 1);
  }
  return [...counts].sort(([a, n], [b, m]) => m - n || b.length - a.length);
}

export function relativeBindings(entries: Binding[], root: string) {
  const prefix = root.endsWith('/') ? root : root + '/';
  return entries.flatMap(({ project, item }) => {
    const path = relocationPath(item.path);
    if (!path.startsWith(prefix) && !(item.kind === 'folder' && path === root)) return [];
    return [{ project, item, relative: path.slice(prefix.length) }];
  });
}

export function relocatedProjects(projects: Project[], moves: Relocation[]) {
  const updates = new Map<Project, Map<LocalResource, string>>();
  for (const { project, item, path } of moves) {
    const paths = updates.get(project) ?? new Map<LocalResource, string>();
    paths.set(item, path);
    updates.set(project, paths);
  }
  const now = Date.now();
  const result = projects.map(project => {
    const paths = updates.get(project);
    if (!paths) return project;
    updates.delete(project);
    const occupied = new Set(project.localPaths.map(m => materialKey(m.kind, m.path)));
    const localPaths = project.localPaths.map(item => {
      const path = paths.get(item);
      if (!path) return item;
      const key = materialKey(item.kind, path);
      if (occupied.has(key)) throw new Error('项目内已有此位置，请重新检查');
      occupied.add(key);
      paths.delete(item);
      return { ...item, path, label: relocatedName(item.label, item.path, path) };
    });
    if (paths.size) throw new Error('绑定已变化，请重新检查');
    return { ...project, localPaths, updatedAt: now };
  });
  if (updates.size) throw new Error('项目已变化，请重新检查');
  return result;
}

/** 设置里默认只从项目资料移除。失效绑定可在用户确认后连同本项目的交付引用一起解除。 */
export function planLocalRemoval(project: Project, id: string, includeCards: boolean) {
  const resource = project.localPaths.find(l => l.id === id);
  if (!resource) return;
  const cards = project.deliverables.filter(d => d.materialRefs.some(r => r.id === id));
  const count = cards.filter(d => d.materialRefs.some(r => r.id === id && r.evidence)).length;
  const warning = count ? `其中 ${count} 张卡把它作为验收依据，交付状态和日期会保留。` : '';
  const confirm = includeCards ? {
    title: `解除「${resource.label}」的绑定？`,
    message: `将从本项目${cards.length ? '和 ' + cards.length + ' 张交付卡' : ''}移除这份材料。${warning}磁盘文件和其他项目的绑定会保留。`,
    danger: true, confirmLabel: '解除绑定',
  } : undefined;
  function apply() {
    const updatedAt = Date.now();
    const localPaths = !includeCards && cards.length
      ? project.localPaths.map(l => l.id === id ? { ...l, deliverableOnly: true } : l)
      : project.localPaths.filter(l => l.id !== id);
    const deliverables = !includeCards ? project.deliverables : project.deliverables.map(d => cards.includes(d)
      ? { ...d, materialRefs: d.materialRefs.filter(r => r.id !== id), updatedAt } : d);
    return { ...project, localPaths, deliverables, updatedAt };
  }
  return { confirm, apply };
}
