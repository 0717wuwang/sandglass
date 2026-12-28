import { useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Copy, ExternalLink, Eye, FolderOpen, Focus, Plus, Unlink, X } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Select';
import { MaterialNameHint } from '../projects/MaterialNameHint';
import { MaterialPreview } from '../projects/MaterialPreview';
import { materialPeek } from '../../components/materialPeekTrigger';
import { useMaterialBrowser } from '../projects/useMaterialBrowser';
import { materialName, projectMaterials, sameTargetMaterial } from '../../domain/deliverables';
import type { Deliverable, Project } from '../../domain/types';
import { useDialogEscape } from '../../hooks/useDialogKeyboard';
import { fileStamp } from '../../platform/delivery';
import { sinceReceipt } from '../../platform/materialChecks';
import { materialMessage } from '../../platform/materials';
import { fileManager } from '../../platform/system';
import { useSandglassStore } from '../../store/useSandglassStore';
import type { FileMapTarget } from '../../store/types';
import { FileIcon, Picture } from './Canvas';
import type { MapCheck } from './useMapChecks';
import { deliveryTime, deliverySize, imageFormat } from '../../domain/delivery';
import { pathAt, type Root, type Row, type Usage } from './model';

const store = useSandglassStore.getState;
const stage = (p: Project, d: Deliverable) => p.milestones.find(m => m.id === d.milestoneId)?.title ?? '未分阶段';
type Selected = { row: Row; root: Root; context?: Pick<FileMapTarget, 'projectId' | 'deliverableId'> };

function LinkDialog({ row, root, context, card, close }: Selected & { card: boolean; close: () => void }) {
  const projects = useSandglassStore(s => s.projects);
  const [projectId, setProject] = useState(context?.projectId ?? projects.find(p => p.status !== 'done' && (!card || p.deliverables.length))?.id ?? projects[0]?.id);
  const [cardId, setCard] = useState(context?.deliverableId ?? '');
  const project = projects.find(p => p.id === projectId);
  const delivery = project?.deliverables.find(d => d.id === cardId);
  const value = pathAt(root.root, row.relative);
  const kind = row.folder ? 'folder' : 'file';
  const existing = project && sameTargetMaterial(project, '', kind, value);
  const mismatch = existing && existing.kind !== 'path' && existing.kind !== kind;
  const [name, setName] = useState(materialName(kind, value));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const label = existing?.name ?? name;
  const duplicate = existing && (card ? delivery?.materialRefs.some(r => r.id === existing.id) :
    project?.localPaths.some(r => r.id === existing.id && !r.deliverableOnly));
  const title = card ? '关联交付物' : '添加到项目资料';
  async function submit() {
    if (!project || (card && !delivery) || busy || duplicate || mismatch) return;
    if (value.trim() !== value) return setError('路径首尾有空格，无法安全绑定');
    setBusy(true);
    try {
      const meta = await fileStamp({ projectId: root.projectId, id: root.id, root: root.root, mapRoot: root.mapRoot, relative: row.relative });
      if ((meta === null) !== row.folder) throw 'changed';
      if (!store().projects.includes(project)) throw new Error('项目资料已变更，请重新核对');
      if (card && delivery) {
        const ref = existing ? { id: existing.id } : { name, kind, value } as const;
        await store().updateDeliverable(project.id, delivery.id, { materials: [...delivery.materialRefs, ref] });
        store().showToast('已关联「' + delivery.title + '」，交付状态保持不变');
      } else await store().addLocalResource(project.id, { path: value, kind, label });
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : materialMessage(err));
      setBusy(false);
    }
  }
  return createPortal(<Dialog open size="sm" containFocus ariaLabel={title} onClose={() => !busy && close()}>
    <form className="space-y-4 overflow-auto p-5 text-xs" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="break-all text-[var(--ink-secondary)]">{value}</p>
      <div className="grid gap-1.5">项目
        <Select ariaLabel="项目" value={project?.id ?? ''} placeholder="选择项目" options={projects.map(p => ({ value: p.id, label: p.title, dot: p.color, hint: p.status === 'done' ? '已归档' : '' }))}
          onChange={id => { setProject(id); setCard(''); setError(''); }}/></div>
      {card && <div className="grid gap-1.5">交付物
        <Select ariaLabel="交付物" value={cardId} onChange={setCard} placeholder={project?.deliverables.length ? '选择已有交付物' : '请先在项目中创建交付物'}
          disabled={!project?.deliverables.length} options={project?.deliverables.map(d => ({ value: d.id, label: d.title, group: stage(project, d) })) ?? []}/>
      </div>}
      <label className="grid gap-1.5">项目中的显示名
        <input className="rounded-[var(--radius-sm)] px-2.5 py-2" value={label} readOnly={!!existing} onChange={e => setName(e.target.value)}/>
      </label>
      {project && <MaterialNameHint draft={{ name, kind, value }} others={projectMaterials(project)} onChoose={setName}/>}
      <p className="text-[var(--ink-muted)]">{row.folder ? '只关联目录，不导入其中的文件。' : '保留磁盘上的原文件和名称。'}{card && '定稿和验收仍在交付卡上完成。'}</p>
      {mismatch ? <p role="alert" className="text-[var(--danger)]">此路径的文件或目录类型已改变，请先在项目中重新绑定资料</p> :
        error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
      <div className="flex justify-end gap-4">
        <button type="button" onClick={close} disabled={busy}>取消</button>
        <button className="px-btn-primary fm-primary" disabled={!project || !label.trim() || (card && !delivery) || duplicate || mismatch || busy}>{duplicate ? '已关联' : card ? '确认关联' : '确认添加'}</button>
      </div>
    </form>
  </Dialog>, document.body);
}

async function detach({ project, item }: Usage, card?: Deliverable) {
  const evidence = card?.materialRefs.some(r => r.id === item.id && r.evidence);
  const scope = card ? '「' + card.title + '」的材料引用' : '「' + project.title + '」的项目资料入口';
  if (!await store().requestConfirm({
    title: '解除「' + item.label + '」的关联？',
    message: '仅移除' + scope + '。' + (evidence ? '这份材料也是当前验收依据。' : '') + '磁盘原件、其他引用、交付状态和历史记录都会保留。',
    confirmLabel: '解除关联', danger: true,
  })) return;
  if (!store().projects.includes(project)) return store().showToast('项目资料已变更，请重新核对');
  try {
    if (card) await store().updateDeliverable(project.id, card.id, { materials: card.materialRefs.filter(r => r.id !== item.id) });
    else await store().removeLocalResource(project.id, item.id);
    store().showToast('已解除关联');
  } catch (err) { store().showToast(err instanceof Error ? err.message : '解除失败，请重试'); }
}

export function Details({ root, row, context, focus, close, add, previewRef, acknowledge }: Selected & { acknowledge: (entry: MapCheck) => void; previewRef: RefObject<HTMLButtonElement | null>; focus: () => void; close: () => void; add: () => void }) {
  const [link, setLink] = useState<'project' | 'card'>();
  const hasProjects = useSandglassStore(s => s.projects.length > 0);
  const browser = useMaterialBrowser(root);
  const { relative } = row;
  const path = pathAt(root.root, relative);
  useDialogEscape(!link && !browser.selection, close);
  const origin = { label: '文件地图' };
  const preview = (el: HTMLElement) => void browser.read(el, relative);
  const peek = materialPeek({ ...root, relative }, row.folder);
  const usageRow = (usage: Usage, card?: Deliverable) => {
    const { project, item } = usage;
    const comparison = card && sinceReceipt(card, item, row.checks?.find(c => c.project.id === project.id && c.item.id === item.id && !c.child)?.result);
    const label = card ? stage(project, card) + ' / ' + card.title : '项目资料';
    return <div key={card?.id ?? 'project'} className="fm-usage">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => card
        ? store().openDeliverable(project.id, card.id, origin, item.id)
        : store().openProjectContext(project.id, origin, item.id)}>
        <span className="size-2 shrink-0 rounded-full" style={{ background: project.color }}/>
        <span className="min-w-0 flex-1"><strong className="block truncate">{project.title}</strong>
          <span className="block break-words text-[11.5px] text-[var(--ink-secondary)]">{label}</span>
          {comparison && <span className="block text-[11px] text-[var(--ink-muted)]">{comparison}</span>}
          {item.label !== row.name && <span className="block break-all text-[11px] text-[var(--ink-muted)]">{item.label}</span>}
        </span><ArrowUpRight size={13}/>
      </button>
      <button type="button" className="fm-tool" aria-label={'解除关联 · ' + project.title + ' · ' + label} title="解除关联" onClick={() => void detach(usage, card)}><Unlink size={13}/></button>
    </div>;
  };
  return <aside className="fm-details" aria-label="资料详情">
    <div className="flex items-center gap-2"><FileIcon row={row} size={18}/><h2 onPointerEnter={peek} className="min-w-0 flex-1 break-all text-sm font-semibold">{row.name}</h2>
      <button type="button" aria-label="关闭详情" className="fm-tool" onClick={close}><X size={15}/></button></div>
    {!row.folder && imageFormat(row.name) && <button type="button" className="mt-3 w-full" aria-label="放大预览" onPointerEnter={peek} onClick={e => preview(e.currentTarget)}><Picture row={row} root={root}/></button>}
    <p title={path} className="fm-source my-3 select-text break-all text-[11.5px] text-[var(--ink-secondary)]">{relative ? path.slice(0, -row.name.length) : path}</p>
    <div className="fm-actions">
      {row.folder ? <button type="button" onClick={focus}><Focus size={14}/>聚焦</button> :
        <button type="button" ref={previewRef} onClick={e => preview(e.currentTarget)}><Eye size={14}/>预览</button>}
      <button type="button" onClick={e => void browser.read(e.currentTarget, relative, 'open')}><ExternalLink size={13}/>打开</button>
      <button type="button" aria-label="复制路径" title="复制路径" onClick={async () => {
        try { await navigator.clipboard.writeText(path); store().showToast('已复制路径'); }
        catch { store().showToast('复制失败，请选中上方路径复制'); }
      }}><Copy size={14}/></button>
      <button type="button" title={'在' + fileManager + '中显示'} aria-label={'在' + fileManager + '中显示'} onClick={e => void browser.read(e.currentTarget, relative, 'reveal')}><FolderOpen size={14}/></button>
    </div>
    {browser.pending && <p role="status" className="mt-2">读取中…</p>}
    {browser.failure && <p role="alert" className="mt-2 text-[var(--danger)]">{materialMessage(browser.failure.error)}</p>}
    {root.kind === 'file' && <p className="mt-3 text-[var(--ink-secondary)]">仅显示已绑定文件。<button type="button" className="sg-link" onClick={add}>选择所在目录</button>后可查看相邻文件。</p>}
    {row.checks?.map(entry => {
      const { result, item, project } = entry;
      return <div key={project.id} className="mt-3 space-y-1 rounded-[var(--radius-md)] bg-[var(--bg-field)] p-3 text-xs">
        <div className="break-all">{project.title} · {item.label}</div>
        <p className={result.status === 'ok' ? 'text-[var(--ink-muted)]' : 'text-[var(--warning)]'}>{result.label}</p>
        {(entry.child || result.basis) && <p className="text-[var(--ink-muted)]">{entry.child ? '仅核对大小和修改时间' : '对照' + result.basis}</p>}
        {result.previous && result.current?.stamp && <p>{[result.previous, result.current.stamp].map(stamp => deliveryTime(stamp.modified) + ' · ' + deliverySize(stamp.size)).join(' → ')}</p>}
        {result.current && <button type="button" className="sg-link" onClick={() => acknowledge(entry)}>以此版为基准</button>}
      </div>;
    })}
    <h3 className="sg-label mb-1 mt-4 border-t border-[var(--hairline)] pt-4">关联项目</h3>
    {row.uses?.map(u => <div key={u.project.id}>
      {!u.item.deliverableOnly && usageRow(u)}
      {u.cards.map(d => usageRow(u, d))}
    </div>) ?? <p className="py-2 text-[var(--ink-muted)]">尚未关联项目</p>}
    {hasProjects ? <>
      <button type="button" className="px-btn-primary fm-primary mt-3 w-full" onClick={() => setLink('card')}><Plus size={14}/>关联交付物</button>
      <button type="button" className="sg-link mt-2 w-full py-2" onClick={() => setLink('project')}>添加到项目资料</button>
    </> : <button type="button" className="sg-link mt-2" onClick={() => store().jumpTo('projects')}>去项目工作台创建项目</button>}
    {link && <LinkDialog row={row} root={root} context={context} card={link === 'card'} close={() => setLink(undefined)}/>}
    {browser.selection && <MaterialPreview selection={browser.selection} onClose={browser.closePreview}/>}
  </aside>;
}
