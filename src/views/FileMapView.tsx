import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Ellipsis, FolderOpen, FolderPlus, FolderTree, HardDrive, Link2, RefreshCw, Search, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { materialName } from '../domain/deliverables';
import { Dialog } from '../components/Dialog';
import { AnchoredPopover } from '../components/AnchoredPopover';
import { EmptyState } from '../components/EmptyState';
import { PageAction, PageActionButton } from '../components/PageHeaderSlots';
import { Segmented } from '../components/Segmented';
import { Select } from '../components/Select';
import { useLocalPref } from '../hooks/useLocalPref';
import { fileStamp } from '../platform/delivery';
import { fileMapRoots, materialMessage } from '../platform/materials';
import type { FileMapTarget } from '../store/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { relocateLocalResource } from './projects/shared';
import { Canvas } from './fileMap/Canvas';
import { Details } from './fileMap/Details';
import { ancestors, indexUsage, keyOf, kinds, rootsFor, type Filter, type Kind, type Mode, type Root, type Usage } from './fileMap/model';
import { useTree } from './fileMap/useTree';
import './fileMap/fileMap.css';

const modes: { key: Mode; label: string }[] = [
  { key: 'down', label: '向下导图' }, { key: 'side', label: '侧向树' }, { key: 'list', label: '大纲' },
];
const clear: Filter = { query: '', kind: 'all', linked: false };
const store = useSandglassStore.getState;

export function FileMapView() {
  const projects = useSandglassStore(s => s.projects);
  const context = useSandglassStore(s => s.fileMapTarget);
  const setContext = useSandglassStore(s => s.setFileMapTarget);
  const [paths, setPaths] = useState<string[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const [last, remember] = useLocalPref('sg.file-map.current', '', (v): v is string => typeof v === 'string');
  const [aliases, saveAliases] = useLocalPref<Record<string, string>>('sg.file-map.aliases', {},
    (v): v is Record<string, string> => !!v && typeof v === 'object' && Object.values(v).every(name => typeof name === 'string'));
  const [editing, setEditing] = useState<Root>();
  const [chosen, setChosen] = useState('');
  const usage = useMemo(() => indexUsage(projects), [projects]);
  const { roots, locate } = useMemo(() => {
    const result = rootsFor(paths ?? [], projects, context);
    for (const [key, item] of result.roots) if (item.mapRoot && aliases[key]) item.name = aliases[key];
    return result;
  }, [paths, projects, context, aliases]);
  const key = chosen || locate?.key || last;
  // 仅自动恢复用户在地图中选过的目录。示例项目和导入的路径可能在本机不存在。
  const root = roots.get(key) ?? (paths?.length ? roots.get(keyOf(paths[0])) : undefined);

  useEffect(() => {
    let active = true;
    fileMapRoots('list').then(result => { if (active) setPaths(result ?? []); }).catch(err => {
      if (active) { setError(materialMessage(err)); setPaths([]); }
    });
    return () => { active = false; };
  }, []);

  function choose(next: string) {
    setChosen(next);
    remember(next);
    setContext(undefined);
    setError('');
  }
  async function change(action: 'add' | 'remove' | 'replace') {
    if (busy) return;
    setBusy(true);
    try {
      if (action === 'remove' && !await store().requestConfirm({ title: '移除常用目录？',
        message: '只从常用目录移除「' + root?.root + '」。原文件和项目绑定都会保留，已绑定目录仍可从项目进入。', confirmLabel: '移除入口' })) return;
      if (action === 'replace' && root && !root.mapRoot) {
        const ok = await relocateLocalResource(root.projectId, { id: root.id, kind: root.kind, path: root.root }, true);
        if (ok) {
          const item = store().projects.find(p => p.id === root.projectId)?.localPaths.find(r => r.id === root.id);
          if (item) { setChosen(''); setContext({ projectId: root.projectId, id: root.id }); remember(keyOf(item.path)); }
        }
        return;
      }
      const next = await fileMapRoots(action === 'remove' ? 'remove' : 'pick', action === 'add' ? undefined : root?.root);
      if (!next) return;
      setPaths(next);
      const first = next.length ? keyOf(next[0]) : '';
      if (root?.mapRoot && action !== 'add' && aliases[keyOf(root.root)]) {
        const old = keyOf(root.root), names = { ...aliases };
        delete names[old];
        if (action === 'replace' && !names[first] && !paths?.some(path => keyOf(path) === first && first !== old)) names[first] = aliases[old];
        saveAliases(names);
      }
      if (action === 'add' && root?.kind === 'file' && context && rootsFor(next, projects, context).locate?.key === first) {
        remember(first);
        setContext({ ...context, resume: false });
        setError('');
      } else choose(first);
      refresh(n => n + 1);
    } catch (err) { setError(materialMessage(err)); }
    finally { setBusy(false); }
  }
  if (!paths) return <div className="sg-label p-3" role="status">正在读取常用目录…</div>;
  if (!root) return <EmptyState center icon={FolderTree} className="h-full">
    <h2 className="mb-2 text-base font-semibold text-[var(--ink-primary)]">把一个目录展开成地图</h2>
    <p className="mb-4">按需浏览本机文件，拖动节点只调整地图上的位置。选择的目录仅保存在这台电脑。</p>
    <div className="flex items-center justify-center gap-3">
      <PageActionButton icon={FolderPlus} label="添加目录" onClick={() => void change('add')}/>
      {roots.size > 0 && <Select ariaLabel="选择项目目录" variant="ghost" value="" placeholder="从项目资料选择" menuWidth={364}
        options={[...roots].map(([value, item]) => ({ value, label: item.name, group: item.source, hint: item.root }))} onChange={choose}/>}
    </div>
    {(error || context) && <p role="alert" className="mt-3">{error || '原绑定已移除，请重新选择目录'}</p>}
  </EmptyState>;
  return <div className="fm-shell">
    {(error || (context && !locate)) && <div role="alert" className="flex items-center justify-between text-xs text-[var(--danger)]">
      {error || '原绑定已移除，请重新选择目录'}<button type="button" onClick={() => { setError(''); setContext(undefined); }}>关闭</button>
    </div>}
    {editing && <NameDialog root={editing} close={() => setEditing(undefined)} saveAlias={name => {
      const names = { ...aliases }, id = keyOf(editing.root);
      if (name === materialName(editing.kind, editing.root)) delete names[id];
      else names[id] = name;
      saveAliases(names);
    }}/>}
    <Workspace edit={() => setEditing(root)} key={JSON.stringify([root.root, root.id, root.projectId, version])} {...{ root, roots, context, usage, choose, change }}
      locate={locate?.key === key && !chosen && !context?.resume ? locate.relative : undefined}/>
  </div>;
}

type Props = {
  root: Root; roots: Map<string, Root>; context?: FileMapTarget; locate?: string; usage: Map<string, Usage[]>;
  edit: () => void; choose: (key: string) => void; change: (action: 'add' | 'remove' | 'replace') => Promise<void>;
};

function Workspace({ root, ...props }: Props) {
  const [kind, setKind] = useState(root.kind);
  useEffect(() => {
    if (root.kind !== 'path') return;
    let live = true;
    store().flushPersist(true).then(() => fileStamp({ ...root, relative: '' })).then(stamp => {
      if (live) setKind(stamp ? 'file' : 'folder');
    }).catch(() => { if (live) setKind('file'); });
    return () => { live = false; };
  }, [root]);
  return kind === 'path' ? <span role="status">正在核对路径…</span> : <MapBody root={{ ...root, kind }} {...props}/>;
}

function MapBody({ root, roots, usage, context, locate, choose, change, edit }: Props) {
  const [filter, setFilter] = useState(clear);
  const projects = useSandglassStore(s => s.projects);
  const { checking, acknowledge, state, setState, model, focus, select, reload, more, toggle, branches, searchFolders, progress, stop } = useTree(root, locate, usage, filter);
  const [menu, setMenu] = useState<'roots' | 'actions'>();
  const picker = useRef<HTMLButtonElement>(null), actions = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLButtonElement>(null);
  const selected = model.rows.find(r => !r.action && r.relative === state.selected);
  const refresh = () => { setMenu(undefined); reload(); };
  // 首次点选立即高亮，详情栏稍后占位，避免两次点击间节点移出指针。
  const [waiting, setWaiting] = useState(false);
  const pick = useCallback((path: string, pointer: boolean) => {
    if (pointer && !selected) setWaiting(true);
    select(path);
  }, [select, selected]);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setWaiting(false), 350);
    return () => clearTimeout(timer);
  }, [waiting]);
  const failure = branches.get(state.focus)?.error;
  const focusOn = useCallback((key: string) => { setFilter(clear); focus(key); }, [focus]);
  const activate = useCallback((row: { folder: boolean; relative: string }) => {
    setWaiting(false);
    if (row.folder) focusOn(row.relative);
    else preview.current?.click();
  }, [focusOn]);
  const add = () => { setMenu(undefined); void change('add'); };
  const selectRoot = (key: string) => { setMenu(undefined); choose(key); };
  const trail = ancestors(state.focus);
  const empty = !model.hits && (model.searching || filter.kind !== 'all') && !model.load.length;
  const hideFile = root.kind === 'file' && empty;
  const missing = !selected && state.selected !== null && !model.load.length && !model.searching && filter.kind === 'all' && !failure;
  const close = () => setState(s => ({ ...s, selected: null }));
  const resetFilter = (next: Filter) => { setFilter(next); setState(s => ({ ...s, camera: undefined })); };
  const modeSwitch = <Segmented label="文件地图排布" options={modes} value={state.mode}
    onChange={mode => setState(s => ({ ...s, mode, camera: undefined }))}/>;
  return <>
    <PageAction>{modeSwitch}</PageAction>
    <div className="fm-bar">
      <button type="button" ref={picker} aria-label="切换目录" aria-expanded={menu === 'roots'} title={root.root}
        className="fm-root" onClick={() => setMenu(menu === 'roots' ? undefined : 'roots')}>
        <FolderOpen size={16}/><span className="truncate">{root.name}</span><ChevronDown size={13}/></button>
      <AnchoredPopover anchor={picker} open={menu === 'roots'} label="切换目录" width={348} onClose={() => setMenu(undefined)}>
        <div className="max-h-[45vh] overflow-y-auto">
          {[...roots].map(([key, item]) => <button type="button" key={key} title={item.root} className="sg-menu-item w-full text-left hover:bg-[var(--bg-hover)]" onClick={() => selectRoot(key)}>
            <FolderTree size={14}/><span className="min-w-0 flex-1"><span className="block truncate">{item.name} · {item.source ?? '常用'}</span>
              <span className="block break-all text-[11px] text-[var(--ink-muted)]">{item.root}</span></span>
            {key === keyOf(root.root) ? <Check size={14}/> : null}</button>)}
        </div>
        <button type="button" onClick={add} className="sg-menu-item mt-1 w-full hover:bg-[var(--bg-hover)]"><FolderPlus size={14}/>添加目录</button>
      </AnchoredPopover>
      <div className="fm-crumbs">{trail.slice(1).map((part,i) => <span key={part} className="flex items-center gap-1">
        <ChevronRight size={12}/><button type="button" className="max-w-32 truncate" title={part} disabled={i === trail.length - 2} onClick={() => focusOn(part)}>{part.split('/').at(-1)}</button>
      </span>)}</div>
      {!!state.focus && <button type="button" className="sg-link shrink-0" onClick={() => focusOn('')}>回到根目录</button>}
      <label className="fm-search"><Search size={13}/>
        <input type="search" className="sg-field-hint sg-bare min-w-0 flex-1 appearance-none bg-transparent outline-none [&::-webkit-search-cancel-button]:appearance-none"
          placeholder="搜索已加载文件" aria-label="搜索已加载文件" value={filter.query} onChange={e => resetFilter({ ...filter, query: e.target.value })}
          onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); resetFilter(clear); } }}/>{filter.query && <button type="button" aria-label="清空搜索" onClick={() => resetFilter({ ...filter, query: '' })}><X size={12}/></button>}</label>
      <Select<Kind> variant="chip" ariaLabel="筛选文件类型" value={filter.kind} options={(Object.keys(kinds) as Kind[]).map(value => ({ value, label: kinds[value] }))}
        onChange={kind => resetFilter({ ...filter, kind })}/>
      <button type="button" className="fm-related" aria-pressed={filter.linked} title="仅显示已加载范围内的关联及其上级" onClick={() => resetFilter({ ...filter, linked: !filter.linked, projectId: undefined })}>
        <Link2 size={14}/>只看项目相关</button>
      {filter.linked && <Select variant="chip" className="max-w-40" ariaLabel="筛选关联项目" value={filter.projectId ?? ''}
        options={[{ value: '', label: '全部项目' }, ...projects.filter(p => p.localPaths.length).map(p => ({ value: p.id, label: p.title }))]}
        onChange={projectId => resetFilter({ ...filter, projectId: projectId || undefined })}/>}
      {!!usage.size && <button type="button" className="fm-related" aria-pressed={!!filter.changesOnly}
        onClick={() => resetFilter({ ...filter, changesOnly: !filter.changesOnly })}>只看有变动</button>}
      <button type="button" className="fm-tool" title="目录操作" aria-label="目录操作" ref={actions} onClick={() => setMenu(menu === 'actions' ? undefined : 'actions')}><Ellipsis size={16}/></button>
      <AnchoredPopover anchor={actions} open={menu === 'actions'} label="目录操作" width={190} onClose={() => setMenu(undefined)}>
        <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={refresh}><RefreshCw size={13}/>刷新目录</button>
        <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={add}><FolderPlus size={14}/>添加目录</button>
        <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={() => { setMenu(undefined); edit(); }}>编辑显示名</button>
        <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={() => { setMenu(undefined); void change('replace'); }}>{root.mapRoot ? '重新选择位置' : '更换项目绑定位置'}</button>
        {root.mapRoot && <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={() => { setMenu(undefined); void change('remove'); }}>移除常用入口</button>}
      </AnchoredPopover>
    </div>
    <div data-material-group={model.searching || state.mode === 'list' ? 'list' : 'directory'} className="fm-content" data-waiting={waiting}>
      {failure ? <EmptyState center icon={FolderTree} className="min-w-0 flex-1">
        <p role="alert">{failure}</p><p className="my-2 break-all text-xs">{root.root}</p>
        <div className="flex justify-center gap-4"><button type="button" className="sg-link" onClick={refresh}>重试</button>
          <button type="button" className="sg-link" onClick={() => state.focus ? focusOn('') : void change('replace')}>{state.focus ? '回到根目录' : '重新选择位置'}</button></div>
      </EmptyState> : hideFile ? <EmptyState center icon={FolderTree} className="min-w-0 flex-1">
        {checking ? '正在核对文件…' : '此文件不符合当前筛选'}
        <button type="button" className="sg-link mt-2" onClick={() => resetFilter(clear)}>显示原件</button>
      </EmptyState> : <Canvas {...{ root, state, setState, more, toggle }} rows={model.rows} searching={model.searching}
        activate={activate} select={pick}/>}
      {selected && !failure && !hideFile && <Details key={selected.key} row={selected} {...{ root, add, close, acknowledge }}
        context={filter.projectId && context?.projectId !== filter.projectId ? { projectId: filter.projectId } : context}
        previewRef={preview} focus={() => focusOn(selected.relative)}/>}
    </div>
    <footer className="fm-foot"><HardDrive size={13}/>
      <span role="status">{checking ? '正在核对已加载文件…' : progress ? `匹配 ${model.hits} 项 · ${progress.label}` : empty ? (filter.changesOnly ? '已核对的文件中没有匹配项 · 仅限已加载范围' : '已加载范围内没有匹配项') : missing ? '未找到原节点，请刷新目录或检查原件位置' : model.searching ? '匹配 ' + model.hits + ' 项 · 仅已加载范围' : '已展开 ' + model.rows.filter(r => !r.action).length + ' 项'}</span>
      {filter.query.trim() && root.kind !== 'file' && !failure && progress?.phase !== 'finished' && (
        progress?.phase === 'running' ? <button type="button" className="sg-link shrink-0" onClick={stop}>停止查找</button>
          : <button type="button" className="sg-link shrink-0" onClick={() => void searchFolders()}
              title="仅查当前目录及其子目录，分批读取名称，不读取文档正文">{progress ? '继续查找' : '在子目录中查找'}</button>
      )}
      {(model.searching || filter.kind !== 'all') && <button type="button" className="sg-link" onClick={() => resetFilter(clear)}>清除筛选</button>}
      {missing && <button type="button" className="sg-link" onClick={close}>关闭</button>}
      <span className="ml-auto truncate">{state.mode === 'list' ? '双击目录聚焦 · 双击文件预览' : '拖动节点调整位置 · 拖空白处平移'}</span>
    </footer>
  </>;
}

function NameDialog({ root, close, saveAlias }: { root: Root; close: () => void; saveAlias: (name: string) => void }) {
  const [value, setValue] = useState(root.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const original = materialName(root.kind, root.root);
  async function save() {
    const label = value.trim() || original;
    if (busy) return;
    if (root.mapRoot) saveAlias(label);
    else {
      const project = store().projects.find(p => p.id === root.projectId);
      const item = project?.localPaths.find(r => r.id === root.id);
      if (!project || !item || item.path !== root.root || item.label !== root.name) return setError('资料已变更，请重新打开');
      setBusy(true);
      try {
        if (!await store().updateProject(project.id, { localPaths: project.localPaths.map(r => r === item ? { ...r, label } : r) })) return;
      } catch { return setError('未能保存显示名，请重试'); }
      finally { setBusy(false); }
    }
    close();
  }
  return createPortal(<Dialog open size="sm" containFocus ariaLabel="编辑显示名" onClose={() => !busy && close()}>
    <form className="space-y-4 overflow-auto p-5 text-xs" onSubmit={e => { e.preventDefault(); void save(); }}>
      <h2 className="text-base font-semibold">编辑显示名</h2>
      <p className="break-all text-[var(--ink-secondary)]">{root.root}</p>
      <label className="grid gap-1.5">显示名
        <input autoFocus className="rounded-[var(--radius-sm)] px-2.5 py-2" value={value} placeholder={original} onChange={e => setValue(e.target.value)}/>
      </label>
      <p className="text-[var(--ink-muted)]">{root.mapRoot ? '仅在本机文件地图显示' : '同步到「' + root.source + '」的项目资料和交付卡'}，磁盘上的名称不变。恢复原名后，换位置时会跟随新路径。</p>
      {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
      <div className="flex justify-end gap-4">
        <button type="button" className="sg-link mr-auto" onClick={() => setValue(original)}>恢复原名</button>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button className="px-btn-primary fm-primary" disabled={busy}>保存</button>
      </div>
    </form>
  </Dialog>, document.body);
}
