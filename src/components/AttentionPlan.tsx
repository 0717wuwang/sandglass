import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, CirclePause, X } from 'lucide-react';
import { reviewDateLabel } from '../domain/attention';
import type { Project } from '../domain/types';
import { useToday } from '../hooks/useToday';
import { useSandglassStore } from '../store/useSandglassStore';
import { shiftIso, todayIso } from '../utils/date';
import { DatePickButton } from './DateField';
import { Dialog } from './Dialog';
import { Segmented } from './Segmented';

type Pause = Project['attentionPause'];

async function changePause(project: Project, next: Pause) {
  const { projects, updateProject, showToast } = useSandglassStore.getState();
  const current = projects.find(p => p.id === project.id);
  if (!current || current.status === 'done' || current.attentionPause !== project.attentionPause) {
    showToast('项目安排已变更，请重新查看');
    return;
  }
  if (await updateProject(project.id, { attentionPause: next })) {
    const result = !next ? '已恢复推进' : next.reviewDate ? '将于 ' + reviewDateLabel(next.reviewDate, todayIso()) + ' 回看' : '已暂缓，等你手动恢复';
    showToast('「' + project.title + '」' + result);
  }
}

const secondary = 'px-btn inline-flex h-7 items-center gap-1 rounded-[var(--radius-btn)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]';
const primary = 'px-btn-primary h-7 rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 text-xs font-medium';

function AttentionPlanDialog({ project, startPaused, close }: { project: Project; startPaused: boolean; close: () => void }) {
  const today = useToday();
  const [original] = useState(project);
  const current = original.attentionPause;
  const [paused, setPaused] = useState(startPaused || !!current);
  const [reason, setReason] = useState(current?.reason ?? '');
  const [date, setDate] = useState(current ? current.reviewDate : shiftIso(today, 7));
  const options = [
    { name: '明天', date: shiftIso(today, 1) },
    { name: '三天后', date: shiftIso(today, 3) },
    { name: '一周后', date: shiftIso(today, 7) },
    { name: '手动恢复', date: null },
  ];
  const custom = date && !options.some(o => o.date === date);
  const needsDate = paused && date !== null && date <= today;
  const save = () => {
    if (needsDate) return;
    if (paused || current) void changePause(original, paused ? { reviewDate: date, reason: reason.trim() } : undefined);
    close();
  };

  return createPortal(
    <Dialog open onClose={close} ariaLabel="关注安排" containFocus>
      <div className="grid gap-5 overflow-y-auto p-5 text-[13px] text-[var(--ink-primary)]">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="sg-section-title shrink-0">关注安排</h2>
          <i className="ml-1 h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: project.color }} />
          <span className="truncate text-[var(--ink-secondary)]">{project.title}</span>
          <button type="button" autoFocus className="ml-auto shrink-0 p-1 text-[var(--ink-muted)]" aria-label="关闭" onClick={close}><X size={16} /></button>
        </div>
        <div>
          <div className="flex items-center gap-4">
            <span className="font-medium">近期安排</span>
            <Segmented label="近期安排" value={paused ? 'pause' : 'normal'}
              options={[{ key: 'normal', label: '照常推进' }, { key: 'pause', label: '暂缓' }]} onChange={v => setPaused(v === 'pause')} />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--ink-secondary)]">{paused
            ? '不再自动推荐，也不催进度。今日主推、已排任务、截止和跟进提醒照常保留。'
            : '照常参与首页推荐，保留项目状态和任务的等待安排。'}</p>
        </div>
        {paused && <>
          <div>
            <div className="mb-2 flex items-baseline gap-2">
              <span className="font-medium">何时回看</span>
              <span className="text-xs text-[var(--ink-muted)]">到时只提醒，由你决定是否恢复</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {options.map(o => (
                <button key={o.name} type="button" aria-pressed={o.date === date} onClick={() => setDate(o.date)}
                  className={secondary} style={o.date === date ? { color: 'var(--accent-ink)', borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}>
                  {o.name}{o.date && <span className="num text-[11px]">{reviewDateLabel(o.date, today)}</span>}
                </button>
              ))}
              <DatePickButton label="选择回看日期" min={shiftIso(today, 1)} onPick={setDate}
                className={secondary + (custom ? ' !border-[var(--accent)] !text-[var(--accent-ink)]' : '')}>
                <CalendarDays size={13} />{custom ? reviewDateLabel(date, today) : '选日期'}
              </DatePickButton>
            </div>
            {needsDate && <p className="mt-2 text-xs text-[var(--accent-ink)]">已到回看日，请选一个新日期，或改为手动恢复</p>}
          </div>
          <label className="grid gap-2 font-medium">
            <span>原因 <span className="text-xs font-normal text-[var(--ink-muted)]">选填</span></span>
            <input className="w-full rounded-[var(--radius-md)] bg-[var(--badge-bg)] px-3 py-2 font-normal"
              placeholder="例如等下一批试用反馈" maxLength={64} value={reason} onChange={e => setReason(e.target.value)} />
          </label>
        </>}
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-xs text-[var(--ink-muted)]">保留原项目状态、重点标记和排期</span>
          <button type="button" className={secondary} onClick={close}>取消</button>
          <button type="button" className={primary + ' disabled:opacity-40'} disabled={needsDate || (!paused && !current)} onClick={save}>
            {current && !paused ? '恢复推进' : '保存安排'}
          </button>
        </div>
      </div>
    </Dialog>, document.body,
  );
}

export function AttentionPlanButton({ project, pause = false, label = '调整安排' }: { project: Project; pause?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  if (project.status === 'done') return null;
  return <>
    <button type="button" ref={trigger} className={pause ? secondary : 'sg-link shrink-0'} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {pause && <CirclePause size={13} />}{pause ? '暂缓' : label}
    </button>
    {open && <AttentionPlanDialog project={project} startPaused={pause} close={close} />}
  </>;
}

export function PauseActions({ project, today }: { project: Project; today: string }) {
  const pause = project.attentionPause;
  if (!pause) return null;
  const due = pause.reviewDate && pause.reviewDate <= today;
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className={due ? primary : secondary} onClick={() => void changePause(project, undefined)}>恢复推进</button>
    {due && <button type="button" className={secondary} onClick={() => void changePause(project, { ...pause, reviewDate: shiftIso(today, 7) })}>再等一周</button>}
    <AttentionPlanButton project={project} label="调整" />
  </div>;
}
