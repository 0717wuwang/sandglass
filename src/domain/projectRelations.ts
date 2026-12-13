import { materialKey, projectMaterials, type Material } from './deliverables';
import { indexWaits } from './waiting';
import type { Project, Task } from './types';

type Dependency = { task: Task; target: NonNullable<Task['waitingOn']>; title: string };
type Shared = { material: Material; deliveryId?: string };
export type ProjectRelation = { project: Project; needs: Dependency[]; supplies: Dependency[]; shared: Shared[] };

/** 只展开中心项目的一跳关系。共用按材料地址去重，不按引用它的交付卡数量计数。 */
export function projectRelations(center: Project, projects: Project[], tasks: Task[], waits = indexWaits(projects, tasks)) {
  if (center.status === 'done') return [];
  const live = projects.filter(p => p.status !== 'done');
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
  for (const node of waits.values()) {
    if (node.kind !== 'task' || !node.target) continue;
    const task = node.item;
    const target = task.waitingOn!;
    if (!task.projectId || task.projectId === target.projectId) continue;
    const outgoing = task.projectId === center.id;
    if (!outgoing && target.projectId !== center.id) continue;
    const peer = peers.get(outgoing ? target.projectId : task.projectId);
    if (!peer) continue;
    (outgoing ? peer.needs : peer.supplies).push({ task, target, title: node.target.item.title });
  }
  return [...peers.values()].filter(p => p.needs.length || p.supplies.length || p.shared.length);
}
