import { deliverableTouched, deliveredWithin } from './deliverables';
import { isManualSession, type TodayStats } from './telemetry';
import type { DayGrade, GradeLetter, SandglassSnapshot } from './types';
import { isoDateOfTs, shiftIso } from '../utils/date';

export interface RangeStratum {
  projectId: string | null;
  label: string;
  color: string;
  minutes: number;
}

export interface RangeDay {
  date: string;
  minutes: number;
  /** 按项目分的专注分钟，多的在前 */
  strata: RangeStratum[];
  /** 日结（今天是实时评级）；没有日结为 null */
  grade: DayGrade | null;
  mood: number | null;
}

type Input = Pick<SandglassSnapshot, 'projects' | 'tasks' | 'focusSessions' | 'dailyReviews' | 'dayGrades'>;

const inRange = (d: string, start: string, end: string) => d >= start && d <= end;

/**
 * 复盘的周 / 月：每天一格（时长、项目分色、评级、心情）和右侧沙层卡的合计，
 * 和上一段（上一周 / 上一月）比。今天那格用带计时的实时统计。
 */
export function reviewRange(s: Input, start: string, end: string, prev: { start: string; end: string }, live: TodayStats) {
  const projectMap = new Map(s.projects.map((p) => [p.id, p]));
  const stratum = (projectId: string | null): RangeStratum => {
    const p = projectId ? projectMap.get(projectId) : undefined;
    return { projectId, label: p ? p.title : '日常推进', color: p ? p.color : 'var(--ink-muted)', minutes: 0 };
  };
  const group = (pairs: Array<[string | null, number]>) => {
    const out = new Map<string | null, RangeStratum>();
    for (const [id, minutes] of pairs) {
      const key = id && projectMap.has(id) ? id : null;
      const it = out.get(key) ?? stratum(key);
      it.minutes += minutes;
      out.set(key, it);
    }
    return [...out.values()].filter((x) => x.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  };

  const days: RangeDay[] = [];
  for (let date = start; date <= end; date = shiftIso(date, 1)) {
    const today = date === live.todayDate;
    const sessions = s.focusSessions.filter((x) => isoDateOfTs(x.endedAt) === date);
    const strata = today ? group(live.strata.map((x) => [x.projectId, x.minutes])) : group(sessions.map((x) => [x.projectId, x.durationMinutes]));
    days.push({
      date,
      minutes: strata.reduce((sum, x) => sum + x.minutes, 0),
      strata,
      grade: today ? live.grade : s.dayGrades.find((g) => g.date === date) ?? null,
      mood: s.dailyReviews.find((r) => r.date === date)?.mood ?? null,
    });
  }

  const focus = (a: string, b: string) => s.focusSessions.filter((x) => inRange(isoDateOfTs(x.endedAt), a, b));
  const completed = (a: string, b: string) =>
    s.tasks.filter((t) => !t.personalTodoLane && t.done && t.completedAt !== null && inRange(isoDateOfTs(t.completedAt), a, b));
  const delivered = (a: string, b: string) =>
    s.projects.flatMap((p) => p.deliverables).filter((d) => deliveredWithin(d, a, b)).length;

  const done = completed(start, end);
  const projects = group(days.flatMap((d) => d.strata.map((x): [string | null, number] => [x.projectId, x.minutes])));
  const touched = new Set([
    ...projects.map((x) => x.projectId),
    ...done.map((t) => t.projectId),
    ...s.projects.filter((p) => p.deliverables.some((d) => deliverableTouched(d, start, end))).map((p) => p.id),
  ]);

  return {
    days,
    focusMinutes: days.reduce((sum, d) => sum + d.minutes, 0),
    manualMinutes: focus(start, end).filter(isManualSession).reduce((sum, x) => sum + x.durationMinutes, 0),
    prevFocusMinutes: focus(prev.start, prev.end).reduce((sum, x) => sum + x.durationMinutes, 0),
    completed: done.length,
    prevCompleted: completed(prev.start, prev.end).length,
    delivered: delivered(start, end),
    prevDelivered: delivered(prev.start, prev.end),
    projects,
    projectCount: s.projects.filter((p) => touched.has(p.id)).length,
    gradeDays: (['S', 'A', 'B', 'C', null] as Array<GradeLetter | null>)
      .map((grade) => ({ grade, days: days.filter((d) => d.grade && d.grade.grade === grade).length }))
      .filter((x) => x.days > 0),
    /** 下标 0 是心情 1 */
    moodDays: [1, 2, 3, 4, 5].map((mood) => days.filter((d) => d.mood === mood).length),
  };
}

export type ReviewRange = ReturnType<typeof reviewRange>;

/** 只用所选周内已经过去的日期。日常推进计入展示，不作为其他项目挤占投入的依据。 */
export function weeklyAttention({ projects, tasks }: Pick<Input, 'projects' | 'tasks'>, days: RangeDay[], today: string, focusingId: string | null) {
  const start = days[0].date;
  const end = days[days.length - 1].date;
  const until = today < end ? today : end;
  const byId = new Map(projects.map(p => [p.id, p]));
  const rows = new Map<string | null, RangeStratum & { completed: number }>();
  const dates = new Set<string>();
  const ready = new Set<string>();
  function row(id: string | null, date: string) {
    const p = id ? byId.get(id) : undefined;
    if (p) dates.add(date);
    const key = p?.id ?? null;
    let entry = rows.get(key);
    if (!entry) {
      entry = { projectId: key, label: p?.title ?? '日常推进', color: p?.color ?? 'var(--ink-muted)', minutes: 0, completed: 0 };
      rows.set(key, entry);
    }
    return entry;
  }
  for (const day of days) {
    if (day.date > until) break;
    for (const part of day.strata) if (part.minutes > 0) row(part.projectId, day.date).minutes += part.minutes;
  }
  for (const task of tasks) {
    if (task.personalTodoLane) continue;
    if (task.done && task.completedAt !== null) {
      const date = isoDateOfTs(task.completedAt);
      if (inRange(date, start, until)) row(task.projectId, date).completed++;
    } else if (!task.done && task.projectId && !task.waitingFor && (!task.scheduledDate || task.scheduledDate <= today || task.isFocus)) {
      ready.add(task.projectId);
    }
  }
  // 至少到周三，且其他项目有两天记录。只询问本周开始前就已存在、仍有事可做的重点。
  const enough = today <= end && today >= shiftIso(start, 2) && dates.size >= 2;
  const prompts = enough ? projects.filter(p =>
    p.pinned && p.status === 'active' && !p.attentionPause && p.id !== focusingId && !rows.has(p.id) && ready.has(p.id) &&
    p.startDate <= start && isoDateOfTs(p.createdAt) < start && isoDateOfTs(p.updatedAt) < today &&
    !p.deliverables.some(d => deliverableTouched(d, start, today)),
  ) : [];
  return { rows: [...rows.values()].sort((a, b) => b.minutes - a.minutes || b.completed - a.completed), prompts, until };
}
