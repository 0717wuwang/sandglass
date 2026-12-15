import { writingField } from './writing';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { TelemetryView } from '../views/TelemetryView';

const initial = useSandglassStore.getState();
afterEach(async () => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  await useSandglassStore.getState().flushPersist(true);
  useSandglassStore.setState(initial, true);
});

it('写当日复盘，换页签用项目、状态和交付物搜索档案，再回来仍可续写', async () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const seed = createSeedSnapshot();
  const projects = seed.projects.slice(0, 2).map((p, i) => ({
    ...p,
    title: ['开发', '论文'][i],
    milestones: [{ ...p.milestones[0], title: ['功能验收', '初稿'][i], date: '2026-12-12', summary: ['交互已确认', '等待校对'][i], done: i === 0 }],
    deliverables: [{ ...p.deliverables[0], milestoneId: p.milestones[0].id, title: ['隔离备份', '写作提纲'][i] }],
  }));
  useSandglassStore.setState({ ...seed, projects, phase: 'ready' });
  render(<TelemetryView />);
  (await writingField('收获')).write('完成了验证');
  fireEvent.click(screen.getByRole('tab', { name: '数据' }));
  expect(screen.getByRole('heading', { name: '24 小时专注分布' })).toBeVisible();
  fireEvent.keyDown(screen.getByRole('tab', { name: '数据' }), { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: '2026 年 12 月' })).toBeVisible();
  expect(screen.getAllByRole('article')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '已结束' }));
  expect(within(screen.getByRole('article')).getByText('交互已确认')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  fireEvent.click(screen.getByRole('combobox', { name: '筛选项目' }));
  fireEvent.click(screen.getByRole('option', { name: '论文' }));
  const search = screen.getByRole('searchbox', { name: '搜索档案' });
  fireEvent.change(search, { target: { value: '写作提纲' } });
  expect(within(screen.getByRole('article')).getByText('等待校对')).toBeVisible();
  fireEvent.change(search, { target: { value: '隔离备份' } });
  expect(screen.queryByRole('article')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '复盘' }));
  expect((await writingField('收获')).text).toBe('完成了验证');
});

it('只有交付物时提示入档条件，填写阶段总结后能按交付物名称搜索', () => {
  const seed = createSeedSnapshot();
  const p = seed.projects[0], m = { ...p.milestones[0], done: false, summary: '' };
  const project = { ...p, milestones: [m], deliverables: [{ ...p.deliverables[0], milestoneId: m.id, title: '最终实验数据表' }] };
  useSandglassStore.setState({ ...seed, projects: [project] });
  render(<TelemetryView />);
  fireEvent.click(screen.getByRole('tab', { name: '档案' }));
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.getByText('填写阶段总结或结束阶段后，可在这里查看档案')).toBeVisible();
  act(() => useSandglassStore.setState({ projects: [{ ...project, milestones: [{ ...m, summary: '阶段初步结论' }] }] }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索档案' }), { target: { value: '最终实验数据表' } });
  expect(within(screen.getByRole('article')).getByText('阶段初步结论')).toBeVisible();
});
