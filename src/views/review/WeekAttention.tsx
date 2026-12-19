import { useMemo, useState } from 'react';
import { Flag } from 'lucide-react';
import { AttentionPlanButton } from '../../components/AttentionPlan';
import { focusRoundProjectId } from '../../domain/focusRound';
import { weeklyAttention, type RangeDay } from '../../domain/reviewRange';
import type { Project, Task } from '../../domain/types';
import { timerIsActive } from '../../platform/timerService';
import { useSandglassStore } from '../../store/useSandglassStore';
import { StrataBar } from './RangeLayerCard';

export function WeekAttention({ projects, tasks, days, today }: { projects: Project[]; tasks: Task[]; days: RangeDay[]; today: string }) {
  const timer = useSandglassStore(s => s.timer);
  const openProject = useSandglassStore(s => s.openProject);
  const [all, setAll] = useState(false);
  const { rows, prompts, until } = useMemo(() => weeklyAttention({ projects, tasks }, days, today,
    timerIsActive(timer) ? focusRoundProjectId(timer, tasks) : null), [days, projects, tasks, timer, today]);
  if (!rows.length) return null;
  const columns = 'grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_5rem_3rem] items-center gap-x-2';
  return (
    <section aria-label="项目投入" className="mt-4 border-t border-[var(--hairline)] pt-4 text-xs">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-[13px] font-semibold">时间花在哪些项目上？</h3>
        <span className="num text-[var(--ink-muted)]">{days[0].date.slice(5)} – {until.slice(5)}{until === today && ' · 截至今天'}</span>
      </div>
      <div role="table" aria-label="各项目投入记录" className="grid gap-y-2">
        <div role="row" className={columns + ' text-[11px] text-[var(--ink-muted)]'}>
          <span role="columnheader">项目</span><span role="columnheader">记录时长</span>
          <span role="columnheader" className="text-right">投入</span><span role="columnheader" className="text-right">完成</span>
        </div>
        {(all ? rows : rows.slice(0, 5)).map(row => {
          const minutes = Math.round(row.minutes);
          return <div role="row" key={row.projectId ?? 'general'} className={columns}>
            <span role="cell" className="flex min-w-0 items-center gap-1.5">
              <i className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: row.color }} />
              <span className="truncate" title={row.label}>{row.label}</span>
            </span>
            <span role="cell"><StrataBar strata={[row]} scale={rows[0].minutes} className="h-1.5 rounded-[var(--radius-bar)]" track="var(--badge-bg)" /></span>
            <span role="cell" className="num text-right">{minutes >= 60 && Math.floor(minutes / 60) + ' 时 '}{minutes % 60} 分</span>
            <span role="cell" className="num text-right">{row.completed} 项</span>
          </div>;
        })}
      </div>
      {rows.length > 5 && <button type="button" className="sg-link mt-2" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '收起' : '查看全部 ' + rows.length + ' 项'}</button>}
      <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--ink-muted)]">只统计已记录的专注和已完成的任务。没有记录，也可能在别处做了工作。</p>
      {prompts.map(project => (
        <div key={project.id} className="mt-3 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] bg-[var(--accent-soft)] px-3 py-3">
          <Flag className="text-[var(--accent-ink)]" size={15} />
          <div className="min-w-0 flex-1 basis-[190px]">
            <button type="button" className="max-w-full text-left text-[13px] font-semibold [overflow-wrap:anywhere] hover:text-[var(--accent-ink)]"
              onClick={() => openProject(project.id)}>{project.title} 还是近期重点吗？</button>
            <p className="mt-1 leading-relaxed text-[var(--ink-secondary)]">本周还没有专注或完成任务的记录。想先放一放，可以约个时间回看。</p>
          </div>
          <AttentionPlanButton project={project} />
        </div>
      ))}
    </section>
  );
}
