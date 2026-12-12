import { projectMaterials, type Material } from './deliverables';
import { phaseName } from './phase';
import { countsForProgress } from './telemetry';
import type { Deliverable, Milestone, Project, Task } from './types';

export type MapLayout = 'down' | 'side' | 'outline' | 'across';
export type MapFilter = 'all' | 'review' | 'waiting' | 'impact';
export type PanoramaReturn = {
  layout: MapLayout; expanded: string[]; filteredOpen?: string[]; filter: MapFilter; query: string;
  zoom: number; left: number; top: number; source?: string;
  beforeSearch?: { left: number; top: number };
};

type Named = { key: string; title: string };
export type Leaf = Named & ({ kind: 'task'; task: Task; waiters: Task[] } | { kind: 'material'; material: Material });
export type DeliveryBranch = Named & {
  kind: 'group'; delivery?: Deliverable; children: Leaf[]; waiters: Task[]; tasks: Task[];
};
export type PhaseBranch = Named & {
  kind: 'phase'; phase?: Milestone; index: number; current: boolean; children: DeliveryBranch[];
  progress?: string;
};
export type MapItem = PhaseBranch | DeliveryBranch | Leaf;
export const taskKey = (id: string) => 'task:' + id;
export const deliveryKey = (id: string) => 'delivery:' + id;

// 只建一次索引。交付物优先归组，缺失的阶段或交付物不应让任务从图上消失。
export function buildPanorama(project: Project, projects: Project[], tasks: Task[]) {
  const active = new Set(projects.filter(p => p.status !== 'done').map(p => p.id));
  const impacts = new Map<string, Task[]>();
  for (const task of tasks) {
    const on = task.waitingOn;
    if (!on || task.done || on.projectId !== project.id || (task.projectId && !active.has(task.projectId))) continue;
    const key = on.kind === 'task' ? taskKey(on.id) : deliveryKey(on.id);
    if (!impacts.has(key)) impacts.set(key, []);
    impacts.get(key)!.push(task);
  }
  const current = project.status === 'done' ? -1 : project.milestones.findIndex(m => !m.done);
  const phases: PhaseBranch[] = project.milestones.map((phase, index) => ({
    kind: 'phase', key: 'phase:' + phase.id, title: phaseName(phase.title), index, phase,
    current: index === current, children: [],
  }));
  const loose: PhaseBranch = { kind: 'phase', key: 'loose', title: '未分阶段', index: -1, current: false, children: [] };
  const byPhase = new Map(phases.map(branch => [branch.phase!.id, branch]));
  const materials = new Map(projectMaterials(project).map(m => [m.id, m]));
  const groups = new Map<string, DeliveryBranch>();
  function group(parent: PhaseBranch, key: string, delivery?: Deliverable) {
    const branch: DeliveryBranch = {
      kind: 'group', key, title: delivery?.title ?? '未关联交付物', delivery, tasks: [],
      children: [], waiters: impacts.get(key) ?? [],
    };
    groups.set(key, branch);
    parent.children.push(branch);
    return branch;
  }
  for (const delivery of project.deliverables) {
    const parent = byPhase.get(delivery.milestoneId ?? '') ?? loose;
    const branch = group(parent, deliveryKey(delivery.id), delivery);
    for (const ref of delivery.materialRefs) {
      const m = materials.get(ref.id);
      if (m) branch.children.push({ kind: 'material', key: JSON.stringify([delivery.id, m.id]),
        title: m.name, material: { ...m, evidence: ref.evidence } });
    }
  }
  for (const task of tasks) {
    if (task.projectId !== project.id) continue;
    const parent = byPhase.get(task.milestoneId ?? '') ?? loose;
    const free = 'free:' + parent.key;
    const branch = (task.deliverableId && groups.get(deliveryKey(task.deliverableId))) || groups.get(free) || group(parent, free);
    branch.tasks.push(task);
    const key = taskKey(task.id);
    branch.children.push({ kind: 'task', key, title: task.title, task, waiters: impacts.get(key) ?? [] });
  }
  if (loose.children.length) phases.push(loose);
  for (const phase of phases) {
    const deliveries = phase.children.filter(g => g.delivery);
    if (deliveries.length) phase.progress = deliveries.filter(g => g.delivery?.status === 'delivered').length + '/' + deliveries.length;
  }
  return phases;
}

export function taskRatio(tasks: Task[]) {
  const list = tasks.filter(countsForProgress);
  return list.length ? list.filter(t => t.done).length + '/' + list.length : '—';
}

export function initialBranches(phases: PhaseBranch[]) {
  const phase = phases.find(p => p.current) ?? phases.find(p => p.children.length);
  const group = phase?.children.find(g => g.delivery?.status === 'review') ??
    phase?.children.find(g => g.delivery && g.delivery.status !== 'delivered') ?? phase?.children[0];
  return [phase?.key, group?.key].filter((key): key is string => !!key);
}

export const waiting = (t: Task) => !t.done && !!t.waitingFor;

export function filterPanorama(phases: PhaseBranch[], filter: MapFilter, search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query && filter === 'all') return phases;
  const matches = (s: string) => s.toLocaleLowerCase().includes(query);
  return phases.flatMap(phase => {
    const children = phase.children.flatMap(group => {
      if (filter === 'review' && group.delivery?.status !== 'review') return [];
      const whole = matches(phase.title) || matches(group.title);
      const leaves = group.children.filter(leaf => {
        if (filter === 'waiting' && !(leaf.kind === 'task' && waiting(leaf.task))) return false;
        if (filter === 'impact' && !group.waiters.length && !(leaf.kind === 'task' && leaf.waiters.length)) return false;
        return whole || matches(leaf.title) || (leaf.kind === 'task' && matches(leaf.task.waitingFor ?? ''));
      });
      if (!leaves.length && (!whole || filter === 'waiting' || (filter === 'impact' && !group.waiters.length))) return [];
      return [{ ...group, children: leaves }];
    });
    return children.length || (filter === 'all' && matches(phase.title)) ? [{ ...phase, children }] : [];
  });
}
