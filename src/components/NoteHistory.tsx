import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArchiveRestore, Copy, History, Plus, Trash2, X } from 'lucide-react';
import { diffLines } from 'diff';
import type { NoteItem, NoteVersion } from '../domain/types';
import { finishNoteEdit, restoreNoteVersion, versionsFor } from '../domain/noteHistory';
import { unlinkNote } from '../domain/noteLinks';
import { deliverySize, deliveryTime } from '../domain/delivery';
import { useSandglassStore } from '../store/useSandglassStore';
import { Dialog } from './Dialog';
import { mountNoteImage } from './noteImages';

function OldImage({ hash }: { hash: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => { if (host.current) return mountNoteImage(host.current, hash, '历史贴图'); }, [hash]);
  return <div ref={host} className="mt-2" />;
}

function Changes({ version, note }: { version: NoteVersion; note: NoteItem }) {
  const before = version.title + '\n' + version.content;
  const after = note.title + '\n' + note.content;
  const diff = useMemo(() => before.length + after.length < 500_000 ?
    diffLines(before, after, { timeout: 50, maxEditLength: 600 }) : undefined, [before, after]);
  const images = [...new Set(Array.from(version.content.matchAll(/#sg-image\/([0-9a-f]{64})/g), m => m[1]))];
  return <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
    <p className="mb-3 text-xs text-[var(--ink-muted)]">{before === after ? '与当前版本相同' :
      diff ? '与当前对比 · 删除线为旧版内容，底色为后来新增' : '改动较多，显示旧版全文'}</p>
    <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{diff ? diff.map((part, i) =>
      part.removed ? <del key={i} className="text-[var(--danger)]">{part.value}</del> :
        part.added ? <ins className="bg-[var(--accent-soft)] text-[var(--accent-ink)] no-underline" key={i}>{part.value}</ins> :
          part.value) : before}</div>
    {images.map(hash => <OldImage key={hash} hash={hash} />)}
  </div>;
}

const store = useSandglassStore.getState;
export function NoteHistory({ note, select }: { note: NoteItem; select: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [id, pick] = useState('');
  const [name, setName] = useState('');
  const versions = note.versions ?? [];
  const selected = versions.find(v => v.id === id) ?? versions[0];
  useEffect(() => {
    const close = () => {
      const current = store().notes.find(n => n.id === note.id);
      if (current) finishNoteEdit(current);
    };
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('blur', close); close(); };
  }, [note.id]);
  function save() {
    const list = versionsFor(note, Date.now(), name.trim() || '手动留版');
    void store().updateNote(note.id, { versions: list });
    pick(list[0].id);
    setName('');
  }
  async function copy(v: NoteVersion) {
    const next = await store().addNote('quick', { title: v.title + ' · 副本', content: unlinkNote(v.content), projectId: note.projectId });
    setOpen(false);
    select(next.id);
  }
  const size = useMemo(() => open ? deliverySize(new Blob([JSON.stringify(note.versions ?? [])]).size) : '', [open, note.versions]);
  return <>
    <button type="button" className="sg-menu-item" title="版本历史" aria-label="版本历史"
      onClick={() => { finishNoteEdit(note); setName(''); pick(''); setOpen(true); }}><History size={15} /></button>
    {open && createPortal(<Dialog open containFocus size="xl" ariaLabel="笔记版本历史" onClose={() => setOpen(false)}>
      <header className="flex items-center gap-3 border-b border-[var(--hairline)] p-4">
        <strong className="min-w-0 flex-1 truncate text-sm">版本历史 · {note.title || '无标题'}</strong>
        <input aria-label="版本名称" placeholder="版本名称（选填）" value={name} maxLength={60} onChange={e => setName(e.target.value)}
          className="w-40 rounded-[var(--radius-md)] bg-[var(--bg-field)] px-3 py-2 text-xs" />
        <button type="button" className="sg-link flex items-center gap-1 text-xs" onClick={save}><Plus size={13}/>保存当前版</button>
        <button className="sg-menu-item" aria-label="关闭历史" onClick={() => setOpen(false)}><X size={16}/></button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="w-[30%] overflow-auto border-r border-[var(--hairline)] p-2">
          {versions.map(v => <button key={v.id} onClick={() => pick(v.id)} aria-pressed={v === selected}
            className="block w-full rounded-[var(--radius-md)] p-2 text-left text-xs hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)]">
            <strong className="block truncate">{v.name || v.title || '自动留版'}</strong>
            <span className="text-[var(--ink-muted)]">{deliveryTime(v.at)}</span></button>)}
        </aside>
        {selected ? <Changes key={selected.id} version={selected} note={note}/> :
          <p className="m-auto p-4 text-sm text-[var(--ink-muted)]">下次编辑会保留之前的内容，也可以先为当前版本命名。</p>}
      </div>
      {selected && <div className="flex flex-wrap items-center gap-3 border-t border-[var(--hairline)] p-3 text-xs">
        <button className="sg-menu-item" aria-label="删除此版本" onClick={async () => {
          if (!await store().requestConfirm({ title:'删除这个版本？', message:'不影响当前正文和其他版本。', danger:true, confirmLabel:'删除' })) return;
          const current = store().notes.find(n => n.id === note.id);
          if (current) await store().updateNote(note.id, { versions: current.versions?.filter(v => v.id !== selected.id) });
        }}><Trash2 size={14}/></button>
        {name.trim() && <button className="sg-link" onClick={() => {
          void store().updateNote(note.id, { versions: versions.map(v => v === selected ? { ...v, name: name.trim() } : v) }); setName('');
        }}>所选版改名</button>}
        <button className="sg-menu-item ml-auto" onClick={() => void copy(selected)}><Copy size={14}/>另存为笔记</button>
        <button className="sg-link flex items-center gap-1" disabled={note.content === selected.content && note.title === selected.title} onClick={() => {
          void store().updateNote(note.id, restoreNoteVersion(note, selected, Date.now()));
          setOpen(false);
        }}><ArchiveRestore size={14}/>恢复为新版</button>
      </div>}
      <p className="px-4 pb-3 text-xs text-[var(--ink-muted)]">标题与正文共 {size} · 自动保留最近 20 版，手动和命名版本保留至删除。贴图需另备份。</p>
    </Dialog>, document.body)}
  </>;
}
