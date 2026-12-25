// 团队中继服务：只保存 Sandglass 的进度投影与团队共享待办，不保存/转发磁盘文件内容。
// 零依赖，单文件部署：RELAY_TOKEN=... RELAY_PORT=8787 RELAY_DATA_DIR=./relay-data node relay/server.mjs
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_BODY = 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const WS_ID = /^[A-Za-z0-9_-]{1,64}$/;

class RelayError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const text = (value, name, max) => {
  if (typeof value !== 'string' || !value.trim()) throw new RelayError(400, `${name} 不能为空`);
  const out = value.trim();
  if (out.length > max) throw new RelayError(400, `${name} 太长（最多 ${max} 字）`);
  return out;
};
const idOf = (value, name) => {
  if (typeof value !== 'string' || !SAFE_ID.test(value)) throw new RelayError(400, `${name} 不合法`);
  return value;
};
const timestamp = (value, name = 'updatedAt') => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new RelayError(400, `${name} 要是非负数字`);
  return Math.floor(value);
};
const sameSecret = (given, expected) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new RelayError(413, '请求体太大（最多 1 MB）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const data = raw ? JSON.parse(raw) : {};
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not object');
        resolve(data);
      } catch {
        reject(new RelayError(400, '请求体要是 JSON 对象'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function validateSource(body) {
  const name = text(body.name, 'name', 80);
  const updatedAt = timestamp(body.updatedAt);
  if (!Array.isArray(body.projects) || body.projects.length > 500) throw new RelayError(400, 'projects 要是数组（最多 500 项）');
  for (const p of body.projects) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.title !== 'string') {
      throw new RelayError(400, '项目缺少 id 或标题');
    }
  }
  const fileRefs = body.fileRefs ?? [];
  if (!Array.isArray(fileRefs) || fileRefs.length > 2000) throw new RelayError(400, 'fileRefs 要是数组（最多 2000 项）');
  for (const f of fileRefs) {
    if (!f || typeof f !== 'object' || typeof f.name !== 'string' || typeof f.service !== 'string' || typeof f.location !== 'string') {
      throw new RelayError(400, '文件引用只记录 name / service / location');
    }
  }
  return { name, updatedAt, projects: body.projects, fileRefs };
}

function validateTask(taskId, body) {
  return {
    id: taskId,
    title: text(body.title, 'title', 200),
    done: body.done === true,
    updatedAt: timestamp(body.updatedAt),
    clientId: idOf(body.clientId, 'clientId'),
  };
}

const newer = (incoming, existing) =>
  !existing ||
  incoming.updatedAt > existing.updatedAt ||
  (incoming.updatedAt === existing.updatedAt && incoming.clientId >= existing.clientId);

export function createRelayServer({ token, dataDir }) {
  if (!token || typeof token !== 'string') throw new RelayError(500, '缺少 RELAY_TOKEN');
  if (!dataDir || typeof dataDir !== 'string') throw new RelayError(500, '缺少 RELAY_DATA_DIR');
  let ready = null;
  const cache = new Map();

  const ensureDir = () => (ready ??= mkdir(dataDir, { recursive: true }));

  async function load(ws) {
    await ensureDir();
    if (cache.has(ws)) return cache.get(ws);
    let state = { sources: {}, tasks: {} };
    try {
      const raw = await readFile(join(dataDir, `workspace-${ws}.json`), 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        state = {
          sources: parsed.sources && typeof parsed.sources === 'object' ? parsed.sources : {},
          tasks: parsed.tasks && typeof parsed.tasks === 'object' ? parsed.tasks : {},
        };
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw new RelayError(500, '读取中继数据失败');
    }
    cache.set(ws, state);
    return state;
  }

  async function persist(ws, state) {
    await ensureDir();
    const target = join(dataDir, `workspace-${ws}.json`);
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(state), 'utf8');
    await rename(tmp, target);
  }

  async function handler(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
      });
      return res.end();
    }
    try {
      const url = new URL(req.url ?? '/', 'http://relay.local');
      if (url.pathname === '/health' && req.method === 'GET') return sendJson(res, 200, { ok: true });
      const auth = req.headers.authorization ?? '';
      const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!sameSecret(given, token)) throw new RelayError(401, '令牌不对');
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] !== 'api' || parts[1] !== 'workspaces' || !parts[2]) throw new RelayError(404, '没有这个接口');
      const ws = parts[2];
      if (!WS_ID.test(ws)) throw new RelayError(400, '工作区 id 不合法');
      const state = await load(ws);

      if (parts.length === 3 && req.method === 'GET') {
        return sendJson(res, 200, {
          workspace: ws,
          sources: Object.values(state.sources).sort((a, b) => b.updatedAt - a.updatedAt),
          tasks: Object.values(state.tasks).sort((a, b) => b.updatedAt - a.updatedAt),
        });
      }
      if (parts.length === 5 && parts[3] === 'sources' && req.method === 'PUT') {
        const sourceId = idOf(parts[4], 'sourceId');
        const source = { id: sourceId, ...validateSource(await readBody(req)) };
        const existing = state.sources[sourceId];
        if (existing && existing.updatedAt > source.updatedAt) {
          return sendJson(res, 409, { error: '中继上已有更新的版本，请刷新后再发布', source: existing });
        }
        state.sources[sourceId] = source;
        await persist(ws, state);
        return sendJson(res, 200, { sourceId, updatedAt: source.updatedAt });
      }
      if (parts.length === 5 && parts[3] === 'tasks' && req.method === 'PUT') {
        const taskId = idOf(parts[4], 'taskId');
        const task = validateTask(taskId, await readBody(req));
        const existing = state.tasks[taskId];
        if (!newer(task, existing)) {
          return sendJson(res, 409, { error: '已有更新的修改，请刷新后再试', task: existing });
        }
        state.tasks[taskId] = task;
        await persist(ws, state);
        return sendJson(res, 200, task);
      }
      throw new RelayError(404, '没有这个接口');
    } catch (err) {
      const status = err instanceof RelayError ? err.status : 500;
      sendJson(res, status, { error: err instanceof RelayError ? err.message : '中继内部错误' });
    }
  }

  return handler;
}

export async function startRelay({ port = 8787, token, dataDir, host = '127.0.0.1' }) {
  const handler = createRelayServer({ token, dataDir });
  const server = http.createServer((req, res) => { void handler(req, res); });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  const port = Number(process.env.RELAY_PORT ?? 8787);
  const host = process.env.RELAY_HOST ?? '0.0.0.0';
  startRelay({
    port,
    host,
    token: process.env.RELAY_TOKEN ?? '',
    dataDir: process.env.RELAY_DATA_DIR ?? './relay-data',
  }).then(({ url }) => {
    console.log(`Sandglass relay listening on ${url}`);
  }).catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
