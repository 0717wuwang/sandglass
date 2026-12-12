import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectTemplateDialog } from '../views/projects/ProjectTemplateDialog';
import { normalizeSnapshot } from '../data/normalize';
import { buildPanorama } from '../domain/panorama';
import { arrange } from '../views/projects/panorama/layout';
import { isTaskOrder } from '../views/tasks/taskOrder';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetModules();
  localStorage.clear();
});

it('老版 WebKit 能加载既有主题、读取排序和排布侧向树', () => {
  const seed = createSeedSnapshot();
  const own = Object.getOwnPropertyDescriptor(Object, 'hasOwn')!;
  const at = Object.getOwnPropertyDescriptor(Array.prototype, 'at')!;
  try {
    Reflect.deleteProperty(Object, 'hasOwn');
    Reflect.deleteProperty(Array.prototype, 'at');
    const restored = normalizeSnapshot(seed);
    expect(restored.settings.motif).toBe(seed.settings.motif);
    expect(isTaskOrder('due')).toBe(true);
    expect(isTaskOrder('toString')).toBe(false);
    const phases = buildPanorama(restored.projects[0], restored.projects, restored.tasks);
    expect(arrange(phases, new Set(), 'side', 800).boxes.length).toBeGreaterThan(0);
  } finally {
    Object.defineProperty(Object, 'hasOwn', own);
    Object.defineProperty(Array.prototype, 'at', at);
  }
});

it('缺少 structuredClone 的首次启动、2.8.1 快照迁移与深复制', async () => {
  vi.resetModules();
  vi.stubGlobal('structuredClone', undefined);
  const { sandglassRepository } = await import('../data/repository');
  const { DEFAULT_PROJECT_TEMPLATES, normalizeTemplates, phasesFromTemplate } = await import('../domain/projectTemplates');
  const { createSeedSnapshot } = await import('../data/seed');
  const first = await sandglassRepository.load();
  localStorage.setItem('sandglass.snapshot.v3', JSON.stringify({ projects: [{ id: 'old', title: '旧项目' }], settings: {
    projectTemplates: [{ id: 'general', name: '通用长期项目', phases: [{ title: '核心目标落地与复盘', days: 15 }] }],
  } }));
  const migrated = await sandglassRepository.load();
  expect(migrated.projects[0].id).toBe('old');
  for (const templates of [first.settings.projectTemplates, migrated.settings.projectTemplates, normalizeTemplates(null)]) {
    expect(templates).toEqual(DEFAULT_PROJECT_TEMPLATES);
    templates[0].phases[0].title = '编辑副本';
    templates[0].phases[0].deliverables![0] = '副本交付物';
    expect(DEFAULT_PROJECT_TEMPLATES[0].phases[0]).toMatchObject({ title: '文献调研与选题', deliverables: ['相关工作笔记'] });
  }
  const rows = phasesFromTemplate(DEFAULT_PROJECT_TEMPLATES[0], '2028-01-01');
  rows[0].deliverables![0] = '编辑排期副本';
  expect(DEFAULT_PROJECT_TEMPLATES[0].phases[0].deliverables).toEqual(['相关工作笔记']);
  expect(createSeedSnapshot().settings.projectTemplates).toEqual(DEFAULT_PROJECT_TEMPLATES);
});

it.each([false, true])('缺少 Array.at 时选择模板能看到创建或追加预览，追加=%s', (appending) => {
  const seed = createSeedSnapshot();
  useSandglassStore.setState(seed);
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const at = Object.getOwnPropertyDescriptor(Array.prototype, 'at')!;
  try {
    Reflect.deleteProperty(Array.prototype, 'at');
    render(<ProjectTemplateDialog project={appending ? seed.projects[0] : undefined} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '阶段模板' }));
    fireEvent.click(screen.getByRole('option', { name: /系统开发交付/ }));
    expect(screen.getByRole('region', { name: '模板预览' })).toHaveTextContent('5 个阶段 · 5 个交付物 · 0 项任务');
  } finally {
    Object.defineProperty(Array.prototype, 'at', at);
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});
