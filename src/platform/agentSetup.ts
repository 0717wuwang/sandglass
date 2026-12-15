import { isWindows } from './system';
import type { AgentClientInfo, AgentEnv } from './agentService';

function shellQuote(value: string): string {
  if (isWindows) return `'${value.replaceAll("'", "''")}'`;
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

export function setupFor(client: AgentClientInfo, env: AgentEnv): { hint: string; text: string; language: 'sh' | 'powershell' | 'toml' | 'json' } | null {
  const { node, bridgePath } = env;
  if (!client.installed || client.setupBlocker || !node.ok || !node.path || !bridgePath) return null;
  const bridgeCommand = `${shellQuote(node.path)} ${shellQuote(bridgePath)}`;
  const cli = (hint: string, args: string) => client.commandPath
    ? {
        hint: isWindows ? `在 PowerShell 中执行。${hint}` : hint,
        text: `${isWindows ? '& ' : ''}${shellQuote(client.commandPath)} ${args} ${bridgeCommand}`,
        language: isWindows ? 'powershell' as const : 'sh' as const,
      }
    : null;
  const json = (afterSave: string) => ({
    hint: `将登记合并到 ${client.configPath}。${afterSave}`,
    text: JSON.stringify({ mcpServers: { sandglass: { command: node.path, args: [bridgePath] } } }, null, 2),
    language: 'json' as const,
  });

  switch (client.id) {
    case 'claude-code': {
      const name = client.registrations.find((entry) => entry.project !== null && entry.enabled && !entry.stale)?.name ?? 'sandglass';
      return cli('在终端登记到 Claude Code 的用户范围', `mcp add --scope user ${shellQuote(name)} --`);
    }
    case 'codex':
      if (isWindows && !client.commandPath) {
        return {
          hint: `将下方配置合并到 ${client.configPath}，保留其他设置`,
          text: `[mcp_servers.sandglass]\ncommand = ${JSON.stringify(node.path)}\nargs = [${JSON.stringify(bridgePath)}]`,
          language: 'toml',
        };
      }
      return cli('在终端登记到 Codex 的用户范围', 'mcp add sandglass --');
    case 'opencode':
      return cli('OpenCode 2 使用下方命令。OpenCode 1 运行 opencode mcp add，选择全局登记和本地服务器，输入下方 Node 和桥接文件路径', 'mcp add sandglass --global --');
    case 'pi':
      return cli('在终端登记到 Pi 的用户范围，已有会话可运行 /reload 后在 /mcp 查看', 'mcp add sandglass --');
    case 'antigravity':
      return json('保存后在 MCP Servers → Manage MCP Servers 刷新或重新打开 Antigravity');
    case 'workbuddy':
      return json('保存后在 WorkBuddy 的自定义连接器中查找 sandglass，按界面提示点「信任」');
    case 'gemini':
    case 'claude-desktop':
    case 'cursor':
      return json('保存后重新打开助手');
  }
}

export function setupPrompt(env: AgentEnv): string | null {
  const targets = env.clients.flatMap((client) => {
    const setup = setupFor(client, env);
    if (!setup) return [];
    return [`### ${client.name}\n用户配置：${client.configPath}\n${setup.hint}\n\`\`\`${setup.language}\n${setup.text}\n\`\`\``];
  });
  if (!targets.length) return null;

  return [
    '请在本机为下列已检测到的 AI 助手接入流沙 Sandglass 的本地 MCP。请实际执行配置，并在最后逐个汇报结果。',
    `Node：${env.node.path}\nMCP 桥：${env.bridgePath}`,
    '1. 先核验 Node 可执行、MCP 桥存在，并重新确认每个助手已安装及其实际用户配置位置。如果缺少权限、助手或原生 MCP 支持，请跳过该项并说明。请保留现有的应用和依赖版本。',
    '2. 逐个在用户范围登记。执行命令前先检查版本和用户范围。对于 JSON，合并到顶层 mcpServers；文件不存在时可按该助手的规则创建。保留其他服务器、设置和目录范围登记。遇到无法解析的配置或同名的其他服务时，跳过并汇报。',
    '3. 已有效登记的流沙服务可保留。若流沙路径失效，只更新原有用户登记里的 Node 或桥接路径，保留原有名称和启用状态。需要信任、启用或重启的项目，请告诉我在哪里操作。',
    '4. 核对登记结果。如果当前会话能调用流沙，可用只读工具 get_today 验证连通性；请汇报验证是否通过，无需粘贴任务内容或访问令牌。',
    ...targets,
  ].join('\n\n');
}
