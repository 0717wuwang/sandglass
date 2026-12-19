import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, Pause, Play, Square, X } from 'lucide-react';
import { focusFeedbackContext } from '../domain/focusRound';
import { MOTIFS } from '../domain/motifs';
import { FocusSoundMenu } from './Soundscapes';
import { useDialogEscape } from '../hooks/useDialogKeyboard';
import { focusTarget } from '../store/focusActions';
import { useSandglassStore } from '../store/useSandglassStore';
import { formatTimerMMSS } from '../utils/date';
import { useTimerClock } from '../hooks/useTimerClock';
import { useHeroData } from '../hooks/useHeroData';
import { finishedDisplaySeconds } from '../platform/timerService';
import { CLOCK_ROUND, THEME_MOTION } from '../theme/motion';
import { HeroScene } from './hero/HeroScene';
import { PixelClock } from './PixelClock';

const DISTRACTION_PRESETS = ['回消息', '查资料走神', '环境问题', '临时打断'];

/**
 * 全屏专注：主题暗室 + 主视觉 + 计时 + 一个主操作。
 * 次要操作（结束保存、专注音景、记分心）收在底部，悬停或键盘聚焦时才完全显现。
 */
export function HyperfocusOverlay() {
  const hyperfocusOpen = useSandglassStore((s) => s.hyperfocusOpen);
  const setHyperfocusOpen = useSandglassStore((s) => s.setHyperfocusOpen);
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const settings = useSandglassStore((s) => s.settings);
  const sandBurstTick = useSandglassStore((s) => s.sandBurstTick);
  const toggleFocusRunning = useSandglassStore((s) => s.toggleFocusRunning);
  const finishFocusSession = useSandglassStore((s) => s.finishFocusSession);
  const logDistraction = useSandglassStore((s) => s.logDistraction);
  const openTaskSwitch = useSandglassStore((s) => s.openTaskSwitch);

  const { timer, displaySeconds, active, progress, progressAt } = useTimerClock();
  const { satellites } = useHeroData();
  const feedback = useSandglassStore(s => s.focusFeedback);
  const completeFocusedTask = useSandglassStore(s => s.completeFocusedTask);
  const showCompleted = !!feedback && !active;
  const roundProgress = showCompleted ? Math.min(1, feedback.elapsedSeconds / (feedback.mode === 'pomodoro' ? timer.targetSeconds : 3600)) : progress;
  const copy = MOTIFS[settings.motif];
  const sceneLabel = settings.motif === 'meridian' ? `${copy.name}主视觉`
    : `${copy.name}主视觉：本轮专注 ${Math.floor(roundProgress * 100)}%`;
  const chamberKicker = showCompleted ? (feedback.auto ? '本轮专注完成' : '本轮专注已结束')
    : active && !timer.running ? '专注已暂停'
    : settings.motif === 'tide' && !timer.running ? '潮 水 轻 轻 起 伏' : copy.chamberKicker;
  const tm = THEME_MOTION[settings.motif];
  const focusTask = focusTarget(tasks, projects, timer);
  const finishedTask = showCompleted ? tasks.find(t => t.id === feedback.taskId) : null;
  const { nextChanged, finishedProjectLabel } = focusFeedbackContext(showCompleted ? feedback : null, focusTask, tasks, projects);
  const projectId = (timer.taskAtStart ?? focusTask)?.projectId;
  const focusProject = projects.find(p => p.id === projectId) ?? null;

  // 先关闭正在操作的音景浮层，再退出全屏。
  useDialogEscape(hyperfocusOpen, () => setHyperfocusOpen(false));
  useEffect(() => {
    if (!hyperfocusOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if ((e.key === ' ' || e.code === 'Space') && el?.tagName !== 'BUTTON') {
        e.preventDefault();
        void toggleFocusRunning();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hyperfocusOpen, toggleFocusRunning]);

  const quietBtn =
    'rounded-[var(--radius-sm)] px-2.5 py-1 text-xs transition-colors hover:bg-white/10 focus-visible:bg-white/10';

  return (
    <AnimatePresence>
      {hyperfocusOpen && (
        <motion.div
          key="hyperfocus"
          role="dialog"
          aria-modal="true"
          aria-label="全屏专注"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24 }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center px-6"
          style={{ background: 'var(--bg-chamber)', color: 'var(--ink-on-dark)' }}
        >
          <button
            onClick={() => setHyperfocusOpen(false)}
            className="absolute right-6 top-6 flex h-9 w-9 items-center justify-center rounded-[var(--radius-btn)] transition-colors hover:bg-white/10"
            style={{ color: 'var(--ink-on-dark-muted)' }}
            aria-label="退出全屏专注（Esc）"
          >
            <X size={18} />
          </button>

          <motion.div
            variants={tm.container}
            initial="hidden"
            animate="show"
            className="flex w-full max-w-2xl flex-col items-center text-center"
          >
            <motion.div variants={tm.item} style={{ width: 'clamp(180px, 38vh, 320px)', height: 'clamp(180px, 38vh, 320px)' }}>
              <HeroScene
                motif={settings.motif}
                appearance="dark"
                progress={showCompleted ? roundProgress : progressAt}
                running={timer.running}
                paused={active && !timer.running}
                burstTick={sandBurstTick}
                satellites={satellites}
                reducedMotion={settings.motion === 'system' ? undefined : settings.motion === 'reduce'}
                persistKey="chamber"
                className="h-full w-full"
                label={sceneLabel}
              />
            </motion.div>

            <motion.p variants={tm.item} className="sg-kicker mt-2 text-[13px]" style={{ color: 'var(--ink-on-dark-muted)' }}>
              {chamberKicker}
              {nextChanged && finishedTask && ' · ' + finishedTask.title}
              {finishedProjectLabel && ' · ' + finishedProjectLabel}
            </motion.p>

            <motion.div variants={tm.item} className="mt-5">
              <PixelClock
                value={formatTimerMMSS(showCompleted ? finishedDisplaySeconds(feedback, timer) : displaySeconds)}
                dotSize={9}
                gap={2.6}
                activeColor="var(--ink-on-dark)"
                colonColor="var(--ink-on-dark-accent)"
                inactiveColor="rgba(255, 255, 255, 0.06)"
                running={timer.running}
                round={CLOCK_ROUND[settings.motif]}
              />
            </motion.div>

            <motion.h2 variants={tm.item} className="sg-display mt-5 max-w-xl text-lg">
              {nextChanged && <span className="sg-label mr-2" style={{ color: 'var(--ink-on-dark-muted)' }}>下一轮</span>}
              {focusTask ? focusTask.title : '自由专注'}
            </motion.h2>
            {(focusProject || active) && (
              <motion.p variants={tm.item} className="mt-1 flex items-center gap-2 text-xs" style={{ color: 'var(--ink-on-dark-muted)' }}>
                {focusProject?.title}
                {active && (
                  <button type="button" onClick={openTaskSwitch} className={quietBtn + ' -my-1'} style={{ color: 'var(--ink-on-dark)' }}
                    title="已专注的时间记给当前任务，新任务从头计时">
                    换任务
                  </button>
                )}
              </motion.p>
            )}

            <motion.div variants={tm.item} className="mt-7 flex items-center gap-2">
              <button
                tabIndex={0}
                onClick={() => void toggleFocusRunning()}
                className="px-btn-primary flex h-11 items-center gap-2 rounded-[var(--radius-btn)] px-6 text-sm font-semibold"
                style={{ background: 'var(--accent)' }}
              >
                {timer.running ? <Pause size={15} /> : <Play size={15} />}
                {timer.running ? '暂停' : active ? '继续' : showCompleted ? '开始下一轮' : '开始专注'}
              </button>
              {(active || (showCompleted && finishedTask && !finishedTask.done)) && (
                <button
                  tabIndex={0}
                  onClick={() => {
                    if (active) void finishFocusSession();
                    else if (finishedTask) void completeFocusedTask(finishedTask.id);
                  }}
                  className="flex h-11 items-center gap-1.5 rounded-[var(--radius-btn)] px-4 text-sm font-medium transition-colors hover:bg-white/10"
                  style={{ color: 'var(--ink-on-dark)' }}
                >
                  {active ? <Square size={14} /> : <Check size={15} />}
                  {active ? '结束专注' : '标记任务完成'}
                </button>
              )}
            </motion.div>
          </motion.div>

          {/* 次要操作：默认弱化，悬停 / 聚焦时显现 */}
          <div
            className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 px-6 pb-7 pt-10 opacity-35 transition-opacity duration-300 hover:opacity-100 focus-within:opacity-100"
            style={{ color: 'var(--ink-on-dark-muted)' }}
          >
            <FocusSoundMenu surface="fullscreen" />

            <div className="flex items-center gap-0.5">
              <span className="font-mono-num mr-1 flex items-center gap-1 text-xs">
                <AlertCircle size={13} />
                分心 {showCompleted ? feedback.distractions : timer.distractions}
              </span>
              {DISTRACTION_PRESETS.map((reason) => (
                <button
                  key={reason}
                  disabled={!active}
                  onClick={() => void logDistraction(reason)}
                  className={`${quietBtn} disabled:opacity-40`}
                >
                  + {reason}
                </button>
              ))}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
