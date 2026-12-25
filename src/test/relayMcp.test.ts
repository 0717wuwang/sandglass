import { afterAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startRelay } from '../../relay/server.mjs';
import { createRelayMcp, resolveConfig } from '../../relay/mcp.mjs';

const tempRoot = join(process.cwd(), '.test-tmp');
let relays: Awaited<ReturnType<typeof startRelay>>[] = [];
const dirs: string[] = [];

async function relay() {
  await mkdir(tempRoot, { recursive: true });
  const dataDir = await mkdtemp(join(tempRoot, 'relay-mcp-'));
  dirs.push(dataDir);
  const server = await startRelay({ port: 0, token: 'mcp-secret', dataDir });
  relays.push(server);
  return { ...server, dataDir };
}

afterAll(async () => {
  await Promise.all(relays.map((r) => r.close()));
  relays = [];
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('团队中继 MCP', () => {
  it('提供工作区读取、新增与更新团队待办', async () => {
    const server = await relay();
    const mcp = createRelayMcp({ url: `${server.url}/`, workspace: 'team', token: 'mcp-secret', clientId: 'mcp-test' });
    expect(mcp.listTools().map((t) => t.name)).toEqual(['get_team_workspace', 'add_team_task', 'update_team_task']);
    await expect(mcp.callTool('get_team_workspace')).resolves.toEqual({ workspace: 'team', tasks: [], sources: [] });

    const added = await mcp.callTool('add_team_task', { title: '整理团队周报' }) as { id: string; title: string; done: boolean };
    expect(added).toMatchObject({ title: '整理团队周报', done: false, clientId: 'mcp-test' });
    const updated = await mcp.callTool('update_team_task', { task_id: added.id, done: true }) as { done: boolean; title: string };
    expect(updated).toMatchObject({ title: '整理团队周报', done: true });

    const workspace = await mcp.callTool('get_team_workspace', { include_done: false }) as { tasks: unknown[] };
    expect(workspace.tasks).toEqual([]);
    const all = await mcp.callTool('get_team_workspace') as { tasks: { id: string; done: boolean }[] };
    expect(all.tasks).toMatchObject([{ id: added.id, done: true }]);
    await expect(mcp.callTool('update_team_task', { task_id: 'missing', done: true })).rejects.toThrow('找不到团队待办');
    await expect(mcp.callTool('update_team_task', { task_id: added.id })).rejects.toThrow('至少修改');
    await expect(mcp.callTool('add_team_task', { title: '   ' })).rejects.toThrow('title 不能为空');
  });

  it('JSON-RPC initialize/tools/list/tools/call 与从 env 文件读取令牌', async () => {
    const server = await relay();
    await mkdir(tempRoot, { recursive: true });
    const envDir = await mkdtemp(join(tempRoot, 'relay-env-'));
    dirs.push(envDir);
    const envFile = join(envDir, 'relay.env');
    await writeFile(envFile, 'RELAY_TOKEN=mcp-secret\n', 'utf8');
    const config = resolveConfig({ url: `${server.url}`, workspace: 'team', envFile, env: {}, clientId: 'mcp-env' });
    expect(config.clientId).toBe('mcp-env');
    const mcp = createRelayMcp({ url: `${server.url}`, workspace: 'team', envFile, env: {}, clientId: 'mcp-env' });
    expect(await mcp.handleMessage({ id: 1, method: 'initialize', params: {} })).toMatchObject({
      jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'sandglass-relay' } },
    });
    expect(await mcp.handleMessage({ id: 2, method: 'tools/list' })).toMatchObject({ result: { tools: expect.any(Array) } });
    const call = await mcp.handleMessage({ id: 3, method: 'tools/call', params: { name: 'add_team_task', arguments: { title: '来自 MCP' } } }) as { result: { content: { text: string }[] } };
    expect(call.result.content[0].text).toContain('来自 MCP');
    expect(await mcp.handleMessage({ id: 4, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 4, result: {} });
    expect(await mcp.handleMessage({ method: 'notifications/initialized' })).toBeNull();
  });

  it('缺少令牌时给出配置错误', async () => {
    const mcp = createRelayMcp({ url: 'https://relay.example.com/sandglass/relay', workspace: 'team', env: {} });
    await expect(mcp.callTool('get_team_workspace')).rejects.toThrow('RELAY_TOKEN');
  });
});
