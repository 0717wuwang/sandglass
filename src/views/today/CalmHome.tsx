import { keys } from '../../platform/system';
import { ResumePromptBand } from '../../components/ResumePromptBand';
import { FocusSoundMenu } from '../../components/Soundscapes';
import { motion } from 'framer-motion';
import { ArrowDown, Moon, Sun } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort } from '../../utils/date';
import { MotifIcon } from '../../components/MotifIcon';
import { phaseName } from '../../domain/phase';
import { type HomeModel, useHomeEntrance } from './useHomeModel';
import { HomeHero, HomeTimer, PrimaryButton, FocusContext, FocusSecondaryButton } from './HomeParts';

/* ================================================================
 * 意境态：一个主视觉 + 一个入口，其余全部退场
 * ================================================================ */
export function CalmHome({ m, onExpand }: { m: HomeModel; onExpand: () => void }) {
  const { copy, motion: tm, focusTask, focusProject, focusMilestone, settings } = m;
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const setCmdkOpen = useSandglassStore((s) => s.setCmdkOpen);
  const updateSettings = useSandglassStore((s) => s.updateSettings);
  const entrance = useHomeEntrance();

  return (
    <motion.div
      variants={entrance.variants.container}
      initial={entrance.initial}
      animate="show"
      className="relative flex h-full min-h-[540px] flex-col"
    >
      <motion.div
        variants={tm.item}
        data-tauri-drag-region
        className="flex h-14 shrink-0 items-center justify-between pl-[86px] pr-6"
      >
        <div data-tauri-drag-region className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink-secondary)' }}>
          <MotifIcon motif={settings.motif} size={15} className="text-[var(--accent)]" />
          {copy.name}
        </div>
        <div className="flex items-center gap-1.5">
          <FocusSoundMenu surface="calm" />
          <button
            type="button"
            onClick={() => setCmdkOpen(true)}
            className="font-mono-num h-7 rounded-[var(--radius-sm)] px-2 text-[11px] hover:bg-[var(--bg-hover)]"
            style={{ border: '1px solid var(--hairline-strong)', color: 'var(--ink-muted)' }}
            aria-label="搜索或命令"
          >
            {keys.search}
          </button>
          <button
            type="button"
            onClick={() => void updateSettings({ themeMode: m.appearance === 'dark' ? 'light' : 'dark' })}
            className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-muted)' }}
            aria-label="切换明暗"
          >
            {m.appearance === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            type="button"
            onClick={onExpand}
            className="flex h-7 items-center gap-1 rounded-[var(--radius-btn)] px-3 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ border: '1px solid var(--hairline-strong)', color: 'var(--ink-secondary)' }}
          >
            {copy.expandLabel}
            <ArrowDown size={12} />
          </button>
        </div>
      </motion.div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 text-center">
        <HomeHero m={m} size="clamp(200px, 44vh, 360px)" />

        <motion.p variants={tm.item} className="sg-kicker mt-1 text-[13px]">
          {copy.kicker}
        </motion.p>

        <motion.button
          layoutId="home-title"
          transition={tm.layout}
          type="button"
          title={focusTask ? m.focusTitle : '新建任务'}
          onClick={() => (focusTask ? openTaskDialog({ taskId: focusTask.id }) : openTaskDialog())}
          className="sg-display mt-3 max-w-[620px] shrink-0 text-[22px] leading-snug tracking-[-0.01em] hover:text-[var(--accent-ink)]"
          style={{ color: 'var(--ink-primary)' }}
        >
          <span className="line-clamp-2 max-h-[2.75em] break-all">{m.focusTitle}</span>
        </motion.button>

        <motion.div
          variants={tm.item}
          className="mt-1.5 flex max-w-[620px] flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[12.5px]"
          style={{ color: 'var(--ink-muted)' }}
        >
          {focusProject ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: focusProject.color }} />
              <span className="truncate" title={focusProject.title}>{focusProject.title}
                {focusMilestone ? ` · ${phaseName(focusMilestone.title)}` : ''}</span>
            </span>
          ) : (
            <span>{focusTask ? '未归属项目的任务' : '新建一个任务，或直接开始一轮自由专注'}</span>
          )}
        </motion.div>

        <FocusContext m={m} calm />
        <ResumePromptBand />
        <div className="mt-5 shrink-0 [@media(max-height:760px)]:mt-3">
          <HomeTimer m={m} dotSize={7.2} />
        </div>

        <div className="mt-6 flex shrink-0 items-center [@media(max-height:760px)]:mt-3 gap-1.5">
          <PrimaryButton m={m} large />
          <FocusSecondaryButton m={m} large />
        </div>
      </div>

      <div className="relative flex shrink-0 justify-center gap-12 pb-7 pt-4 [@media(max-height:760px)]:pb-3 [@media(max-height:760px)]:pt-3">
        <CalmStat m={m} id="hours" value={formatHoursShort(m.todayStats.focusMinutes)} label={copy.statHours} />
        <CalmStat m={m} id="pick" value={m.pick.total ? `${m.pick.done}/${m.pick.total}` : '未设'} label="今日主推" />
        <CalmStat m={m} id="streak" value={`${m.weekly.streakDays} 天`} label={copy.statStreak} />
        <motion.button
          variants={tm.item}
          type="button"
          onClick={onExpand}
          className="absolute bottom-7 right-7 hidden text-[11px] md:block"
          style={{ color: 'var(--ink-muted)' }}
        >
          滚动或 ↓ 展开
        </motion.button>
      </div>
    </motion.div>
  );
}

function CalmStat({ m, id, value, label }: { m: HomeModel; id: string; value: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <motion.span
        layoutId={`home-stat-${id}`}
        layout="position"
        transition={m.motion.layout}
        className="font-mono-num text-[17px]"
        style={{ color: 'var(--ink-secondary)' }}
      >
        {value}
      </motion.span>
      <motion.span variants={m.motion.item} className="sg-label">
        {label}
      </motion.span>
    </div>
  );
}
