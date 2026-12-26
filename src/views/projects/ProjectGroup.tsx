import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Ellipsis, Folder, FolderOpen, FolderPlus, Unlink } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { useSandglassStore } from '../../store/useSandglassStore';
import { isImeKey } from '../../utils/ime';

export function GroupButton({ name, compact = false }: { name?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const label = name ? '编辑分组 ' + name : '新建分组';
  return <>
    <button type="button" title={label} aria-label={label} onClick={() => setOpen(true)}
      className="flex h-7 shrink-0 items-center justify-center gap-1 rounded-[var(--radius-btn)] px-1.5 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]">
      {name ? <Ellipsis size={15} /> : <><FolderPlus size={15} />{!compact && label}</>}
    </button>
    {open && createPortal(<GroupEditor original={name} close={() => setOpen(false)} />, document.body)}
  </>;
}

function GroupEditor({ original, close }: { original?: string; close: () => void }) {
  const projects = useSandglassStore(s => s.projects);
  const save = useSandglassStore(s => s.saveProjectGroup);
  const active = projects.filter(p => p.status !== 'done');
  const [name, setName] = useState(original ?? '');
  const [ids, setIds] = useState(() => active.filter(p => original && p.groupName === original).map(p => p.id));
  const duplicate = name.trim() !== original && projects.some(p => p.groupName === name.trim());
  const allowed = name.trim() && !duplicate && (original || ids.length > 0);
  const title = original ? '编辑分组' : '新建分组';
  function submit(disband = false) {
    if (!disband && !allowed) return;
    if (save(original ?? null, disband ? '' : name, disband ? [] : ids)) close();
  }
  return <Dialog open onClose={close} ariaLabel={title} containFocus>
    <div className="p-5 pb-3">
      <h2 className="sg-section-title">{title}</h2>
      <input autoFocus className="mt-3 w-full rounded-[var(--radius-md)] border border-[var(--field-border)] bg-[var(--bg-field)] px-3 py-2 text-sm"
        placeholder="分组名称，例如 山野春刊" aria-label="分组名称" maxLength={48} value={name}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !isImeKey(e.nativeEvent)) submit(); }} />
      {duplicate && <p className="mt-1 text-xs text-[var(--danger)]">已有同名分组，请换一个名字</p>}
      <div className="mt-3 flex flex-wrap justify-between gap-1 text-xs text-[var(--ink-muted)]">
        <span>选择项目 · {ids.length} / {active.length}</span><span>项目各自排期，分组不影响顺延</span>
      </div>
    </div>
    <div className="min-h-0 overflow-y-auto overscroll-contain px-5">
      {active.map(p => {
        const on = ids.includes(p.id);
        const moved = p.groupName && p.groupName !== original && on;
        return <button key={p.id} type="button" role="checkbox" aria-checked={on}
          onClick={() => setIds(on ? ids.filter(id => id !== p.id) : [...ids, p.id])}
          className="flex w-full items-center gap-2 border-t border-[var(--hairline)] px-1 py-3 text-left text-[13px] hover:bg-[var(--bg-hover)]">
          <span className="grid h-4 w-4 shrink-0 place-items-center rounded-[var(--radius-sm)] border"
            style={{ borderColor: on ? 'var(--accent)' : 'var(--hairline-strong)', background: on ? 'var(--accent)' : undefined }}>
            {on && <Check size={12} color="var(--on-accent)" />}
          </span>
          <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: p.color }} />
          <span className="min-w-0 flex-1 break-all">{p.title}</span>
          <span className="max-w-[40%] break-all text-xs text-[var(--ink-muted)]">
            {moved ? '从「' + p.groupName + '」移入' : original && original === p.groupName && !on ? '移为独立项目' : p.groupName ?? '独立项目'}
          </span>
        </button>;
      })}
    </div>
    <div className="flex items-center gap-3 border-t border-[var(--hairline)] p-4 text-xs">
      {original && <button className="flex items-center gap-1 text-[var(--danger)]" onClick={() => submit(true)}><Unlink size={14} />解散分组</button>}
      <button className="ml-auto px-2 py-2" onClick={close}>取消</button>
      <button className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-40"
        disabled={!allowed} onClick={() => submit()}>{original ? '保存修改' : '创建分组'}</button>
    </div>
  </Dialog>;
}

export function GroupLabel({ name, count, folded, onToggle }: {
  name: string; count: number; folded: boolean; onToggle: () => void;
}) {
  const Icon = folded ? Folder : FolderOpen;
  return <div className="flex min-w-0 items-center gap-1">
    <button type="button" aria-expanded={!folded} onClick={onToggle} title={name}
      className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[var(--radius-btn)] px-1 py-2 text-xs font-semibold hover:bg-[var(--bg-hover)]">
      {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
      <Icon size={15} className="shrink-0 text-[var(--accent-ink)]" />
      <span className="truncate">{name}</span>
      <span className="font-mono-num text-[11px] font-normal text-[var(--ink-muted)]">{count}</span>
    </button>
    <GroupButton name={name} />
  </div>;
}
