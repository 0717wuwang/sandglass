import { ProjectLinkKind } from './ProjectLinkKind';
import { useState, type ReactNode } from 'react';
import { AlertTriangle, FileText, FolderOpen, NotebookPen, X } from 'lucide-react';
import { Dialog } from './Dialog';
import { deliverableMaterials, deliverableNotes, isNoteEvidence } from '../domain/deliverables';
import type { Deliverable, NoteItem, Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';

/** 确认交付：列出没勾的条件，勾选这次核对用到的材料和笔记作为验收依据。已交付的卡用它修改依据。 */
export function DeliveryCheckDialog() {
  const check = useSandglassStore(s => s.deliveryCheck);
  const close = useSandglassStore(s => s.closeDeliveryCheck);
  const notes = useSandglassStore(s => s.notes);
  const project = useSandglassStore(s => (check ? s.projects.find(p => p.id === check.projectId) ?? null : null));
  const card = project?.deliverables.find(d => d.id === check?.deliverableId) ?? null;
  return (
    <Dialog open={!!project && !!card} onClose={close} size="sm" ariaLabel="确认交付">
      {project && card && <CheckBody key={card.id} project={project} card={card} notes={notes} onDone={close} />}
    </Dialog>
  );
}

function CheckBody({ project, card, notes, onDone }: { project: Project; card: Deliverable; notes: NoteItem[]; onDone: () => void }) {
  const updateDeliverable = useSandglassStore(s => s.updateDeliverable);
  const showToast = useSandglassStore(s => s.showToast);
  const delivered = card.status === 'delivered';
  const open = card.criteria.filter(c => !c.checkedOn);
  const materials = deliverableMaterials(project, card);
  const related = deliverableNotes(notes, project.id, card.id);
  const [picked, setPicked] = useState(() => new Set([
    ...materials.filter(m => m.evidence).map(m => m.id),
    ...related.filter(n => isNoteEvidence(n, card.id)).map(n => n.id),
  ]));
  const toggle = (id: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function confirm() {
    try {
      await updateDeliverable(project.id, card.id, {
        ...(!delivered && { status: 'delivered', confirmIncomplete: true }),
        materials: card.materialRefs.map(ref => ({ id: ref.id, evidence: picked.has(ref.id) })),
        evidenceNoteIds: related.filter(n => picked.has(n.id)).map(n => n.id),
      });
      onDone();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  }

  const option = (id: string, icon: ReactNode, name: string) => (
    <label key={id} className="flex min-w-0 cursor-pointer items-center gap-2.5 py-1.5 text-[13px]">
      <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" checked={picked.has(id)} onChange={() => toggle(id)} />
      <span className="shrink-0 text-[var(--ink-muted)]">{icon}</span>
      <span className="min-w-0 truncate" title={name}>{name}</span>
    </label>
  );

  return (
    <form className="flex min-h-0 flex-col" onSubmit={e => { e.preventDefault(); void confirm(); }}>
      <div className="flex items-start justify-between gap-3 px-6 pb-3 pt-5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
            <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: project.color }} />
            <span className="truncate">{project.title}</span>
          </div>
          <h2 className="mt-1 text-sm font-semibold">{delivered ? '验收依据' : '确认交付'}「{card.title}」</h2>
        </div>
        <button type="button" onClick={onDone} aria-label="关闭弹窗" className="text-[var(--ink-muted)]"><X size={16} /></button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
        {open.length > 0 && !delivered && (
          <div className="text-xs">
            <p className="flex items-center gap-1.5 text-[var(--warning)]"><AlertTriangle size={13} />还有 {open.length} 条验收条件没勾</p>
            <ul className="mt-1.5 space-y-1 pl-5 text-[var(--ink-secondary)]">
              {open.map(c => <li key={c.id} className="list-disc">{c.title}</li>)}
            </ul>
          </div>
        )}
        {materials.length + related.length > 0 && (
          <div>
            <p className="text-[11px] text-[var(--ink-muted)]">勾出这次核对用到的材料和笔记，阶段汇报会把它们列为验收依据</p>
            <div className="mt-1.5">
              {materials.map(m => option(m.id, m.kind === 'link' ? <ProjectLinkKind kind={m.linkKind} /> : m.kind === 'folder' ? <FolderOpen size={14} /> : <FileText size={14} />, m.name))}
              {related.map(n => option(n.id, <NotebookPen size={14} />, n.title || '未命名笔记'))}
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-[var(--hairline)] px-6 py-3 text-xs">
        <button type="button" onClick={onDone} className="rounded-[var(--radius-btn)] px-3 py-1.5 hover:bg-[var(--bg-hover)]">{open.length && !delivered ? '返回核对' : '取消'}</button>
        <button type="submit" autoFocus className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-1.5">{delivered ? '保存' : '确认交付'}</button>
      </div>
    </form>
  );
}
