import { useEffect, useState } from 'react';
import { useSandglassStore } from '../store/useSandglassStore';
import { timerDisplaySeconds, timerElapsedMs, timerElapsedSeconds, timerIsActive } from '../platform/timerService';

/**
 * 只在需要显示计时的组件里按墙钟刷新，store 本身不再每秒变化，
 * 因此计时进行中不会触发整棵应用树的重渲染。
 */
export function useTimerClock() {
  const timer = useSandglassStore((s) => s.timer);
  const defaultMinutes = useSandglassStore(s => s.settings.pomodoroMinutes);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    if (!timer.running) return;
    // 对齐到「已用时长」的下一个整秒刷新：每秒只渲染一次，且不会跳秒
    let id = 0;
    const schedule = () => {
      const wait = 1000 - (timerElapsedMs(timer) % 1000) + 8;
      id = window.setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(id);
  }, [timer]);

  const active = timerIsActive(timer, now);
  const elapsedSeconds = timerElapsedSeconds(timer, now);
  const targetSeconds = timer.mode === 'stopwatch' ? 3600 : Math.max(1, timer.targetSeconds);
  const progressAt = (time: number) => Math.min(1, timerElapsedMs(timer, time) / (targetSeconds * 1000));
  return {
    timer,
    elapsedSeconds,
    // 已结束的轮次仍要用原目标回顾，空闲的播放按钮则按设置开始下一轮。
    displaySeconds: !active && timer.mode === 'pomodoro' ? defaultMinutes * 60 : timerDisplaySeconds(timer, now),
    active,
    /** 0..1，倒计时为已用比例，正计时到 60 分钟时填满 */
    progress: progressAt(now),
    progressAt,
  };
}
