import { useMemo } from 'react';
import type { Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';

/** 最近一批解除等待的任务。重新等待、完成、删除或归档后立即移出。 */
export function useReleasedTasks(projectId?: string, scope?: Task[]) {
  const release = useSandglassStore(s => s.lastRelease);
  const projects = useSandglassStore(s => s.projects);
  const tasks = useSandglassStore(s => s.tasks);
  return useMemo(() => {
    if (!release) return [];
    const ids = new Set(release.ids);
    const live = new Set(projects.filter(p => p.status !== 'done').map(p => p.id));
    return (scope ?? tasks).filter(t => ids.has(t.id) && !t.done && !t.waitingFor && (!t.projectId || live.has(t.projectId))
      && (!projectId || release.projectId === projectId || t.projectId === projectId));
  }, [release, projectId, projects, tasks, scope]);
}
