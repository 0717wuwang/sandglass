import { materialKey, projectMaterials, type Material } from './deliverables';
import type { Project, Task } from './types';

type Dependency = { task: Task; target: NonNullable<Task['waitingOn']>; title: string };
type Shared = { material: Material; deliveryId?: string };
export type ProjectRelation = { project: Project; needs: Dependency[]; supplies: Dependency[]; shared: Shared[] };

/** 只展开中心项目的一跳关系。共用按材料地址去重，不按引用它的交付卡数量计数。 */
export function projectRelations(center: Project, projects: Project[], tasks: Task[]) {
  if (center.status === 'done') return [];
  const live = projects.filter(p => p.status !== 'done');
  const byId = new Map(live.map(p => [p.id, p]));
  const peers = new Map<string, ProjectRelation>();
  const ownKeys = new Set(projectMaterials(center).map(m => materialKey(m.kind, m.value)));
  for (const project of live) {
    if (project.id === center.id) continue;
    const shared = new Map<string, Shared>();
    const source = new Map<string, string>();
    for (const d of project.deliverables) for (const ref of d.materialRefs) source.set(ref.id, d.id);
    for (const material of projectMaterials(project)) {
      const key = materialKey(material.kind, material.value);
      if (ownKeys.has(key) && !shared.has(key)) shared.set(key, { material, deliveryId: source.get(material.id) });
    }
    peers.set(project.id, { project, shared: [...shared.values()], needs: [], supplies: [] });
  }
  const byTask = new Map(tasks.map(t => [t.id, t]));
  for (const task of tasks) {
    const target = task.waitingOn;
    if (!target || task.done || !task.projectId || task.projectId === target.projectId) continue;
    const outgoing = task.projectId === center.id;
    if (!outgoing && target.projectId !== center.id) continue;
    const peer = peers.get(outgoing ? target.projectId : task.projectId);
    if (!peer) continue;
    const item = target.kind === 'task' ? byTask.get(target.id) :
      byId.get(target.projectId)?.deliverables.find(d => d.id === target.id);
    if (!item || ('done' in item ? item.done || item.projectId !== target.projectId : item.status === 'delivered')) continue;
    (outgoing ? peer.needs : peer.supplies).push({ task, target, title: item.title });
  }
  return [...peers.values()].filter(p => p.needs.length || p.supplies.length || p.shared.length);
}
