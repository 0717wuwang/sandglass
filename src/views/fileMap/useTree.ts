import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fileStamp } from '../../platform/delivery';
import { inspectMaterial, materialMessage, type DirectoryEntry } from '../../platform/materials';
import { useSandglassStore } from '../../store/useSandglassStore';
import { useMapChecks } from './useMapChecks';
import { ancestors, pageSize, prefKey, restored, visibleRows, type Branch, type Filter, type Root, type Usage } from './model';

export function useTree(root: Root, locate: string | undefined, usage: Map<string, Usage[]>, filter: Filter) {
  const [state, setState] = useState(() => restored(root, locate));
  const [branches, setBranches] = useState(new Map<string, Branch>());
  const reveal = useMemo(() => ancestors(state.selected ?? state.focus), [state.selected, state.focus]);
  const pending = useRef(new Set<string>());
  const { projectId, id, root: path, mapRoot } = root;

  useEffect(() => {
    const save = () => {
      try { localStorage.setItem(prefKey(path), JSON.stringify(state)); } catch { /* 本机存储不足不影响浏览。 */ }
    };
    const timer = window.setTimeout(save, 300);
    window.addEventListener('pagehide', save);
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', save); };
  }, [path, state]);
  // 离页、切根时也要保存最后一次拖动；不持久化目录列表和内容。
  const latest = useRef(state);
  useEffect(() => { latest.current = state; }, [state]);
  useEffect(() => () => {
    try { localStorage.setItem(prefKey(path), JSON.stringify(latest.current)); } catch { /* 仅本机偏好 */ }
  }, [path]);

  const read = useCallback(async (relative: string, previous?: Branch, signal?: AbortSignal) => {
    const requests = pending.current;
    if (signal?.aborted || requests.has(relative)) return;
    requests.add(relative);
    // 原生读取可能稍后才返回。取消时立即让出目录，旧请求结束时不能清掉新请求。
    const release = () => requests.delete(relative);
    signal?.addEventListener('abort', release, { once: true });
    const offset = previous?.offset ?? 0;
    const target = { projectId, id, root: path, mapRoot, relative };
    try {
      if (!mapRoot && !offset && !relative) await useSandglassStore.getState().flushPersist(true).catch(() => { throw 'save'; });
      if (signal?.aborted) return;
      const page = await inspectMaterial(target, 'list', offset);
      if (signal?.aborted) return;
      if (page.kind !== 'directory' || (page.more && !page.entries.length)) throw 'changed';
      const entries = new Map<string, DirectoryEntry>();
      for (const child of page.entries) {
        const key = relative ? relative + '/' + child.relative : child.relative;
        entries.set(key, { ...child, relative: key });
      }
      // 定位到第 200 项以后的原件时，单独核验下一段路径，无需遍历中间各页。
      const next = reveal[reveal.indexOf(relative) + 1];
      if (!signal && !offset && next && !entries.has(next) && (page.more || page.partial)) {
        try {
          const stamp = await fileStamp({ ...target, relative: next });
          entries.set(next, { relative: next, name: next.split('/').at(-1)!, folder: stamp === null, modified: stamp?.modified ?? 0, size: stamp?.size });
        } catch { /* 没有通过原目录范围核验，不能插入。 */ }
      }
      const combined = new Map(previous?.entries.map(e => [e.relative, e]));
      for (const [key, entry] of entries) combined.set(key, entry);
      const items = [...combined.values()];
      if (requests !== pending.current) return;
      const branch = { ...page, entries: items, offset: offset + page.entries.length };
      if (!signal) setBranches(old => new Map(old).set(relative, branch));
      return branch;
    } catch (error) {
      if (requests !== pending.current || signal?.aborted) return;
      setBranches(old => new Map(old).set(relative, { entries: [], more: false, partial: false, offset, ...previous, error: materialMessage(error) }));
    } finally {
      signal?.removeEventListener('abort', release);
      if (!signal?.aborted) release();
    }
  }, [projectId, id, path, mapRoot, reveal]);

  const { expanded, counts, focus: focused } = state;
  const { checks, pending: checking, invalidate, acknowledge } = useMapChecks(root, branches, usage, focused, filter.projectId);
  const model = useMemo(() => visibleRows(root, branches, { expanded, counts, focus: focused }, usage, filter, reveal, checks),
    [root, branches, expanded, counts, focused, usage, filter, reveal, checks]);
  useEffect(() => {
    for (const key of model.load) {
      if (pending.current.size >= 3) break;
      void read(key, branches.get(key));
    }
  }, [model.load, branches, read]);

  const more = useCallback((relative: string) => {
    const branch = branches.get(relative);
    if (!branch) return;
    const count = Number(counts[relative]) || pageSize;
    const remaining = branch.entries.filter(e => filter.kind !== 'folder' || e.folder).length;
    if (branch.error || ((model.searching || count >= remaining) && branch.more)) void read(relative, branch);
    if (!branch.error && !model.searching) setState(s => ({ ...s, counts: { ...s.counts, [relative]: count + pageSize } }));
  }, [branches, counts, filter.kind, model.searching, read]);

  const select = useCallback((relative: string) => {
    if (!model.searching) return setState(s => ({ ...s, selected: relative }));
    // 搜索只定位这一条路径，不把命中项之前的几千条都记成手动展开。
    const trail = ancestors(relative);
    setState(s => ({ ...s, selected: relative, expanded: [...new Set([...s.expanded, ...trail.slice(0, -1)])] }));
  }, [model.searching]);
  const toggle = useCallback((relative: string) => {
    setState(s => {
      const closing = s.expanded.includes(relative);
      const selected = closing && s.selected && (!relative || s.selected.startsWith(relative + '/')) ? relative : s.selected;
      return { ...s, selected, expanded: closing ? s.expanded.filter(p => p !== relative) : [...s.expanded, relative] };
    });
  }, []);
  const focus = useCallback((relative: string) => {
    setState(s => ({ ...s, focus: relative, selected: null, camera: undefined, expanded: [...new Set([...s.expanded, ...ancestors(relative)])] }));
  }, []);
  // 用户主动查找时，仍逐页走原有授权目录接口。切换范围或取消后丢弃运行中的那一页。
  const scan = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ phase: 'running' | 'paused' | 'finished'; label: string }>();
  useEffect(() => {
    setProgress(undefined);
    return () => { scan.current?.abort(); scan.current = null; };
  }, [focused, filter]);

  function stop() {
    scan.current?.abort();
    scan.current = null;
    setProgress({ phase: 'paused', label: '已停止 · 仅已加载范围' });
  }
  async function searchFolders() {
    if (scan.current || root.kind === 'file' || !filter.query.trim()) return;
    const controller = new AbortController();
    scan.current = controller;
    const { signal } = controller;
    const queue = [focused];
    let pages = 0, added = 0, missed = 0;
    setProgress({ phase: 'running', label: '正在查找子目录…' });
    // 先合并一批结果，避免每个子目录都触发整张地图布局。
    const batch = new Map<string, Branch>();
    let lastPaint = performance.now();
    function publish() {
      if (!batch.size) return;
      const ready = [...batch];
      batch.clear();
      setBranches(old => {
        const updated = new Map(old);
        for (const [key, page] of ready) {
          if ((old.get(key)?.offset ?? 0) <= page.offset) updated.set(key, page);
        }
        return updated;
      });
      lastPaint = performance.now();
    }
    // 每次有界读取。下一次跳过已读的页，不把查找过程记成手动展开。
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i];
      let branch = branches.get(key);
      while (!branch || (branch.more && !branch.error)) {
        if (pages >= 120 || added >= 4000) {
          publish();
          scan.current = null;
          setProgress({ phase: 'paused', label: '还有未查目录或分页' });
          return;
        }
        const offset = branch?.offset ?? 0;
        const next = await read(key, branch, signal);
        if (signal.aborted) return;
        pages++;
        if (!next) break;
        added += next.offset - offset;
        branch = next;
        batch.set(key, next);
        if (performance.now() - lastPaint >= 100) {
          publish();
          setProgress({ phase: 'running', label: `查找中 · 新读 ${added} 项` });
        }
      }
      if (!branch || branch.partial || branch.more || branch.error) missed++;
      for (const child of branch?.entries ?? []) {
        if (child.folder) queue.push(child.relative);
      }
    }
    publish();
    scan.current = null;
    setProgress({ phase: 'finished', label: missed ? `${missed} 个目录未查全，请刷新后重试` : '已查当前目录及子目录' });
  }
  const reload = useCallback(() => {
    scan.current?.abort();
    scan.current = null;
    invalidate();
    setProgress(undefined);
    pending.current = new Set();
    setBranches(new Map());
  }, [invalidate]);
  useEffect(() => {
    if (!usage.size) return;
    let timer: number;
    function resume() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hidden && !scan.current && !document.querySelector('[role="dialog"]')) reload();
      }, 350);
    }
    window.addEventListener('focus', resume);
    return () => { clearTimeout(timer); window.removeEventListener('focus', resume); };
  }, [reload, usage.size]);
  return { checking, acknowledge, state, setState, model, reload, more, toggle, focus, select, branches,
    searchFolders, progress, stop };
}
