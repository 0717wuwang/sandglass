import { canPlan, planCalendar, planTaskIndex, sameSlot, type PlanSlot } from '../domain/timePlan';
import { blockedWaitTargets, currentWaitFields, orphanWaiters, patchWaiters, releasedMessage } from '../domain/waiting';
import { arrangeEndOfDay, deferCountAfter, rescheduleTaskList } from '../domain/reschedule';
import { stepPosition, applyTaskPatch, buildTask, uid } from '../domain/taskPatch';
import { noteLink, removeNoteRef, todoLine, todoTitle } from '../domain/noteLinks';
import type { WindowOpBody } from '../domain/windowOps';
import { timerIsActive, timerService } from '../platform/timerService';
import { shiftIso, todayIso } from '../utils/date';
import type { TaskActions, GetStore, SetStore } from './types';
import type { Persistence } from './persistence';

export function createTaskActions(set: SetStore, get: GetStore, commitOp: Persistence['commitOp']): TaskActions {
  function writePlan(slots: PlanSlot[]) {
    const now = Date.now();
    set(s => ({ tasks: s.tasks.map(t => {
      const slot = slots.find(row => row.id === t.id && row.projectId === t.projectId);
      return slot ? { ...t, ...slot, updatedAt: now } : t;
    }) }));
    void get().persist();
  }
  function requireOpenProject(id: string) {
    const project = get().projects.find(p => p.id === id);
    if (!project) throw new Error('项目已删除，请重新选择');
    if (project.status === 'done') throw new Error('项目已归档，请重新启用或选择其他项目');
  }
  return {
    promoteStep: async (id, stepId, dueDate) => {
      const { tasks } = get();
      const source = tasks.find(t => t.id === id);
      const index = source?.subtasks.findIndex(s => s.id === stepId) ?? -1;
      const step = source?.subtasks[index];
      if (!source?.projectId || !step || step.done || !step.title.trim()) throw new Error('步骤已变化，请重新打开任务');
      requireOpenProject(source.projectId);
      const now = Date.now();
      const task = {
        ...buildTask({ title: step.title, projectId: source.projectId, milestoneId: source.milestoneId, dueDate }, uid('task'), now),
        fromStep: { taskId: id, index, stepId, preceding: source.subtasks.slice(0, index).map(s => s.id) },
      };
      const updated = { ...source, subtasks: source.subtasks.filter(s => s !== step), updatedAt: now };
      set({ tasks: [...tasks.map(t => t === source ? updated : t), task] });

      function restore() {
        const { tasks, timer, focusSessions, notes, projects } = get();
        const parent = tasks.find(t => t.id === id);
        if (!parent || !tasks.includes(task) || parent.subtasks.some(s => s.id === stepId) ||
          timer.taskId === task.id || focusSessions.some(f => f.taskId === task.id) ||
          projects.some(p => p.resumeTaskId === task.id) ||
          tasks.some(t => t.fromStep?.taskId === task.id || (t.waitingOn?.kind === 'task' && t.waitingOn.id === task.id)) ||
          notes.some(n => n.content.includes('#sg/task/' + task.id) || n.refs.some(r => r.kind === 'task' && r.id === task.id))) return false;
        const subtasks = [...parent.subtasks];
        subtasks.splice(stepPosition(subtasks, task.fromStep), 0, step!);
        set({ tasks: tasks.filter(t => t !== task).map(t => t === parent ? { ...t, subtasks, updatedAt: Date.now() } : t) });
        void get().persist();
        return true;
      }
      try {
        await get().persist();
        await get().flushPersist(true);
      } catch (error) {
        restore();
        throw error;
      }
      return { task, undo: () => {
        // 编辑器的草稿尚未入库，不能仅凭任务对象未变就删除正在编辑的任务。
        const dialog = get().taskDialog;
        if (dialog.open && dialog.taskId === task.id) return false;
        return restore();
      } };
    },

    convertNoteTodo: (note, offset) => {
      // 位置只对本次渲染的原文有效。同步写入两边，再统一保存，连点也只会建一次。
      const { notes, projects, tasks } = get();
      if (!notes.includes(note)) return null;
      const row = todoLine(note.content, offset);
      if (!row || row.checked || row.taskId) return null;
      const title = todoTitle(row.text);
      const project = projects.find((p) => p.id === note.projectId);
      if (!title || project?.status === 'done' || (note.projectId && !project)) return null;
      const phases = project?.milestones.filter((m) => note.refs.some((r) => r.kind === 'milestone' && r.id === m.id));
      const now = Date.now();
      const task = buildTask({
        title, notes: title === row.text ? '' : row.text,
        projectId: note.projectId, milestoneId: phases?.length === 1 ? phases[0].id : null,
        personalTodoLane: project ? undefined : 'today',
      }, uid('task'), now);
      const ref = { kind: 'task' as const, id: task.id };
      // 链接标签保留原始 Markdown，任务改名、删除或清理临时待办时仍能还原。
      const converted = '- [ ] ' + noteLink(ref, row.text, true);
      const content = note.content.slice(0, offset) + converted + note.content.slice(offset + row.line.length);
      set({
        tasks: project ? [...tasks, task] : [task, ...tasks],
        notes: notes.map((n) => n === note ? { ...n, content, refs: [...n.refs, ref], updatedAt: now } : n),
      });
      void get().persist();
      return { task, noteId: note.id, original: row.line, converted, offset };
    },

    undoNoteConversion: ({ task, noteId, original, converted, offset }) => {
      const { notes, tasks, timer, focusSessions, projects } = get();
      const note = notes.find((n) => n.id === noteId);
      const target = '#sg/task/' + task.id;
      // 只回退原来那一行。任务一旦被编辑、计时或被其他内容使用，就不能悄悄删除。
      if (!note || !tasks.includes(task) || note.projectId !== task.projectId ||
        todoLine(note.content, offset)?.line !== converted || timer.taskId === task.id ||
        focusSessions.some((f) => f.taskId === task.id) || projects.some((p) => p.resumeTaskId === task.id) ||
        tasks.some((t) => t.waitingOn?.kind === 'task' && t.waitingOn.id === task.id) ||
        notes.some((n) => n !== note && (n.content.includes(target) || n.refs.some((r) => r.kind === 'task' && r.id === task.id)))) return false;
      const content = note.content.slice(0, offset) + original + note.content.slice(offset + converted.length);
      if (content.includes(target)) return false;
      const refs = note.refs.filter((r) => r.kind !== 'task' || r.id !== task.id);
      set({ tasks: tasks.filter((t) => t !== task), notes: notes.map((n) =>
        n === note ? { ...n, content, refs, updatedAt: Date.now() } : n) });
      void get().persist();
      return true;
    },

    addTask: async (input) => {
      if (input.projectId) requireOpenProject(input.projectId);
      const fields = currentWaitFields(input.waitingOn, get().tasks, get().projects);
      const complete = input.boardStatus === 'done' && input.recurrence && input.recurrence !== 'none';
      const task = buildTask({ ...input, ...fields, boardStatus: complete ? 'todo' : input.boardStatus }, uid('task'), Date.now());
      // 和先新建再完成共用下一期生成规则，同一批保存，重试不会再次生成。
      const created = complete ? applyTaskPatch([task], task.id, { done: true }, task.createdAt).tasks : [task];
      set((s) => ({ tasks: [...s.tasks, ...created] }));
      await get().persist();
      return created.find(t => t.id === task.id)!;
    },

    applyPersonalTodoAction: async (action) => {
      if (action.kind === 'add') {
        const title = action.title.trim();
        if (!title) throw new Error('请填写待办标题');
        const taskId = uid('task');
        if (!(await commitOp({ kind: 'todo.add', taskId, title, capture: action.capture }))) throw new Error('没记上，请重试');
        return taskId;
      }

      const { tasks, projects } = get();
      const task = tasks.find((item) => item.id === action.taskId);
      if (!task?.personalTodoLane || task.projectId) throw new Error('这条记录已不在临时待办中');

      let body: WindowOpBody;
      if (action.kind === 'assign') {
        const project = projects.find((item) => item.id === action.projectId && item.status !== 'done');
        if (!project) throw new Error('请选择可用的项目');
        if (action.milestoneId && !project.milestones.some((stage) => stage.id === action.milestoneId)) {
          throw new Error('所选阶段已变更，请重新选择');
        }
        body = { kind: 'todo.assign', taskId: task.id, projectId: project.id, milestoneId: action.milestoneId, today: todayIso() };
      } else {
        body = { kind: 'task.done', taskId: task.id, done: true, nextTaskId: uid('task') };
      }
      if (!(await commitOp(body))) throw new Error('没记上，请重试');
      return task.id;
    },

    logQuickWin: async (title, projectId = null, minutes = null) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const committed = await commitOp({
        kind: 'win.log',
        taskId: uid('win'),
        sessionId: uid('fs'),
        title: trimmed,
        projectId,
        minutes: minutes && minutes > 0 ? minutes : null,
        today: todayIso(),
      });
      if (!committed) return;
      set((s) => ({ sandBurstTick: s.sandBurstTick + 1, celebrateTick: s.celebrateTick + 1 }));
      get().showToast(minutes && minutes > 0 ? `已记下计划外产出，补记 ${minutes} 分钟专注` : '已记下计划外产出，计入今日完成');
    },

    toggleTaskDone: async (id) => {
      const target = get().tasks.find((t) => t.id === id);
      if (!target) return;
      // 记目标状态而不是「切换」：菜单栏数据旧时，不会把已完成的任务改回未完成
      const committed = await commitOp({ kind: 'task.done', taskId: id, done: !target.done, nextTaskId: uid('task') });
      if (!committed?.newlyDone) return;
      set((s) => ({ sandBurstTick: s.sandBurstTick + 1, celebrateTick: s.celebrateTick + 1,
        lastRelease: committed.released.length && target.projectId
          ? { projectId: target.projectId, ids: committed.released.map(t => t.id) } : s.lastRelease }));
      const left = target.subtasks.filter(s => !s.done).length;
      const message = releasedMessage(target.title, '已完成', committed.released)
        ?? (target.personalTodoLane ? '临时待办已完成' : '已完成，已记录到项目与今日统计');
      const status = target.boardStatus === 'done' ? 'doing' : target.boardStatus;
      const completedAt = committed.at;
      const spawned = target.recurrence !== 'none' && !target.spawnedNext;
      get().showToast(message + (left ? ` · 还有 ${left} 个子步骤未完成` : '') + (spawned ? ' · 已生成下一期' : ''), {
        label: spawned || committed.released.length ? '重开本项' : '撤销完成',
        run: async () => {
          const current = get().tasks.find(t => t.id === id);
          if (!current?.done || current.completedAt !== completedAt) {
            get().showToast('任务状态已变化，未重复操作');
            return;
          }
          const reopened = await commitOp({ kind: 'task.done', taskId: id, done: false, reopen: { status, completedAt } });
          if (reopened && get().tasks.some(t => t.id === id && !t.done)) get().showToast('已恢复为未完成');
        },
      });
    },

    moveTaskBoardStatus: async (id, boardStatus) => {
      const target = get().tasks.find((t) => t.id === id);
      if (!target || target.boardStatus === boardStatus) return;
      await get().updateTask(id, { boardStatus });
    },

    schedulePlan: (items, date, start) => {
      const { tasks, projects, showToast } = get();
      const today = todayIso();
      const now = new Date();
      const before: PlanSlot[] = [];
      if (date < today || !Number.isInteger(start) || start < 0 ||
          (date === today && start < now.getHours() * 60 + now.getMinutes())) {
        showToast('请选择尚未过去的时间');
        return false;
      }
      const unique = planTaskIndex(tasks);
      for (const item of items) {
        const t = unique.get(item.task.id);
        if (!t || !sameSlot(t, item.task) || t.updatedAt !== item.task.updatedAt ||
            !canPlan(t, projects.find(p => p.id === t.projectId), today)) {
          showToast('任务已变化，请重新查看安排');
          return false;
        }
        const { id, projectId, scheduledDate, scheduledStart, scheduledEnd } = t;
        before.push({ id, projectId, scheduledDate, scheduledStart, scheduledEnd });
      }
      const { slots, conflict } = planCalendar(tasks, projects, items, date, start);
      if (conflict || !slots.length) {
        showToast('时段不可用，请重新选择');
        return false;
      }
      writePlan(slots);
      showToast(`已排入 ${date === today ? '今天' : date} ${slots[0].scheduledStart}–${slots.at(-1)?.scheduledEnd}`, {
        label: '撤销排期',
        run: () => {
          const current = planTaskIndex(get().tasks);
          if (!slots.every(slot => {
            const t = current.get(slot.id);
            return t && !t.done && sameSlot(t, slot);
          })) {
            showToast('任务或排期已变化，未撤销');
            return;
          }
          writePlan(before);
          showToast('已撤销本次排期');
        },
      });
      return true;
    },

    toggleTaskFocus: async (id) => {
      set((s) => ({
        tasks: s.tasks.map((t) =>
          t.id === id ? { ...t, isFocus: !t.isFocus, updatedAt: Date.now() } : t,
        ),
      }));
      await get().persist();
    },

    deferTask: async (id, days = 1) => {
      const target = get().tasks.find((t) => t.id === id);
      if (!target) return;
      const nextDue = shiftIso(todayIso(), days);
      await get().updateTask(id, { dueDate: nextDue });
      const nextCount = deferCountAfter(target, nextDue);
      get().showToast(
        nextCount > target.deferCount && nextCount >= 3
          ? `已顺延（累计 ${nextCount} 次，建议拆分子步骤）`
          : `截止日已改到 ${nextDue.slice(5)}`,
      );
    },

    updateTask: async (id, patch) => {
      if (patch.projectId && get().tasks.find(t => t.id === id)?.projectId !== patch.projectId)
        requireOpenProject(patch.projectId);
      if (patch.waitingOn?.kind === 'task' && blockedWaitTargets(get().tasks, id).has(patch.waitingOn.id)) {
        throw new Error('这项任务也在等当前任务，不能循环等待');
      }
      const { tasks, newlyDone, released } = applyTaskPatch(get().tasks, id, { ...patch, ...currentWaitFields(patch.waitingOn, get().tasks, get().projects) });
      const source = released.length ? tasks.find(t => t.id === id) : null;
      set((s) => ({ tasks, sandBurstTick: newlyDone ? s.sandBurstTick + 1 : s.sandBurstTick,
        lastRelease: source?.projectId ? { projectId: source.projectId, ids: released.map(t => t.id) } : s.lastRelease,
        celebrateTick: newlyDone ? s.celebrateTick + 1 : s.celebrateTick }));
      if (released.length) get().showToast(releasedMessage(tasks.find(t => t.id === id)!.title, '已完成', released)!);
      await get().persist();
    },

    deleteTask: async (id) => {
      const target = get().tasks.find((t) => t.id === id);
      if (!target) return false;
      const ok = await get().requestConfirm({
        title: `删除任务「${target.title}」？`,
        message: '子步骤会一并删除；已记录的专注时长保留在统计中。',
        confirmLabel: '删除',
        danger: true,
      });
      if (!ok) return false;
      const { timer } = get();
      if (timer.taskId === id) {
        // 先结算正在计时的这一轮（此时任务还在，记录能带上标题），再解除计时器引用
        if (timerIsActive(timer)) await get().finishFocusSession(false);
        const t = await timerService().configure(null, get().timer.mode, get().timer.targetSeconds).catch(() => null);
        if (t) set({ timer: t });
      }
      set((s) => {
        const deleted = s.tasks.find(t => t.id === id);
        return {
          tasks: patchWaiters(s.tasks.filter(t => t.id !== id), orphanWaiters('task', id, s.tasks, deleted?.projectId ?? undefined))
            .map(t => t.fromStep?.taskId === id ? { ...t, fromStep: undefined } : t),
          notes: s.notes.map((n) => removeNoteRef(n, { kind: 'task', id })),
        };
      });
      await get().persist();
      return true;
    },

    addSubtask: async (taskId, title) => {
      const steps = (Array.isArray(title) ? title : [title]).map(s => s.trim()).filter(Boolean);
      if (!steps.length) return;
      set((s) => ({
        tasks: s.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                subtasks: [...t.subtasks, ...steps.map(title => ({ id: uid('sub'), title, done: false }))],
                updatedAt: Date.now(),
              }
            : t,
        ),
      }));
      await get().persist();
    },

    toggleSubtask: async (taskId, subtaskId) => {
      set((s) => ({
        tasks: s.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                subtasks: t.subtasks.map((st) =>
                  st.id === subtaskId ? { ...st, done: !st.done } : st,
                ),
                updatedAt: Date.now(),
              }
            : t,
        ),
      }));
      await get().persist();
    },

    breakdownTaskQuick: async (taskId) => {
      const target = get().tasks.find((t) => t.id === taskId);
      if (!target) return;
      const starters = [
        { id: uid('sub'), title: '10 分钟启动：打开相关目录并列出要点', done: false },
        { id: uid('sub'), title: '完成主体实现或最小可验证产出', done: false },
        { id: uid('sub'), title: '核验结果并同步阶段状态', done: false },
      ];
      set((s) => ({
        tasks: s.tasks.map((t) =>
          t.id === taskId
            ? { ...t, subtasks: [...t.subtasks, ...starters], isFocus: true, updatedAt: Date.now() }
            : t,
        ),
      }));
      await get().persist();
      get().showToast('已拆分为 3 个子步骤');
    },

    setTriageOpen: (open) => set({ triageOpen: open }),

    arrangeEndDay: async (ids, action) => {
      const selected = new Set(ids);
      set((s) => ({ tasks: arrangeEndOfDay(s.tasks, selected, todayIso(), action) }));
      await get().persist();
    },

    rescheduleTasks: async (ids, dueDate) => {
      if (ids.length === 0) return;
      set((s) => ({ tasks: rescheduleTaskList(s.tasks, ids, dueDate) }));
      await get().persist();
      const what = ids.length > 1 ? `${ids.length} 项` : '';
      get().showToast(dueDate ? `已把${what}截止日改到 ${dueDate.slice(5)}` : `已去掉${what}截止日`);
    },
  };
}
