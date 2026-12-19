import { ResumePromptBand } from '../../components/ResumePromptBand';
import { FocusSoundMenu } from '../../components/Soundscapes';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowUp, Maximize2, Volume2, VolumeX, Star } from 'lucide-react';
import type { FocusMode } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort } from '../../utils/date';
import { PixelMeter } from '../../components/PixelMeter';
import { phaseName } from '../../domain/phase';
import type { HomeModel } from './useHomeModel';
import { HomeHero, HomeTimer, PrimaryButton, FocusContext, FocusSecondaryButton } from './HomeParts';

export function FocusBand({ m }: { m: HomeModel }) {
  const { motion: tm, focusTask, focusProject, focusMilestone, clock, settings, todayStats, copy } = m;
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const openProject = useSandglassStore((s) => s.openProject);
  const setTimerMode = useSandglassStore((s) => s.setTimerMode);
  const toggleSound = useSandglassStore((s) => s.toggleSound);
  const logDistraction = useSandglassStore((s) => s.logDistraction);
  const setHyperfocusOpen = useSandglassStore((s) => s.setHyperfocusOpen);
  const setHomeMode = useSandglassStore((s) => s.setHomeMode);
  const openTaskSwitch = useSandglassStore((s) => s.openTaskSwitch);
  const timerActive = clock.active;
  const canPickNext = useSandglassStore(s => {
    if (timerActive) return true;
    const active = new Set(s.projects.filter(p => p.status === 'active').map(p => p.id));
    return s.tasks.some(t => !t.done && !t.personalTodoLane && t.projectId && active.has(t.projectId) && t.id !== s.timer.taskId);
  });

  const iconBtn =
    'flex h-8 w-8 items-center justify-center rounded-[var(--radius-btn)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <section className="sg-l1 grid grid-cols-1 items-center gap-3 px-4 py-4 min-[920px]:grid-cols-[auto_minmax(0,1fr)_174px] xl:grid-cols-[150px_minmax(0,1fr)_248px] xl:gap-6 xl:px-6 xl:py-5">
      <div className="flex justify-center">
        <HomeHero m={m} size="clamp(96px, 100vw - 1120px, 150px)" />
      </div>

      <div className="min-w-0">
        <motion.div variants={tm.item} className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={!focusProject}
            onClick={() => focusProject && openProject(focusProject.id, focusMilestone?.id ?? null)}
            className="flex min-w-0 items-center gap-1.5 text-xs enabled:hover:text-[var(--accent-ink)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: focusProject?.color ?? 'var(--accent)' }} />
            <span className="truncate">
              {focusProject ? focusProject.title : '当前专注'}
              {focusMilestone ? ` / ${phaseName(focusMilestone.title)}` : ''}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
          <div className="relative flex shrink-0 rounded-[var(--radius-md)] p-0.5 text-[11.5px]" style={{ background: 'var(--badge-bg)' }}>
            {(['pomodoro', 'stopwatch'] as FocusMode[]).map((mode) => {
              const on = clock.timer.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void setTimerMode(mode)}
                  disabled={timerActive && !on}
                  title={timerActive && !on ? '本轮结束后可切换模式' : undefined}
                  className="relative z-10 rounded-[var(--radius-sm)] px-2.5 py-0.5 font-medium disabled:cursor-not-allowed disabled:opacity-45"
                  style={{ color: on ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
                >
                  {on && (
                    <motion.span
                      layoutId="focus-mode-pill"
                      transition={{ duration: 0.16 }}
                      className="absolute inset-0 -z-10 rounded-[var(--radius-sm)]"
                      style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-card)' }}
                    />
                  )}
                  {mode === 'pomodoro' ? `番茄 ${timerActive && clock.timer.mode === mode ? clock.timer.targetSeconds / 60 : settings.pomodoroMinutes}′` : '正计时'}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setHomeMode('calm')}
            title={`${copy.calmLabel}（顶部继续上滚 / ↑）`}
            aria-label={copy.calmLabel}
            className="flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <ArrowUp size={14} />
          </button>
          </div>
        </motion.div>

        <div className="mt-1.5 flex items-baseline gap-2.5">
          <motion.button
            layoutId="home-title"
            transition={tm.layout}
            type="button"
            title={focusTask ? undefined : '新建任务'}
            onClick={() => (focusTask ? openTaskDialog({ taskId: focusTask.id }) : openTaskDialog())}
            className="sg-display block min-w-0 max-w-full text-left text-[16px] leading-snug hover:text-[var(--accent-ink)]"
            style={{ color: 'var(--ink-primary)' }}
          >
            {m.focusTitle}
          </motion.button>
          {canPickNext && (
            <button type="button" onClick={openTaskSwitch} className="sg-link shrink-0 text-xs" title={timerActive ? '已专注的时间记给当前任务，新任务从头计时' : '切换要专注的任务'}>
              换任务
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
          <HomeTimer m={m} dotSize={4.4} />
          <div className="flex items-center gap-1">
            <PrimaryButton m={m} />
            <motion.div variants={tm.item} className="flex items-center gap-1">
              <FocusSecondaryButton m={m} />
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => void toggleSound()}
                  className={iconBtn}
                  style={{ color: settings.soundMode !== 'off' ? 'var(--accent-ink)' : 'var(--ink-muted)' }}
                  title={settings.soundMode === 'off' ? '打开专注音景' : '关闭专注音景'}
                  aria-label={settings.soundMode === 'off' ? '打开专注音景' : '关闭专注音景'}
                >
                  {settings.soundMode === 'off' ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
                <FocusSoundMenu surface="detail" />
              </div>
              <button
                type="button"
                onClick={() => void logDistraction('临时消息打断')}
                disabled={!timerActive}
                className={iconBtn}
                style={{ color: 'var(--ink-muted)' }}
                title={`记一次分心（本轮 ${clock.timer.distractions}）`}
                aria-label="记一次分心"
              >
                <AlertCircle size={14} />
              </button>
              <button
                type="button"
                onClick={() => setHyperfocusOpen(true)}
                className={iconBtn}
                style={{ color: 'var(--ink-muted)' }}
                title="全屏专注"
                aria-label="全屏专注"
              >
                <Maximize2 size={14} />
              </button>
            </motion.div>
          </div>
        </div>

        <FocusContext m={m} />
      </div>

      <div className="flex min-w-0 flex-col min-[920px]:border-l min-[920px]:pl-3 xl:pl-5" style={{ borderColor: 'var(--hairline)' }}>
        <div className="flex items-baseline justify-between">
          <motion.span variants={tm.item} className="sg-label">
            {copy.statHours}
          </motion.span>
          <motion.span
            layoutId="home-stat-hours"
            layout="position"
            transition={tm.layout}
            className="font-mono-num text-[18px]"
            style={{ color: 'var(--ink-primary)' }}
          >
            {formatHoursShort(m.todayStats.focusMinutes)}
          </motion.span>
        </div>
        <motion.div variants={tm.item}>
          <div className="mt-2.5">
            <PixelMeter
              blocks={20}
              height={8}
              segments={todayStats.strata.map((seg) => ({ percent: seg.percent, color: seg.color }))}
            />
          </div>
          <div className="mt-2.5 flex flex-col gap-1 text-[11.5px]" style={{ color: 'var(--ink-secondary)' }}>
            {todayStats.strata.length === 0 ? (
              <span style={{ color: 'var(--ink-muted)' }}>开始第一轮专注后，这里按项目分层</span>
            ) : (
              todayStats.strata.slice(0, 3).map((seg) => (
                <div key={seg.projectId ?? '__general'} className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: seg.color }} />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="font-mono-num shrink-0" style={{ color: 'var(--ink-muted)' }}>
                    {seg.percent}%
                  </span>
                </div>
              ))
            )}
          </div>
          <div className="mt-3 flex items-baseline justify-between pt-2.5" style={{ borderTop: '1px dashed var(--hairline-strong)' }}>
            <span className="inline-flex items-center gap-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              <Star size={12} fill="currentColor" style={{ color: 'var(--accent)' }} />今日主推
            </span>
            <motion.span layoutId="home-stat-pick" layout="position" transition={tm.layout}
              className={m.pick.total ? 'font-mono-num text-[18px]' : 'text-xs'}
              style={{ color: m.pick.total ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
              title={m.pick.total ? undefined : '在「今天要做」里给任务标星'}>
              {m.pick.total ? <>{m.pick.done}<span className="text-[13px]" style={{ color: 'var(--ink-muted)' }}>/{m.pick.total}</span></> : '未设'}
            </motion.span>
          </div>
        </motion.div>
      </div>
      <ResumePromptBand />
    </section>
  );
}
