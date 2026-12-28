import { MarkdownField } from './MarkdownField';
import { keys } from '../platform/system';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import {
  X,
  Folder,
  Flag,
  PackageCheck,
  Calendar,
  Clock,
  Repeat,
  Star,
  Plus,
  Check,
  Trash2,
  Columns3,
  ArrowUpRight,
  CornerDownRight,
  ChevronDown,
} from 'lucide-react';
import {
  TASK_BOARD_LABEL,
  type RecurrenceRule,
  type Subtask,
  type Task,
  type TaskBoardStatus,
  type TaskPriority,
} from '../domain/types';
import { useSandglassStore, uid } from '../store/useSandglassStore';
import { shiftIso, todayIso } from '../utils/date';
import { Dialog } from './Dialog';
import { useDialogCancel } from '../hooks/useDialogKeyboard';
import { WaitingField } from './WaitingField';
import { waitersOf } from '../domain/waiting';
import { DateField } from './DateField';
import { shiftPlan } from '../domain/taskDates';
import { TimeField } from './TimeField';
import { phaseCode, phaseName } from '../domain/phase';
import { RelatedNotes } from './RelatedNotes';
import { notesLinkedTo } from '../domain/noteRefs';
import { taskDraftChanges } from '../domain/taskDraft';
import { buildTask, stepPosition } from '../domain/taskPatch';
import { defaultProjectForNewTask } from '../domain/projectStatus';
import { isImeKey } from '../utils/ime';

const BOARD_STATUSES: TaskBoardStatus[] = ['todo', 'doing', 'review', 'done'];
const PRIORITIES: Array<{ key: TaskPriority; label: string; dot: string }> = [
  { key: 'high', label: '高优先级', dot: 'var(--danger)' },
  { key: 'medium', label: '普通', dot: 'var(--accent)' },
  { key: 'low', label: '低优先级', dot: 'var(--ink-muted)' },
];
const RECURRENCES: Array<{ key: RecurrenceRule; label: string }> = [
  { key: 'none', label: '不重复' },
  { key: 'daily', label: '每天' },
  { key: 'weekly', label: '每周' },
  { key: 'monthly', label: '每月' },
];
const ESTIMATE_PRESETS = [15, 30, 45, 60, 90];
const clampEstimate = (minutes: number) => Math.min(480, Math.max(5, minutes));

export function TaskDialog({ detailsRef }: { detailsRef?: Ref<(id: string) => void> }) {
  const {
    taskDialog,
    closeTaskDialog,
    tasks,
    projects,
    addTask,
    updateTask,
    deleteTask,
    showToast,
    notes: allNotes,
    addNote,
    openNote,
  } = useSandglassStore();
  const [saving, setSaving] = useState(false);
  const cancelTask = useDialogCancel(taskDialog.open, () => { if (!saving) closeTaskDialog(); });
  const linkedNotes = useMemo(
    () => (taskDialog.taskId ? notesLinkedTo(allNotes, { kind: 'task', id: taskDialog.taskId }) : []),
    [allNotes, taskDialog.taskId],
  );
  const navigating = useRef(false);
  const saveThen = async (go?: (savedId: string) => Promise<void> | void) => {
    if (navigating.current) return;
    navigating.current = true;
    try {
      const savedId = await handleSave(true);
      if (!savedId) return;
      closeTaskDialog(go ? 'forward' : undefined);
      await go?.(savedId);
    } finally { navigating.current = false; }
  };

  const editingTask = taskDialog.taskId
    ? tasks.find((t) => t.id === taskDialog.taskId) ?? null
    : null;

  const waiters = taskDialog.taskId ? waitersOf('task', taskDialog.taskId, tasks) : [];
  const titleInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const initialTaskRef = useRef<Task | null>(null);
  const pendingSaveId = useRef<string | null>(null);

  const [title, setTitle] = useState('');
  const taskOrigin = (taskId: string) => ({ label: title, taskId, projectTarget: taskDialog.projectTarget, taskHasOrigin: taskDialog.fromCard });
  const [notes, setNotes] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [milestoneId, setMilestoneId] = useState<string | null>(null);
  const [deliverableId, setDeliverableId] = useState<string | null>(null);
  const [boardStatus, setBoardStatus] = useState<TaskBoardStatus>('doing');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [scheduledDate, setScheduledDate] = useState<string>('');
  const [scheduledStart, setScheduledStart] = useState<string>('');
  const [scheduledEnd, setScheduledEnd] = useState<string>('');
  const [planEnd, setPlanEnd] = useState('');
  const movePlan = (date: string) => {
    setPlanEnd(shiftPlan({ scheduledDate, scheduledEndDate: planEnd }, date || null) ?? '');
    setScheduledDate(date);
  };
  const [estimateSource, setEstimateSource] = useState<Task['estimateSource']>();
  const [estimatedMinutes, setEstimatedMinutes] = useState<number>(45);
  /** 自填分钟框正在输入的原文；不在输入时为 null */
  const [estimateDraft, setEstimateDraft] = useState<string | null>(null);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>('none');
  const [waitingOn, setWaitingOn] = useState<Task['waitingOn']>(null);
  const [waitingFor, setWaitingFor] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [isFocus, setIsFocus] = useState<boolean>(false);
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [splitting, setSplitting] = useState<string | null>(null);
  const [stepDue, setStepDue] = useState('');
  const source = editingTask?.fromStep && tasks.find(t => t.id === editingTask.fromStep!.taskId);
  const stepRows = useMemo(() => {
    const rows: (Task | Subtask)[] = [...subtasks];
    if (editingTask) {
      // 逆着转出顺序放回链接，因此连续转出相邻步骤也保留原位置。
      const linked = tasks.filter(t => t.fromStep?.taskId === editingTask.id).reverse().sort((a, b) => b.createdAt - a.createdAt);
      for (const task of linked) rows.splice(stepPosition(rows, task.fromStep!), 0, task);
    }
    return rows;
  }, [tasks, editingTask, subtasks]);
  const firstUnfinished = subtasks.find(s => !s.done)?.id;
  const [newSubText, setNewSubText] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [activePopover, setActivePopover] = useState<'project' | 'milestone' | 'deliverable' | 'schedule' | null>(null);

  useEffect(() => {
    if (!taskDialog.open) return;
    setActivePopover(null);
    setSplitting(null);
    setNewSubText('');
    pendingSaveId.current = null;

    const { tasks, projects } = useSandglassStore.getState();
    const editingTask = tasks.find((t) => t.id === taskDialog.taskId) ?? null;
    const defProject = taskDialog.defaultProjectId ? projects.find((p) => p.id === taskDialog.defaultProjectId) : defaultProjectForNewTask(projects);
    const date = taskDialog.defaultScheduledDate;
    const initial = editingTask ?? buildTask({
      title: '', projectId: taskDialog.defaultProjectId ?? defProject?.id ?? null,
      milestoneId: taskDialog.defaultMilestoneId === undefined ? defProject?.milestones.find(m => !m.done)?.id ?? null : taskDialog.defaultMilestoneId,
      deliverableId: taskDialog.defaultDeliverableId, scheduledDate: date, estimatedMinutes: 45, estimateSource: 'default',
    }, '', 0);
    initialTaskRef.current = { ...initial, title: initial.title.trim() };
    setTitle(initial.title);
    setNotes(initial.notes);
    setProjectId(initial.projectId);
    setMilestoneId(initial.milestoneId);
    setDeliverableId(initial.deliverableId);
    setBoardStatus(initial.boardStatus);
    setPriority(initial.priority);
    setDueDate(initial.dueDate ?? '');
    setScheduledDate(initial.scheduledDate ?? '');
    setScheduledStart(initial.scheduledStart ?? '');
    setScheduledEnd(initial.scheduledEnd ?? '');
    setPlanEnd(initial.scheduledEndDate ?? '');
    setEstimatedMinutes(initial.estimatedMinutes);
    setEstimateSource(initial.estimateSource);
    setEstimateDraft(null);
    setRecurrence(initial.recurrence);
    setIsFocus(initial.isFocus);
    setWaitingOn(initial.waitingOn ?? null);
    setWaitingFor(initial.waitingFor ?? '');
    setFollowUpDate(initial.followUpDate ?? '');
    setSubtasks(initial.subtasks);

    titleInputRef.current?.focus();
  }, [
    taskDialog.taskId,
    taskDialog.defaultDeliverableId,
    taskDialog.defaultMilestoneId,
    taskDialog.defaultProjectId,
    taskDialog.defaultScheduledDate,
    taskDialog.open,
  ]);

  const selectedProject = projectId ? projects.find((p) => p.id === projectId) ?? null : null;
  const selectedMilestone =
    selectedProject && milestoneId
      ? selectedProject.milestones.find((m) => m.id === milestoneId) ?? null
      : null;
  const selectedDeliverable =
    selectedProject && deliverableId
      ? selectedProject.deliverables.find((d) => d.id === deliverableId) ?? null
      : null;

  const draftFields = () => ({
    title: title.trim(), notes, projectId,
    milestoneId: selectedProject ? milestoneId : null,
    deliverableId: selectedProject ? deliverableId : null,
    boardStatus, priority, dueDate: dueDate || null, scheduledDate: scheduledDate || null,
    scheduledStart: (scheduledDate && scheduledStart) || null,
    scheduledEnd: (scheduledDate && scheduledStart && scheduledEnd) || null,
    scheduledEndDate: !scheduledStart && recurrence === 'none' && planEnd > scheduledDate && scheduledDate ? planEnd : null,
    estimatedMinutes, ...(estimateSource && { estimateSource }), recurrence, waitingOn, waitingFor: waitingFor.trim() || null,
    followUpDate: (waitingFor.trim() && followUpDate) || null, isFocus, subtasks,
  });

  const handleSave = async (beforeSwitch = false) => {
    if (saving) return false;
    // 日期打错时停在那一格，不拿旧日期保存
    const badDate = bodyRef.current?.querySelector<HTMLInputElement>('[data-date-field]:invalid');
    if (badDate) {
      badDate.focus();
      return false;
    }
    let taskId = taskDialog.taskId ?? pendingSaveId.current;
    const latest = taskId ? useSandglassStore.getState().tasks.find(t => t.id === taskId) : null;
    if (taskId && !latest) {
      showToast('这条任务已经被删除了');
      if (!beforeSwitch) closeTaskDialog();
      return false;
    }
    const fields = draftFields();
    if (!fields.title) {
      titleInputRef.current?.focus();
      return false;
    }
    if (scheduledEnd && !scheduledStart) {
      setActivePopover('schedule');
      showToast('请先填写开始时间');
      return false;
    }
    if (fields.scheduledStart && fields.scheduledEnd && fields.scheduledEnd <= fields.scheduledStart) {
      showToast('结束时间需要晚于开始时间');
      return false;
    }
    if (newSubText.trim()) {
      fields.subtasks = [...subtasks, { id: uid('sub'), title: newSubText.trim(), done: false }];
    }
    setSaving(true);
    try {
      if (latest) {
        const patch = taskDraftChanges(fields, initialTaskRef.current, latest);
        if (Object.keys(patch).length) await updateTask(latest.id, patch);
      } else {
        const created = await addTask(fields);
        taskId = created.id;
      }
      // 重试时只更新刚写入内存的任务，不能重复创建。
      pendingSaveId.current = taskId;
      if (initialTaskRef.current) initialTaskRef.current = { ...initialTaskRef.current, ...fields };
      if (newSubText.trim()) {
        setSubtasks(fields.subtasks);
        setNewSubText('');
      }
      await useSandglassStore.getState().flushPersist(true);
      pendingSaveId.current = null;
    } catch (err) {
      showToast(`保存任务失败：${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      setSaving(false);
    }
    if (!(latest && !latest.done && fields.boardStatus === 'done' && waiters.length)) showToast(latest ? '已更新任务' : '已创建任务');
    if (!beforeSwitch) closeTaskDialog();
    return taskId;
  };

  useImperativeHandle(detailsRef, () => async (id: string) => {
    const store = useSandglassStore.getState();
    if (taskDialog.open && taskDialog.taskId === id) return;
    const target = store.tasks.find((t) => t.id === id);
    if (!target) return;
    if (taskDialog.open && (pendingSaveId.current || newSubText.trim() || Object.keys(taskDraftChanges(draftFields(), initialTaskRef.current)).length)) {
      const current = editingTask ? `「${editingTask.title}」` : '新任务';
      const save = await store.requestConfirm({
        title: `${current}有未保存的修改`,
        confirmLabel: `保存并打开「${target.title}」`, cancelLabel: `继续编辑${current}`,
      });
      if (!save) {
        titleInputRef.current?.focus();
        return;
      }
      if (!(await handleSave(true))) return;
    }
    if (useSandglassStore.getState().tasks.some((t) => t.id === id)) store.openTaskDialog({ taskId: id });
  });

  const openRelated = (targetId: string) => void saveThen(id => {
    const store = useSandglassStore.getState();
    if (taskDialog.fromCard && store.backStack.at(-1)?.taskId === targetId) store.goBack();
    else if (store.tasks.some(t => t.id === targetId)) store.openTaskDialog({ taskId: targetId, origin: taskOrigin(id) });
  });

  const promote = async (step: Subtask) => {
    if (!editingTask || navigating.current || saving) return;
    navigating.current = true;
    try {
      if (!await handleSave(true)) return;
      setSaving(true);
      const { task, undo } = await useSandglassStore.getState().promoteStep(editingTask.id, step.id, stepDue || null);
      const sync = (restore: boolean) => {
        const current = useSandglassStore.getState();
        if (current.taskDialog.taskId !== editingTask.id) return;
        const parent = current.tasks.find(t => t.id === editingTask.id);
        if (!parent) return;
        const original = initialTaskRef.current;
        if (original?.id === parent.id) initialTaskRef.current = { ...original, subtasks: parent.subtasks };
        if (!restore) return setSubtasks(parent.subtasks);
        // 撤销时保留用户在转出后刚勾选或新加的步骤。
        setSubtasks(old => {
          const rows = old.filter(s => s.id !== step.id);
          rows.splice(stepPosition(rows, task.fromStep), 0, step);
          return rows;
        });
      };
      sync(false);
      setSplitting(null);
      showToast('「' + task.title + '」已转为独立任务', { label: '撤销', run: () => {
        const dialog = useSandglassStore.getState().taskDialog;
        if (dialog.open && dialog.taskId === task.id) return showToast('正在编辑这项任务，已保留');
        if (!undo()) return showToast('任务已变化，保留为独立任务');
        sync(true);
        showToast('已恢复子步骤');
      } });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '未能转为任务，请重试');
    } finally {
      setSaving(false);
      navigating.current = false;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isImeKey(e.nativeEvent)) return;
    // 下拉菜单开着时 Esc 只收起菜单，不关掉整个弹窗（否则草稿会丢）
    if (e.key === 'Escape' && activePopover) {
      e.stopPropagation();
      setActivePopover(null);
      return;
    }
    if (e.key === 'Escape' && splitting) {
      e.stopPropagation();
      setSplitting(null);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSave();
    }
  };

  const handleAddSubtask = () => {
    const val = newSubText.trim();
    if (!val) return;
    setSubtasks((prev) => [...prev, { id: uid('sub'), title: val, done: false }]);
    setNewSubText('');
  };

  const today = todayIso();
  const tomorrow = shiftIso(today, 1);
  const nextWeek = shiftIso(today, 7);
  const dateShortcut = 'rounded-[var(--radius-sm)] bg-[var(--badge-bg)] px-2 py-1 font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-ink)]';

  return (
    <Dialog
      open={taskDialog.open}
      containFocus
      onClose={cancelTask}
      size="lg"
      ariaLabel={taskDialog.taskId ? '编辑任务' : '新建任务'}
    >
      <div
        ref={bodyRef}
        inert={saving}
        onKeyDownCapture={(e) => {
          if (isImeKey(e.nativeEvent) || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
          const field = e.target;
          if (field instanceof HTMLInputElement && (field.inputMode === 'numeric' || field.dataset.dateField !== undefined)) {
            // 先提交时间框、日期框的失焦规范化，冒泡阶段的保存才能读到本次输入。
            flushSync(() => field.blur());
          }
        }}
        onKeyDown={handleKeyDown}
        className="flex max-h-[86vh] flex-col"
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <div className="flex items-center gap-2">
            <span className="font-mono-num text-xs font-medium" style={{ color: 'var(--ink-muted)' }}>
              {taskDialog.taskId ? '编辑任务' : '新建任务'}
            </span>
            {taskDialog.fromCard && <button type="button" tabIndex={0} className="sg-link text-xs" onClick={() => void saveThen()}>
              ← 回到{useSandglassStore.getState().backStack.slice(-1)[0]?.label}
            </button>}
            {editingTask && editingTask.deferCount >= 3 && (
              <span
                className="font-mono-num rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold"
                style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                顺延 {editingTask.deferCount} 次
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={cancelTask}
            aria-label="关闭弹窗"
            className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        {source && <button type="button" className="sg-link mx-6 mb-1 flex max-w-[calc(100%-3rem)] items-center gap-1 self-start text-xs" onClick={() => openRelated(source.id)}>
          <CornerDownRight size={13} /><span className="line-clamp-2 break-all text-left">来自「{source.title}」</span>
        </button>}
        {editingTask && waiters.length > 0 && <div className="flex flex-wrap gap-x-2 px-6 pb-1 text-[12px] text-[var(--ink-muted)]">
          有 {waiters.length} 项在等它
          {editingTask.dueDate && dueDate === editingTask.dueDate && !editingTask.done && (
            <button type="button" className="sg-link" onClick={() => void saveThen(id => {
              const store = useSandglassStore.getState();
              const task = store.tasks.find(t => t.id === id);
              if (task) store.editSchedule({ target: { projectId: task.projectId ?? '', taskId: id } });
            })}>调整排期</button>
          )}
          {waiters.map(t => <button type="button" key={t.id} className="sg-link"
            onClick={() => void saveThen(() => useSandglassStore.getState().openTaskDialog({
              taskId: t.id, origin: taskOrigin(editingTask.id),
            }))}>{t.title}</button>)}
        </div>}
        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 pb-5 pt-1">
          <input
            ref={titleInputRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="具体执行任务名称（如：跑完 4-step 消融实验 / 完成 RBAC 单测）"
            className="sg-display w-full bg-transparent text-[21px] tracking-tight outline-none focus-visible:outline-none"
            style={{ color: 'var(--ink-primary)' }}
          />

          {editingTask && selectedProject && selectedDeliverable && <button type="button" tabIndex={0} className="sg-link my-1 flex items-center gap-1 text-xs"
            onClick={() => void saveThen(() => {
              const store = useSandglassStore.getState();
              if (taskDialog.fromCard && !store.backStack[store.backStack.length - 1]?.taskId && taskDialog.projectTarget?.kind === 'deliverable' && taskDialog.projectTarget.id === selectedDeliverable.id) return store.goBack();
              store.openDeliverable(selectedProject.id, selectedDeliverable.id, taskOrigin(editingTask.id));
            })}>
            <PackageCheck size={13}/> 服务于 {selectedDeliverable.title}
          </button>}

          <MarkdownField key={taskDialog.taskId ?? 'new'} label="任务描述" value={notes} onChange={setNotes}
            rows={4} placeholder="补充参数设置、接口约束或验收备注…" className="mt-2.5 text-[13.5px]" />

          {/* Hierarchy Binding Pill Bar: Project -> Milestone -> Deliverable -> Today Focus */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {/* Project Picker */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setActivePopover(activePopover === 'project' ? null : 'project')}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: selectedProject ? 'var(--accent-soft)' : 'var(--badge-bg)',
                  color: selectedProject ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                }}
              >
                {selectedProject ? (
                  <span className="h-2 w-2 rounded-[var(--radius-dot)]" style={{ background: selectedProject.color }} />
                ) : (
                  <Folder size={13} />
                )}
                <span className="max-w-[160px] truncate">
                  {selectedProject ? selectedProject.title : '所属项目'}
                </span>
              </button>

              {activePopover === 'project' && (
                <div
                  className="absolute left-0 top-9 z-30 w-64 rounded-[var(--radius-lg)] p-1.5"
                  style={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--hairline-strong)',
                    boxShadow: 'var(--shadow-float)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setProjectId(null);
                      setMilestoneId(null);
                      setDeliverableId(null);
                      setActivePopover(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    不归属项目
                  </button>
                  {projects.filter((p) => p.status !== 'done' || p.id === projectId).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        if (projectId === p.id) return setActivePopover(null);
                        setProjectId(p.id);
                        setMilestoneId(p.milestones.find((m) => !m.done)?.id ?? null);
                        setDeliverableId(null);
                        setActivePopover(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--ink-primary)' }}
                    >
                      <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: p.color }} />
                      <span className="truncate">{p.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Milestone Picker (when project selected) */}
            {selectedProject && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setActivePopover(activePopover === 'milestone' ? null : 'milestone')}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    background: selectedMilestone ? 'var(--accent-soft)' : 'var(--badge-bg)',
                    color: selectedMilestone ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  }}
                >
                  <Flag size={12} />
                  <span className="max-w-[150px] truncate">
                    {selectedMilestone
                      ? `${phaseCode(selectedProject.milestones.indexOf(selectedMilestone))} · ${phaseName(selectedMilestone.title)}`
                      : '所属阶段'}
                  </span>
                </button>

                {activePopover === 'milestone' && (
                  <div
                    className="absolute left-0 top-9 z-30 w-64 rounded-[var(--radius-lg)] p-1.5"
                    style={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--hairline-strong)',
                      boxShadow: 'var(--shadow-float)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMilestoneId(null);
                        setActivePopover(null);
                      }}
                      className="flex w-full items-center rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      不限定阶段
                    </button>
                    {selectedProject.milestones.map((ms, idx) => (
                      <button
                        key={ms.id}
                        type="button"
                        onClick={() => {
                          setMilestoneId(ms.id);
                          setActivePopover(null);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium hover:bg-[var(--bg-hover)]"
                      >
                        <span className="truncate">{`${phaseCode(idx)} · ${phaseName(ms.title)}`}</span>
                        <span className="font-mono-num shrink-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          {ms.date.slice(5)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Deliverable Picker (when project has deliverables) */}
            {selectedProject && selectedProject.deliverables.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setActivePopover(activePopover === 'deliverable' ? null : 'deliverable')}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    background: selectedDeliverable ? 'var(--accent-soft)' : 'var(--badge-bg)',
                    color: selectedDeliverable ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  }}
                >
                  <PackageCheck size={12} />
                  <span className="max-w-[140px] truncate">
                    {selectedDeliverable ? selectedDeliverable.title : '支撑交付物'}
                  </span>
                </button>

                {activePopover === 'deliverable' && (
                  <div
                    className="absolute left-0 top-9 z-30 w-64 rounded-[var(--radius-lg)] p-1.5"
                    style={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--hairline-strong)',
                      boxShadow: 'var(--shadow-float)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDeliverableId(null);
                        setActivePopover(null);
                      }}
                      className="flex w-full items-center rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      不关联交付物
                    </button>
                    {selectedProject.deliverables.map((del) => (
                      <button
                        key={del.id}
                        type="button"
                        onClick={() => {
                          setDeliverableId(del.id);
                          setActivePopover(null);
                        }}
                        className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium hover:bg-[var(--bg-hover)]"
                      >
                        <span className="truncate">{del.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Today Focus Toggle */}
            <button
              type="button"
              onClick={() => setIsFocus((v) => !v)}
              aria-pressed={isFocus}
              title="今日主推排在首页「今天要做」前面，也是默认专注任务的优先候选"
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors"
              style={{
                background: isFocus ? 'var(--accent-soft)' : 'var(--badge-bg)',
                color: isFocus ? 'var(--accent-ink)' : 'var(--ink-secondary)',
              }}
            >
              <Star size={12} fill={isFocus ? 'currentColor' : 'none'} />
              <span>{isFocus ? '今日主推' : '常规队列'}</span>
            </button>

          </div>

          <div className="mt-4 flex flex-col gap-3 border-t border-[var(--hairline)] pt-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
                <Clock size={13} />安排时间
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" aria-expanded={activePopover === 'schedule'}
                  onClick={() => setActivePopover(activePopover === 'schedule' ? null : 'schedule')}
                  className="sg-link font-mono-num mr-1 text-xs">
                  {scheduledStart ? scheduledStart + (scheduledEnd ? '–' + scheduledEnd : '') : '添加时段'}
                </button>
                {['今天', '明天'].map((label, index) => {
                  const date = index ? tomorrow : today;
                  return <button key={date} type="button" aria-label={'安排到' + label} aria-pressed={scheduledDate === date}
                    onClick={() => movePlan(date)}
                    className={dateShortcut}>
                    {label}
                  </button>;
                })}
                <DateField label="排期日期" value={scheduledDate} onChange={value => {
                  movePlan(value);
                  if (!value) { setScheduledStart(''); setScheduledEnd(''); }
                }} />
              </div>
            </div>
            {activePopover === 'schedule' && (
              <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-md)] bg-[var(--badge-bg)] p-3">
            {scheduledDate && !scheduledStart && recurrence === 'none' && !initialTaskRef.current?.personalTodoLane && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {planEnd && dueDate && planEnd > dueDate && <span className="text-[var(--danger)]">晚于截止</span>}
                <span className="text-[var(--ink-muted)]">计划结束</span>
                <DateField label="计划结束日" value={planEnd} onChange={v => setPlanEnd(v && v < scheduledDate ? scheduledDate : v)} />
              </div>
            )}
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
                    开始时间
                  </label>
                  <TimeField
                    label="开始时间"
                    allowEmpty
                    value={scheduledStart}
                    onChange={(v) => {
                      setScheduledStart(v);
                      if (!v) setScheduledEnd('');
                      if (v && !scheduledDate) setScheduledDate(today);
                    }}
                    className="font-mono-num w-full rounded-[var(--radius-sm)] px-2 py-1 text-xs outline-none"
                    style={{ background: 'var(--bg-surface)', color: 'var(--ink-primary)' }}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
                    结束时间
                  </label>
                  <TimeField
                    label="结束时间"
                    allowEmpty
                    value={scheduledEnd}
                    onChange={setScheduledEnd}
                    className="font-mono-num w-full rounded-[var(--radius-sm)] px-2 py-1 text-xs outline-none"
                    style={{ background: 'var(--bg-surface)', color: 'var(--ink-primary)' }}
                  />
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
                <Calendar size={13} />截止日期
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {[{ label: '今天', val: today }, { label: '明天', val: tomorrow }, { label: '一周后', val: nextWeek }].map(opt => (
                  <button key={opt.label} type="button" aria-label={opt.label + '截止'} aria-pressed={dueDate === opt.val}
                    onClick={() => setDueDate(opt.val)}
                    className={dateShortcut}>
                    {opt.label}
                  </button>
                ))}
                <DateField label="截止日期" value={dueDate} onChange={setDueDate} />
              </div>
            </div>

            {/* Priority & Estimate */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ink-muted)' }}>
                <Flag size={13} />
                优先级
              </span>
              <div className="flex gap-1.5">
                {PRIORITIES.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setPriority(p.key)}
                    className="flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 font-medium transition-colors"
                    style={{
                      background: priority === p.key ? 'var(--accent-soft)' : 'var(--badge-bg)',
                      color: priority === p.key ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    }}
                  >
                    <span className="h-1.5 w-1.5 rounded-[var(--radius-dot)]" style={{ background: p.dot }} />
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 低频属性：默认收起，只显示摘要 */}
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              aria-expanded={showMore}
              className="flex items-center justify-between gap-2 py-0.5 text-left"
              style={{ color: 'var(--ink-muted)' }}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <ChevronDown size={13} className={`transition-transform ${showMore ? '' : '-rotate-90'}`} />
                更多属性
              </span>
              {!showMore && (
                <span className="font-mono-num truncate text-[11px]">
                  {TASK_BOARD_LABEL[boardStatus]} · 预估 {estimatedMinutes}m · {RECURRENCES.find((x) => x.key === recurrence)?.label}
                </span>
              )}
            </button>
            {showMore && (
              <>
                <div className="grid gap-2">
                  <label htmlFor="task-waiting" className="sg-label">在等什么</label>
                  <WaitingField value={waitingFor} waitingOn={waitingOn} tasks={tasks} taskId={taskDialog.taskId}
                    projects={projects} currentProjectId={projectId} onChange={(text, on) => { setWaitingFor(text); setWaitingOn(on); }}
                    onOpen={on => void saveThen(savedId => {
                      const store = useSandglassStore.getState();
                      const link = store.tasks.find(t => t.id === savedId)?.waitingOn;
                      if (!link || link.kind !== on.kind || link.id !== on.id) return;
                      const origin = taskOrigin(savedId);
                      if (link.kind === 'task') store.openTaskDialog({ taskId: link.id, origin });
                      else store.openDeliverable(link.projectId, link.id, origin);
                    })}
                    onClear={() => { setWaitingFor(''); setWaitingOn(null); setFollowUpDate(''); }} />
                  {waitingFor.trim() && <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-secondary)]">哪天再问
                    <DateField label="哪天再问" value={followUpDate} onChange={setFollowUpDate} />
                  </div>}
                </div>
            {/* Board Column Status */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ink-muted)' }}>
                <Columns3 size={13} />
                看板状态
              </span>
              <div className="flex gap-1.5">
                {BOARD_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setBoardStatus(st)}
                    className="rounded-[var(--radius-sm)] px-2.5 py-1 font-medium transition-colors"
                    style={{
                      background: boardStatus === st ? 'var(--accent-soft)' : 'var(--badge-bg)',
                      color: boardStatus === st ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    }}
                  >
                    {TASK_BOARD_LABEL[st]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ink-muted)' }}>
                <Clock size={13} />
                预估耗时
              </span>
              <div className="font-mono-num flex gap-1.5">
                {ESTIMATE_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => { setEstimatedMinutes(m); setEstimateSource('manual'); }}
                    className="rounded-[var(--radius-sm)] px-2.5 py-1 font-medium transition-colors"
                    style={{
                      background: estimatedMinutes === m ? 'var(--accent-soft)' : 'var(--badge-bg)',
                      color: estimatedMinutes === m ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    }}
                  >
                    {m}m
                  </button>
                ))}
                <label
                  className="flex items-center rounded-[var(--radius-sm)] px-2 py-1 font-medium"
                  style={ESTIMATE_PRESETS.includes(estimatedMinutes)
                    ? { background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }
                    : { background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                >
                  <input
                    value={estimateDraft ?? (ESTIMATE_PRESETS.includes(estimatedMinutes) ? '' : String(estimatedMinutes))}
                    onChange={(e) => {
                      const value = e.target.value.replace(/\D/g, '').slice(0, 3);
                      setEstimateDraft(value);
                      if (value) { setEstimatedMinutes(clampEstimate(Number(value))); setEstimateSource('manual'); }
                    }}
                    onBlur={() => setEstimateDraft(null)}
                    inputMode="numeric"
                    placeholder="自填"
                    aria-label="自填预估分钟，5 到 480"
                    title="5 到 480 分钟"
                    className="w-7 bg-transparent text-right outline-none placeholder:text-[var(--ink-muted)]"
                  />
                  m
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ink-muted)' }}>
                <Repeat size={13} />
                重复频率
              </span>
              <div className="flex gap-1.5">
                {RECURRENCES.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => setRecurrence(r.key)}
                    className="rounded-[var(--radius-sm)] px-2.5 py-1 font-medium transition-colors"
                    style={{
                      background: recurrence === r.key ? 'var(--accent-soft)' : 'var(--badge-bg)',
                      color: recurrence === r.key ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
              </>
            )}
          </div>

          {/* Subtasks */}
          <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--hairline)' }}>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold" style={{ color: 'var(--ink-secondary)' }}>
                子步骤
              </span>
              <span className="font-mono-num" style={{ color: 'var(--ink-muted)' }}>
                {subtasks.filter((s) => s.done).length}/{subtasks.length}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              {stepRows.map((st) => 'boardStatus' in st ? (
                <button type="button" key={'task:' + st.id} onClick={() => openRelated(st.id)}
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] bg-[var(--accent-soft)] px-2 py-2 text-left text-xs text-[var(--accent-ink)] hover:bg-[var(--accent-soft-hover)]">
                  <CornerDownRight size={14} className="shrink-0" /><span className="min-w-0 flex-1 break-all">{st.title}</span>
                  <span className="shrink-0">{st.done ? '已完成' : st.dueDate ? st.dueDate.slice(5) + ' 截止' : TASK_BOARD_LABEL[st.boardStatus]}</span>
                  <ArrowUpRight size={14} className="shrink-0" />
                </button>
              ) : (
                <div key={st.id}>
                <div
                  className="group flex items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    aria-label={(st.done ? '重开步骤 ' : '完成步骤 ') + st.title}
                    onClick={() => {
                      if (st.id === splitting) setSplitting(null);
                      setSubtasks((prev) =>
                        prev.map((item) =>
                          item.id === st.id ? { ...item, done: !item.done } : item,
                        ),
                      );
                    }}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border"
                    style={{
                      borderColor: st.done ? 'var(--accent)' : 'var(--hairline-strong)',
                      background: st.done ? 'var(--accent)' : 'transparent',
                      color: 'var(--on-accent)',
                    }}
                  >
                    {st.done && <Check size={10} strokeWidth={3} />}
                  </button>
                  <span
                    className={`min-w-0 flex-1 break-all text-xs ${st.done ? 'line-through opacity-60' : ''}`}
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    {st.title}
                  </span>
                  {!st.done && editingTask && selectedProject && selectedProject.status !== 'done' && (
                    <button type="button" className="sg-link flex shrink-0 items-center gap-1 text-xs" title="转为任务"
                      aria-expanded={splitting === st.id} aria-label={'将' + st.title + '转为任务'}
                      onClick={() => { setStepDue(''); setSplitting(splitting === st.id ? null : st.id); }}>
                      <ArrowUpRight size={14} /><span className={(splitting ?? firstUnfinished) === st.id ? '' : 'hidden group-hover:inline group-focus-within:inline'}>{splitting === st.id ? '收起' : '转为任务'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { if (splitting === st.id) setSplitting(null); setSubtasks(prev => prev.filter(item => item.id !== st.id)); }}
                    className="rounded p-1 opacity-0 transition-opacity hover:bg-[var(--danger-soft)] group-hover:opacity-100"
                    style={{ color: 'var(--danger)' }}
                    aria-label="移除子步骤"
                  >
                    <X size={12} />
                  </button>
                </div>
                {splitting === st.id && <div className="space-y-3 rounded-[var(--radius-md)] bg-[var(--bg-elevated)] p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>新任务截止日</span>
                    <DateField label="新任务截止日" value={stepDue} onChange={setStepDue} />
                    {[['', '不设截止'], [today, '今天'], [tomorrow, '明天']].map(([date, label]) =>
                      <button key={label} type="button" className={dateShortcut} aria-pressed={stepDue === date} onClick={() => setStepDue(date)}>{label}</button>)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 text-[var(--ink-muted)]">保存当前修改，原处保留任务链接</span>
                    <button type="button" onClick={() => setSplitting(null)}>取消转出</button>
                    <button type="button" className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-1.5 text-[var(--on-accent)]" onClick={() => void promote(st)}>转为任务</button>
                  </div>
                </div>}
                </div>
              ))}

              <div className="mt-1 flex items-center gap-2">
                <input
                  value={newSubText}
                  onChange={(e) => setNewSubText(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeKey(e.nativeEvent)) return;
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      handleAddSubtask();
                    }
                  }}
                  placeholder="添加可执行子步骤，回车添加…"
                  className="flex-1 rounded-[var(--radius-sm)] px-3 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                />
                <button
                  type="button"
                  onClick={handleAddSubtask}
                  className="px-btn flex h-7 items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium"
                  style={{ background: 'var(--bg-surface)', color: 'var(--ink-secondary)' }}
                >
                  <Plus size={12} />
                  添加
                </button>
              </div>
            </div>

          {/* 相关笔记：编辑已有任务时显示（新建任务还没有 id 可关联） */}
          {editingTask && (
            <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--hairline)' }}>
              <RelatedNotes
                notes={linkedNotes}
                emptyText="写实验记录或会议纪要时关联到这个任务，就会出现在这里"
                onOpen={(id) => void saveThen(savedId => openNote(id, taskOrigin(savedId)))}
                onCreate={() =>
                  void saveThen(async savedId => {
                    const saved = useSandglassStore.getState().tasks.find(t => t.id === savedId);
                    if (!saved) return;
                    const created = await addNote('quick', {
                      projectId: saved.projectId,
                      refs: [{ kind: 'task', id: savedId }],
                      title: `笔记 · ${saved.title}`,
                    });
                    openNote(created.id, taskOrigin(savedId));
                  })
                }
              />
            </div>
          )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between px-6 py-3.5"
          style={{ borderTop: '1px solid var(--hairline)', background: 'var(--bg-elevated)' }}
        >
          <div>
            {editingTask && (
              <button
                type="button"
                onClick={async () => {
                  if (await deleteTask(editingTask.id)) {
                    showToast('已删除任务');
                    closeTaskDialog();
                  }
                }}
                className="flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--danger-soft)]"
                style={{ color: 'var(--danger)' }}
              >
                <Trash2 size={13} />
                删除任务
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono-num hidden text-[11px] sm:inline" style={{ color: 'var(--ink-muted)' }}>
              {keys.submit} 保存
            </span>
            <button
              type="button"
              onClick={cancelTask}
              className="rounded-[var(--radius-sm)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--ink-secondary)' }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              className="px-btn-primary rounded-[var(--radius-btn)] px-4 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--accent)' }}
            >
              {taskDialog.taskId ? '保存修改' : '创建任务'}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
