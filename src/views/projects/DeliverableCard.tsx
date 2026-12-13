import { ProjectLinkKind } from '../../components/ProjectLinkKind';
import { TaskCheck } from './TaskCheck';
import { LocalMaterial } from './LocalMaterial';
import { MaterialReuse } from './MaterialReuse';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, NotebookPen, Pencil, Trash2 } from 'lucide-react';
import { StatusMark } from '../../components/StatusMark';
import { countsForProgress, type ProjectWork } from '../../domain/workProgress';
import { waitersOf } from '../../domain/waiting';
import { Select } from '../../components/Select';
import { DELIVERABLE_OPTIONS } from '../../components/statusOptions';
import { deliverableMaterials, deliverableNotes, isNoteEvidence, type DeliverableInput } from '../../domain/deliverables';
import type { Deliverable, Project, Task } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import type { NavigationOrigin } from '../../store/types';
import { displayUrl, openMaterial } from './shared';

const iconButton = 'shrink-0 rounded-[var(--radius-sm)] p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]';
const item = 'flex min-w-0 items-center gap-2 py-1 text-[12.5px]';
const mmdd = (iso: string) => iso.slice(5);
const itemButton = 'flex min-w-0 items-center gap-2 text-left hover:text-[var(--accent-ink)]';

/** 卡内的小节：小号灰字标题，不加框；右侧是这一节的编辑入口 */
function Part({ label, action, children }: { label: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <h4 className="sg-label">{label}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

function EvidenceTag() {
  return <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--accent-soft)] px-1.5 text-[10.5px] leading-[18px] text-[var(--accent-ink)]">依据</span>;
}

export function DeliverableCard({ project, item: d, tasks, work, waiting, target, edit, panoramaOrigin }: {
  work?: ProjectWork; waiting?: Task[];
  project: Project; item: Deliverable; tasks: Task[]; target?: { sourceId?: string };
  panoramaOrigin?: NavigationOrigin;
  edit: (section: 'title' | 'materials' | 'criteria', origin: HTMLElement) => void;
}) {
  const notes = useSandglassStore(s => s.notes);
  const store = useSandglassStore.getState;
  const [expanded, setExpanded] = useState(!!target || !!panoramaOrigin);
  const status = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const region = useId();
  const materials = deliverableMaterials(project, d);
  const projects = useSandglassStore(s => s.projects);
  const waiters = waiting ?? waitersOf('deliverable', d.id, tasks, project.id);
  const own = work?.deliveriesById.get(d.id) ?? tasks.filter(t => t.projectId === project.id && t.deliverableId === d.id);
  const counted = own.filter(countsForProgress);
  const blocked = own.find(t => work?.blockedIds.has(t.id));
  const relatedTasks = [...own.filter(t => !waiters.includes(t)), ...waiters];
  const relatedNotes = deliverableNotes(notes, project.id, d.id);
  const checked = d.criteria.filter(c => c.checkedOn).length;
  const evidence = materials.filter(m => m.evidence).length + relatedNotes.filter(n => isNoteEvidence(n, d.id)).length;
  const deliveredOn = d.statusHistory[d.statusHistory.length - 1]?.date;

  useLayoutEffect(() => { if (target) setExpanded(true); }, [target]);
  useLayoutEffect(() => {
    if (!target || !expanded) return;
    const entity = target.sourceId && Array.from(card.current?.querySelectorAll<HTMLElement>('[data-source]') ?? []).find(el => el.dataset.source === target.sourceId);
    const focus = entity || status.current || card.current?.querySelector<HTMLButtonElement>('[aria-expanded]');
    focus?.focus({ preventScroll: true });
    focus?.scrollIntoView({ block: 'nearest' });
  }, [target, expanded]);

  const write = (patch: DeliverableInput) => {
    void store().updateDeliverable(project.id, d.id, patch).catch(err => store().showToast(err instanceof Error ? err.message : String(err)));
  };
  const origin = (sourceId: string) => panoramaOrigin ?? { label: d.title, projectTarget: { kind: 'deliverable' as const, id: d.id, sourceId } };
  const editLink = (part: 'materials' | 'criteria', empty: boolean) => (
    <button type="button" className="sg-link text-[11px]" onClick={e => edit(part, e.currentTarget)}>{empty ? '添加' : '编辑'}</button>
  );
  const summary = [
    counted.length ? `任务 ${counted.filter(t => t.done).length}/${counted.length}` : '',
    d.criteria.length ? `条件 ${checked}/${d.criteria.length}` : '',
    waiters.length ? `${waiters.length} 项在等` : '',
    materials.length ? `材料 ${materials.length}` : '',
    d.targetDate ? mmdd(d.targetDate) : '',
  ].filter(Boolean).join(' · ');

  return (
    <div ref={card} className="sg-row @container min-w-0 py-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {panoramaOrigin ? <h3 className="min-w-0 flex-1 break-words text-sm font-semibold">{d.title}</h3> :
        <button type="button" aria-expanded={expanded} aria-controls={region} onClick={() => setExpanded(!expanded)}
          className="flex min-w-0 flex-[1_1_120px] items-center gap-1.5 py-1 text-left text-[13px] font-semibold">
          {expanded ? <ChevronDown size={14} className="shrink-0 text-[var(--ink-muted)]" /> : <ChevronRight size={14} className="shrink-0 text-[var(--ink-muted)]" />}
          <span className="min-w-0 break-words">{d.title}</span>
        </button>}
        {summary && <span className={'font-mono-num text-[11px] text-[var(--ink-muted)] @max-[540px]:order-last @max-[540px]:basis-full' +
          (panoramaOrigin ? '' : ' @max-[540px]:pl-5')}>{summary}</span>}
        {blocked?.waitingOn && <button type="button" className="inline-flex max-w-40 items-center gap-1 text-[11px] text-[var(--danger)] hover:underline @max-[540px]:order-last"
          title={blocked.title + ' · 等返工 · ' + blocked.waitingFor} data-source={'blocked-' + blocked.id}
          onClick={() => store().openDeliverable(blocked.waitingOn!.projectId, blocked.waitingOn!.id, origin('blocked-' + blocked.id))}>
          <StatusMark status="blocked" size={12} /><span className="truncate">受阻 · {blocked.waitingFor}</span>
        </button>}
        <Select ref={status} ariaLabel={'交付物验收状态：' + d.title} variant="chip" value={d.status} options={DELIVERABLE_OPTIONS}
          onChange={value => void store().chooseDeliverableStatus(project.id, d.id, value)} />
        {d.status === 'review' && project.status !== 'done' && <button type="button"
          aria-label={'验收交付物：' + d.title} className="sg-link text-xs"
          onClick={() => store().openDeliveryCheck(project.id, d.id)}>验收</button>}
      </div>

      {expanded && (
        <div id={region} role="region" aria-label={d.title + '验收'} className="space-y-3 pb-2 pl-5 pt-1.5">
          <Part label={d.criteria.length ? `验收条件 ${checked}/${d.criteria.length}` : '验收条件'} action={editLink('criteria', !d.criteria.length)}>
            {d.criteria.map(c => (
              <label key={c.id} className={item + ' cursor-pointer'}>
                <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" checked={!!c.checkedOn}
                  onChange={e => write({ criteria: d.criteria.map(x => ({ id: x.id, title: x.title, checked: x.id === c.id ? e.target.checked : !!x.checkedOn })) })} />
                <span className="min-w-0 flex-1 break-words">{c.title}</span>
                {c.checkedOn && <time className="font-mono-num shrink-0 text-[11px] text-[var(--ink-muted)]" dateTime={c.checkedOn}>{mmdd(c.checkedOn)}</time>}
              </label>
            ))}
          </Part>

          <Part label="交付材料" action={editLink('materials', !materials.length)}>
            {materials.map(m => m.kind !== 'link' ? (
              <LocalMaterial key={m.id} projectId={project.id} item={{ id: m.id, kind: m.kind, label: m.name, path: m.value }}>
                {m.evidence && <EvidenceTag />}
                <MaterialReuse projectId={project.id} kind={m.kind} value={m.value} origin={origin(m.id)} />
              </LocalMaterial>
            ) : (
              <div key={m.id} className={item}>
                <button type="button" className={itemButton} data-source={m.id} title={m.value} onClick={() => void openMaterial(project.id, m)}>
                  <span className="shrink-0 text-[var(--ink-muted)]">
                    <ProjectLinkKind kind={m.linkKind} />
                  </span>
                  <span className="min-w-0 truncate">{m.name}</span>
                  <span className="font-mono-num min-w-0 truncate text-[11px] text-[var(--ink-muted)]">{displayUrl(m.value)}</span>
                </button>
                {m.evidence && <EvidenceTag />}
                <MaterialReuse projectId={project.id} kind={m.kind} value={m.value} origin={origin(m.id)} />
              </div>
            ))}
          </Part>

          {relatedTasks.length + relatedNotes.length > 0 && (
            <Part label="相关任务和笔记">
              {relatedTasks.map(t => (
                <div key={t.id} className={item}>
                  {panoramaOrigin && !waiters.includes(t) && <TaskCheck task={t} />}
                  <button type="button" className={itemButton} data-source={t.id} onClick={() => store().openTaskDialog({ taskId: t.id, origin: origin(t.id) })}>
                    {(!panoramaOrigin || waiters.includes(t)) && <StatusMark status={t.boardStatus} />}
                    <span className={'min-w-0 truncate' + (t.done ? ' text-[var(--ink-muted)] line-through' : '')}>{t.title}</span>
                    {waiters.includes(t) && <span className="sg-chip text-[10.5px]">在等它</span>}
                    {t.projectId !== project.id && <span className="text-[11px] text-[var(--ink-muted)]">{projects.find(p => p.id === t.projectId)?.title}</span>}
                  </button>
                </div>
              ))}
              {relatedNotes.map(n => (
                <div key={n.id} className={item}>
                  <button type="button" className={itemButton} data-source={n.id} onClick={() => store().openNote(n.id, origin(n.id))}>
                    <NotebookPen size={14} className="shrink-0 text-[var(--ink-muted)]" />
                    <span className="min-w-0 truncate">{n.title || '未命名笔记'}</span>
                  </button>
                  {isNoteEvidence(n, d.id) && <EvidenceTag />}
                </div>
              ))}
            </Part>
          )}

          <Part label="交付结果">
            <input className="mt-1 w-full rounded-[var(--radius-sm)] border border-[var(--field-border)] bg-[var(--bg-field)] px-2.5 py-1.5 text-xs" aria-label="交付结果" value={d.outcomeNote}
              onChange={e => write({ outcomeNote: e.target.value })} placeholder="量化结果、验收反馈或交付去向" />
          </Part>

          <div className="flex items-center gap-2 text-[11px] text-[var(--ink-muted)]">
            {d.status === 'delivered' && (
              <>
                <span>{deliveredOn ? mmdd(deliveredOn) + ' ' : ''}确认交付{evidence ? ` · 验收依据 ${evidence} 项` : ''}</span>
                <button type="button" className="sg-link text-[11px]" onClick={() => store().openDeliveryCheck(project.id, d.id)}>修改依据</button>
              </>
            )}
            <div className="ml-auto flex items-center gap-0.5">
              <button type="button" aria-label={'编辑交付物：' + d.title} title="改名称、阶段、日期、材料和条件" onClick={e => edit('title', e.currentTarget)} className={iconButton}><Pencil size={13} /></button>
              <button type="button" aria-label={'删除交付物：' + d.title} title="删除交付物" onClick={() => void store().deleteDeliverable(project.id, d.id)} className={iconButton + ' hover:text-[var(--danger)]'}><Trash2 size={13} /></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
