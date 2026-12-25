import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import type { Project, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';

const seed = createSeedSnapshot();
const store = useSandglassStore.getState;
const initial = store();
const a: Project = { ...seed.projects[0], id: 'a', title: '主项目', status: 'active', links: [], resumeNote: '',
  localPaths: [{ id: 'file', kind: 'file', label: '样本表', path: '/tmp/data.csv' }],
  milestones: ['调研', '实验', '汇报'].map((title, i) => ({ ...seed.projects[0].milestones[0], id: 'm' + i, title, done: i === 0 })),
  deliverables: ['调研记录', '实验记录', '完整主表', '答辩稿'].map((title, i) => ({
    ...seed.projects[0].deliverables[0], title, id: 'd' + i, milestoneId: 'm' + [0, 1, 1, 2][i],
    status: i === 0 ? 'delivered' : i === 2 ? 'review' : 'in_progress',
    criteria: [{ id: 'c', title: '核对通过', checkedOn: null }], materialRefs: i > 1 ? [{ id: 'file', evidence: true }] : [],
  })),
};
const b: Project = { ...a, id: 'b', title: '上游', localPaths: [], deliverables: [
  { ...a.deliverables[0], id: 'upstream', status: 'review', title: '数据集', materialRefs: [] },
] };
const task: Task = { ...seed.tasks[0], id: 't', title: '发布表格', projectId: a.id, done: false, boardStatus: 'review', subtasks: [],
  milestoneId: 'm1', deliverableId: 'd2', waitingFor: null, waitingOn: null, recurrence: 'none' };
const blocked: Task = { ...task, id: 't2', title: '等另一组实验', waitingFor: '数据集',
  waitingOn: { kind: 'deliverable', projectId: b.id, id: 'upstream' } };
const downstream: Task = { ...task, id: 'other', title: '同步数据', projectId: b.id, deliverableId: null,
  waitingFor: task.title, scheduledDate: '2030-01-01', waitingOn: { kind: 'task', projectId: a.id, id: task.id } };

beforeEach(() => {
  useSandglassStore.setState({ ...seed, phase: 'ready', projects: [a, b], notes: [], tasks: [task, blocked, downstream],
    view: 'projects', selectedProjectId: a.id, pendingProjectTarget: { kind: 'tab', tab: 'board', phase: 'all' }, persist: async () => {}, flushPersist: async () => {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

async function enter() {
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  click('全景');
  return screen.findByRole('region', { name: '全景画布' }, { timeout: 4000 });
}

export { a, b, blocked, click, downstream, enter, store, task };
