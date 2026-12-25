import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { TeamView } from '../views/TeamView';
import { useSandglassStore } from '../store/useSandglassStore';

const relayMocks = vi.hoisted(() => ({
  read: vi.fn(),
  publish: vi.fn(),
  saveTask: vi.fn(),
}));

vi.mock('../platform/teamRelayClient', () => ({
  loadRelayConfig: () => null,
  saveRelayConfig: (config: unknown) => config,
  createRelaySourceId: () => 'src-test',
  relayClient: { read: relayMocks.read, publish: relayMocks.publish, saveTask: relayMocks.saveTask },
}));

const initial = useSandglassStore.getState();

beforeEach(() => {
  relayMocks.read.mockResolvedValue({
    workspace: 'team',
    sources: [{
      id: 'src-a', name: '服务器 A', updatedAt: Date.parse('2026-12-06T09:00:00Z'),
      fileRefs: [{ name: 'secret.txt', service: 'local', location: '/data/secret.txt' }],
      projects: [{
        id: 'p1', title: '论文项目', status: 'active', deadline: null,
        phases: [{ id: 'm1', title: '阶段1', start: '2026-12-01', end: '2026-12-10', done: false }],
        deliverables: [], tasks: [{ id: 't1', title: '写摘要', done: false, boardStatus: 'todo', priority: 'medium', dueDate: null, scheduledDate: null, subtasksDone: 0, subtasksTotal: 0 }],
      }],
    }],
    tasks: [{ id: 'team-1', title: '汇总周报', done: false, updatedAt: 1, clientId: 'src-a' }],
  });
  relayMocks.saveTask.mockImplementation(async (_config, task) => task);
  relayMocks.publish.mockResolvedValue(undefined);
  useSandglassStore.setState({ ...createSeedSnapshot(new Date(2026, 11, 6, 9)), phase: 'ready', persist: async () => {} });
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  vi.clearAllMocks();
});

describe('团队页', () => {
  it('连接中继后聚合显示节点进度和团队待办，文件位置不在页面展示', async () => {
    render(<TeamView />);
    fireEvent.change(screen.getByLabelText('中继地址'), { target: { value: 'http://127.0.0.1:8787' } });
    fireEvent.change(screen.getByLabelText('工作区'), { target: { value: 'team' } });
    fireEvent.change(screen.getByLabelText('节点名称'), { target: { value: '我的节点' } });
    fireEvent.change(screen.getByLabelText('访问令牌'), { target: { value: 'secret' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '连接' })); });

    expect(await screen.findByText('服务器 A')).toBeInTheDocument();
    expect(screen.getByText(/论文项目/)).toBeInTheDocument();
    expect(screen.getByText(/写摘要/)).toBeInTheDocument();
    expect(screen.getByText('汇总周报')).toBeInTheDocument();
    expect(screen.queryByText(/secret\.txt/)).toBeNull();
    expect(screen.queryByText(/\/data\/secret\.txt/)).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('加一条团队待办，所有人可见…'), { target: { value: '新团队任务' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '添加' })); });
    expect(relayMocks.saveTask).toHaveBeenCalledWith(expect.objectContaining({ workspace: 'team' }), expect.objectContaining({
      title: '新团队任务', done: false, clientId: 'src-test',
    }));
  });
});
