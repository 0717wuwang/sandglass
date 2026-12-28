import { deliveryTrace } from '../domain/delivery';
import { deliveryChanges } from '../domain/activity';
import { copyImpact, offerCopyCleanup } from './deliveryCopies';
import { planLocalRemoval } from '../domain/localMaterials';
import { removeNoteRef, unlinkNote } from '../domain/noteLinks';
import { orphanWaiters, patchWaiters, releaseWaiters, releasedMessage } from '../domain/waiting';
import { externalUrl, LINK_HINT, materialKey, materialName, moveSharedMaterials, sharedMaterialMoves, type DeliverableInput, needsDeliveryCheck, pruneMaterials, writeDeliverable } from '../domain/deliverables';
import { countsForProgress } from '../domain/telemetry';
import { projectDateError } from '../domain/projectDates';
import { cleanTagInput, instantiateTemplate, projectTagUsage, templateFromProject, type PhaseTemplate } from '../domain/projectTemplates';
import { phaseName, sortPhases } from '../domain/phase';
import { MAX_PINNED } from '../domain/projectStatus';
import { unlinkSchedule } from '../domain/schedule';
import { closePhase, deadlineAfterSlip, planPhaseSlip } from '../domain/reschedule';
import { uid } from '../domain/taskPatch';
import type { Deliverable, DeliverableStatus, LocalResource, Project, ProjectLink } from '../domain/types';
import { shiftIso, todayIso } from '../utils/date';
import { backupService } from '../platform/backupService';
import type { Persistence } from './persistence';
import type { ConfirmOptions, ProjectActions, GetStore, SetStore } from './types';

// 手动操作与助手分别创建 actions，共享正在写盘的卡片，避免失败回滚时丢失原对象。
const savingDeliveries = new WeakSet<Deliverable>();

const DELIVERABLE_CYCLE: DeliverableStatus[] = [
  'not_started',
  'in_progress',
  'review',
  'delivered',
  'rework',
];

function sameMembers<T>(before: T[], after: T[]) {
  return before.length === after.length && before.every((item, i) => item === after[i]);
}

export function createProjectActions(set: SetStore, get: GetStore, overwriteWithBackup: Persistence['overwriteWithBackup'], agent?: string): ProjectActions {
  function resolveTemplate(id?: string | null, phases?: PhaseTemplate[]) {
    const template = get().settings.projectTemplates.find((t) => t.id === id);
    return template && phases ? { ...template, phases } : template;
  }

  type Moves = ReturnType<typeof sharedMaterialMoves>;
  async function confirmMoves(moves: Moves) {
    const confirmed: Moves = [];
    for (const move of moves) {
      const destinations = new Map(move.matches.map(m => [m.projectId, m.projectTitle]));
      const names = [...destinations.values()].join('、');
      const evidence = move.matches.filter(m => m.evidence);
      const warning = evidence.length ? ` 其中 ${evidence.length} 张交付卡把它作为验收依据。一起改会更新依据的位置，保留原交付状态和日期。` : '';
      if (await get().requestConfirm({
        title: names + ' 也绑定了原来的位置', message: `「${move.old.name}」从 ${move.old.value} 改为 ${move.next.value}，要一起更新吗？` + warning,
        confirmLabel: '一起改', cancelLabel: '只改这里',
      })) confirmed.push(move);
    }
    return confirmed;
  }

  function prepareDeliverableSave(projectId: string, deliverableId: string | null, patch: DeliverableInput) {
    const p = get().projects.find(project => project.id === projectId);
    if (!p) throw new Error('找不到所属项目');
    if (deliverableId !== null && !p.deliverables.some(d => d.id === deliverableId)) throw new Error('这项交付物已被移除');
    const id = deliverableId ?? uid('del');
    const notes = get().notes;
    const draft = writeDeliverable(p, notes, id, patch);
    const moves = patch.materials ? sharedMaterialMoves(get().projects, p, draft.project) : [];
    const save = async () => {
      const confirmed = moves.length ? await confirmMoves(moves) : [];
      if (get().projects.find(project => project.id === projectId) !== p) {
        throw new Error('项目资料已变更，请重新保存');
      }
      const result = moves.length || get().notes !== notes ? writeDeliverable(p, get().notes, id, patch) : draft;
      const previous = p.deliverables.find(d => d.id === id);
      if (previous && savingDeliveries.has(previous)) throw new Error('这项交付物正在保存，请稍后重试');
      const released = previous && previous.status !== 'delivered' && result.deliverable.status === 'delivered'
        ? releaseWaiters('deliverable', id, get().tasks, projectId) : [];
      const ready = released.filter(t => !t.done);
      const before = get();
      // 只给尚未放入 store 的新清单补充事实，失败时随同一批修改一起回滚。
      const receipt = patch.confirmation && result.deliverable.records?.at(-1);
      if (receipt) receipt.trace = deliveryTrace(projectId, id, ready, before);
      const events = deliveryChanges(p, result.project, result.deliverable, previous, patch, before.notes, result.notes, agent);
      const mustFlush = !!patch.confirmation || patch.transitionNote !== undefined;
      if (mustFlush) savingDeliveries.add(result.deliverable);
      set(s => ({
        pendingActivity: events.length ? [...events, ...s.pendingActivity] : s.pendingActivity,
        projects: moveSharedMaterials(s.projects, confirmed).map(item => item.id === projectId ? result.project : item),
        notes: result.notes,
        lastRelease: ready.length ? { projectId, ids: ready.map(t => t.id) } : s.lastRelease,
        tasks: patchWaiters(!previous || previous.title === result.deliverable.title ? s.tasks : s.tasks.map(t =>
          t.waitingOn?.kind === 'deliverable' && t.waitingOn.id === id && t.waitingOn.projectId === projectId ? { ...t, waitingFor: result.deliverable.title } : t), released),
      }));
      const applied = get();
      if (mustFlush) {
        try {
          await get().persist();
          await get().flushPersist(true);
        } catch (error) {
          // 写盘失败时撤回本次乐观更新，保留同时到达的其他项目、笔记和任务改动。
          function restore<T extends { id: string }>(current: T[], saved: T[], original: T[]) {
            if (current === saved) return original;
            const appliedItems = new Set(saved);
            const old = new Map(original.map(item => [item.id, item]));
            return current.map(item => appliedItems.has(item) ? old.get(item.id) ?? item : item);
          }
          set(s => ({
            pendingActivity: s.pendingActivity.filter(e => !events.includes(e)),
            projects: restore(s.projects, applied.projects, before.projects).map(current => {
              // 同期改名或编辑另一张卡会替换项目对象，仍需撤回尚未保存的这张卡。
              if (current.id !== projectId || current === p || !previous || !current.deliverables.includes(result.deliverable)) return current;
              return { ...current, deliverables: current.deliverables.map(d => d === result.deliverable ? previous : d) };
            }),
            tasks: restore(s.tasks, applied.tasks, before.tasks),
            notes: restore(s.notes, applied.notes, before.notes),
            lastRelease: s.lastRelease === applied.lastRelease ? before.lastRelease : s.lastRelease,
          }));
          throw error;
        } finally {
          savingDeliveries.delete(result.deliverable);
        }
      } else await get().persist();
      const message = releasedMessage(result.deliverable.title, '已交付', ready);
      if (message) get().showToast(message);
      return result.deliverable;
    };
    return { id, needsConfirmation: moves.length > 0, save };
  }

  return {
    addProject: async (input) => {
      const now = Date.now();
      const today = todayIso();
      const startDate = input.startDate || today;
      const dateError = projectDateError(startDate, input.deadline ?? null);
      if (dateError) throw new Error(dateError);
      const template = resolveTemplate(input.templateId, input.templatePhases);
      const proj: Project = {
        id: uid('proj'),
        title: input.title.trim(),
        description: input.description?.trim() ?? '',
        stakeholder: input.stakeholder?.trim() ?? '',
        tag: cleanTagInput(input.tag ?? template?.tag),
        color: input.color ?? 'var(--proj-1)',
        status: input.status ?? 'active',
        startDate,
        deadline: input.deadline ?? null,
        resumeNote: input.resumeNote?.trim() ?? '',
        resumeTaskId: null,
        resumeNoteId: null,
        resumeDeliverableId: null,
        blockedReason: '',
        blockedFollowUpDate: null,
        completedAt: null,
        pinned: false,
        links: [],
        localPaths: [],
        ...(template ? instantiateTemplate(template, startDate) : { milestones: [], deliverables: [] }),
        createdAt: now,
        updatedAt: now,
      };
      set((s) => ({
        projects: [proj, ...s.projects],
        settings: proj.tag && !s.settings.projectTags.includes(proj.tag)
          ? { ...s.settings, projectTags: [...s.settings.projectTags, proj.tag] }
          : s.settings,
      }));
      await get().persist();
      get().showToast(`已创建项目「${proj.title}」`);
      return proj;
    },

    appendProjectTemplate: async (projectId, templateId, startDate, prefix, templatePhases) => {
      const template = resolveTemplate(templateId, templatePhases);
      if (!template?.phases.length || !get().projects.some((p) => p.id === projectId)) return false;
      const added = instantiateTemplate(template, startDate, prefix);
      set((s) => ({
        projects: s.projects.map((p) => p.id === projectId ? {
          ...p,
          milestones: sortPhases([...p.milestones, ...added.milestones]),
          deliverables: [...p.deliverables, ...added.deliverables],
          updatedAt: Date.now(),
        } : p),
      }));
      await get().persist();
      get().showToast(`已追加 ${added.milestones.length} 个阶段、${added.deliverables.length} 个交付物`);
      return true;
    },

    addProjectTag: async (tag) => {
      const next = cleanTagInput(tag);
      if (!next) return null;
      if (get().settings.projectTags.includes(next)) return next;
      set((s) => ({ settings: { ...s.settings, projectTags: [...s.settings.projectTags, next] } }));
      await get().persist();
      return next;
    },

    renameProjectTag: async (from, to) => {
      const next = cleanTagInput(to);
      if (!next || next === from) return false;
      const { settings } = get();
      if (settings.projectTags.includes(next)) {
        get().showToast(`已有分类「${next}」`);
        return false;
      }
      set((s) => ({
        settings: {
          ...s.settings,
          projectTags: s.settings.projectTags.map((t) => (t === from ? next : t)),
          projectTemplates: s.settings.projectTemplates.map((t) => t.tag === from ? { ...t, tag: next } : t),
        },
        projects: s.projects.map((p) => (p.tag === from ? { ...p, tag: next, updatedAt: Date.now() } : p)),
      }));
      await get().persist();
      return true;
    },

    deleteProjectTag: async (tag) => {
      const { projects, settings } = get();
      const usage = projectTagUsage(tag, projects, settings.projectTemplates);
      if (usage.inUse) {
        const ok = await get().requestConfirm({
          title: `删除分类「${tag}」？`,
          message: `${usage.label}正在使用「${tag}」。删除后会改为「未分类」，项目和模板的内容保留。`,
          confirmLabel: '删除',
          danger: true,
        });
        if (!ok) return false;
      }
      set((s) => ({
        settings: {
          ...s.settings,
          projectTags: s.settings.projectTags.filter((t) => t !== tag),
          projectTemplates: s.settings.projectTemplates.map((t) => t.tag === tag ? { ...t, tag: '' } : t),
        },
        projects: s.projects.map((p) => (p.tag === tag ? { ...p, tag: '', updatedAt: Date.now() } : p)),
      }));
      await get().persist();
      return true;
    },

    saveProjectAsTemplate: async (projectId, name) => {
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) return;
      if (project.milestones.length === 0) {
        get().showToast('这个项目还没有阶段，先加几个阶段再存成模板');
        return;
      }
      const tpl = templateFromProject(project, name, uid('tpl'));
      set((s) => ({ settings: { ...s.settings, projectTemplates: [...s.settings.projectTemplates, tpl] } }));
      await get().persist();
      get().showToast(`已存为模板「${tpl.name}」，新建项目时可以选用`);
    },

    updateProject: async (id, patch) => {
      if (patch.startDate !== undefined || patch.deadline !== undefined) {
        const project = get().projects.find((p) => p.id === id);
        if (!project) return false;
        const error = projectDateError(patch.startDate ?? project.startDate, patch.deadline === undefined ? project.deadline : patch.deadline);
        if (error) {
          get().showToast(error);
          return false;
        }
      }
      const original = get().projects.find(p => p.id === id);
      if (!original) return false;
      const moves = patch.links || patch.localPaths ? sharedMaterialMoves(get().projects, original, { ...original, ...patch }) : [];
      const confirmed = moves.length ? await confirmMoves(moves) : [];
      if (moves.length) {
        const current = get().projects.find(p => p.id === id);
        if (!current || (patch.links && current.links !== original.links) || (patch.localPaths && current.localPaths !== original.localPaths)) {
          get().showToast('确认期间项目资料已变更，请重新保存');
          return false;
        }
      }
      try {
        set(s => ({
          projects: moveSharedMaterials(s.projects, confirmed).map(p => p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p),
        }));
      } catch (err) { get().showToast(err instanceof Error ? err.message : String(err)); return false; }
      await get().persist();
      return true;
    },

    togglePinProject: async (id) => {
      const proj = get().projects.find((p) => p.id === id);
      if (!proj) return false;
      if (!proj.pinned) {
        if (proj.status === 'done') return false;
        const pinned = get().projects.filter((p) => p.pinned);
        if (pinned.length >= MAX_PINNED) {
          get().showToast(`重点项目最多 ${MAX_PINNED} 个，先取消一个（${pinned.map((p) => p.title).join('、')}）`);
          return false;
        }
      }
      set((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, pinned: !p.pinned, updatedAt: Date.now() } : p)) }));
      await get().persist();
      return true;
    },

    openPhaseSlip: (projectId, milestoneId) => set({ phaseSlip: { projectId, milestoneId } }),
    closePhaseSlip: () => set({ phaseSlip: null }),

    reschedulePhase: async (projectId, milestoneId, newEnd, { cascade, extendDeadline }) => {
      const proj = get().projects.find((p) => p.id === projectId);
      if (!proj) return;
      const plan = planPhaseSlip(proj, milestoneId, newEnd, cascade);
      await get().savePhasePlan(projectId, plan.milestones, deadlineAfterSlip(proj.deadline, plan.lastEnd, extendDeadline));
      get().showToast(
        plan.shifted.length > 0
          ? `已延到 ${newEnd.slice(5)}，后面 ${plan.shifted.length} 个阶段一起顺延 ${plan.delta} 天`
          : `阶段截止日改到 ${newEnd.slice(5)}`,
      );
    },

    finishPhase: async (projectId, milestoneId, moveTo) => {
      const proj = get().projects.find((p) => p.id === projectId);
      if (!proj) return;
      const moved = await get().savePhasePlan(projectId, proj.milestones, proj.deadline, { milestoneId, moveTo });
      const target = proj.milestones.find((m) => m.id === moveTo);
      get().showToast(moved > 0 && target ? `阶段已收尾，${moved} 个任务移到了「${phaseName(target.title)}」` : '阶段已标为完成');
    },

    savePhasePlan: async (projectId, milestones, deadline, wrapUp) => {
      const current = get().projects.find((p) => p.id === projectId);
      if (!current) return 0;
      const project = { ...current, milestones, deadline, updatedAt: Date.now() };
      const result = wrapUp ? closePhase(project, get().tasks, wrapUp.milestoneId, wrapUp.moveTo) : null;
      set((s) => ({
        projects: s.projects.map((p) => p.id === projectId ? result?.project ?? project : p),
        tasks: result?.tasks ?? s.tasks,
      }));
      await get().persist();
      return result?.moved ?? 0;
    },

    setProjectStatus: async (id, status, reason, patch = {}) => {
      const proj = get().projects.find((p) => p.id === id);
      if (!proj) return false;
      if (status === 'blocked' && !reason?.trim()) return false;
      if (status === 'done' && proj.status !== 'done') {
        const open = get().tasks.filter((t) => t.projectId === id && !t.done && countsForProgress(t)).length;
        const ok = await get().requestConfirm({
          title: `把「${proj.title}」标为已完成？`,
          message:
            `完成日期记为今天。它会离开首页的项目轨道，收进项目列表的「已归档」，统计与周报里的历史记录都保留。` +
            (open > 0 ? `还有 ${open} 个没勾掉的任务，会原样留在归档项目里。` : '') +
            '之后随时可以在「已归档」里重新启用。' +
            (patch.title ? `项目名称会一并改为「${patch.title}」。` : '') +
            (Object.keys(patch).some((key) => key !== 'title' && key !== 'pinned') ? '本次请求的其他项目字段也会一并保存。' : ''),
          confirmLabel: '标为已完成',
        });
        if (!ok) return false;
      }
      const now = Date.now();
      set((s) => ({
        tasks: status === 'done' ? s.tasks.map(t => t.waitingOn?.projectId === id ? { ...t, waitingOn: null, updatedAt: now } : t) : s.tasks,
        projects: s.projects.map((p) =>
          p.id === id
            ? {
                ...p,
                ...patch,
                status,
                blockedReason: status === 'blocked' ? reason!.trim() : '',
                blockedFollowUpDate: status === 'blocked' ? (patch.blockedFollowUpDate === undefined ? p.blockedFollowUpDate : patch.blockedFollowUpDate) ?? null : null,
                pinned: status === 'done' ? false : patch.pinned ?? p.pinned,
                attentionPause: status === 'done' ? undefined : p.attentionPause,
                completedAt: status === 'done' ? (p.status === 'done' ? p.completedAt : now) : null,
                updatedAt: now,
              }
            : p,
        ),
      }));
      await get().persist();
      if (status === 'done' && proj.status !== 'done') get().showToast(`「${proj.title}」已完成，收进了「已归档」`);
      if (proj.status === 'done' && status !== 'done') get().showToast(`已重新启用「${proj.title}」`);
      return true;
    },

    saveProjectGroup: (original, name, members) => {
      const group = name.trim();
      const projects = get().projects;
      if (group && original !== group && projects.some(p => p.groupName === group)) {
        get().showToast('已有同名分组，请换一个名字');
        return false;
      }
      const chosen = new Set(members);
      const changes = new Map<string, { before?: string; after?: string }>();
      for (const p of projects) {
        const belonged = !!original && p.groupName === original;
        // 归档项目只跟随原组改名或解散，恢复时回到该组。
        const included = p.status === 'done' ? belonged : chosen.has(p.id);
        if (!included && !belonged) continue;
        const after = included && group ? group : undefined;
        if (after !== p.groupName) changes.set(p.id, { before: p.groupName, after });
      }
      if (!changes.size) return true;
      function apply(undo: boolean) {
        set(s => ({ projects: s.projects.map(p => {
          const change = changes.get(p.id);
          if (!change || (undo && p.groupName !== change.after)) return p;
          return { ...p, groupName: undo ? change.before : change.after };
        }) }));
        void get().persist();
      }
      apply(false);
      get().showToast(group ? '已保存分组「' + group + '」' : '已解散分组，项目全部保留', {
        label: '撤销', run: () => { apply(true); get().showToast('已撤销分组修改'); },
      });
      return true;
    },

    moveProject: async (activeId, overId) => {
      const list = [...get().projects];
      const from = list.findIndex((p) => p.id === activeId);
      const to = list.findIndex((p) => p.id === overId);
      if (from < 0 || to < 0 || from === to) return;
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      set({ projects: list });
      await get().persist();
    },

    deleteProject: async (id) => {
      const proj = get().projects.find(p => p.id === id);
      if (!proj) return false;
      const tasks = get().tasks.filter(t => t.projectId === id);
      const notes = get().notes.filter(n => n.projectId === id);
      const steps = tasks.reduce((sum, t) => sum + t.subtasks.length, 0);
      let deleteTasks = true, deleteNotes = false;
      const options: NonNullable<ConfirmOptions['options']> = [];
      if (tasks.length) options.push({
        label: `同时删除 ${tasks.length} 个任务` + (steps ? `及 ${steps} 个子步骤` : ''),
        hint: '取消勾选后，任务转为「未关联项目」，保留排期、截止日和主推状态。',
        defaultChecked: deleteTasks, onChange: checked => { deleteTasks = checked; },
      });
      if (notes.length) options.push({
        label: `同时删除 ${notes.length} 篇项目笔记`,
        hint: '不勾选会保留笔记正文，解除项目关联。',
        defaultChecked: deleteNotes, onChange: checked => { deleteNotes = checked; },
      });
      const ok = await get().requestConfirm({
        title: `删除项目「${proj.title}」？`,
        message: `将移除 ${proj.milestones.length} 个阶段、${proj.deliverables.length} 个交付物及验收记录，解除文件和链接绑定。原文件与历史专注记录保留。\n` +
          (backupService.available() ? '删除前自动备份工作台，可在「设置 › 本地备份」恢复。' : '无法撤销，建议先导出备份。') +
          copyImpact(get, proj.deliverables, proj.materialVersions),
        options, confirmLabel: '删除项目', cancelLabel: '取消', danger: true,
      });
      if (!ok) return false;

      // 确认期间可以有其他窗口或助手写入，不能把新加的内容算进刚才的选择。
      const unchanged = () => {
        const s = get();
        return s.projects.find(p => p.id === id) === proj &&
          sameMembers(tasks, s.tasks.filter(t => t.projectId === id)) &&
          sameMembers(notes, s.notes.filter(n => n.projectId === id));
      };
      const changed = '项目内容有变化，请重新核对删除范围';
      if (!unchanged()) { get().showToast(changed); return false; }
      const { backupError, saveError } = await overwriteWithBackup('project', () => {
        if (!unchanged()) throw new Error(changed);
        const removed = new Set(deleteTasks ? tasks.map(t => t.id) : []);
        set(s => {
          const remaining = s.projects.filter(p => p.id !== id);
          const statusBar = s.settings.statusBar;
          return {
            projects: unlinkSchedule(remaining, { projectId: id }),
            tasks: s.tasks.filter(t => !deleteTasks || t.projectId !== id).map(t => {
              let next = t.waitingOn?.projectId === id ? { ...t, waitingOn: null } : t;
              if (t.fromStep && removed.has(t.fromStep.taskId)) next = { ...next, fromStep: undefined };
              return next.projectId === id ? { ...next, projectId: null, milestoneId: null, deliverableId: null } : next;
            }),
            notes: s.notes.filter(n => !deleteNotes || n.projectId !== id).map(n => {
              if (n.projectId === id) return { ...n, projectId: null, refs: [], content: unlinkNote(n.content) };
              return removed.size ? removeNoteRef(n, removed) : n;
            }),
            settings: statusBar.pinnedDdlProjectId === id
              ? { ...s.settings, statusBar: { ...statusBar, pinnedDdlProjectId: null } } : s.settings,
            ...(s.selectedProjectId === id && { selectedProjectId: remaining[0]?.id ?? null, pendingProjectTarget: null }),
            ...(s.fileMapTarget?.projectId === id && { fileMapTarget: undefined }),
            ...(s.timeline?.projectId === id && { timeline: null }),
            ...(s.deliveryCheck?.projectId === id && { deliveryCheck: null }),
            ...(s.lastRelease?.projectId === id && { lastRelease: null }),
            ...(s.resumePrompt?.projectId === id && { resumePrompt: null }),
          };
        });
      }, id);
      if (backupError) { get().showToast(`未删除项目，${backupError}`); return false; }
      if (saveError) { get().showToast(saveError); return false; }
      await offerCopyCleanup(get, proj.deliverables, proj.materialVersions);
      return true;
    },

    addMilestone: async (projectId, title, date, startDate, summary = '', goal = '') => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const msStart = startDate || shiftIso(date, -7);
      set((s) => ({
        projects: s.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                milestones: sortPhases([
                  ...p.milestones,
                  { id: uid('ms'), title: trimmed, startDate: msStart, date, done: false, goal, summary },
                ]),
                updatedAt: Date.now(),
              }
            : p,
        ),
      }));
      await get().persist();
    },

    updateMilestone: async (projectId, milestoneId, patch) => {
      set((s) => ({
        projects: s.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                milestones: sortPhases(p.milestones.map((m) => (m.id === milestoneId ? { ...m, ...patch } : m))),
                updatedAt: Date.now(),
              }
            : p,
        ),
      }));
      await get().persist();
    },

    toggleMilestone: async (projectId, milestoneId) => {
      set((s) => ({
        projects: s.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                milestones: p.milestones.map((m) =>
                  m.id === milestoneId ? { ...m, done: !m.done } : m,
                ),
                updatedAt: Date.now(),
              }
            : p,
        ),
      }));
      await get().persist();
    },

    deleteMilestone: async (projectId, milestoneId) => {
      const project = get().projects.find(p => p.id === projectId);
      const ms = project?.milestones.find(m => m.id === milestoneId);
      if (!project || !ms) return false;
      const bound = () => get().tasks.filter(t => t.projectId === projectId && t.milestoneId === milestoneId);
      const linked = bound();
      const cards = project.deliverables.filter(d => d.milestoneId === milestoneId);
      const ok = await get().requestConfirm({
        title: `删除阶段「${ms.title}」？`,
        message: `阶段目标和结论会一并删除。保留 ${linked.length} 个任务、${cards.length} 个交付物和笔记，只解除阶段关联。`,
        confirmLabel: '删除阶段',
        danger: true,
      });
      if (!ok) return false;
      if (!get().projects.includes(project) || !sameMembers(linked, bound())) {
        get().showToast('阶段内容有变化，请重新确认');
        return false;
      }
      set((s) => ({
        projects: unlinkSchedule(s.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                milestones: p.milestones.filter((m) => m.id !== milestoneId),
                deliverables: p.deliverables.map((d) =>
                  d.milestoneId === milestoneId ? { ...d, milestoneId: null } : d,
                ),
                updatedAt: Date.now(),
              }
            : p,
        ), { projectId, milestoneId }),
        notes: s.notes.map(n => n.projectId === projectId ? removeNoteRef(n, { kind: 'milestone', id: milestoneId }) : n),
        tasks: s.tasks.map((t) => (t.projectId === projectId && t.milestoneId === milestoneId ? { ...t, milestoneId: null } : t)),
      }));
      await get().persist();
      return true;
    },

    prepareDeliverableSave,
    addDeliverable: async (projectId, input) => {
      const deliverable = await prepareDeliverableSave(projectId, null, input).save();
      get().showToast(`已添加交付物「${deliverable.title}」`);
      return deliverable;
    },

    updateDeliverable: async (projectId, id, patch) => {
      await prepareDeliverableSave(projectId, id, patch).save();
    },

    chooseDeliverableStatus: async (projectId, id, status, picked) => {
      const project = get().projects.find(p => p.id === projectId);
      const card = project?.deliverables.find(d => d.id === id);
      if (!project || !card || card.status === status) return;
      if (status === 'rework' || (status === 'review' && (card.status === 'rework' ||
          card.statusHistory.some(h => h.status === 'rework')))) {
        set({ deliveryCheck: { projectId, deliverableId: id, transition: status } });
        return;
      }
      // 确认交付时一次选出验收依据；没有条件、材料和笔记可核对时直接交付
      if (status === 'delivered' && needsDeliveryCheck(project, get().notes, card)) {
        set({ deliveryCheck: { projectId, deliverableId: id, picked } });
        return;
      }
      try { await get().updateDeliverable(projectId, id, status === 'delivered'
        ? { status, confirmation: { note: '', files: [] } } : { status }); }
      catch (err) { get().showToast(err instanceof Error ? err.message : String(err)); }
    },

    openDeliveryCheck: (projectId, deliverableId, history, picked) => set({ deliveryCheck: { projectId, deliverableId, history, picked } }),
    closeDeliveryCheck: () => set({ deliveryCheck: null }),

    cycleDeliverableStatus: async (projectId, deliverableId) => {
      const proj = get().projects.find((p) => p.id === projectId);
      const del = proj?.deliverables.find((d) => d.id === deliverableId);
      if (!del) return;
      const nextIdx = (DELIVERABLE_CYCLE.indexOf(del.status) + 1) % DELIVERABLE_CYCLE.length;
      await get().chooseDeliverableStatus(projectId, deliverableId, DELIVERABLE_CYCLE[nextIdx]);
    },

    deleteDeliverable: async (projectId, deliverableId) => {
      const project = get().projects.find(p => p.id === projectId);
      const del = project?.deliverables.find(d => d.id === deliverableId);
      if (!project || !del) return false;
      const bound = () => get().tasks.filter(t => t.projectId === projectId && t.deliverableId === deliverableId);
      const linked = bound();
      const ok = await get().requestConfirm({
        title: `删除交付物「${del.title}」？`,
        message: `将移除 ${del.records?.length ?? 0} 条验收记录和仅此交付物使用的材料引用。保留 ${linked.length} 个关联任务、笔记和原文件。` + copyImpact(get, [del]),
        confirmLabel: '删除',
        danger: true,
      });
      if (!ok) return false;
      if (!get().projects.includes(project) || !sameMembers(linked, bound())) {
        get().showToast('交付内容有变化，请重新确认');
        return false;
      }
      set((s) => ({
        projects: s.projects.map((p) =>
          p.id === projectId
            ? pruneMaterials({
                ...p,
                resumeDeliverableId: p.resumeDeliverableId === deliverableId ? null : p.resumeDeliverableId,
                deliverables: p.deliverables.filter((d) => d.id !== deliverableId),
                updatedAt: Date.now(),
              })
            : p,
        ),
        notes: s.notes.map(n => n.projectId === projectId ? removeNoteRef(n, { kind: 'deliverable', id: deliverableId }) : n),
        tasks: patchWaiters(s.tasks, orphanWaiters('deliverable', deliverableId, s.tasks, projectId)).map((t) =>
          t.projectId === projectId && t.deliverableId === deliverableId ? { ...t, deliverableId: null } : t,
        ),
      }));
      await get().persist();
      await offerCopyCleanup(get, [del]);
      return true;
    },

    addProjectLink: async (projectId, link) => {
      if (!externalUrl(link.url)) { get().showToast(LINK_HINT); return; }
      const item: ProjectLink = {
        id: uid('lnk'),
        label: link.label.trim() || link.url.trim(),
        url: link.url.trim(),
        kind: link.kind,
      };
      const project = get().projects.find(p => p.id === projectId);
      if (!project) return;
      const target = materialKey('link', item.url);
      const existing = project.links.find(l => materialKey('link', l.url) === target);
      if (existing && !existing.deliverableOnly) return get().showToast(`已绑定「${existing.label}」，保留原名称`);
      const links = existing
        ? project.links.map(l => l === existing ? { ...l, deliverableOnly: false } : l)
        : [...project.links, item];
      set(s => ({ projects: s.projects.map(p => p === project ? { ...p, links, updatedAt: Date.now() } : p) }));
      await get().persist();
      get().showToast(existing ? `已将「${existing.label}」加入项目资料` : '已添加外部链接');
    },

    removeProjectLink: async (projectId, linkId) => {
      set((s) => ({
        projects: s.projects.map((p) =>
          p.id === projectId
            ? { ...p, links: p.deliverables.some(d => d.materialRefs.some(r => r.id === linkId))
              ? p.links.map(l => l.id === linkId ? { ...l, deliverableOnly: true } : l) : p.links.filter(l => l.id !== linkId), updatedAt: Date.now() }
            : p,
        ),
      }));
      await get().persist();
    },

    addLocalResource: async (projectId, res) => {
      if (!res.path.trim()) return;
      const item: LocalResource = {
        id: uid('lp'),
        label: res.label.trim() || materialName(res.kind, res.path.trim()),
        path: res.path.trim(),
        kind: res.kind,
      };
      const project = get().projects.find(p => p.id === projectId);
      if (!project) return;
      const target = materialKey(item.kind, item.path);
      const existing = project.localPaths.find(l => materialKey(l.kind, l.path) === target);
      if (existing && !existing.deliverableOnly) return get().showToast(`已绑定「${existing.label}」，保留原名称`);
      const localPaths = existing
        ? project.localPaths.map(l => l === existing ? { ...l, deliverableOnly: false } : l)
        : [...project.localPaths, item];
      set(s => ({ projects: s.projects.map(p => p === project ? { ...p, localPaths, updatedAt: Date.now() } : p) }));
      await get().persist();
      get().showToast(existing ? `已将「${existing.label}」加入项目资料` : '已绑定本地路径');
    },

    removeLocalResource: async (projectId, resId, scope) => {
      const project = get().projects.find(p => p.id === projectId);
      if (!project) return;
      const removal = planLocalRemoval(project, resId, scope === 'projectAndCards');
      if (!removal) return;
      if (removal.confirm && !await get().requestConfirm(removal.confirm)) return;
      if (!get().projects.includes(project)) return get().showToast('项目资料已变更，请重新确认');
      set(s => ({ projects: s.projects.map(p => p === project ? removal.apply() : p) }));
      await get().persist();
    },
  };
}
