/**
 * 流沙 · Sandglass 的 MCP 桥（stdio）。给 Claude Code、Codex 等本地 Agent 用。
 *
 * - 应用开着并且在设置里打开了「本地 Agent 接口」：读写都交给应用（数据最新，写入和界面操作走同一条路）。
 * - 接口开着但应用没运行：以只读方式读取最近保存的快照。
 * - 接口关着：读写均不可用。
 *
 * 构建：node scripts/build-mcp.mjs → dist-mcp/sandglass-mcp.mjs（打包进 App 的 Resources/mcp/）
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { runAgentRead } from '../src/domain/agentApi';
import { AGENT_INSTRUCTIONS, AGENT_TOOLS, AGENT_WRITE_METHODS } from '../src/domain/agentTools';
import { normalizeSnapshot } from '../src/data/normalize';
import { setMaterialHomeDirectory } from '../src/domain/deliverables';

setMaterialHomeDirectory(homedir());

const appData = process.platform === 'win32'
  ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  : join(homedir(), 'Library', 'Application Support');
// 由当前安装实例生成的登记显式指定目录。原有无参登记仍兼容环境变量和默认位置。
const explicitDir = process.argv[2] === '--data-dir' ? process.argv[3] ?? '' : undefined;
if (explicitDir !== undefined && !isAbsolute(explicitDir)) throw new Error('请重新登记流沙的本机数据目录');
const DATA_DIR = explicitDir ?? process.env.SANDGLASS_DATA_DIR ?? join(appData, 'com.sandglass.workbench');
const AGENT_FILE = join(DATA_DIR, 'agent.json');
const ACCESS_FILE = join(DATA_DIR, 'agent-access');
const DB_FILE = join(DATA_DIR, 'sandglass.db');
const LIVE_ONLY = process.env.SANDGLASS_MCP_LIVE_ONLY === '1';

type Args = Record<string, unknown>;
const TOOLS = AGENT_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

class AppNotRunning extends Error {}

function requireAccess() {
  let enabled = false;
  try {
    enabled = readFileSync(ACCESS_FILE, 'utf8') === 'enabled';
  } catch {
    // 未初始化、不可读取时都按关闭处理。
  }
  if (!enabled) throw new Error('流沙的「本地 Agent 接口」是关着的。需要的话在流沙的 设置 → 本地 Agent（MCP）里打开它。');
}

function agentConfig(): { port: number; token: string; pid: number } | null {
  if (!existsSync(AGENT_FILE)) return null;
  try {
    const cfg = JSON.parse(readFileSync(AGENT_FILE, 'utf8'));
    process.kill(cfg.pid, 0); // 进程不在了会抛错
    return cfg;
  } catch {
    return null;
  }
}

let client: string | undefined;
async function callApp(method: string, args: Args): Promise<unknown> {
  const cfg = agentConfig();
  if (!cfg) throw new AppNotRunning();
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${cfg.port}/rpc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, args, client }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AppNotRunning();
  }
  const body = (await res.json()) as { ok: boolean; data?: unknown; error?: string };
  if (!res.ok || body.ok !== true) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body.data;
}

async function readSnapshotFromDb(): Promise<string> {
  if (!existsSync(DB_FILE)) throw new Error(`没找到流沙的数据库：${DB_FILE}`);
  const query = "SELECT value FROM sandglass_kv WHERE key = 'snapshot'";
  if (process.platform === 'win32') {
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major < 22 || (major === 22 && minor < 13) || (major === 23 && minor < 6)) {
      throw new Error('Windows 离线读取需要 Node 22.13+ 或 23.6+，也可以打开流沙后重试。');
    }
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(DB_FILE, { readOnly: true });
    try {
      const row = db.prepare(query).get();
      return typeof row?.value === 'string' ? row.value : '';
    } finally {
      db.close();
    }
  }
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/sqlite3',
      ['-readonly', DB_FILE, query],
      { maxBuffer: 256 * 1024 * 1024 },
      (err, stdout) => (err ? reject(new Error(`读取数据库失败：${err.message}`)) : resolve(stdout)),
    );
  });
}

async function runTool(name: string, args: Args): Promise<{ data: unknown; note?: string }> {
  if (!TOOLS.some((t) => t.name === name)) throw new Error(`没有这个工具：${name}`);
  requireAccess();
  const isWrite = AGENT_WRITE_METHODS.includes(name);
  try {
    const data = await callApp(name, args);
    requireAccess();
    return { data };
  } catch (err) {
    if (!(err instanceof AppNotRunning)) throw err;
    if (LIVE_ONLY) throw new Error('无法实时连接流沙，请确认流沙正在运行并已开启本地 Agent 接口。');
    if (isWrite) {
      throw new Error('写入需要流沙正在运行，并且打开了「本地 Agent 接口」（设置 → 本地 Agent（MCP））。');
    }
  }
  requireAccess();
  const raw = await readSnapshotFromDb();
  requireAccess();
  if (!raw.trim()) throw new Error('数据库里还没有数据：先打开一次流沙。');
  const snap = normalizeSnapshot(JSON.parse(raw));
  return { data: runAgentRead(snap, name, args), note: '（流沙没在运行：以上是最近一次保存的内容，只读）' };
}

/* ---------------- MCP stdio：每行一条 JSON-RPC ---------------- */

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function onMessage(msg: { id?: number | string; method?: string; params?: Record<string, unknown> }) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // 通知，不用回
  const reply = (result: unknown) => send({ jsonrpc: '2.0', id, result });
  switch (method) {
    case 'initialize': {
      const info = params.clientInfo as { name?: unknown } | undefined;
      client = typeof info?.name === 'string' ? info.name.slice(0, 80) : undefined;
      return reply({
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'sandglass', title: '流沙 · Sandglass', version: __APP_VERSION__ },
        instructions: AGENT_INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = String(params.name ?? '');
      const args = (params.arguments as Args) ?? {};
      try {
        const { data, note } = await runTool(name, args);
        const text = JSON.stringify(data, null, 2) + (note ? `\n${note}` : '');
        return reply({ content: [{ type: 'text', text }] });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true });
      }
    }
    default:
      return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  void onMessage(msg);
});
