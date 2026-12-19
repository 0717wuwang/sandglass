import { useMemo, type CSSProperties } from 'react';
import { Activity, ArrowRight, BatteryLow, Check, Clock, CloudRain, Copy, Download, Focus, Heart, Sparkles, Waves, Zap } from 'lucide-react';
import { MarkdownField } from '../../components/MarkdownField';
import { PageAction } from '../../components/PageHeaderSlots';
import { setSessionState } from '../../hooks/useSessionState';
import { dailyLayer } from '../../domain/dailyLayer';
import { EMOTIONS, MOOD_LABELS, moodColor } from '../../domain/dailyReview';
import { layerTitle, MOTIFS } from '../../domain/motifs';
import { computeTodayStats } from '../../domain/telemetry';
import { useTodayStats } from '../../hooks/useTodayStats';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { buildMarkdownDailyReport, renderDailyArtifactPng } from '../../utils/artifactExport';
import { parseIsoDate } from '../../utils/date';
import { ReviewExportMenu } from './ReviewExportMenu';
import { GradeBadge, GradeTerms, REST_NOTE } from '../../components/Grade';
import { MoodIcon } from '../../components/Mood';
import './feelings.css';

const feelings = {
  平静: [Waves, '--progress'],
  专注: [Focus, '--mood-5'],
  满足: [Heart, '--proj-6'],
  兴奋: [Sparkles, '--mood-3'],
  焦虑: [Activity, '--mood-2'],
  疲惫: [BatteryLow, '--ink-muted'],
  烦躁: [Zap, '--mood-1'],
  低落: [CloudRain, '--low-tone'],
} as const;

const fields = [
  { key: 'winNote', label: '收获', placeholder: '今天推进了什么？' },
  { key: 'blockerNote', label: '卡点', placeholder: '哪一步卡住了？' },
  { key: 'nextStepNote', label: '明天第一步', placeholder: '明天准备从哪一步开始？' },
] as const;

const endOfDay = (date: string) => {
  const d = parseIsoDate(date);
  d.setHours(23, 59, 59);
  return d;
};

/** 复盘 · 日：左边当天的复盘（心情、情绪、三个填写框），右边当天的沙层卡 */
export function ReviewDay({ date, isToday }: { date: string; isToday: boolean }) {
  const live = useTodayStats();
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const sessions = useSandglassStore((s) => s.focusSessions);
  const settings = useSandglassStore((s) => s.settings);
  const dayGrade = useSandglassStore((s) => s.dayGrades.find((g) => g.date === date));
  const review = useSandglassStore((s) => s.dailyReviews.find((r) => r.date === date));
  const upsert = useSandglassStore((s) => s.upsertDailyReview);
  const toast = useSandglassStore((s) => s.showToast);
  const jumpTo = useSandglassStore((s) => s.jumpTo);
  const motif = MOTIFS[settings.motif];
  const past = useMemo(
    () => (isToday ? null : computeTodayStats(tasks, projects, sessions, settings.dailyGoalHours, endOfDay(date))),
    [date, isToday, projects, sessions, settings.dailyGoalHours, tasks],
  );
  const stats = past ?? live;
  const grade = isToday ? live.grade : dayGrade ?? null;
  const card = dailyLayer(stats, projects, settings.dailyGoalHours, { sessions, grade, today: isToday });
  const title = layerTitle(motif, isToday ? '今日' : '当日');
  const mood = review?.mood ?? null;
  const emotions = review?.emotions ?? [];

  async function exportPng() {
    const png = renderDailyArtifactPng(card, settings.motif);
    if (png && await desktopBridge.savePngDataUrl(`sandglass-${date}.png`, png)) toast(`已导出${title}卡`);
  }
  async function copyMarkdown() {
    const md = buildMarkdownDailyReport(stats, projects, review, settings.motif, isToday ? undefined : { grade });
    try {
      await navigator.clipboard.writeText(md);
      toast(`已复制${isToday ? '今日' : '当天'} Markdown 日报到剪贴板`);
    } catch {
      if (await desktopBridge.saveTextFile(`sandglass-report-${date}.md`, md)) toast('已保存 Markdown 日报');
    }
  }

  return (
    <>
      <PageAction><ReviewExportMenu items={[
        { icon: Download, label: `导出${title}卡（PNG）`, run: () => void exportPng() },
        { icon: Copy, label: `复制${isToday ? '今日' : '当天'}日报（Markdown）`, run: () => void copyMarkdown() },
      ]} /></PageAction>
      <div className="@container">
        <div className="grid items-start gap-4 @min-[640px]:grid-cols-[minmax(0,1fr)_minmax(270px,32%)]">
          <section className="sg-l1 min-w-0 p-5" aria-label="当天的复盘" data-motion={settings.motion}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="sg-section-title">当天的复盘</h2>
              <span className="flex items-center gap-1 text-xs text-[var(--ink-muted)]"><Clock size={12} aria-hidden="true" />自动保存</span>
            </div>
            <div className="mb-4 flex flex-wrap gap-x-6 gap-y-4 border-b border-dashed border-[var(--hairline-strong)] pb-4">
              <div className="min-w-0 flex-[1_1_272px]">
                <div className="sg-label mb-2">心情</div>
                <div role="group" aria-label="心情" className="grid grid-cols-5 gap-1.5">
                  {MOOD_LABELS.map((label, i) => {
                    const n = i + 1;
                    const on = mood === n;
                    return (
                      <button key={label} type="button" aria-pressed={on} onClick={() => void upsert(date, { mood: on ? null : n })}
                        className="sg-feeling grid justify-items-center gap-1 rounded-[var(--radius-md)] py-3 text-[11px]"
                        style={{ '--tone': moodColor(n) } as CSSProperties}>
                        <MoodIcon mood={n} size={24} named={false} />
                        {label}
                        {on && <Check aria-hidden size={11} strokeWidth={3} className="absolute right-0.5 top-0.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="min-w-0 flex-[1_1_320px]">
                <div className="sg-label mb-2">情绪（可多选）</div>
                <div role="group" aria-label="情绪" className="grid grid-cols-4 gap-1.5">
                  {EMOTIONS.map((e) => {
                    const on = emotions.includes(e);
                    const [Icon, tone] = feelings[e];
                    return (
                      <button key={e} type="button" aria-pressed={on}
                        onClick={() => void upsert(date, { emotions: on ? emotions.filter((x) => x !== e) : EMOTIONS.filter((x) => x === e || emotions.includes(x)) })}
                        className="sg-feeling inline-flex h-8 items-center justify-center gap-1 rounded-full text-xs"
                        style={{ '--tone': `var(${tone})` } as CSSProperties}>
                        <Icon aria-hidden size={15} strokeWidth={2.2} />
                        {e}
                        {on && <Check aria-hidden size={11} strokeWidth={3} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="grid gap-4">
              {fields.map(({ key, label, placeholder }) => (
                <div key={key} className="min-w-0">
                  <div className="sg-label mb-1.5">{label}</div>
                  <MarkdownField key={date} label={label} value={review?.[key] ?? ''} className="text-[13px]"
                    onChange={text => void upsert(date, { [key]: text })}
                    placeholder={isToday ? placeholder : placeholder.replace('今天', '这天')} />
                </div>
              ))}
            </div>
          </section>
          <aside aria-label={title} className="min-w-0 rounded-[var(--radius-lg)] bg-[var(--bg-chamber)] px-5 py-4 text-[var(--ink-on-dark)] shadow-[var(--shadow-chamber)]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="sg-display text-lg">{title}</h2>
              <span className="font-mono-num text-[11px] text-[var(--ink-on-dark-accent)]">{date}</span>
            </div>
            <div className="mb-4 mt-3">
              {grade ? (
                <>
                  <div className="mb-3 flex items-center gap-2 text-xs text-[var(--ink-on-dark-accent)]">
                    <GradeBadge g={grade} onDark size="lg" />
                    <span>推进评级{grade.grade && ` · ${grade.score} 分`}</span>
                  </div>
                  {grade.grade ? <GradeTerms g={grade} onDark />
                    : <p className="text-[11.5px] leading-relaxed text-[var(--ink-on-dark-muted)]">{isToday ? REST_NOTE : '这天没有安排，也没有专注和推进，不评级'}</p>}
                </>
              ) : <p className="text-[11.5px] text-[var(--ink-on-dark-muted)]">这天没有评级记录</p>}
            </div>
            <p className="sg-display mb-4 break-words text-[15px] leading-relaxed">{card.summary}</p>
            <div className="flex items-baseline justify-between text-xs text-[var(--ink-on-dark-muted)]"><span>{isToday ? '今日投入' : '当天投入'}</span><span className="num">目标 {card.goalMinutes} 分钟</span></div>
            <div className="my-2 flex h-3 overflow-hidden rounded-[var(--radius-sm)] bg-[color-mix(in_srgb,var(--ink-on-dark)_12%,transparent)]" aria-hidden="true">
              {card.strata.map((s) => <span key={s.projectId ?? 'general'} style={{ width: `${s.width * 100}%`, background: s.color }} />)}
            </div>
            <div className="mb-3 grid gap-1 text-[11.5px] text-[var(--ink-on-dark-muted)]">
              {card.strata.map((s) => (
                <div key={s.projectId ?? 'general'} className="flex items-baseline gap-1.5">
                  <i className="h-2 w-2 shrink-0 self-center rounded-[var(--radius-dot)]" style={{ background: s.color }} />
                  <span className="min-w-0 break-words">{s.label}</span><span className="num ml-auto shrink-0">{s.minutes} 分钟</span>
                </div>
              ))}
            </div>
            <dl>{card.metrics.map(({ label, value, detail }) => (
              <div key={label} className="grid grid-cols-[auto_1fr] items-baseline border-t border-[color-mix(in_srgb,var(--ink-on-dark)_15%,transparent)] py-2">
                <dt className="text-xs text-[var(--ink-on-dark-muted)]">{label}</dt>
                <dd className="font-mono-num text-right text-base font-semibold">{value}</dd>
                {label === '完成' && stats.completedToday.length > 0 && (
                  <dd className="col-span-2 mt-1 text-xs text-[var(--ink-on-dark-muted)]">
                    <details>
                      <summary className="cursor-pointer py-1">查看完成的 {stats.completedToday.length} 项</summary>
                      <ul className="mt-1 space-y-1">
                        {stats.completedToday.map((task) => {
                          const project = projects.find((p) => p.id === task.projectId);
                          return <li key={task.id}><button type="button" title={project?.title}
                            onClick={() => useSandglassStore.getState().openTaskDialog({ taskId: task.id })}
                            className="flex w-full items-baseline gap-2 py-1 text-left hover:underline">
                            <i className="size-1.5 shrink-0 rounded-full" style={{ background: project?.color ?? 'var(--ink-on-dark-muted)' }} />
                            <span className="min-w-0 break-words text-[var(--ink-on-dark)]">{task.title}</span>
                            {task.isQuickWin && <small className="shrink-0">计划外</small>}
                          </button></li>;
                        })}
                      </ul>
                    </details>
                  </dd>
                )}
                {detail && <dd className="col-span-2 mt-1 break-words text-right text-[11.5px] text-[var(--ink-on-dark-muted)]">{detail}</dd>}
              </div>
            ))}</dl>
            {/* 日历管安排、复盘管状态：从这里去日历看那天排了什么，能「← 回到」 */}
            <button
              type="button"
              onClick={() => {
                setSessionState('calendar.viewMode', 'week');
                setSessionState('calendar.anchor', date);
                setSessionState('calendar.day', date);
                setSessionState('calendar.dayPhase', null);
                jumpTo('calendar');
              }}
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-on-dark-accent)] hover:underline"
            >
              看这天的安排
              <ArrowRight size={12} aria-hidden="true" />
            </button>
          </aside>
        </div>
      </div>
    </>
  );
}
