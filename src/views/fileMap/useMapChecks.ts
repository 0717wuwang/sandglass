import { useCallback, useEffect, useRef, useState } from 'react';
import { checkBinding, compareProbe, remember, type Check, type Probe } from '../../platform/materialChecks';
import { useSandglassStore } from '../../store/useSandglassStore';
import { keyOf, pathAt, type Branch, type Root, type Usage } from './model';
import type { DirectoryEntry } from '../../platform/materials';

export type MapCheck = Pick<Usage, 'project' | 'item'> & { result: Check; child?: boolean; unlisted?: boolean };
export type MapChecks = Map<string, MapCheck[]>;

// 每个项目独立选最近的绑定。直接绑定的原件优先于同项目的上级目录。
function bindings(path: string, usage: Map<string, Usage[]>, projectId?: string) {
  const matches = new Map<string, Usage>();
  const key = keyOf(path);
  let part = key;
  while (part) {
    for (const u of usage.get(part) ?? []) {
      if ((part === key || u.item.kind === 'folder') && (!projectId || projectId === u.project.id)
        && !matches.has(u.project.id)) matches.set(u.project.id, u);
    }
    const end = part.lastIndexOf('/');
    if (end < 0 || part === keyOf('/')) break;
    part = end === keyOf('/').length - 1 ? keyOf('/') : part.slice(0, end);
  }
  return [...matches.values()];
}

function saveChild(probe: Probe) {
  try { localStorage.setItem('sg.file-map.check.' + probe.source, JSON.stringify(probe.stamp)); return true; }
  catch { return false; }
}

// 使用已授权目录列表自带的元数据。子文件不打开、不读正文，缓存键不保留路径。
export function checkChild(u: Usage, path: string, file: DirectoryEntry): Check {
  const unavailable: Check = { status: 'unavailable', label: '未能核对文件信息' };
  if (file.size == null || !file.source) return unavailable;
  try {
    // 同一原件换绑到不同深度的上级目录时，不能沿用另一条相对路径的基准。
    const source = JSON.stringify([u.project.id, u.item.id, file.source, keyOf(path).length - keyOf(u.item.path).length]);
    const current = { source, stamp: { size: file.size, modified: file.modified }, sha256: null };
    const stamp = JSON.parse(localStorage.getItem('sg.file-map.check.' + source) ?? 'null');
    if (!Number.isFinite(stamp?.size) || !Number.isFinite(stamp?.modified))
      return saveChild(current) ? { status: 'ok', label: '已记录大小和修改时间' } : unavailable;
    const comparison = compareProbe({ ...current, stamp }, current);
    return comparison.status === 'updated' ? { ...comparison, label: '可能有变动 · 内容待核对' } : comparison;
  } catch { return unavailable; }
}

export function adoptCheck(check: MapCheck) {
  const probe = check.result.current;
  return !!probe && (check.child ? saveChild(probe) : remember(check.project.id, check.item.id, probe));
}

export function useMapChecks(root: Root, branches: Map<string, Branch>, usage: Map<string, Usage[]>, focus: string, projectId?: string) {
  const [checks, setChecks] = useState<MapChecks>(new Map());
  const [pending, setPending] = useState(false);
  const { root: path, kind } = root;
  const cache = useRef(new Map<Usage, Check>());
  const [revision, setRevision] = useState(0);
  const invalidate = useCallback(() => { cache.current.clear(); setRevision(n => n + 1); }, []);
  useEffect(() => { cache.current.clear(); }, [usage]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    if (!usage.size) {
      setChecks(old => old.size ? new Map() : old);
      setPending(false);
      return;
    }
    const results: MapChecks = new Map();
    const bound: (() => Promise<void>)[] = [], children: (() => Promise<void>)[] = [];
    const complete = new Set<string>();
    const listed = new Set<string>();
    function plan(relative: string, file?: DirectoryEntry) {
      const absolute = pathAt(path, relative);
      for (const u of bindings(absolute, usage, projectId)) {
        const child = keyOf(u.item.path) !== keyOf(absolute);
        if (child && (!file || file.folder)) continue;
        if (!child && file?.folder && u.item.kind === 'folder') continue;
        (child ? children : bound).push(async () => {
          const result = child ? checkChild(u, absolute, file!) :
            cache.current.get(u) ?? await checkBinding(u.project, u.item, signal);
          if (signal.aborted) return;
          if (!child) cache.current.set(u, result);
          const list = results.get(relative) ?? [];
          list.push({ project: u.project, item: u.item, result, child, unlisted: !!relative && !file });
          results.set(relative, list);
        });
      }
    }
    if (kind === 'file') plan('');
    for (const [dir, branch] of branches) {
      if (branch.error || (focus && dir !== focus && !dir.startsWith(focus + '/'))) continue;
      if (!branch.more && !branch.partial) complete.add(dir);
      for (const file of branch.entries) {
        if (!file.folder || usage.has(keyOf(pathAt(path, file.relative)))) plan(file.relative, file);
        listed.add(file.relative);
      }
    }
    // 只向原绑定核实已列全目录里消失的文件。未列出本身不能证明丢失。
    const base = keyOf(path).replace(/\/$/, '') + '/';
    for (const [key, items] of usage) {
      if (!key.startsWith(base) || !items.some(u => u.item.kind !== 'folder' && (!projectId || projectId === u.project.id))) continue;
      const relative = key.slice(base.length);
      if (listed.has(relative) || relative.split('/').some(part => !part || part.startsWith('.'))) continue;
      if (complete.has(relative.substring(0, relative.lastIndexOf('/')))) plan(relative);
    }
    async function run() {
      setPending(!!(bound.length || children.length));
      if (bound.length) {
        try { await useSandglassStore.getState().flushPersist(true); }
        catch { if (!signal.aborted) useSandglassStore.getState().showToast('绑定未保存，请重新检查'); bound.length = 0; }
      }
      for (const [queue, size] of [[bound, 3], [children, 24]] as const) {
        for (let i = 0; i < queue.length && !signal.aborted; i += size) {
          await Promise.all(queue.slice(i, i + size).map(action => action()));
          if (queue === children && i + size < queue.length) await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      if (!signal.aborted) { setChecks(results); setPending(false); }
    }
    // 合并连续展开和加载产生的列表更新。
    const timer = window.setTimeout(() => void run(), 80);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, kind, focus, usage, branches, projectId, revision]);
  const acknowledge = useCallback((check: MapCheck) => {
    if (!adoptCheck(check)) return useSandglassStore.getState().showToast('无法保存本机比对基准');
    if (!check.child) {
      const bound = usage.get(keyOf(check.item.path))?.find(u => u.project === check.project && u.item === check.item);
      if (bound) cache.current.delete(bound);
    }
    setRevision(n => n + 1);
  }, [usage]);
  return { checks, pending, invalidate, acknowledge };
}
