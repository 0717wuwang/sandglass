import { useToday } from '../../hooks/useToday';
import { MarkdownText } from '../../components/MarkdownText';
import { motion, useReducedMotion } from 'framer-motion';
import { useDialogEscape } from '../../hooks/useDialogKeyboard';
import { phaseTaskCounts } from '../../domain/telemetry';
import { phaseName } from '../../domain/phase';
import { ChevronRight } from 'lucide-react';
import { CalendarMarkLink } from './CalendarMarkLink';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { ArrowRight, Check, CircleAlert, ListTodo, Plus, X } from 'lucide-react';
import { scheduledOn, spanProgress } from '../../domain/taskDates';
import { calendarDay, calendarMarks, scheduledAfterDue, taskSlot } from '../../domain/calendar';
import { liveTasks } from '../../domain/projectStatus';
import { EmptyState } from '../../components/EmptyState';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatFriendlyDate } from '../../utils/date';
import { hhmm } from './useScheduleDrag';

/** 日历右侧：那天排了什么、完成了什么；底部跳到那天的复盘。这里不显示评级和心情 */
export function DayPanel({ date, expanded, setExpanded, onClose, phaseSelection }: { date: string; phaseSelection?: number; expanded: string | null; setExpanded: (key: string | null) => void; onClose: () => void }) {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const setReviewTab = useSandglassStore((s) => s.setReviewTab);
  const openReview = useSandglassStore((s) => s.openReview);
  const jumpTo = useSandglassStore((s) => s.jumpTo);

  const taskOpen = useSandglassStore((s) => s.taskDialog.open);
  useDialogEscape(!taskOpen, onClose);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!useSandglassStore.getState().taskDialog.open) closeButton.current?.focus({ preventScroll: true });
  }, [date]);
  const scroller = useRef<HTMLDivElement>(null);
  const phaseHeader = useRef<HTMLButtonElement>(null);
  const details = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!phaseHeader.current || !details.current || !scroller.current) return;
    const viewport = scroller.current.getBoundingClientRect();
    const top = phaseHeader.current.getBoundingClientRect().top;
    if (top < viewport.top || details.current.getBoundingClientRect().bottom > viewport.bottom) {
      scroller.current.scrollTop += top - viewport.top;
    }
  }, [expanded, phaseSelection]);

  const today = useToday();
  const reduce = useReducedMotion();
  const motionSetting = useSandglassStore(s => s.settings.motion);
  const { planned, deadlines, nodes, count } = useMemo(() =>
    calendarDay(liveTasks(tasks, projects), date, calendarMarks(projects, today).get(date) ?? [], today),
    [date, projects, tasks, today]);
  const done = planned.filter(t => t.done).length;
  const groups = [
    { title: '当天安排', list: planned },
    { title: '其他期限', list: deadlines },
  ];

  return (
    <motion.aside data-day-panel
      initial={reduce || motionSetting === 'reduce' ? false : { x: 10 }}
      animate={{ x: 0 }}
      transition={{ duration: 0.15 }}
      aria-label={`${formatFriendlyDate(date)}的安排`}
      className="sticky top-1 z-20 col-start-1 row-start-1 flex max-h-[calc(100vh-7.5rem)] w-[min(340px,90%)] flex-col justify-self-end overflow-hidden rounded-[var(--radius-lg)] shadow-[var(--shadow-float)] @min-[960px]:col-start-2 @min-[960px]:w-[clamp(280px,22vw,340px)] @min-[960px]:shadow-[var(--shadow-card)]"
      style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline-strong)' }}
    >
      <div className="flex items-start gap-2 px-4 pb-2.5 pt-3.5" style={{ borderBottom: '1px solid var(--hairline)' }}>
        <div className="min-w-0 flex-1">
          <div className="sg-display text-[15px] font-semibold">{formatFriendlyDate(date)}</div>
          <div className="mt-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
            {date === today ? '今天 · ' : ''}排了 {planned.length} 项 · 完成 {done}{nodes > 0 && ` · 期限 ${nodes}`}
          </div>
        </div>
        <button
          type="button"
          ref={closeButton}
          onClick={onClose}
          aria-label="关闭这天的安排"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          <X size={15} />
        </button>
      </div>

      <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-1.5">
        {!count && <EmptyState icon={ListTodo} className="py-3">这天没有排任务</EmptyState>}
        {groups.map(({title, list}) => list.length > 0 && (
          <section key={title} className="border-b border-[var(--hairline)] py-2 last-of-type:border-b-0">
            <h3 className="mb-1 text-xs font-medium text-[var(--ink-muted)]">{title} · {list.length}</h3>
            {list.map(t => {
              const project = projects.find(p => p.id === t.projectId);
              const phase = project?.milestones.find(m => m.id === ('kind' in t ? t.phaseId : t.milestoneId));
              if ('kind' in t) return <div key={`${t.projectId}:${t.kind}:${t.id}`} className="py-1">
                <CalendarMarkLink mark={t} project={project!} />
                {t.kind === 'deliverable' && <div className="ml-5 text-[11px] text-[var(--ink-muted)]">{project?.title}{phase && ' › '+phaseName(phase.title)}</div>}
              </div>;
              const inPlan = scheduledOn(t,date);
              const slot = taskSlot(t);
              const time = !inPlan ? (t.scheduledDate ? t.scheduledDate.slice(5)+' 安排' : null)
                : spanProgress(t,date) ?? (slot ? hhmm(slot.start)+'–'+hhmm(slot.end) : '未定时');
              const due = !t.done && t.dueDate === date ? (inPlan ? '当天截止' : t.scheduledDate ? '截止' : '仅截止') : '';
              const late = scheduledAfterDue(t, t.scheduledEndDate ?? t.scheduledDate);
              const key = JSON.stringify([project?.id, phase?.id, t.id]);
              const open = key === expanded;
              const progress = phase && open && phaseTaskCounts(tasks.filter(x => x.projectId === project?.id), phase.id);
              return <div key={t.id} className="flex items-start gap-2 py-2 text-xs">
                <button type="button" onClick={() => void toggleTaskDone(t.id)}
                  aria-label={t.done ? `取消完成：${t.title}` : `完成：${t.title}`}
                  className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border"
                  style={{ borderColor: t.done ? 'var(--success)' : project?.color ?? 'var(--hairline-strong)',
                    background: t.done ? 'var(--success)' : 'transparent', color:'var(--on-accent)' }}>
                  {t.done && <Check size={9} strokeWidth={3} />}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-1">
                    <button type="button" onClick={() => openTaskDialog({ taskId:t.id })}
                      className={`min-w-0 flex-1 break-words text-left hover:text-[var(--accent-ink)] ${t.done ? 'line-through text-[var(--ink-muted)]' : 'font-medium'}`}>{t.title}</button>
                    {due && <span className="shrink-0 text-[11px]" style={{color: !t.done && date < today ? 'var(--danger)' : 'var(--accent-ink)'}}>{due}</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1 break-words text-[11px] text-[var(--ink-muted)]">
                    {project && <button type="button" className="max-w-full truncate hover:underline" onClick={() => useSandglassStore.getState().openProject(project.id)}>{project.title}</button>}
                    {phase && <button type="button" ref={open ? phaseHeader : undefined} aria-expanded={open}
                      onClick={() => setExpanded(open ? null : key)} className="inline-flex max-w-full items-center hover:underline">
                      <ChevronRight size={11} className={open ? 'rotate-90' : ''} />{phaseName(phase.title)}</button>}
                    {time && <span>{time}</span>}
                    {late && <span className="inline-flex items-center gap-1 text-[var(--danger)]"><CircleAlert size={11}/>晚于截止 {t.dueDate?.slice(5)}</span>}
                  </div>
                  {phase && progress && <div ref={details} className="mt-1 space-y-1 text-[11px] text-[var(--ink-muted)]">
                    <p>{phase.startDate} – {phase.date} · 任务 {progress.done}/{progress.total}</p>
                    {phase.goal && <MarkdownText prefix="目标 · " text={phase.goal} />}
                    {phase.summary && <MarkdownText prefix="结论 · " text={phase.summary} />}
                    <button type="button" className="sg-link" onClick={() => useSandglassStore.getState().openProject(project!.id,phase.id,'milestones')}>去阶段页 →</button>
                  </div>}
                </div>
              </div>;
            })}
          </section>
        ))}
        <button
          type="button"
          onClick={() => openTaskDialog({ defaultScheduledDate: date })}
          className="mt-1 flex items-center gap-1 self-start rounded-[var(--radius-sm)] px-1 py-1 text-xs hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          <Plus size={12} />
          在这天新建任务
        </button>
      </div>

      <button
        type="button"
        onClick={() => {
          setReviewTab('day');
          openReview('day', date);
          jumpTo('telemetry');
        }}
        className="flex shrink-0 items-center gap-1 px-4 py-2.5 text-left text-xs font-medium hover:bg-[var(--bg-hover)]"
        style={{ borderTop: '1px solid var(--hairline)', color: 'var(--accent-ink)' }}
      >
        看这天的复盘
        <ArrowRight size={12} />
      </button>
    </motion.aside>
  );
}
