import type { MapCheck, MapChecks } from './useMapChecks';
import { materialKey, materialName } from '../../domain/deliverables';
import { imageFormat } from '../../domain/delivery';
import type { Deliverable, LocalResource, Project } from '../../domain/types';
import type { DirectoryEntry, DirectoryListing, MaterialTarget } from '../../platform/materials';
import type { FileMapTarget } from '../../store/types';

export type Root = Omit<MaterialTarget, 'relative'> & { name: string; kind: LocalResource['kind']; source?: string };
export type Usage = { project: Project; item: LocalResource; cards: Deliverable[] };
export type Branch = Pick<DirectoryListing, 'entries' | 'more' | 'partial'> & { offset: number; error?: string };
export type Mode = 'down' | 'side' | 'list';
export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
export type Settings = {
  mode: Mode; expanded: string[]; focus: string; selected: string | null;
  counts: Record<string, number>; offsets: Record<string, Point>; camera?: Camera;
};
export const initial: Settings = { mode: 'down', expanded: [''], focus: '', selected: null, counts: {}, offsets: {} };
export const keyOf = (value: string) => materialKey('path', value);
export const prefKey = (path: string) => 'sg.file-map.v1.' + keyOf(path);

export function pathAt(root: string, relative: string) {
  if (!relative) return root;
  const windows = /^(?:[A-Za-z]:\\|\\\\|~\\)/.test(root);
  return windows ? root.replace(/\\+$/, '') + '\\' + relative.replaceAll('/', '\\') : root.replace(/\/+$/, '') + '/' + relative;
}

export function ancestors(relative: string) {
  const parts = relative.split('/');
  return relative ? ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))] : [''];
}

export function indexUsage(projects: Project[]) {
  const index = new Map<string, Usage[]>();
  for (const project of projects) {
    const byId = new Map<string, Deliverable[]>();
    for (const card of project.deliverables) for (const ref of card.materialRefs) {
      if (!byId.has(ref.id)) byId.set(ref.id, []);
      byId.get(ref.id)!.push(card);
    }
    for (const item of project.localPaths) {
      const key = keyOf(item.path);
      if (!index.has(key)) index.set(key, []);
      index.get(key)!.push({ project, item, cards: byId.get(item.id) ?? [] });
    }
  }
  return index;
}

// 单文件只作为定位目标，永远不从它推导父目录权限。
export function rootsFor(paths: string[], projects: Project[], target?: FileMapTarget) {
  const roots = new Map<string, Root>();
  for (const path of paths) roots.set(keyOf(path), { projectId: '', id: 'map', root: path, mapRoot: true, kind: 'folder', name: materialName('folder', path) });
  let bound: Root | undefined;
  for (const project of projects) for (const item of project.localPaths) {
    const match = project.id === target?.projectId && item.id === target.id;
    if (item.kind !== 'folder' && !match) continue;
    const value: Root = { projectId: project.id, id: item.id, root: item.path, kind: item.kind, name: item.label, source: project.title };
    if (match) bound = value;
    if (item.kind === 'folder' && !roots.has(keyOf(item.path))) roots.set(keyOf(item.path), value);
  }
  let locate: { key: string; relative: string } | undefined;
  if (bound) {
    const key = keyOf(bound.root);
    let best = '';
    for (const folder of roots.keys()) {
      const prefix = folder.endsWith('/') ? folder : folder + '/';
      if (key.startsWith(prefix) && prefix.length > best.length && !key.slice(prefix.length).split('/').some(s => !s || s.startsWith('.'))) {
        best = prefix;
        locate = { key: folder, relative: key.slice(prefix.length) };
      }
    }
    if (!locate) {
      if (!roots.get(key)?.mapRoot) roots.set(key, bound);
      locate = { key, relative: '' };
    }
  }
  return { roots, locate };
}

export function restored(root: Root, locate?: string): Settings {
  let value = initial;
  try {
    const v = JSON.parse(localStorage.getItem(prefKey(root.root)) ?? 'null') as Settings;
    if (v && ['down', 'side', 'list'].includes(v.mode) && Array.isArray(v.expanded) && v.expanded.every(p => typeof p === 'string') &&
        typeof v.focus === 'string' && (typeof v.selected === 'string' || v.selected === null) && v.counts && v.offsets) value = v;
  } catch { /* 偏好不可用时仍能打开目录。 */ }
  if (locate === undefined) return value;
  return { ...value, focus: '', selected: locate, camera: undefined,
    expanded: [...new Set([...value.expanded, ...ancestors(locate).slice(0, -1)])] };
}

export const kinds = { all: '全部类型', folder: '只看文件夹', image: '图片', document: '文档', sheet: '表格', slide: '演示文稿', video: '视频', other: '其他' };
export type Kind = keyof typeof kinds;
export function kindOf(item: DirectoryEntry): Kind {
  if (item.folder) return 'folder';
  if (imageFormat(item.name) || /\.(heic|heif|tiff?|svg|avif|bmp|ico)$/i.test(item.name)) return 'image';
  if (/\.(xlsx?|csv|tsv)$/i.test(item.name)) return 'sheet';
  if (/\.(pptx?|key)$/i.test(item.name)) return 'slide';
  if (/\.(mp4|m4v|mov|mkv|avi)$/i.test(item.name)) return 'video';
  if (/\.(docx?|pdf|md|markdown|txt|rtf|tex|rst|bib)$/i.test(item.name)) return 'document';
  return 'other';
}

export type Row = DirectoryEntry & {
  depth: number; key: string; expanded?: boolean; count?: number; uses?: Usage[]; checks?: MapCheck[];
  action?: 'more' | 'retry' | 'notice';
};
export type Filter = { query: string; kind: Kind; linked: boolean; projectId?: string; changesOnly?: boolean };
export const pageSize = 12;

// 只走已加载的目录。搜索时展示命中的祖先，不改变用户手动折叠的状态。
export function visibleRows(root: Root, branches: Map<string, Branch>, state: Pick<Settings, 'expanded' | 'counts' | 'focus'>, usage: Map<string, Usage[]>, filter: Filter, reveal: string[] = [], checks?: MapChecks) {
  const open = new Set(state.expanded);
  const query = filter.query.trim().toLocaleLowerCase();
  const searching = !!query || filter.linked || !!filter.changesOnly || !['all', 'folder'].includes(filter.kind);
  const rows: Row[] = [], load: string[] = [];
  const focus = state.focus;
  // 移走的原件只留提示，不创建可预览、拖拽或重新关联的虚假文件节点。
  const notices = new Map<string, DirectoryEntry[]>();
  checks?.forEach((list, relative) => {
    if (!list.some(e => e.unlisted && e.result.status !== 'ok' && (!filter.projectId || e.project.id === filter.projectId))) return;
    const dir = relative.substring(0, relative.lastIndexOf('/'));
    const items = notices.get(dir) ?? [];
    items.push({ name: relative.split('/').at(-1)!, relative, folder: false, modified: 0 });
    notices.set(dir, items);
  });
  let hits = 0;
  function walk(item: DirectoryEntry, depth: number, notice = false) {
    const { relative, folder } = item;
    const branch = branches.get(relative);
    const all = usage.get(keyOf(pathAt(root.root, relative)));
    const uses = filter.projectId ? all?.filter(u => u.project.id === filter.projectId) : all;
    const entries = checks?.get(relative)?.filter(entry => !filter.projectId || entry.project.id === filter.projectId);
    const matches = (!filter.linked || !!uses?.length || !!entries?.length)
      && (!filter.changesOnly || !!entries?.some(e => ['updated', 'missing', 'changed'].includes(e.result.status))) && (filter.kind === 'all' || kindOf(item) === filter.kind)
      && (!query || item.name.toLocaleLowerCase().includes(query) || uses?.some(u => u.item.label.toLocaleLowerCase().includes(query)));
    if (depth && !matches && (!folder || !searching)) return;
    const index = rows.length;
    const expanded = folder && (open.has(relative) || (searching && !!branch));
    const row: Row = { ...item, depth, key: relative, expanded, uses: uses?.length ? uses : undefined, checks: entries };
    if (notice) {
      row.action = 'notice';
      row.name += ' · ' + entries?.find(e => e.result.status !== 'ok')?.result.label;
    }
    rows.push(row);
    if (matches && (depth || !folder)) hits++;
    if (folder && open.has(relative) && (!branch || (branch.more && !branch.error && branch.offset < Number(state.counts[relative])))) load.push(relative);
    if (folder && branch && !branch.more && !branch.partial) row.count = branch.entries.length;
    if (expanded) {
      const entries = (branch?.entries ?? []).filter(e => filter.kind !== 'folder' || e.folder);
      const limit = Number(state.counts[relative]) || pageSize;
      const batch = searching ? entries : entries.slice(0, limit);
      if (batch.length < entries.length) {
        const next = reveal[reveal.indexOf(relative) + 1];
        const pin = next && entries.find(e => e.relative === next);
        if (pin && !batch.includes(pin)) batch.unshift(pin);
      }
      for (const child of batch) walk(child, depth + 1);
      const alerts = notices.get(relative);
      if (alerts && branch && !branch.error && !branch.partial && !branch.more) {
        const present = new Set(branch.entries.map(e => e.relative));
        for (const alert of alerts) if (!present.has(alert.relative)) walk(alert, depth + 1, true);
      }
      const extra = entries.length - batch.length;
      const more = extra > 0 || branch?.more;
      const next = searching ? '继续加载此目录' : '展开更多' + (extra ? ' · ' + extra : '');
      const message = branch?.error ?? (!branch ? '正在读取…' : more ? next :
        branch.partial ? '仅列出前 5 万项' : !entries.length && !alerts && !searching ? (filter.kind === 'folder' ? '没有子目录' : '空目录') : '');
      if (message) rows.push({ ...item, folder: false, name: message, key: relative + '\0', depth: depth + 1, action: branch?.error ? 'retry' : more ? 'more' : 'notice' });
    }
    if (depth && !matches && rows.length === index + 1) rows.pop();
  }
  const name = root.kind === 'file' ? materialName('file', root.root) : root.name;
  walk({ name: focus ? focus.split('/').at(-1)! : name, folder: root.kind !== 'file', relative: focus, modified: 0 }, 0);
  return { rows, load, hits, searching };
}
