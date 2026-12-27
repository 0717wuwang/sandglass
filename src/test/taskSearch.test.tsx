import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { AllTasksView } from '../views/tasks/AllTasksView';

const seed = createSeedSnapshot(new Date(2026, 11, 20, 10));
const base = { ...seed.tasks[0], done: false, boardStatus: 'todo' as const, personalTodoLane: null };
const initial = useSandglassStore.getState();

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
});

it('任务视图可按任务名称搜索，清空筛选恢复全部', () => {
  useSandglassStore.setState({
    ...seed,
    tasks: [
      { ...base, id: 'a', title: '写论文摘要' },
      { ...base, id: 'b', title: '阅读材料' },
      { ...base, id: 'c', title: '论文答辩准备' },
    ],
    persist: vi.fn(async () => {}),
  });
  render(<AllTasksView />);
  expect(screen.getAllByRole('button', { name: /^(写论文摘要|阅读材料|论文答辩准备)$/ })).toHaveLength(3);
  const search = screen.getByLabelText('搜索任务名称');
  fireEvent.change(search, { target: { value: '论文' } });
  expect(screen.getByText('写论文摘要')).toBeVisible();
  expect(screen.getByText('论文答辩准备')).toBeVisible();
  expect(screen.queryByText('阅读材料')).toBeNull();
  fireEvent.change(search, { target: { value: '不存在' } });
  expect(screen.getByText('没有符合条件的任务')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
  expect(screen.getByText('阅读材料')).toBeVisible();
});
