import { afterEach, expect, it, vi } from 'vitest';
import { handleAgentRequest } from '../platform/agentService';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { alsoUsedIn, setMaterialHomeDirectory } from '../domain/deliverables';
import { useSandglassStore } from '../store/useSandglassStore';

const seed = createSeedSnapshot();
const source = { ...seed.projects[0], id: 'a', title: '甲', status: 'active' as const, links: [],
  localPaths: [{ id: 'x', kind: 'file' as const, label: '原名', path: '~/work/spec' }] };
const other = { ...source, id: 'b', title: '乙',
  localPaths: [{ ...source.localPaths[0], id: 'y', label: '另一个名称', path: '/Users/test/work/spec/' }],
  deliverables: [{ ...source.deliverables[0], materialRefs: [{ id: 'y', evidence: true }] }] };
const initial = useSandglassStore.getState();
afterEach(() => { useSandglassStore.setState(initial, true); setMaterialHomeDirectory(null); });

it.each([
  ['~\\work\\report.txt', '~/work/report.txt'],
  ['//Users/demo/a\\b', '//Users/demo/a/b'],
])('Mac 上重新加载保留反斜杠原件 %s 与另一份交付证据', (first, second) => {
  setMaterialHomeDirectory('/Users/demo');
  const localPaths = [first, second].map((path, i) => ({ ...source.localPaths[0], id: String(i), path }));
  const materialRefs = [{ id: '1', evidence: true }];
  const project = { ...source, localPaths, deliverables: [{ ...source.deliverables[0], materialRefs }] };
  const reloaded = normalizeSnapshot({ ...seed, projects: [project] }).projects[0];
  expect(reloaded.localPaths).toEqual(localPaths);
  expect(reloaded.deliverables[0].materialRefs).toEqual(materialRefs);
});

it('归一化路径并区分项目与交付引用，排除本项目、不同路径和归档', () => {
  setMaterialHomeDirectory('/Users/test');
  const matches = alsoUsedIn([source, other, { ...other, id: 'archive', status: 'done' }], source.id, 'path', '~/work/spec');
  expect(matches.map(m => [m.projectId, m.kind])).toEqual([['b', 'project-material'], ['b', 'deliverable-material']]);
  expect(alsoUsedIn([source, other], source.id, 'file', '~/work/other')).toEqual([]);
});

it.each([true, false])('改位置后按选择同步引用并保留对方的名称和证据：%s', async (sync) => {
  setMaterialHomeDirectory('/Users/test');
  const confirm = vi.fn(async () => sync);
  useSandglassStore.setState({ projects: [source, other], requestConfirm: confirm, persist: async () => {} });
  const store = useSandglassStore.getState;
  const next = { ...source.localPaths[0], path: '~/v2', label: '新名称' };
  await store().updateProject(source.id, { localPaths: [next] });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('1 张交付卡把它作为验收依据') }));
  expect(store().projects[0].localPaths).toEqual([next]);
  expect(store().projects[1].localPaths[0]).toEqual({ ...other.localPaths[0], path: sync ? '~/v2' : other.localPaths[0].path });
  expect(store().projects[1].deliverables).toEqual(other.deliverables);
});

it('在交付卡编辑网址也能更新另一个项目的资料', async () => {
  const link = { id: 'web', kind: 'other' as const, label: '原件', url: 'https://example.org/' };
  const a = { ...source, links: [link] };
  const b = { ...other, links: [{ ...link, id: 'remote', label: '保留名称' }] };
  useSandglassStore.setState({ projects: [a, b], requestConfirm: async () => true, persist: async () => {} });
  await useSandglassStore.getState().updateDeliverable(a.id, a.deliverables[0].id, {
    materials: [{ kind: 'link', id: link.id, name: '新名称', value: 'https://example.org/v2' }],
  });
  expect(useSandglassStore.getState().projects[1].links[0]).toEqual({ ...b.links[0], url: 'https://example.org/v2' });
});

it.each(['add_deliverable', 'update_deliverable'])('Agent %s 在共享路径确认前返回，后续读取可以继续', async method => {
  setMaterialHomeDirectory('/Users/test');
  useSandglassStore.setState({ projects: [source, other], persist: async () => {}, flushPersist: async () => {} });
  const store = useSandglassStore.getState;
  const result = await handleAgentRequest(method, {
    project_id: source.id, title: '新名称',
    ...(method === 'update_deliverable' && { deliverable_id: source.deliverables[0].id }),
    materials: [{ id: 'x', kind: 'file', name: '资料', value: '~/new' }],
  });
  try {
    expect(result).toMatchObject({ pending: true });
    expect(store().projects[0].localPaths[0].path).toBe('~/work/spec');
    await handleAgentRequest('get_today', {});
    expect(store().confirmDialog).toBeTruthy();
    store().resolveConfirm(true);
    await vi.waitFor(() => expect(store().projects.map(p => p.localPaths[0].path)).toEqual(['~/new', '~/new']));
  } finally { store().resolveConfirm(false); }
});
