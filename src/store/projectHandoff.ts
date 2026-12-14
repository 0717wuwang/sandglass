import { focusRoundProjectId } from '../domain/focusRound';
import { captureResumeLinks, EMPTY_RESUME_LINKS, type ResumeFocus } from '../domain/resume';
import type { FocusSession } from '../domain/types';
import { timerIsActive } from '../platform/timerService';
import { isoDateOfTs, todayIso } from '../utils/date';
import type { GetStore, ResumePrompt, SandglassStore, SetStore } from './types';

// 「更新上次停在」只在两个时刻出现：新一轮专注换了项目，或者主动收工。
// 问的都是上一轮专注所在的项目，输入框显示它此刻的「上次停在」（在项目头改了也跟着变）。在页面之间切换项目不问。

export const EMPTY_WORK_CONTEXT = { timeline: null, deliveryCheck: null, focusFeedback: null, resumePrompt: null, endDay: false, lastRelease: null };

/** 今天最近的一轮：正在计时的、刚结束的，或今天最后一条计时记录（补记不算）。 */
export function lastRound(s: SandglassStore): ResumeFocus | null {
  if (timerIsActive(s.timer)) return { taskId: s.timer.taskId, projectId: focusRoundProjectId(s.timer, s.tasks) };
  const today = todayIso();
  const feedback = s.focusFeedback;
  if (feedback && isoDateOfTs(feedback.endedAt) === today) {
    return { taskId: feedback.taskId, projectId: focusRoundProjectId(feedback, s.tasks) };
  }
  let latest: FocusSession | null = null;
  for (const session of s.focusSessions) {
    if (session.source || isoDateOfTs(session.endedAt) !== today) continue;
    if (!latest || session.endedAt > latest.endedAt) latest = session;
  }
  return latest && { taskId: latest.taskId, projectId: latest.projectId };
}

function promptFor(s: SandglassStore, round: ResumeFocus | null, reason: ResumePrompt['reason']): ResumePrompt | null {
  const project = s.projects.find(p => p.id === round?.projectId && p.status !== 'done');
  if (!project) return null;
  return { projectId: project.id, reason, draft: null, ...captureResumeLinks(project, s, round) };
}

function edited(s: SandglassStore) {
  return s.resumePrompt?.draft != null;
}

/** 新一轮开始时：换了项目就问上一轮的项目。返回 undefined 表示不动当前提示。 */
export function promptOnRoundStart(s: SandglassStore, nextProjectId: string | null): ResumePrompt | null | undefined {
  if (edited(s)) return undefined;
  const round = lastRound(s);
  if (!round?.projectId || round.projectId === nextProjectId) return undefined;
  return promptFor(s, round, 'switch');
}

type ResumeActions = Pick<SandglassStore, 'beginEndDay' | 'closeEndDay' | 'editResumeDraft' | 'resolveResumePrompt'>;

export function createResumeActions(set: SetStore, get: GetStore): ResumeActions {
  return {
    beginEndDay: () => set(s => {
      if (s.endDay) return s;
      // 改过还没保存的提示留着；没改过的换成最后一轮的项目
      const kept = edited(s) ? s.resumePrompt : null;
      const resumePrompt = kept ? { ...kept, reason: 'end-day' as const } : promptFor(s, lastRound(s), 'end-day');
      return { endDay: true, resumePrompt };
    }),
    closeEndDay: () => set({ endDay: false }),
    editResumeDraft: draft => set(s => ({ resumePrompt: s.resumePrompt && { ...s.resumePrompt, draft } })),
    resolveResumePrompt: save => {
      const s = get();
      const prompt = s.resumePrompt;
      if (!prompt) return;
      if (save) {
        // 删空后保存就清掉这句和关联，和项目头的原地编辑一样
        const resumeNote = (prompt.draft ?? s.projects.find(p => p.id === prompt.projectId)?.resumeNote ?? '').trim();
        const { projectId, resumeTaskId, resumeNoteId, resumeDeliverableId } = prompt;
        const links = resumeNote ? { resumeTaskId, resumeNoteId, resumeDeliverableId } : EMPTY_RESUME_LINKS;
        void s.updateProject(projectId, { resumeNote, ...links });
      }
      set({ resumePrompt: null });
    },
  };
}
