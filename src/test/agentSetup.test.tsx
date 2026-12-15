import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentApiDetails } from '../components/AgentApiSettings';
import { checkAgentEnv, setupAgentClients, selfTestAgent, type AgentClientInfo, type AgentEnv } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';

vi.mock('../data/repository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../data/repository')>(),
  isTauriRuntime: () => true,
}));

vi.mock('../platform/agentService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../platform/agentService')>(),
  checkAgentEnv: vi.fn(),
  setupAgentClients: vi.fn(),
  selfTestAgent: vi.fn(),
}));

const dataDir = "/tmp/流沙 Test";
const bridgePath = "/Volumes/Local Apps/Sam's Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs";
const nodePath = '/Users/example/.nvm/versions/node/v24.19.0/bin/node';
const initialStore = useSandglassStore.getState();

function client(id: AgentClientInfo['id'], name: string, fields: Partial<AgentClientInfo> = {}): AgentClientInfo {
  return {
    id, name, configPath: `/Users/example/${id}/mcp.json`, installed: true,
    commandPath: null, setupBlocker: null,
    registered: false, stale: false, localOnly: [], registrations: [], ...fields,
  };
}

function openSettings(clients: AgentClientInfo[], overrides: Partial<AgentEnv> = {}) {
  vi.mocked(checkAgentEnv).mockResolvedValue({
    clients, bridgePath, dataDir, node: { path: nodePath, version: 'v24.19.0', ok: true }, ...overrides,
  });
  render(<AgentApiDetails />);
}

beforeEach(() => {
  useSandglassStore.setState({
    settings: { ...initialStore.settings, agentApiEnabled: true },
    agentAccess: { enabled: true, info: { port: 1234, generation: 1, configPath: 'test' }, error: null },
    agentAccessBusy: false,
  });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initialStore, true);
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('本地 Agent 接入', () => {
  it('桥文件相同但指向另一工作台时提示核对，不提供断开或重复登记', async () => {
    openSettings([client('cursor', 'Cursor', { registered: true, registrations: [{
      name: 'sandglass', configPath: '/tmp/cursor.json', project: null, section: 'mcpServers',
      stale: false, enabled: true, otherWorkspace: true,
    }] })]);
    expect(await screen.findByText('指向其他工作台')).toBeVisible();
    expect(screen.queryByRole('button', { name: /一键接入|断开/ })).toBeNull();
  });

  it('复制一个带真实路径的批量提示词，跳过未检测到的助手及只有配置的 CLI', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    openSettings([
      client('antigravity', 'Antigravity'),
      client('workbuddy', 'WorkBuddy'),
      client('pi', 'Pi', { commandPath: '/opt/homebrew/bin/pi' }),
      client('cursor', 'Cursor', { installed: false }),
      client('codex', 'Codex'),
    ]);
    const button = await screen.findByRole('button', { name: '复制配置提示词' });
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const [prompt] = writeText.mock.calls[0];
    expect(prompt).toContain(bridgePath);
    expect(prompt).toContain(`'--data-dir' '${dataDir}'`);
    expect(prompt).toContain(nodePath);
    expect(prompt).toContain('/Users/example/antigravity/mcp.json');
    expect(prompt).toContain('/Users/example/workbuddy/mcp.json');
    expect(prompt).toContain('信任');
    expect(prompt).toContain(`'/opt/homebrew/bin/pi' mcp add sandglass -- '${nodePath}'`);
    expect(prompt).toContain(`'${bridgePath.replace("'", `'"'"'`)}'`);
    expect(prompt).not.toMatch(/Cursor|Codex|\/Applications\/Sandglass\.app/);
    expect(await screen.findByText('已复制')).toBeInTheDocument();
  });

  it('旧版 Pi 显示升级提示，并且不提供不支持的命令', async () => {
    openSettings([client('pi', 'Pi', { commandPath: '/opt/homebrew/bin/pi', setupBlocker: 'Pi 0.73.0 需要升级到 0.99 或更高版本' })]);
    fireEvent.click(await screen.findByRole('button', { name: /Pi/ }));
    expect(await screen.findByText(/Pi 0\.73\.0 需要升级/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制配置提示词' })).not.toBeInTheDocument();
    expect(screen.queryByText(/mcp add sandglass/)).not.toBeInTheDocument();
  });

  it('冲突时只保留手动核对用的配置，不复制覆盖命令或批量提示词', async () => {
    openSettings([client('codex', 'Codex', { commandPath: '/bin/example', setupNote: '已存在同名服务' })]);
    fireEvent.click(await screen.findByRole('button', { name: /Codex/ }));
    expect(await screen.findByText('已存在同名服务')).toBeInTheDocument();
    expect(screen.getByText(/\[mcp_servers.sandglass\]/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /复制配置提示词|一键接入|断开/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/mcp add/)).not.toBeInTheDocument();
  });

  it('缺少随桌面应用打包的 MCP 桥时不给出默认路径', async () => {
    openSettings([client('workbuddy', 'WorkBuddy')], { bridgePath: '' });
    fireEvent.click(await screen.findByRole('button', { name: /WorkBuddy/ }));
    expect(screen.getByText(/找不到 MCP 桥/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制配置提示词' })).not.toBeInTheDocument();
    expect(screen.queryByText(/\/Applications\/Sandglass\.app/)).not.toBeInTheDocument();
  });

  it('仅批量登记可接入的助手，分别报告成功和冲突，不替助手确认授权', async () => {
    const cursor = client('cursor', 'Cursor', { setupAction: 'connect' });
    const codex = client('codex', 'Codex', { setupAction: 'connect' });
    const blocked = client('gemini', 'Gemini CLI', { setupNote: '已有同名服务' });
    openSettings([cursor, codex, blocked]);
    vi.mocked(setupAgentClients).mockResolvedValue({
      bridgePath, dataDir, node: { path: nodePath, version: 'v24', ok: true },
      clients: [
        { ...cursor, registered: true, setupAction: 'disconnect', setupResult: { ok: true, message: '已登记，请重启助手并按提示授权' } },
        { ...codex, setupAction: null, setupResult: { ok: false, message: '配置已变化' } },
        blocked,
      ],
    });
    fireEvent.click(await screen.findByRole('button', { name: /接入全部可用助手（2）/ }));
    expect(setupAgentClients).toHaveBeenCalledWith(['cursor', 'codex'], 'connect');
    expect(await screen.findByText(/Cursor · 已登记/)).toBeInTheDocument();
    expect(screen.getByText(/Codex · 配置已变化/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /一键接入 Gemini/ })).not.toBeInTheDocument();
    expect(selfTestAgent).not.toHaveBeenCalled();
  });

  it('接口关闭时仍可断开自己的登记，取消不会发起修改', async () => {
    const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    useSandglassStore.setState({
      settings: { ...initialStore.settings, agentApiEnabled: false }, requestConfirm: confirm, agentAccess: null,
    });
    openSettings([
      client('cursor', 'Cursor', { registered: true, setupAction: 'disconnect' }),
      client('codex', 'Codex', { registered: true, setupNote: '由用户维护' }),
    ]);
    expect(checkAgentEnv).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '查看或断开助手登记' }));
    const disconnect = await screen.findByRole('button', { name: '断开 Cursor' });
    expect(screen.queryByRole('button', { name: '断开 Codex' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '测试 MCP 桥' })).not.toBeInTheDocument();
    fireEvent.click(disconnect);
    await waitFor(() => expect(disconnect).toBeEnabled());
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true, confirmLabel: '断开' }));
    expect(setupAgentClients).not.toHaveBeenCalled();
    vi.mocked(setupAgentClients).mockResolvedValue({ bridgePath, dataDir, clients: [], node: { path: null, version: null, ok: false } });
    fireEvent.click(disconnect);
    await waitFor(() => expect(setupAgentClients).toHaveBeenCalledWith(['cursor'], 'disconnect'));
    expect(useSandglassStore.getState().settings.agentApiEnabled).toBe(false);
  });

  it('测试只报告桥接结果，单独登记仅发送 ID 与动作，失败不暴露原始错误', async () => {
    vi.mocked(selfTestAgent).mockResolvedValue({ ok: true, todoCount: 2, toolCount: 7, millis: 10, error: null });
    vi.mocked(setupAgentClients).mockRejectedValue(new Error('private-token'));
    openSettings([client('cursor', 'Cursor', { setupAction: 'connect' })]);
    fireEvent.click(await screen.findByRole('button', { name: '测试 MCP 桥' }));
    expect(await screen.findByText(/桥接正常，7 个工具/)).toBeInTheDocument();
    expect(screen.getByText('未登记')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '一键接入 Cursor' }));
    expect(setupAgentClients).toHaveBeenCalledWith(['cursor'], 'connect');
    expect(await screen.findByText(/未能确认登记结果/)).toBeInTheDocument();
    expect(screen.queryByText(/private-token|桥接正常/)).not.toBeInTheDocument();
  });
});
