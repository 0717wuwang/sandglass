import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fileStamp } from '../../platform/delivery';
import { inspectMaterial, materialMessage, type DirectoryEntry } from '../../platform/materials';
import { useSandglassStore } from '../../store/useSandglassStore';
import { ancestors, pageSize, prefKey, restored, visibleRows, type Branch, type Filter, type Root, type Usage } from './model';

export function useTree(root: Root, locate: string | undefined, usage: Map<string, Usage[]>, filter: Filter) {
  const [state, setState] = useState(() => restored(root, locate));
  const [branches, setBranches] = useState(new Map<string, Branch>());
  const [reveal, setReveal] = useState(() => ancestors(state.selected ?? state.focus));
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

  const read = useCallback(async (relative: string, previous?: Branch) => {
    const requests = pending.current;
    if (requests.has(relative)) return;
    requests.add(relative);
    const offset = previous?.offset ?? 0;
    const target = { projectId, id, root: path, mapRoot, relative };
    try {
      if (!mapRoot && !offset && !relative) await useSandglassStore.getState().flushPersist(true).catch(() => { throw 'save'; });
      const page = await inspectMaterial(target, 'list', offset);
      if (page.kind !== 'directory' || (page.more && !page.entries.length)) throw 'changed';
      const entries = new Map<string, DirectoryEntry>();
      for (const child of page.entries) {
        const key = relative ? relative + '/' + child.relative : child.relative;
        entries.set(key, { ...child, relative: key });
      }
      // 定位到第 200 项以后的原件时，单独核验下一段路径，无需遍历中间各页。
      const next = reveal[reveal.indexOf(relative) + 1];
      if (!offset && next && !entries.has(next) && (page.more || page.partial)) {
        try {
          const stamp = await fileStamp({ ...target, relative: next });
          entries.set(next, { relative: next, name: next.split('/').at(-1)!, folder: stamp === null, modified: stamp?.modified ?? 0 });
        } catch { /* 没有通过原目录范围核验，不能插入。 */ }
      }
      const combined = new Map(previous?.entries.map(e => [e.relative, e]));
      for (const [key, entry] of entries) combined.set(key, entry);
      const items = [...combined.values()];
      const pin = items.findIndex(e => e.relative === next);
      if (pin >= pageSize) items.unshift(...items.splice(pin, 1));
      if (requests !== pending.current) return;
      setBranches(old => new Map(old).set(relative, { ...page, entries: items, offset: offset + page.entries.length }));
    } catch (error) {
      if (requests !== pending.current) return;
      setBranches(old => new Map(old).set(relative, { entries: [], more: false, partial: false, offset, ...previous, error: materialMessage(error) }));
    } finally {
      requests.delete(relative);
    }
  }, [projectId, id, path, mapRoot, reveal]);

  const { expanded, counts, focus: focused } = state;
  const model = useMemo(() => visibleRows(root, branches, { expanded, counts, focus: focused }, usage, filter),
    [root, branches, expanded, counts, focused, usage, filter]);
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
    setState(s => {
      if (!model.searching) return { ...s, selected: relative };
      // 从搜索命中进入详情，清空搜索后仍能看见刚才选中的原件。
      const trail = ancestors(relative);
      const counts = { ...s.counts };
      for (const [i, parent] of trail.slice(0, -1).entries()) {
        const index = branches.get(parent)?.entries.findIndex(e => e.relative === trail[i + 1]) ?? -1;
        if (index >= (Number(counts[parent]) || pageSize)) counts[parent] = index + 1;
      }
      return { ...s, selected: relative, expanded: [...new Set([...s.expanded, ...trail.slice(0, -1)])], counts };
    });
  }, [branches, model.searching]);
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
  function reload() {
    pending.current = new Set();
    setReveal(ancestors(state.selected ?? state.focus));
    setBranches(new Map());
  }
  return { state, setState, model, reload, more, toggle, focus, select, branches };
}
