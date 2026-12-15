import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentApiDetails } from '../components/AgentApiSettings';
import { checkAgentEnv, type AgentClientInfo, type AgentEnv } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';

vi.mock('../data/repository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../data/repository')>(),
  isTauriRuntime: () => true,
}));

vi.mock('../platform/agentService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../platform/agentService')>(),
  checkAgentEnv: vi.fn(),
}));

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
    clients, bridgePath, node: { path: nodePath, version: 'v24.19.0', ok: true }, ...overrides,
  });
  render(<AgentApiDetails />);
}

beforeEach(() => {
  useSandglassStore.setState({ settings: { ...initialStore.settings, agentApiEnabled: true } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initialStore, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('本地 Agent 接入', () => {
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

  it('缺少随桌面应用打包的 MCP 桥时不给出默认路径', async () => {
    openSettings([client('workbuddy', 'WorkBuddy')], { bridgePath: '' });
    fireEvent.click(await screen.findByRole('button', { name: /WorkBuddy/ }));
    expect(screen.getByText(/找不到 MCP 桥/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制配置提示词' })).not.toBeInTheDocument();
    expect(screen.queryByText(/\/Applications\/Sandglass\.app/)).not.toBeInTheDocument();
  });
});
