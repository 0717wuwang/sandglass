import { fileManager } from '../../platform/system';
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FolderTree, Ellipsis, ExternalLink, FileText, Folder, FolderOpen, RefreshCw } from 'lucide-react';
import { AnchoredPopover } from '../../components/AnchoredPopover';
import { Segmented } from '../../components/Segmented';
import { materialItem } from '../../components/materialPeekTrigger';
import type { MaterialTarget } from '../../platform/materials';
import type { useMaterialBrowser } from './useMaterialBrowser';

type Browser = ReturnType<typeof useMaterialBrowser>;
const modified = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const icon = 'flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]';

export function MaterialActions({ name, relative, read, onLocate }: { onLocate?: () => void; name: string; relative: string; read: Browser['read'] }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const choose = (action: 'open' | 'reveal') => {
    setOpen(false);
    if (anchor.current) void read(anchor.current, relative, action);
  };
  return <>
    <button type="button" ref={anchor} className={'sg-material-actions ' + icon} aria-label={name + ' 的更多操作'} aria-expanded={open}
      onClick={() => setOpen(!open)}><Ellipsis size={14}/></button>
    {open && <AnchoredPopover anchor={anchor} open width={182} label="材料操作" onClose={() => setOpen(false)}>
      {onLocate && <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={() => { setOpen(false); onLocate(); }}><FolderTree size={13}/>在文件地图中定位</button>}
      <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={() => choose('open')}><ExternalLink size={13}/>用默认应用打开</button>
      <button type="button" className="sg-menu-item w-full hover:bg-[var(--bg-hover)]" onClick={() => choose('reveal')}><FolderOpen size={13}/>在{fileManager}中显示</button>
    </AnchoredPopover>}
  </>;
}

export const MaterialFolder = memo(function MaterialFolder({ folder, read, target }: { folder: NonNullable<Browser['folder']>; read: Browser['read']; target: MaterialTarget }) {
  const { relative, offset, entries, recent, more, partial } = folder;
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const up = relative.split('/').slice(0, -1).join('/');
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = recent ? 0 : scroll.current;
    if (!recent) scroll.current = 0;
  }, [folder, recent]);
  return <div className="mb-1 ml-2 min-w-0 border-l border-[var(--hairline-strong)] pl-2 text-xs">
    {relative && <button type="button" className="sg-link flex w-full items-center gap-1 py-1" aria-label="上一级目录"
      title={relative} onClick={e => void read(e.currentTarget, up)}><ChevronLeft size={13}/><span className="truncate">{relative}</span></button>}
    <div className="flex items-center justify-between gap-1 py-1">
      <Segmented label="浏览材料" value={recent ? 'recent' : 'inspect'}
        options={[{ key: 'inspect', label: '目录' }, { key: 'recent', label: '最近改动' }]}
        onChange={action => {
          if (!list.current || recent === (action === 'recent')) return;
          if (!recent) scroll.current = list.current.scrollTop;
          void read(list.current, relative, action);
        }} />
      <button type="button" className={icon} aria-label="刷新目录" title="刷新" onClick={e => void read(e.currentTarget, relative, recent ? 'recent' : 'inspect')}><RefreshCw size={12}/></button>
    </div>
    <div ref={list} data-material-group="" className="max-h-[218px] overflow-y-auto overscroll-contain" aria-label={recent ? '最近修改的文件' : '目录内容'}>
      {entries.map(entry => {
        const path = [relative, entry.relative].filter(Boolean).join('/');
        const where = recent && entry.relative !== entry.name && entry.relative.slice(0, -entry.name.length);
        return <div key={entry.relative} className="flex items-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]">
          <button type="button" title={path} className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 px-1 py-1 text-left"
            {...materialItem({ ...target, relative: path }, entry.folder)}
            onClick={e => void read(e.currentTarget, path)}>
            {entry.folder ? <Folder size={13} className="shrink-0 text-[var(--accent)]"/> : <FileText size={13} className="shrink-0 text-[var(--ink-muted)]"/>}
            <span className="min-w-0 flex-1"><span className="block truncate">{entry.name}</span>
              {where && <span className="block truncate text-[10.5px] text-[var(--ink-muted)]">{where}</span>}</span>
            <time className="font-mono-num shrink-0 text-[10.5px] text-[var(--ink-muted)]">{modified.format(entry.modified)}</time>
            {entry.folder && <ChevronRight size={11} className="shrink-0" />}
          </button>
          <MaterialActions name={entry.name} relative={path} read={read}/>
        </div>;
      })}
      {!entries.length && <p className="px-1 py-3 text-[var(--ink-muted)]">{recent ? '没有找到最近修改的文件' : '目录里没有可显示的内容'}</p>}
    </div>
    {partial && <p className="py-1 text-[var(--ink-muted)]">仅显示已读取范围内的结果</p>}
    {(more || offset > 0) && <div className="flex items-center justify-between py-1">
      <button type="button" disabled={!offset} className="sg-link disabled:opacity-40" onClick={e => void read(e.currentTarget, relative, 'inspect', Math.max(0, offset - 200))}>上一批</button>
      <span className="font-mono-num text-[var(--ink-muted)]">{offset + 1} – {offset + entries.length}</span>
      <button type="button" disabled={!more} className="sg-link disabled:opacity-40" onClick={e => void read(e.currentTarget, relative, 'inspect', offset + entries.length)}>下一批</button>
    </div>}
  </div>;
});
