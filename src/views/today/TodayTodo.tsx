import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { PlanPanel } from './PlanPanel';
import { CalendarCheck, ChevronDown, Clock3, Star } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { ReleasedTasksButton } from '../../components/ReleasedTasks';
import { WaitingChip } from '../../components/WaitingChip';
import { useToday } from '../../hooks/useToday';
import { StatusMark } from '../../components/StatusMark';
import { TASK_BOARD_LABEL } from '../../domain/types';
import { daysFromToday } from '../../utils/date';
import { archivedProjectIds, compareTodayTasks, inArchivedProject, needsFollowUp, isOverdue, isTodayTodo, personalTodos } from '../../domain/projectStatus';
import { AssignToProject } from '../../components/AssignToProject';
import { EmptyState } from '../../components/EmptyState';
import type { HomeModel } from './useHomeModel';

/* ---------------- 今天要做：今日主推 + 逾期 + 今天截止 + 排在今天的任务（「每日待办」就是这张表，不是另一种东西） ---------------- */
export function TodayTodo({ m, addedId }: { m: HomeModel; addedId?: string }) {
  const tasks = useSandglassStore((s) => s.tasks);
  const showPlanPanel = useSandglassStore((s) => s.settings.showPlanPanel);
  const projects = useSandglassStore((s) => s.projects);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const tm = m.motion;
  const today = useToday();
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const list = useMemo(() => {
    const archived = archivedProjectIds(projects);
    const rows = tasks
      .filter((t) => isTodayTodo(t, today) && !inArchivedProject(t, archived))
      .sort((a, b) => compareTodayTasks(a, b, today))
      .map(t => ({ t, overdue: isOverdue(t, today), personal: false }));
    // 临时待办排在项目任务之后：先推进项目，再顺手清掉零碎
    const personal = personalTodos(tasks, today).pending.map((t) => ({ t, overdue: false, personal: true }));
    return [...rows, ...personal];
  }, [projects, tasks, today]);
  const [planning, setPlanning] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const waiting = list.filter(({ t }) => t.waitingFor && !t.personalTodoLane);
  const regular = list.filter(({ t, personal }) => !t.waitingFor || personal);
  const dueToFollow = waiting.filter(({ t }) => needsFollowUp(t.followUpDate, today)).length;
  const shown = expanded ? regular : regular.slice(0, 5);
  // 折叠时只补上刚记的那一行，避免把几十项待办全展开。
  const added = !expanded && addedId && regular.find((r, i) => i >= 5 && r.personal && r.t.id === addedId);
  if (added) shown.push(added);
  const overdueCount = regular.filter((r) => r.overdue).length;
  const setTriageOpen = useSandglassStore((s) => s.setTriageOpen);

  const renderRow = ({ t, overdue, personal }: (typeof list)[number]) => {
    const proj = t.projectId ? projectById.get(t.projectId) : undefined;
    const completedSteps = t.subtasks.filter(s => s.done).length;
    const meta = t.waitingFor ? (t.dueDate ? `截止 ${t.dueDate.slice(5)}` : null) : personal
      ? null
      : overdue
        ? `逾期 ${-daysFromToday(t.dueDate!, today)} 天`
        : t.scheduledDate === today && t.scheduledStart
          ? `${t.scheduledStart}${t.scheduledEnd ? `–${t.scheduledEnd}` : ''}`
          : t.dueDate === today
            ? '今天截止'
            : t.scheduledDate === today
              ? '今天'
              : null;
    return (
      <div key={t.id} className="sg-row group flex items-center gap-2.5 py-2">
        <button
          type="button"
          onClick={() => void toggleTaskDone(t.id)}
          aria-label={`完成任务：${t.title}`}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border-[1.5px] transition-colors hover:bg-[var(--accent-soft)]"
          style={{
            borderColor: overdue && !t.waitingFor ? 'var(--danger)' : 'var(--hairline-strong)',
            borderStyle: personal ? 'dashed' : undefined,
          }}
        />
        {personal ? (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px]" title={t.title}>{t.title}</span>
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>临时待办 · 还没归入项目</span>
          </span>
        ) : (
          <button type="button" onClick={() => openTaskDialog({ taskId: t.id })} className="min-w-0 flex-1 text-left">
            <span className="flex min-w-0 items-center gap-1 text-[12.5px] hover:text-[var(--accent-ink)]">
              {t.isFocus && <Star size={11} fill="currentColor" className="shrink-0 text-[var(--accent)]" role="img" aria-label="今日主推" />}
              <span className="truncate">{t.title}</span>
              {completedSteps < t.subtasks.length && <span className="shrink-0 text-[11px] text-[var(--ink-secondary)]">
                子步骤 {completedSteps}/{t.subtasks.length}
              </span>}
            </span>
            <WaitingChip task={t} today={today} currentProjectId={t.projectId} projects={projects} />
            <span className="flex min-w-0 items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              <span className="inline-flex shrink-0 items-center gap-1">
                <StatusMark status={t.boardStatus} size={10} />
                {TASK_BOARD_LABEL[t.boardStatus]}
              </span>
              {proj && (
                <>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: proj.color }} />
                  <span className="truncate">{proj.title}</span>
                  {proj.attentionPause && <span className="shrink-0">· 暂缓中</span>}
                </>
              )}
            </span>
          </button>
        )}
        {personal ? (
          <AssignToProject taskId={t.id} title={t.title} />
        ) : (
          <span
            className="font-mono-num shrink-0 text-[11px]"
            style={{ color: overdue && !t.waitingFor ? 'var(--danger)' : 'var(--ink-muted)' }}
          >
            {meta}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="today-list">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <motion.h2 variants={tm.item} className="sg-section-title flex items-baseline gap-1.5">
          今天要做
          <span className="font-mono-num text-[14px]" style={{ color: 'var(--ink-muted)' }}>
            {list.length}
          </span>
        </motion.h2>
        <ReleasedTasksButton/>
        {overdueCount > 0 && (
          <motion.button
            variants={tm.item}
            type="button"
            onClick={() => setTriageOpen(true)}
            className="rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-semibold hover:bg-[var(--danger-soft)]"
            style={{ color: 'var(--danger)' }}
            title="一次把逾期的任务改到今天、明天或某天，或去掉截止日"
          >
            整理逾期 {overdueCount} →
          </motion.button>
        )}
        {showPlanPanel && <button type="button" className="plan-trigger ml-auto" aria-expanded={planning}
          onClick={() => setPlanning(v => !v)}>
          <Clock3 size={14}/>现在做什么<ChevronDown size={13} className={planning ? 'rotate-180' : ''}/>
        </button>}
      </div>
      <div className={showPlanPanel && planning ? 'plan-layout' : undefined}>
        {showPlanPanel && planning && <PlanPanel key={today} today={today} />}
        <motion.div variants={tm.item} className="min-w-0">
          {list.length === 0 ? (
            <EmptyState icon={CalendarCheck}>
              今天没有主推、到期或排期的任务。把任务标为今日主推，或给它设「截止」「排期」日期，它就会出现在这里；零碎的事在下面记一句就行。
            </EmptyState>
          ) : (
            shown.map(renderRow)
          )}
          {(expanded ? regular.length > 5 : regular.length > shown.length) && (
            <button type="button" onClick={() => setExpanded((v) => !v)} className="sg-link mt-1.5">
              {expanded ? '收起' : `还有 ${regular.length - shown.length} 项 →`}
            </button>
          )}
          {waiting.length > 0 && (
            <details className="mt-2 border-t border-[var(--hairline)] pt-2">
              <summary className="cursor-pointer text-xs text-[var(--ink-secondary)]">
                <span>在等 {waiting.length}</span>{dueToFollow > 0 && <span className="ml-2 text-[var(--warning)]">待跟进 {dueToFollow}</span>}
              </summary>
              {waiting.map(renderRow)}
            </details>
          )}
        </motion.div>
      </div>
    </div>
  );
}
