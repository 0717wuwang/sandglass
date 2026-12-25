/**
 * 流沙团队中继的 MCP 服务（stdio，零依赖）。
 * 环境变量：
 *   RELAY_URL=https://host/sandglass/relay
 *   RELAY_WORKSPACE=team
 *   RELAY_TOKEN=...            （或 RELAY_ENV_FILE=/data/sandglass-relay/relay.env）
 *   RELAY_CLIENT_ID=mcp-host   （可选，默认 mcp-<hostname>）
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const SERVER_INFO = { name: 'sandglass-relay', title: '流沙 · 团队中继', version: '1.0.0' };
const INSTRUCTIONS = [
  '流沙（Sandglass）团队中继的只读进度与团队共享待办接口。',
  '中继只保存项目进度投影和团队共享待办；不包含笔记、专注记录、文件内容或本地路径展示。',
  '规则：先用 get_team_workspace 读取现有团队待办和项目进度，再决定新增或更新；不要猜测 task_id。',
  '团队待办按最后写入时间生效；更新时保留原 task_id，用 update_team_task 改标题或完成状态。',
].join('\n');

const TOOLS = [
  {
    name: 'get_team_workspace',
    description: '读取团队中继里的所有节点项目进度投影和团队共享待办（可按完成状态筛选待办）。',
    inputSchema: {
      type: 'object',
      properties: {
        include_done: { type: 'boolean', description: '是否包含已完成的团队待办，默认 true' },
      },
    },
  },
  {
    name: 'add_team_task',
    description: '新增一条团队共享待办；所有人连接同一工作区都能看到。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '待办标题（最多 200 字）' },
        done: { type: 'boolean', description: '是否直接标为已完成，默认 false' },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_team_task',
    description: '更新团队共享待办的标题或完成状态；task_id 先用 get_team_workspace 查询。',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: '团队待办 id' },
        title: { type: 'string', description: '新标题（最多 200 字）' },
        done: { type: 'boolean', description: 'true = 完成，false = 取消完成' },
      },
      required: ['task_id'],
    },
  },
];

function readEnvFile(path) {
  if (!path) return {};
  try {
    const out = {};
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveConfig(options = {}) {
  const env = options.env ?? process.env;
  const fileEnv = readEnvFile(options.envFile ?? env.RELAY_ENV_FILE);
  const pick = (key) => (env[key] ?? fileEnv[key] ?? '').trim();
  const url = (options.url ?? pick('RELAY_URL')).replace(/\/+$/, '');
  const workspace = options.workspace ?? (pick('RELAY_WORKSPACE') || 'team');
  const token = options.token ?? pick('RELAY_TOKEN');
  const rawClient = options.clientId ?? (pick('RELAY_CLIENT_ID') || `mcp-${hostname()}`);
  const clientId = rawClient.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 80) || 'mcp-client';
  return { url, workspace, token, clientId };
}

const titleOf = (value) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('title 不能为空');
  const out = value.trim();
  if (out.length > 200) throw new Error('title 太长（最多 200 字）');
  return out;
};

export function createRelayMcp(options = {}) {
  const config = resolveConfig(options);
  const fetchImpl = options.fetchImpl ?? fetch;

  async function request(method, path = '', body) {
    if (!config.url || !config.token) {
      throw new Error('中继 MCP 未配置：需要 RELAY_URL、RELAY_WORKSPACE、RELAY_TOKEN（或 RELAY_ENV_FILE）');
    }
    let timer;
    try {
      const res = await Promise.race([
        fetchImpl(`${config.url}/api/workspaces/${encodeURIComponent(config.workspace)}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${config.token}`,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('连接中继超时')), 15_000);
        }),
      ]);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `中继返回 ${res.status}`);
      return data;
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function listWorkspace(args = {}) {
    const data = await request('GET');
    const includeDone = args.include_done !== false;
    const tasks = (Array.isArray(data?.tasks) ? data.tasks : [])
      .filter((task) => includeDone || !task.done)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const sources = (Array.isArray(data?.sources) ? data.sources : []).map((source) => ({
      id: source.id,
      name: source.name,
      updatedAt: source.updatedAt,
      projects: Array.isArray(source.projects) ? source.projects : [],
    }));
    return { workspace: data?.workspace ?? config.workspace, tasks, sources };
  }

  async function addTask(args = {}) {
    const title = titleOf(args.title);
    if (args.done !== undefined && typeof args.done !== 'boolean') throw new Error('done 要是 true 或 false');
    const id = `team-${randomUUID().slice(0, 8)}`;
    const task = { title, done: args.done === true, updatedAt: Date.now(), clientId: config.clientId };
    await request('PUT', `/tasks/${encodeURIComponent(id)}`, task);
    return { id, ...task };
  }

  async function updateTask(args = {}) {
    const id = typeof args.task_id === 'string' ? args.task_id.trim() : '';
    if (!id) throw new Error('缺少 task_id');
    if (args.title === undefined && args.done === undefined) throw new Error('至少修改 title 或 done');
    if (args.done !== undefined && typeof args.done !== 'boolean') throw new Error('done 要是 true 或 false');
    const workspace = await request('GET');
    const existing = (Array.isArray(workspace?.tasks) ? workspace.tasks : []).find((task) => task.id === id);
    if (!existing) throw new Error(`找不到团队待办：${id}（先用 get_team_workspace 查 id）`);
    const task = {
      title: args.title !== undefined ? titleOf(args.title) : existing.title,
      done: args.done !== undefined ? args.done : existing.done,
      updatedAt: Math.max(Date.now(), (existing.updatedAt ?? 0) + 1),
      clientId: config.clientId,
    };
    await request('PUT', `/tasks/${encodeURIComponent(id)}`, task);
    return { id, ...task };
  }

  async function callTool(name, args = {}) {
    const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    if (name === 'get_team_workspace') return listWorkspace(input);
    if (name === 'add_team_task') return addTask(input);
    if (name === 'update_team_task') return updateTask(input);
    throw new Error(`没有这个工具：${name}`);
  }

  async function handleMessage(msg) {
    const { id, method, params = {} } = msg ?? {};
    if (id === undefined) return null;
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') {
      return reply({
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    if (method === 'ping') return reply({});
    if (method === 'tools/list') return reply({ tools: TOOLS });
    if (method === 'tools/call') {
      try {
        const data = await callTool(String(params.name ?? ''), params.arguments ?? {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true });
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  return { config, listTools: () => TOOLS, callTool, handleMessage };
}

export function startRelayMcp(options = {}) {
  const mcp = createRelayMcp(options);
  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const rl = createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    void mcp.handleMessage(msg).then((reply) => { if (reply) send(reply); });
  });
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) startRelayMcp();
