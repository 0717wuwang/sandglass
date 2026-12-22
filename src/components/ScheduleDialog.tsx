import { useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarClock, ChevronDown, ChevronRight, Link2, Minus, Plus, X } from 'lucide-react';
import { applySchedule, cycleKeys, editLinks, keyOf, planSchedule, sameSchedule, scheduleGraph } from '../domain/schedule';
import type { Choices, ScheduleData, SchedulePlan, ScheduleRequest, ScheduleRow, Scope } from '../domain/schedule';
import { shiftIso, todayIso } from '../utils/date';
import { useSandglassStore } from '../store/useSandglassStore';
import { Dialog } from './Dialog';
import { DateField } from './DateField';
import { Mark } from './DeliveryMaterial';
import { Segmented } from './Segmented';
import { ScheduleChart } from './ScheduleChart';

function toggle(values: Set<string>, key: string) {
  const next = new Set(values);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

const secondary = 'rounded-[var(--radius-sm)] px-3 py-2 text-xs hover:bg-[var(--bg-hover)]';
const primary = 'px-btn-primary rounded-[var(--radius-sm)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50';
const step = 'flex h-8 w-7 items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-40';

function LinkList({ graph, links, change }: {
  graph: ReturnType<typeof scheduleGraph>; links: Set<string>; change: (links: Set<string>) => void;
}) {
  const [query, setQuery] = useState('');
  const locked = useMemo(() => cycleKeys(graph), [graph]);
  const candidates = [...graph.nodes.values()].filter(row => row !== graph.root &&
    (!row.reason || links.has(row.key) || row.reason === '没有截止日'));
  const filtered = candidates.filter(row => (row.project?.title + row.name).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <p className="mb-3 text-xs text-[var(--ink-muted)]">勾选的工作会出现在「{graph.root?.name}」的顺延预览中。保存关联不会改变日期。</p>
    {candidates.length > 6 && <input className="mb-3 w-full rounded-[var(--radius-sm)] bg-[var(--bg-elevated)] px-3 py-2 text-sm"
      placeholder="搜索项目或阶段" aria-label="搜索项目或阶段" value={query} onChange={e => setQuery(e.target.value)} />}
    {filtered.map(row => {
      const on = links.has(row.key);
      const cycle = locked.has(row.key) && !on;
      return <button key={row.key} type="button" role="checkbox" aria-checked={on} disabled={cycle}
        onClick={() => change(toggle(links, row.key))}
        className="flex w-full items-center gap-3 border-t border-[var(--hairline)] px-2 py-3 text-left text-[13px] hover:bg-[var(--bg-hover)] disabled:opacity-60">
        <Mark checked={on} />
        <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: row.project?.color }} />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {row.target.milestoneId && <span className="text-[var(--ink-muted)]">{row.project?.title} · </span>}{row.name}
        </span>
        <span className="font-mono-num text-xs text-[var(--ink-muted)]">{cycle ? '已是上游' : row.reason || row.end}</span>
      </button>;
    })}
    {!filtered.length && <p className="py-6 text-center text-sm text-[var(--ink-muted)]">{query ? '没有找到匹配的工作' : '暂无可关联的工作'}</p>}
  </>;
}

function Details({ plan, choice, flip, setFields }: {
  plan: SchedulePlan; choice: Choices; setFields: (fields: Set<string>) => void; flip: (group: 'fields' | 'toggleDeadline', id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const extras = plan.extras;
  const keys = extras.flatMap(({ row, task }) => task
    ? [...(row.start ? [row.key + 'plan'] : []), ...(row.end ? [row.key + 'due'] : [])] : [row.key]);
  const all = keys.every(k => choice.fields.has(k));
  const count = extras.filter(e => plan.moves.has(e.row.key)).length;
  const field = (key: string, name: string, label: string, date: string) =>
    <button type="button" className="flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1.5 text-xs hover:bg-[var(--bg-hover)]"
      role="checkbox" aria-checked={choice.fields.has(key)} aria-label={name + ' · ' + label} onClick={() => flip('fields', key)}>
      <Mark checked={choice.fields.has(key)} />{label}
      <span className="font-mono-num">{date.slice(5)}</span><ArrowRight size={12} />
      <span className="font-mono-num">{shiftIso(date, plan.delta).slice(5)}</span>
    </button>;
  return <>
    {!!extras.length && <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
      className="mt-2 flex w-full flex-wrap items-center gap-2 py-2 text-left text-xs hover:bg-[var(--bg-elevated)]">
      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      {plan.rows[0].target.milestoneId ? '阶段内的任务' : '项目内的阶段与任务'}
      <span className="ml-auto text-[var(--ink-muted)]">{count ? `已选 ${count} 项` : `共 ${extras.length} 项，默认保留原期`}</span>
    </button>}
    {open && extras.length > 1 && <div className="flex justify-end">
      <button type="button" className="sg-link py-1 text-xs" onClick={() => setFields(new Set(all ? [] : keys))}>
        {all ? '取消全选' : '全选日期'}
      </button>
    </div>}
    {open && extras.map(({ row, parent, task }) => <div key={row.key}
      className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--hairline)] py-2 pl-5 text-xs">
      <span className="min-w-0 flex-auto [overflow-wrap:anywhere]"><strong>{row.name}</strong>
        <span className="block text-[var(--ink-muted)]">{parent} · {task ? '任务' : '阶段'}</span>
      </span>
      {task ? <>
        {row.start && field(row.key + 'plan', row.name, '排期', row.start)}
        {row.end && field(row.key + 'due', row.name, '截止', row.end)}
      </> : <button type="button" role="checkbox" aria-checked={choice.fields.has(row.key)} aria-label={'移动阶段 ' + row.name}
        className="flex items-center gap-1.5 px-2 py-1.5 hover:bg-[var(--bg-hover)]" onClick={() => flip('fields', row.key)}>
        <Mark checked={choice.fields.has(row.key)} />
        {row.start!.slice(5)} 至 {row.end!.slice(5)}<ArrowRight size={12} />
        {row.start! <= todayIso() ? row.start!.slice(5) : shiftIso(row.start!, plan.delta).slice(5)} 至 {shiftIso(row.end!, plan.delta).slice(5)}
      </button>}
    </div>)}
    {[...plan.ext].map(([id, { project, end }]) =>
      <button key={id} type="button" className="mt-2 flex w-full items-center gap-2 rounded-[var(--radius-sm)] bg-[var(--warning-soft)] p-2 text-left text-xs text-[var(--warning)]"
        role="checkbox" aria-checked={plan.moves.has(keyOf({ projectId: id }))} onClick={() => flip('toggleDeadline', id)}>
        <Mark checked={plan.moves.has(keyOf({ projectId: id }))} />
        <span>「{project.title}」截止日从 {project.deadline} 延至 {end}{!plan.moves.has(keyOf({ projectId: id })) && '（未选，阶段将超期）'}</span>
      </button>)}
    {plan.warnings.length > 0 && <p className="mt-2 text-xs text-[var(--warning)]">{plan.warnings.slice(0, 3).join('。')}{plan.warnings.length > 3 && `等 ${plan.warnings.length} 项`}</p>}
  </>;
}

function initialChoice(root: ScheduleRow | undefined, request: ScheduleRequest): Choices {
  const soon = shiftIso(root?.end || todayIso(), 3);
  const date = request.date ?? (soon > todayIso() ? soon : todayIso());
  const scope = request.scope ?? (request.target.taskId ? 'only' : root?.links.length ? 'linked' : request.target.milestoneId ? 'later' : 'only');
  return { date, scope, fields: new Set(), toggleDeadline: new Set(), skip: new Set() };
}

function snapshot() {
  const { projects, tasks } = useSandglassStore.getState();
  return { projects, tasks };
}

export default function ScheduleDialog({ request }: { request: ScheduleRequest }) {
  const [base, setBase] = useState(snapshot);
  const graph = useMemo(() => scheduleGraph(base, request), [base, request]);
  const { root } = graph;
  const [choice, setChoice] = useState(() => initialChoice(root, request));
  const [links, setLinks] = useState<Set<string> | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const { date, scope } = choice;
  const { target, drag } = request;
  const plan = useMemo(() => planSchedule(graph, choice), [graph, choice]);
  const kind = target.taskId ? '任务' : target.milestoneId ? '阶段' : '项目';
  const options: { key: Scope; label: string }[] = [{ key: 'only', label: '仅此' + kind }];
  if (target.milestoneId) options.push({ key: 'later', label: '后续阶段' });
  options.push({ key: 'linked', label: target.taskId ? '等待它的任务' : '关联' + kind });
  const close = () => useSandglassStore.getState().editSchedule(null);
  const cancel = () => { if (!saving) { if (links) setLinks(null); else close(); } };
  const flip = (group: 'skip' | 'fields' | 'toggleDeadline', key: string) =>
    setChoice(prev => ({ ...prev, [group]: toggle(prev[group], key) }));
  const changeDate = (next: string) => setChoice(prev => ({ ...prev, date: next }));
  const linkMode = () => { setLinks(new Set(root?.links)); setError(''); body.current?.scrollTo?.(0, 0); };
  const stale = !!drag && !base.projects.includes(drag.after);
  const issue = !root || stale ? '当前排期已变更，请重新打开' : root.reason;
  const submit = async () => {
    if (saving || issue || !root || (!links && (!plan || plan.conflict))) return;
    const invalid = body.current?.querySelector<HTMLInputElement>('[data-date-field]:invalid');
    if (invalid) { invalid.focus(); return; }
    setSaving(true);
    setError('');
    try {
      const commit = (current: ScheduleData) => {
        const changed = current.projects !== base.projects || current.tasks !== base.tasks;
        if (changed && (links ? current.projects !== base.projects :
          (drag && !current.projects.includes(drag.after)) || !sameSchedule(plan!, planSchedule(scheduleGraph(current, request), choice)))) {
          setBase(current);
          setLinks(null);
          throw new Error('数据有变化，已刷新预览，请核对后再应用');
        }
        if (links) {
          const targets = [...graph.nodes.values()].filter(r => links.has(r.key));
          const blocked = cycleKeys(graph);
          if (targets.some(t => blocked.has(t.key))) throw new Error('请取消会形成循环的关联');
          return editLinks(current, target, targets.map(t => t.target));
        }
        return applySchedule(current, plan!);
      };
      await useSandglassStore.getState().saveSchedule(commit, links ? '' : `已调整 ${plan!.moves.size} 项排期`, drag);
      if (!links) { close(); return; }
      setBase(snapshot());
      setChoice(prev => ({ ...prev, scope: links.size ? 'linked' : 'only', skip: new Set(), fields: new Set(), toggleDeadline: new Set() }));
      setLinks(null);
      body.current?.scrollTo?.(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : '未能保存排期');
    } finally { setSaving(false); }
  };
  return <Dialog open size="lg" ariaLabel="调整排期" onClose={cancel} containFocus>
    <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
          <CalendarClock size={15} color="var(--accent)" />
          <span className="truncate" title={root?.name}>{target.milestoneId || target.taskId ? root?.project?.title || '任务' : '项目'} › {root?.name}</span>
        </div>
        <h2 className="sg-section-title mt-1">{links ? `哪些${kind}跟随顺延？` : '调整排期'}</h2>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {!links && !target.taskId && !drag && !issue &&
          <button type="button" disabled={saving} className="sg-link flex items-center gap-1.5 text-xs" onClick={linkMode}><Link2 size={14} />设置关联</button>}
        <button type="button" onClick={cancel} aria-label={links ? '返回预览' : '关闭弹窗'}><X size={16} /></button>
      </div>
    </div>
    <div ref={body} inert={saving} className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-3">
      {issue ? <p className="text-sm">{issue}</p> : links ? <LinkList graph={graph} links={links} change={setLinks} /> : <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[var(--hairline)] bg-[var(--bg-elevated)] px-2 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-num text-[var(--ink-muted)]">{root?.end}</span><ArrowRight size={13} />
            {drag ? <strong>{date}</strong> : <DateField required value={date} label="新的截止日" className="w-[154px]" onChange={changeDate} />}
            <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--hairline-strong)] bg-[var(--bg-surface)]">
              {!drag && <button type="button" className={step} aria-label="减少一天" disabled={!plan || plan.delta <= 1}
                onClick={() => changeDate(shiftIso(date, -1))}><Minus size={13} /></button>}
              <b className="font-mono-num px-1 text-[var(--accent-ink)]">{plan ? `+${plan.delta} 天` : '—'}</b>
              {!drag && <button type="button" className={step} aria-label="增加一天" onClick={() => changeDate(shiftIso(date || root!.end!, 1))}><Plus size={13} /></button>}
            </div>
          </div>
          <Segmented label="顺延范围" options={options} value={scope} onChange={scope => setChoice(prev => ({ ...prev, scope, toggleDeadline: new Set(), skip: new Set(), fields: new Set() }))} />
        </div>
        {plan ? <>
          <ScheduleChart plan={plan} toggle={id => flip('skip', id)} />
          {scope === 'linked' && plan.rows.length === 1 && !target.taskId && !drag &&
            <button type="button" className="sg-link mt-2 text-xs" onClick={linkMode}>还没有关联，选择跟随顺延的{kind}</button>}
          <Details plan={plan} choice={choice} flip={flip}
            setFields={fields => setChoice(prev => ({ ...prev, fields }))} />
        </> : <p className="py-4 text-sm text-[var(--warning)]">请选择晚于 {root?.end} 的截止日</p>}
      </>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] px-5 py-3 text-xs">
      {(error || (!links && plan?.conflict)) && <p role="alert" className="w-full text-[var(--danger)]">{error || plan?.conflict}</p>}
      <span className="text-[var(--ink-secondary)]" role="status">{links ? `已选 ${links.size} 个${kind}` : plan &&
        <>本次调整 <b className="text-sm text-[var(--accent-ink)]">{plan.moves.size}</b> 项{plan.skipped.size > 0 && '，跳过的仍保留关联'}</>}</span>
      <div className="ml-auto flex gap-2">
        <button type="button" disabled={saving} className={secondary} onClick={cancel}>{links ? '返回预览' : '取消'}</button>
        <button type="button" disabled={!!issue || saving || (!links && (!plan || !!plan.conflict))} className={primary} onClick={() => void submit()}>
          {links ? '保存关联并预览' : '应用顺延'}
        </button>
      </div>
    </div>
  </Dialog>;
}
