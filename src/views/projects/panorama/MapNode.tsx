import { ProjectLinkKind } from '../../../components/ProjectLinkKind';
import { Layers, ListTodo, Minus, Package, Paperclip } from 'lucide-react';
import { StatusMark } from '../../../components/StatusMark';
import { DELIVERABLE_TONE } from '../../../components/statusOptions';
import { WaitingChip } from '../../../components/WaitingChip';
import { taskRatio } from '../../../domain/workProgress';
import { WorkSignals } from '../../../components/WorkSignals';
import { waiting, type MapItem } from '../../../domain/panorama';
import { DELIVERABLE_STATUS_LABEL, type Project } from '../../../domain/types';
import { LocalMaterial } from '../LocalMaterial';
import { openMaterial } from '../shared';
import { TaskCheck } from '../TaskCheck';
import type { Box } from './layout';

export type Inspect = (item: MapItem, trigger: HTMLButtonElement, action?: 'wait' | 'impact') => void;

export function MapNode({ box, projectId, projects, today, open, toggle, inspect }: {
  box: Box; projectId: string; projects: Project[]; today: string; open: boolean; toggle: () => void; inspect: Inspect;
}) {
  const { x, y, w, h, item } = box;
  const title = item.title;
  const common = { type: 'button' as const, onClick: (e: React.MouseEvent<HTMLButtonElement>) => inspect(item, e.currentTarget), title };
  const phase = item.kind === 'phase' ? item : undefined;
  const group = item.kind === 'group' ? item : undefined;
  const style = { left: x, top: y, width: w, height: h };
  const state = phase?.current ? 'current' : phase?.phase?.done ? 'done' : phase?.phase ? 'future' : undefined;
  const branch = phase ?? group;
  const delivery = group?.delivery;
  const tone = delivery && DELIVERABLE_TONE[delivery.status];
  const pending = group?.tasks.filter(waiting).length;
  const materials = delivery?.materialRefs.length ?? 0;
  const date = delivery?.targetDate;
  const compact = w < 238;
  const stats = phase?.stats;
  const hasIssues = stats && !!(stats.blocked || stats.rework || stats.review);
  return <div className="sg-map-node" data-kind={item.kind} data-state={state} data-map-key={item.key}
    data-stacked={item.kind === 'task' && h > 30} style={style}>
    {phase && <button {...common} className="sg-map-title" aria-label={'阶段详情：' + title}
      aria-current={phase.current ? 'step' : undefined} title={phase.phase ? '阶段' + (phase.index + 1) + ' · ' + title : title}>
      <StatusMark status={state === 'current' ? 'doing' : state === 'done' ? 'done' : 'todo'} />
      <span className="min-w-0 flex-1">
        <strong className="block truncate">{title}</strong>
        <span className="flex items-center gap-1.5 truncate text-[11px]">
          {phase.current && !(compact && hasIssues) && <span className="text-[var(--progress)]">当前阶段</span>}
          {stats && <WorkSignals row={stats} compact={compact || !!stats.rework} />}
        </span>
      </span>
      {phase.progress && <span className="shrink-0 font-mono-num text-[11px]" title="已交付 / 交付物">交付 {phase.progress}</span>}
    </button>}
    {group && <button {...common} className="sg-map-title" aria-label={(delivery ? '交付详情：' : '任务组：') + title}>
      <span className="flex min-w-0 items-center gap-1.5">
        {delivery ? <Package size={14} className="shrink-0 text-[var(--accent)]"/> : <ListTodo size={14} className="shrink-0"/>}
        <strong className="truncate">{title}</strong>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-[var(--ink-muted)]">
        {tone && delivery && <span className="sg-chip" style={{ background: tone.bg, color: tone.fg }}><StatusMark status={delivery.status} size={11} />{DELIVERABLE_STATUS_LABEL[delivery.status]}</span>}
        {group.blocked ? <span className="text-[var(--danger)]">受阻 {group.blocked}</span> :
          pending ? <span>在等 {pending}</span> :
          group.waiters.length ? <span className="text-[var(--accent-ink)]">{group.waiters.length} 项等它</span> :
            !open && materials && date && compact ? null : group.tasks.length ? <span>任务 {taskRatio(group.tasks)}</span> :
              delivery?.criteria.length ? <span>条件 {delivery.criteria.filter(c => c.checkedOn).length}/{delivery.criteria.length}</span> : null}
        {!open && materials > 0 && <span title={'关联材料 ' + materials + ' 项'} className="inline-flex items-center gap-0.5">
          {compact ? <Paperclip size={11}/> : '材料 '}{materials}</span>}
        {!open && date && <time dateTime={date} title={'目标日 ' + date} className="ml-auto font-mono-num">{date.slice(5)}</time>}
      </span>
    </button>}
    {branch && branch.children.length > 0 && <button type="button" className="sg-map-fold" aria-expanded={open}
      aria-label={(open ? '收起：' : '展开：') + title} title={(open ? '收起' : '展开') + '「' + title + '」的 ' + branch.children.length + ' 项'} onClick={toggle}>
      {open ? <Minus size={13}/> : branch.children.length}
    </button>}
    {item.kind === 'task' && <>
      <TaskCheck task={item.task}/>
      <button {...common} className={'min-w-0 flex-1 truncate text-left hover:text-[var(--accent-ink)]' +
        (item.task.done ? ' text-[var(--ink-muted)] line-through' : '')}>{title}</button>
      {waiting(item.task) && <button type="button" className={h > 30 ? 'absolute bottom-1 left-5 right-1 flex' : 'flex max-w-[48%] shrink-0'}
        aria-label={'查看等待项：' + item.task.waitingFor} title={'在等 ' + item.task.waitingFor} onClick={e => inspect(item, e.currentTarget, 'wait')}>
        <WaitingChip task={item.task} today={today} projects={projects} currentProjectId={projectId}/>
      </button>}
      {!!item.waiters.length && <button type="button" className="sg-map-icon text-[var(--accent-ink)]" aria-label={title + ' 的影响范围'}
        title={item.waiters.length + ' 项在等它'} onClick={e => inspect(item, e.currentTarget, 'impact')}><Layers size={12}/>{item.waiters.length}</button>}
    </>}
    {item.kind === 'material' && (item.material.kind === 'link'
      ? <button type="button" title={item.material.value} className="flex h-full w-full items-center gap-1.5 px-1 text-left"
          onClick={() => void openMaterial(projectId, item.material)}>
          <ProjectLinkKind kind={item.material.linkKind} /><span className="truncate">{title}</span>
        </button>
      : <LocalMaterial floating projectId={projectId} item={{ id: item.material.id, kind: item.material.kind, label: title, path: item.material.value }}/>
    )}
  </div>;
}
