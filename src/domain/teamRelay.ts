import type { SandglassSnapshot } from './types';
import type { ProjectStatus } from './types';

/** 发布到中继的项目进度：不含笔记、专注记录、到期事项、设置等本机隐私数据。 */
export interface TeamProject {
  id: string;
  title: string;
  status: ProjectStatus;
  deadline: string | null;
  phases: { id: string; title: string; start: string; end: string; done: boolean }[];
  deliverables: { id: string; title: string; status: string; targetDate: string | null }[];
  tasks: {
    id: string;
    title: string;
    done: boolean;
    boardStatus: string;
    priority: string;
    dueDate: string | null;
    scheduledDate: string | null;
    subtasksDone: number;
    subtasksTotal: number;
  }[];
}

/** 只保留文件所在位置，不保存内容，也不在界面展示。 */
export interface TeamFileRef {
  name: string;
  service: string;
  location: string;
}

export interface TeamProjection {
  name: string;
  updatedAt: number;
  projects: TeamProject[];
  fileRefs: TeamFileRef[];
}

export interface TeamSource extends TeamProjection {
  id: string;
}

export interface TeamTask {
  id: string;
  title: string;
  done: boolean;
  updatedAt: number;
  clientId: string;
}

export interface TeamWorkspace {
  workspace: string;
  sources: TeamSource[];
  tasks: TeamTask[];
}

export interface RelayConfig {
  url: string;
  workspace: string;
  token: string;
  sourceName: string;
  sourceId: string;
}

/** 本地优先：只投影进度与待办，去掉本机路径和长文本。 */
export function buildTeamProjection(snapshot: SandglassSnapshot, sourceName: string, updatedAt = Date.now()): TeamProjection {
  const projects: TeamProject[] = snapshot.projects.map((p) => {
    const tasks = snapshot.tasks
      .filter((t) => t.projectId === p.id && !t.personalTodoLane);
    return {
      id: p.id,
      title: p.title,
      status: p.status,
      deadline: p.deadline,
      phases: p.milestones.map((m) => ({
        id: m.id, title: m.title, start: m.startDate, end: m.date, done: m.done,
      })),
      deliverables: p.deliverables.map((d) => ({
        id: d.id, title: d.title, status: d.status, targetDate: d.targetDate,
      })),
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        done: t.done,
        boardStatus: t.boardStatus,
        priority: t.priority,
        dueDate: t.dueDate,
        scheduledDate: t.scheduledDate,
        subtasksDone: t.subtasks.filter((s) => s.done).length,
        subtasksTotal: t.subtasks.length,
      })),
    };
  });
  const fileRefs: TeamFileRef[] = snapshot.projects.flatMap((p) =>
    p.localPaths.map((l) => ({ name: l.label, service: 'local', location: l.path })),
  );
  return { name: sourceName.trim() || '未命名节点', updatedAt, projects, fileRefs };
}

export function normalizeRelayConfig(raw: unknown): RelayConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Record<keyof RelayConfig, unknown>>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const url = str(r.url).replace(/\/+$/, '');
  const workspace = str(r.workspace);
  const token = str(r.token);
  const sourceName = str(r.sourceName) || '我的节点';
  const sourceId = str(r.sourceId);
  if (!url || !/^https?:\/\//i.test(url) || !workspace || !token || !sourceId) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(workspace) || !/^[A-Za-z0-9_.-]{1,80}$/.test(sourceId)) return null;
  return { url, workspace, token, sourceName, sourceId };
}

export function compareTeamTasks(a: TeamTask, b: TeamTask): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  return b.updatedAt - a.updatedAt || a.title.localeCompare(b.title);
}

/** 聚合展示只做计数，不改中继返回的原始数据。 */
export function sourceProgress(source: TeamSource) {
  const phases = source.projects.flatMap((p) => p.phases);
  const deliverables = source.projects.flatMap((p) => p.deliverables);
  const tasks = source.projects.flatMap((p) => p.tasks);
  return {
    phasesDone: phases.filter((m) => m.done).length,
    phasesTotal: phases.length,
    delivered: deliverables.filter((d) => d.status === 'delivered').length,
    deliverablesTotal: deliverables.length,
    openTasks: tasks.filter((t) => !t.done).length,
    totalTasks: tasks.length,
  };
}
