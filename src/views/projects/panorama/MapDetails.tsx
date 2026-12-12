import { ArrowUpRight, Pencil, X } from 'lucide-react';
import { Dialog } from '../../../components/Dialog';
import { WaitingChip } from '../../../components/WaitingChip';
import type { MapItem } from '../../../domain/panorama';
import type { Milestone, Project, Task } from '../../../domain/types';
import { useToday } from '../../../hooks/useToday';
import type { NavigationOrigin } from '../../../store/types';
import { useSandglassStore } from '../../../store/useSandglassStore';
import { DeliverableCard } from '../DeliverableCard';
import { TaskCheck } from '../TaskCheck';

export type Editors = {
  editPhase: (phase: Milestone) => void;
  editDelivery: (id: string, section: 'title' | 'materials' | 'criteria', trigger: HTMLElement) => void;
};

export function MapDetails({ project, item, ready, origin, close, editPhase, editDelivery }: Editors & {
  project: Project; item?: MapItem; ready?: Task[]; origin: NavigationOrigin; close: () => void;
}) {
  const tasks = useSandglassStore(s => s.tasks);
  const projects = useSandglassStore(s => s.projects);
  const today = useToday();
  const store = useSandglassStore.getState;
  const phase = item?.kind === 'phase' ? item.phase : undefined;
  const delivery = item?.kind === 'group' ? item.delivery : undefined;
  const rows = ready ?? (item?.kind === 'task' ? item.waiters : item?.kind === 'phase'
    ? item.children.flatMap(g => g.tasks) : item?.kind === 'group' ? item.tasks : []);
  const title = ready ? '现在可以继续' : item?.kind === 'task' ? '正在等「' + item.title + '」的任务' : item?.title;
  return <Dialog open containFocus onClose={close} size="md" ariaLabel={title}>
    <div className="flex items-center gap-3 border-b border-[var(--hairline)] px-5 py-3">
      <h3 className="min-w-0 flex-1 break-words text-sm font-semibold">{delivery ? '交付详情' : title}</h3>
      {phase && <button type="button" className="sg-link flex items-center gap-1 text-xs" onClick={() => editPhase(phase)}><Pencil size={13}/>编辑阶段</button>}
      <button autoFocus type="button" aria-label="关闭详情" className="sg-map-icon" onClick={close}><X size={15}/></button>
    </div>
    <div className="min-h-0 overflow-y-auto px-5 py-3 text-[13px]">
      {delivery ? <DeliverableCard project={project} item={delivery} tasks={tasks} panoramaOrigin={origin}
        edit={(section, trigger) => editDelivery(delivery.id, section, trigger)} /> : <>
        {phase && <div className="mb-3 space-y-2 text-xs text-[var(--ink-secondary)]">
          <p className="font-mono-num">{phase.startDate} → {phase.date}</p>
          {phase.goal && <p className="whitespace-pre-wrap break-words">{phase.goal}</p>}
          {phase.summary && <p className="whitespace-pre-wrap break-words">{phase.summary}</p>}
        </div>}
        {item?.kind === 'phase' && item.children.filter(g => g.delivery).map(g =>
          <button type="button" key={g.key} className="sg-menu-item w-full text-left hover:bg-[var(--bg-hover)]"
            onClick={e => editDelivery(g.delivery!.id, 'title', e.currentTarget)}>
            <Pencil size={12}/><span className="truncate">{g.title}</span>
          </button>)}
        {!rows.length && <p className="py-3 text-xs text-[var(--ink-muted)]">{ready ? '目前没有可以接续的任务' : '还没有关联任务'}</p>}
        {rows.map(t => {
          const name = projects.find(p => p.id === t.projectId)?.title;
          return <div key={t.id} className="sg-row flex items-center gap-2 py-2">
            {!ready && item?.kind !== 'task' && <TaskCheck task={t}/>}
            <button type="button" className="min-w-0 flex-1 text-left hover:text-[var(--accent-ink)]"
              onClick={() => store().openTaskDialog({ taskId: t.id, origin })}>
              {(ready || t.projectId !== project.id) && <span className="block truncate text-[11px] text-[var(--ink-muted)]">{name}</span>}
              <span className={'break-words' + (t.done ? ' line-through' : '')}>{t.title}</span>
            </button>
            <WaitingChip task={t} today={today} projects={projects} currentProjectId={project.id}/>
            {ready && <button type="button" className="sg-link flex shrink-0 items-center gap-1 text-xs" disabled={t.scheduledDate === today}
              onClick={() => void store().updateTask(t.id, { scheduledDate: today })}>
              {t.scheduledDate === today ? '已排到今天' : <>排到今天<ArrowUpRight size={12}/></>}
            </button>}
          </div>;
        })}
      </>}
    </div>
  </Dialog>;
}
