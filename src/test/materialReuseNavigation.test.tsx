import { deliverableMaterials } from '../domain/deliverables';
import { ResourceList } from '../views/projects/ResourceList';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { MaterialReuse } from '../views/projects/MaterialReuse';
import { useSandglassStore } from '../store/useSandglassStore';

const initial = useSandglassStore.getState();
afterEach(() => { cleanup(); useSandglassStore.setState(initial, true); });
it('修改外链类型会同步交付材料，并保留网址和引用', async () => {
  const link = { id: 'ref', kind: 'doc' as const, label: '实验记录', url: 'https://example.org/report' };
  const p = { ...createSeedSnapshot().projects[0], links: [link] };
  const delivery = { ...p.deliverables[0], materialRefs: [{ id: link.id, evidence: true }] };
  useSandglassStore.setState({ projects: [{ ...p, deliverables: [delivery] }], persist: async () => {} });
  render(<ResourceList project={p} kind="links" />);
  fireEvent.click(screen.getByRole('button', { name: '编辑：实验记录' }));
  expect(screen.getByRole('button', { name: '文档' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '论文' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })); });
  const saved = useSandglassStore.getState().projects[0];
  expect(saved.links[0]).toEqual({ ...link, kind: 'paper' });
  expect(deliverableMaterials(saved, delivery)[0]).toMatchObject({ linkKind: 'paper', evidence: true });
});

it('按项目计数，点浮层里的项目能打开资料与设置并带上返回位置', () => {
  const p = createSeedSnapshot().projects[0];
  const projects = ['A', 'B', 'C'].map(title => ({
    ...p, id: title, title, status: 'active' as const,
    localPaths: [{ id: 'm', kind: 'file' as const, path: '/work/paper', label: '资料' }],
    deliverables: [{ ...p.deliverables[0], materialRefs: [{ id: 'm', evidence: false }] }],
  }));
  useSandglassStore.setState({ projects, view: 'projects', selectedProjectId: 'A' });
  render(<MaterialReuse projectId="A" kind="file" value="/work/paper" origin={{ label: 'A', projectTarget: { kind: 'context' } }} />);
  fireEvent.click(screen.getByRole('button', { name: '也用于 2 个项目' }));
  fireEvent.click(screen.getByRole('button', { name: 'C' }));
  expect(useSandglassStore.getState()).toMatchObject({ selectedProjectId: 'C', pendingProjectTarget: { kind: 'context' }, backStack: [{ projectId: 'A', projectTarget: { kind: 'context' } }] });
});

it('目标项目仅在交付卡里使用资料时定位到该卡的材料行', () => {
  const p = createSeedSnapshot().projects[0];
  useSandglassStore.setState({ projects: [{ ...p, id: 'B', title: '乙', status: 'active',
    links: [], localPaths: [{ id: 'm', path: '/work/paper', label: '资料', kind: 'file', deliverableOnly: true }],
    deliverables: [{ ...p.deliverables[0], id: 'card', materialRefs: [{ id: 'm', evidence: false }] }],
  }] });
  render(<MaterialReuse projectId="A" kind="file" value="/work/paper" origin={{ label: '甲' }} />);
  fireEvent.click(screen.getByRole('button', { name: '也用于 乙' }));
  expect(useSandglassStore.getState().pendingProjectTarget).toEqual({ kind: 'deliverable', id: 'card', sourceId: 'm' });
});

it('共享路径冲突指出项目并保留草稿，重试只改这里', async () => {
  const file = { id: 'm', kind: 'file' as const, label: '旧名', path: '/old' };
  const a = { ...createSeedSnapshot().projects[0], status: 'active' as const, localPaths: [file] };
  const b = { ...a, id: 'b', title: '乙项目', localPaths: [file, { ...file, id: 'n', path: '/new' }] };
  let sync = true;
  useSandglassStore.setState({ projects: [a, b], persist: async () => {}, requestConfirm: async () => sync });
  render(<ResourceList project={a} kind="localPaths" />);
  fireEvent.click(screen.getByLabelText('编辑：旧名'));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '新名' } });
  fireEvent.change(screen.getByLabelText('路径'), { target: { value: '/new' } });
  const submit = () => act(async () => { fireEvent.click(screen.getByText('保存')); });
  await submit();
  expect(useSandglassStore.getState().toast).toContain('乙项目');
  expect(screen.getByLabelText('路径')).toHaveValue('/new');
  expect(useSandglassStore.getState().projects[0].localPaths[0]).toEqual(file);
  sync = false;
  await submit();
  expect(screen.queryByLabelText('路径')).toBeNull();
  expect(useSandglassStore.getState().projects.map(p => p.localPaths[0].label)).toEqual(['新名', '旧名']);
});
