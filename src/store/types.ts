import type { StoreApi } from 'zustand';
import type { ScheduleData, ScheduleRequest } from '../domain/schedule';
import type { Relocation } from '../domain/localMaterials';
import type { PlanItem } from '../domain/timePlan';
import type { PhaseTemplate } from '../domain/projectTemplates';
import type { NewTaskInput } from '../domain/taskPatch';
import type { NoteConversion } from '../domain/noteLinks';
import type { DeliverableInput } from '../domain/deliverables';
import type {
  DayGrade,
  AppSettings,
  CompletedFocus,
  DailyReview,
  Deliverable,
  DueItem,
  FocusMode,
  FocusSession,
  LocalResource,
  Milestone,
  NavView,
  NoteItem,
  NoteRef,
  NoteTemplate,
  PersonalTodoAction,
  Project,
  ProjectLink,
  ProjectStatus,
  SandglassSnapshot,
  SoundMode,
  StatusBarConfig,
  Task,
  TaskBoardStatus,
  TimerSnapshot,
} from '../domain/types';
import type { ResumeLinks } from '../domain/resume';
import type { TraceStep } from '../domain/waiting';
import type { PanoramaReturn } from '../domain/panorama';
import type { AgentAccess } from '../platform/desktop';

export interface OverviewReturn {
  center: string;
  mode: 'grid' | 'relations';
  filter: 'all' | 'wait' | 'shared';
  peer?: string;
  trace?: TraceStep[];
  traceSource?: string;
  beforeTrace?: { top: number; detail: number };
  detailTop?: number;
  scrollTop?: number;
  query?: string;
}

export type ProjectTarget = { kind: 'milestone'; id: string; tab?: 'board' | 'milestones' }
  | { kind: 'deliverable'; id: string; sourceId?: string } | { kind: 'context'; sourceId?: string }
  | { kind: 'tab'; tab: 'board' | 'milestones' | 'notes' | 'context'; phase: string; sourceId?: string; panorama?: PanoramaReturn; overview?: OverviewReturn };
export interface NoteReturn {
  noteId: string;
  deliverableId?: string;
  sourceId?: string;
  filter: 'all' | NoteTemplate;
  query: string;
}
export interface FileMapTarget { projectId: string; id: string; deliverableId?: string; resume?: boolean }
export interface NavigationOrigin {
  fileMapTarget?: FileMapTarget;
  /** 「← 回到」后显示的来源名称 */
  label: string;
  projectTarget?: ProjectTarget;
  noteReturn?: NoteReturn;
  taskId?: string;
  taskHasOrigin?: boolean;
}

export interface ResumePrompt extends ResumeLinks {
  projectId: string;
  reason: 'switch' | 'end-day';
  /** null：还没动过输入框，显示并保存项目此刻的「上次停在」 */
  draft: string | null;
}

export interface SandglassStore extends TaskActions, ProjectActions, FocusActions, PersistenceActions, DueActions {
  phase: 'loading' | 'ready' | 'error';
  error: string | null;
  saveError: string | null;

  projects: Project[];
  tasks: Task[];
  focusSessions: FocusSession[];
  demoSeed?: SandglassSnapshot['demoSeed'];
  dailyReviews: DailyReview[];
  activity: import('../domain/activity').Activity[];
  pendingActivity: import('../domain/activity').Activity[];
  agentActions: (agent: string) => TaskActions & ProjectActions;
  dayGrades: DayGrade[];
  notes: NoteItem[];
  dueItems: DueItem[];
  settings: AppSettings;
  agentAccess: AgentAccess | null;
  agentAccessBusy: boolean;
  agentBridgeReady: boolean;

  // UI & navigation
  view: NavView;
  hyperfocusOpen: boolean;
  focusFeedback: CompletedFocus | null;
  /** 「更新上次停在」：新一轮换了项目或主动收工时，问上一轮专注的项目 */
  resumePrompt: ResumePrompt | null;
  /** 收工中：先处理 resumePrompt，再打开整理弹窗 */
  endDay: boolean;
  beginEndDay: () => void;
  closeEndDay: () => void;
  editResumeDraft: (value: string) => void;
  resolveResumePrompt: (save: boolean) => void;
  cmdkOpen: boolean;
  /** ⌘K 只列可专注的任务，选中后换到那项任务（专注中「换任务」） */
  cmdkSwitch: boolean;
  selectedProjectId: string | null;
  /** 跨页面打开项目时要选中的阶段、交付物或资料与设置 */
  pendingProjectTarget: ProjectTarget | null;
  fileMapTarget?: FileMapTarget;
  setFileMapTarget: (target?: FileMapTarget) => void;
  openFileMap: (target: FileMapTarget, origin?: NavigationOrigin) => void;
  /** 最近一次解除等待的任务，只在本次会话中提供接续入口。 */
  lastRelease: { projectId: string; ids: string[] } | null;
  /** 从 ⌘K 打开某篇笔记 */
  pendingNoteId: string | null;
  pendingNoteReturn: NoteReturn | null;
  /** 跨页跳转记下的「从哪来」，页头显示「← 回到 …」；只在内存里，侧栏切页时清空 */
  backStack: BackEntry[];
  /** 回到原页后要恢复的滚动位置，新页面挂上后由 App 套用 */
  pendingScroll: number | null;
  /** 逾期整理弹窗 */
  triageOpen: boolean;
  reviewTab: 'day' | 'data' | 'archive';
  setReviewTab: (tab: SandglassStore['reviewTab']) => void;
  /** 复盘页签里看日 / 周 / 月，和看的是哪天（null = 今天，跨天时跟着走） */
  reviewScope: 'day' | 'week' | 'month';
  reviewDate: string | null;
  openReview: (scope: SandglassStore['reviewScope'], date: string) => void;
  scheduleEditor: ScheduleRequest | null;
  editSchedule: (request: ScheduleRequest | null) => void;
  /** 阶段超期处理弹窗 */
  phaseSlip: { projectId: string; milestoneId: string } | null;
  /** 确认交付 / 修改验收依据的弹窗 */
  timeline: { projectId: string | null; cardId?: string; recordId?: string; agentId?: string; rejected?: boolean } | null;
  showTimeline: (timeline: SandglassStore['timeline']) => void;
  deliveryCheck: { projectId: string; deliverableId: string; transition?: 'rework' | 'review'; history?: boolean; picked?: string[] } | null;
  taskDefaults?: Pick<SandglassStore['taskDialog'], 'defaultProjectId' | 'defaultMilestoneId' | 'defaultScheduledDate'>;
  taskDialog: {
    open: boolean;
    fromCard?: boolean;
    projectTarget?: ProjectTarget;
    taskId: string | null;
    defaultProjectId: string | null;
    defaultMilestoneId?: string | null; // undefined 取当前阶段，null 明确未分阶段
    defaultDeliverableId: string | null;
    defaultScheduledDate: string | null;
  };
  toast: string | null;
  toastAction?: { label: string; run: () => void; secondary?: { label: string; run: () => void } };
  sandBurstTick: number;
  /** 只在「点击完成一件事」时 +1：驱动完成彩带（专注到点自动结束不算） */
  celebrateTick: number;
  confirmDialog: ConfirmOptions | null;

  // 计时器镜像（唯一事实源在 Rust / timerService）
  timer: TimerSnapshot;

  requestConfirm: (opts: ConfirmOptions) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;
  /** 侧栏、⌘K 的「页面」：换一页，清掉返回栈 */
  setView: (view: NavView) => void;
  /** 页面里的链接跳到别的页：先记下当前位置，目标页能「← 回到」 */
  jumpTo: (view: NavView) => void;
  goBack: () => void;
  consumeScroll: () => void;
  setHyperfocusOpen: (open: boolean) => void;
  setCmdkOpen: (open: boolean) => void;
  openTaskSwitch: () => void;
  setSelectedProjectId: (id: string | null) => void;
  openProject: (projectId: string, milestoneId?: string | null, tab?: 'board' | 'milestones', origin?: NavigationOrigin) => void;
  openProjectContext: (projectId: string, origin?: NavigationOrigin, sourceId?: string) => void;
  openDeliverable: (projectId: string, deliverableId: string, origin?: NavigationOrigin, sourceId?: string) => void;
  consumeProjectTarget: () => void;
  openNote: (noteId: string, origin?: NavigationOrigin) => void;
  consumePendingNote: () => void;
  setHomeMode: (mode: 'calm' | 'detail') => void;
  /** 最近一次切换首页形态的时间（不保存）：只有切换时才播放模块入场，进页面 / 启动时直接显示 */
  homeModeSwitchedAt: number;
  openTaskDialog: (opts?: {
    origin?: NavigationOrigin;
    restoreOrigin?: boolean;
    projectTarget?: ProjectTarget;
    taskId?: string | null;
    defaultProjectId?: string | null;
    defaultMilestoneId?: string | null;
    defaultDeliverableId?: string | null;
    defaultScheduledDate?: string | null;
  }) => void;
  closeTaskDialog: (mode?: 'forward') => void;
  showToast: (msg: string, action?: SandglassStore['toastAction']) => void;

  // Daily Review
  upsertDailyReview: (date: string, patch: Partial<Omit<DailyReview, 'date' | 'updatedAt'>>, agent?: string) => Promise<void>;

  // Notes
  addNote: (template: NoteTemplate, init?: { projectId?: string | null; refs?: NoteRef[]; title?: string; content?: string }, agent?: string) => Promise<NoteItem>;
  updateNote: (id: string, patch: Partial<NoteItem>, agent?: string) => Promise<void>;
  deleteNote: (id: string) => Promise<boolean>;

  // Settings & Data
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  configureAgentAccess: (enabled: boolean, restore?: boolean) => Promise<void>;
  updateStatusBar: (patch: Partial<StatusBarConfig>) => Promise<void>;
  setSoundMode: (mode: SoundMode) => Promise<void>;
  /** 专注音景开关：打开时恢复用户上次选的音色 */
  toggleSound: () => Promise<void>;
  syncTrayAndBadge: () => void;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  options?: { label: string; hint: string; defaultChecked?: boolean; onChange: (checked: boolean) => void }[];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface BackEntry extends NavigationOrigin {
  view: NavView;
  /** 回到项目页时选中的项目 */
  projectId: string | null;
  scrollTop: number;
}


export interface TaskActions {
  convertNoteTodo: (note: NoteItem, offset: number) => NoteConversion | null;
  promoteStep: (id: string, stepId: string, dueDate: string | null) => Promise<{ task: Task & { fromStep: NonNullable<Task['fromStep']> }; undo: () => boolean }>;
  undoNoteConversion: (conversion: NoteConversion) => boolean;
  addTask: (input: NewTaskInput) => Promise<Task>;
  applyPersonalTodoAction: (action: PersonalTodoAction) => Promise<string>;
  /** 补记计划外产出：时长可以不填，不填只记成果，不记专注（R4） */
  logQuickWin: (title: string, projectId?: string | null, minutes?: number | null) => Promise<void>;
  toggleTaskDone: (id: string) => Promise<void>;
  moveTaskBoardStatus: (id: string, boardStatus: TaskBoardStatus) => Promise<void>;
  schedulePlan: (items: PlanItem[], date: string, start: number) => boolean;
  toggleTaskFocus: (id: string) => Promise<void>;
  deferTask: (id: string, days?: number) => Promise<void>;
  updateTask: (id: string, patch: Partial<Task>) => Promise<void>;
  deleteTask: (id: string) => Promise<boolean>;
  addSubtask: (taskId: string, title: string | string[]) => Promise<void>;
  toggleSubtask: (taskId: string, subtaskId: string) => Promise<void>;
  breakdownTaskQuick: (taskId: string) => Promise<void>;
  setTriageOpen: (open: boolean) => void;
  arrangeEndDay: (ids: string[], action: 'tomorrow' | 'clear' | 'defer') => Promise<void>;
  /** 逾期整理：把一批任务的截止日改到 dueDate（null = 去掉截止日） */
  rescheduleTasks: (ids: string[], dueDate: string | null) => Promise<void>;
}

export interface ProjectActions {
  addProject: (input: {
    title: string;
    description?: string;
    stakeholder?: string;
    tag?: string;
    color?: string;
    startDate?: string;
    deadline?: string | null;
    resumeNote?: string;
    status?: ProjectStatus;
    /** 设置里的阶段模板 id；null / 找不到 = 不预设阶段 */
    templateId?: string | null;
    /** 仅覆盖本次套用的阶段，不写回模板 */
    templatePhases?: PhaseTemplate[];
  }) => Promise<Project>;
  appendProjectTemplate: (projectId: string, templateId: string, startDate: string, prefix?: string, templatePhases?: PhaseTemplate[]) => Promise<boolean>;
  /** 新增分类；返回清洗后的名字（已存在也返回它），空输入返回 null */
  addProjectTag: (tag: string) => Promise<string | null>;
  /** 重命名分类：设置里的列表与用到它的项目一起改 */
  renameProjectTag: (from: string, to: string) => Promise<boolean>;
  /** 删除分类：用到它的项目变成未分类 */
  deleteProjectTag: (tag: string) => Promise<boolean>;
  /** 把项目现有的阶段结构存成新模板 */
  saveProjectAsTemplate: (projectId: string, name: string) => Promise<void>;
  updateProject: (id: string, patch: Partial<Project>) => Promise<boolean>;
  /** 重点项目开关：最多 MAX_PINNED 个，超出时提示并返回 false */
  togglePinProject: (id: string) => Promise<boolean>;
  openPhaseSlip: (projectId: string, milestoneId: string) => void;
  closePhaseSlip: () => void;
  /** 阶段延期；cascade 时后续未完成阶段一起顺延；extendDeadline 时项目截止日顺延到最后一个阶段 */
  reschedulePhase: (
    projectId: string,
    milestoneId: string,
    newEnd: string,
    opts: { cascade: boolean; extendDeadline: boolean },
  ) => Promise<void>;
  /** 阶段收尾：标为完成，剩余任务移到 moveTo（null = 留在本阶段） */
  finishPhase: (projectId: string, milestoneId: string, moveTo: string | null) => Promise<void>;
  savePhasePlan: (projectId: string, milestones: Milestone[], deadline: string | null, wrapUp?: { milestoneId: string; moveTo: string | null }) => Promise<number>;
  /** 切换项目状态：阻塞要带原因；已完成先确认，记下完成时间并移到「已归档」 */
  setProjectStatus: (id: string, status: ProjectStatus, reason?: string, patch?: Partial<Project>) => Promise<boolean>;
  saveProjectGroup: (original: string | null, name: string, members: string[]) => boolean;
  /** 拖拽排序：把 activeId 移到 overId 的位置（项目标签、甘特图、首页轨道共用这一顺序） */
  moveProject: (activeId: string, overId: string) => Promise<void>;
  deleteProject: (id: string) => Promise<boolean>;
  addMilestone: (
    projectId: string,
    title: string,
    date: string,
    startDate?: string,
    summary?: string,
    goal?: string,
  ) => Promise<void>;
  updateMilestone: (
    projectId: string,
    milestoneId: string,
    patch: Partial<Omit<Milestone, 'id'>>,
  ) => Promise<void>;
  toggleMilestone: (projectId: string, milestoneId: string) => Promise<void>;
  deleteMilestone: (projectId: string, milestoneId: string) => Promise<boolean>;

  prepareDeliverableSave: (projectId: string, id: string | null, input: DeliverableInput) => { id: string; needsConfirmation: boolean; save: () => Promise<Deliverable> };
  addDeliverable: (
    projectId: string,
    input: DeliverableInput & { title: string },
  ) => Promise<Deliverable>;
  updateDeliverable: (
    projectId: string,
    deliverableId: string,
    patch: DeliverableInput,
  ) => Promise<void>;
  chooseDeliverableStatus: (projectId: string, id: string, status: Deliverable['status'], picked?: string[]) => Promise<void>;
  openDeliveryCheck: (projectId: string, deliverableId: string, history?: boolean, picked?: string[]) => void;
  closeDeliveryCheck: () => void;
  cycleDeliverableStatus: (projectId: string, deliverableId: string) => Promise<void>;
  deleteDeliverable: (projectId: string, deliverableId: string) => Promise<boolean>;

  addProjectLink: (projectId: string, link: Omit<ProjectLink, 'id'>) => Promise<void>;
  removeProjectLink: (projectId: string, linkId: string) => Promise<void>;
  addLocalResource: (projectId: string, res: Omit<LocalResource, 'id'>) => Promise<void>;
  removeLocalResource: (projectId: string, resId: string, scope?: 'projectAndCards') => Promise<void>;
}

export interface FocusActions {
  initTimer: () => Promise<() => void>;
  /** 开始新一轮；若上一轮已开始，会先保存它（绝不静默丢弃） */
  startFocus: (taskId: string | null, mode?: FocusMode, customMinutes?: number, idleRevision?: number) => Promise<void>;
  toggleFocusRunning: () => Promise<void>;
  setFocusRunning: (running: boolean) => Promise<void>;
  /** 仅在空闲时切换模式，不会自动开始计时 */
  setTimerMode: (mode: FocusMode) => Promise<void>;
  setPomodoroMinutes: (minutes: number) => Promise<void>;
  /** 设为专注目标：空闲时只切换目标；进行中会保存当前一轮并为新目标开始计时 */
  setFocusTarget: (taskId: string) => Promise<void>;
  logDistraction: (reason: string) => Promise<void>;
  reviewIdle: (startedAt: number, seconds: number, finished: boolean, choice: import('../platform/idleReminder').IdleChoice) => Promise<void>;
  finishFocusSession: (markTaskDone?: boolean, toggle?: TaskActions['toggleTaskDone']) => Promise<void>;
  completeFocusedTask: (taskId: string) => Promise<void>;
  resetFocusTimer: () => Promise<void>;
}

/** 新建、编辑到期事项时填的部分 */
export type DueInput = Omit<DueItem, 'id' | 'anchorDay' | 'payments' | 'endedAt' | 'createdAt'>;

export interface DueActions {
  addDueItem: (input: DueInput) => void;
  updateDueItem: (id: string, input: DueInput) => void;
  /** 已续费 / 已还 / 已处理；amount 不给就用设定金额 */
  settleDueItem: (id: string, amount?: number | null) => void;
  /** 不再续：移到已结束 */
  endDueItem: (id: string) => void;
  restoreDueItem: (id: string) => void;
  deleteDueItem: (id: string) => Promise<boolean>;
  deleteDuePayment: (id: string, index: number) => void;
  /** 自动续费的过了到期日滚到下一期；只在主窗口调用 */
  rollDueItems: () => void;
}

export interface PersistenceActions {
  relocateMaterials: (moves: Relocation[]) => Promise<void>;
  saveSchedule: (edit: (data: ScheduleData) => ScheduleData, done: string, drag?: ScheduleRequest['drag']) => Promise<void>;
  hydrate: () => Promise<void>;
  /** 防抖保存（立即返回）；失败时弹出提示 */
  persist: () => Promise<void>;
  /** 立即落盘（导入、重置、窗口隐藏前） */
  hasPendingWrites: () => boolean;
  flushPersist: (rejectOnError?: boolean) => Promise<void>;
  /** 主窗口：把菜单栏排在队列里的操作套用到内存并立即保存（F9） */
  drainOutbox: () => Promise<void>;
  createManualBackup: () => Promise<void>;
  importSnapshot: (data: unknown) => Promise<{ ok: boolean; error?: string }>;
  resetDemoData: () => Promise<boolean>;
  removeDemoData: () => Promise<boolean>;
  /** 首次启动引导结束：保存主题选择，可选择清空示例数据从空白开始 */
  completeOnboarding: (opts: { startFresh: boolean }) => Promise<void>;
  clearAllData: () => Promise<boolean>;
}

export type SetStore = StoreApi<SandglassStore>['setState'];
export type GetStore = StoreApi<SandglassStore>['getState'];
