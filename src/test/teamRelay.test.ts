import { afterAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createSeedSnapshot } from '../data/seed';
import { buildTeamProjection, normalizeRelayConfig, sourceProgress } from '../domain/teamRelay';
import { startRelay } from '../../relay/server.mjs';

const tempRoot = join(process.cwd(), '.test-tmp');
let relays: Awaited<ReturnType<typeof startRelay>>[] = [];
const dirs: string[] = [];

async function relay(token = 'secret-token') {
  await mkdir(tempRoot, { recursive: true });
  const dataDir = await mkdtemp(join(tempRoot, 'relay-'));
  dirs.push(dataDir);
  const server = await startRelay({ port: 0, token, dataDir });
  relays.push(server);
  return { ...server, dataDir };
}

afterAll(async () => {
  await Promise.all(relays.map((r) => r.close()));
  relays = [];
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('团队进度投影', () => {
  it('只带项目进度、待办和文件位置引用，不带笔记、专注、复盘、设置', () => {
    const snapshot = createSeedSnapshot(new Date(2026, 11, 6, 9));
    const projection = buildTeamProjection(snapshot, '实验机', 123);
    expect(projection).toMatchObject({ name: '实验机', updatedAt: 123 });
    expect(projection.projects.map((p) => p.id)).toEqual(snapshot.projects.map((p) => p.id));
    expect(projection.fileRefs.length).toBe(snapshot.projects.reduce((n, p) => n + p.localPaths.length, 0));
    const raw = JSON.stringify(projection);
    expect(raw).not.toContain('focusSessions');
    expect(raw).not.toContain('dailyReviews');
    expect(raw).not.toContain('"notes"');
    expect(raw).not.toContain('"localPaths"');
    if (projection.fileRefs[0]) {
      expect(Object.keys(projection.fileRefs[0]).sort()).toEqual(['location', 'name', 'service']);
      expect(projection.fileRefs[0].service).toBe('local');
    }
    expect(projection.projects[0].tasks[0]).not.toHaveProperty('notes');
    expect(projection.projects[0].tasks[0]).toHaveProperty('subtasksDone');
  });

  it('配置校验拒绝非 http 地址与非法工作区/节点 id', () => {
    expect(normalizeRelayConfig({ url: 'ftp://x', workspace: 'team', token: 't', sourceId: 's' })).toBeNull();
    expect(normalizeRelayConfig({ url: 'http://127.0.0.1:8787/', workspace: 'a/b', token: 't', sourceId: 's' })).toBeNull();
    expect(normalizeRelayConfig({ url: 'http://127.0.0.1:8787/', workspace: 'team', token: 't', sourceId: 's' })).toEqual({
      url: 'http://127.0.0.1:8787', workspace: 'team', token: 't', sourceName: '我的节点', sourceId: 's',
    });
    expect(normalizeRelayConfig({ url: 'https://103.236.99.249/sandglass/relay/', workspace: 'team', token: 't', sourceId: 's' })?.url)
      .toBe('https://103.236.99.249/sandglass/relay');
  });

  it('聚合计数来自节点发布的阶段、交付物和待办', () => {
    const snapshot = createSeedSnapshot(new Date(2026, 11, 6, 9));
    const source = { id: 'src-1', ...buildTeamProjection(snapshot, '节点', 1) };
    const p = sourceProgress(source);
    expect(p.phasesTotal).toBeGreaterThan(0);
    expect(p.totalTasks).toBeGreaterThan(0);
    expect(p.deliverablesTotal).toBeGreaterThan(0);
  });
});

describe('团队中继服务', () => {
  it('校验令牌、聚合多个节点，并按 LWW 处理团队待办', async () => {
    const server = await relay();
    const ws = `${server.url}/api/workspaces/team`;
    const headers = { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' };
    expect((await fetch(`${server.url}/api/workspaces/team`)).status).toBe(401);
    expect((await fetch(ws, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);

    const snapshot = createSeedSnapshot(new Date(2026, 11, 6, 9));
    const projection = buildTeamProjection(snapshot, '服务器 A', 100);
    const putSource = (name: string, id: string, updatedAt: number) =>
      fetch(`${ws}/sources/${id}`, { method: 'PUT', headers, body: JSON.stringify({ ...projection, name, updatedAt }) });
    expect((await putSource('服务器 A', 'src-a', 100)).status).toBe(200);
    expect((await putSource('服务器 B', 'src-b', 200)).status).toBe(200);
    expect((await putSource('旧版本', 'src-a', 50)).status).toBe(409);

    const sourceList = await (await fetch(ws, { headers })).json() as { sources: { id: string; name: string }[]; tasks: unknown[] };
    expect(sourceList.sources.map((s) => s.name)).toEqual(['服务器 B', '服务器 A']);
    expect(sourceList.tasks).toEqual([]);

    const task = { title: '团队待办', done: false, updatedAt: 1000, clientId: 'src-a' };
    expect((await fetch(`${ws}/tasks/team-1`, { method: 'PUT', headers, body: JSON.stringify(task) })).status).toBe(200);
    const done = await fetch(`${ws}/tasks/team-1`, { method: 'PUT', headers, body: JSON.stringify({ ...task, done: true, updatedAt: 2000, clientId: 'src-b' }) });
    expect(await done.json()).toMatchObject({ id: 'team-1', title: '团队待办', done: true });
    const stale = await fetch(`${ws}/tasks/team-1`, { method: 'PUT', headers, body: JSON.stringify({ ...task, done: false, updatedAt: 1500, clientId: 'src-a' }) });
    expect(stale.status).toBe(409);

    const after = await (await fetch(ws, { headers })).json() as { tasks: { done: boolean }[] };
    expect(after.tasks).toMatchObject([{ id: 'team-1', done: true }]);
  });

  it('非法请求体被拒绝，且重启后从数据目录恢复', async () => {
    const server = await relay();
    const headers = { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' };
    const bad = await fetch(`${server.url}/api/workspaces/team/sources/src-a`, {
      method: 'PUT', headers, body: JSON.stringify({ name: 'x', updatedAt: 1, projects: [{ nope: true }] }),
    });
    expect(bad.status).toBe(400);
    const ok = await fetch(`${server.url}/api/workspaces/team/tasks/t1`, {
      method: 'PUT', headers, body: JSON.stringify({ title: '保留', done: false, updatedAt: 5, clientId: 'c1' }),
    });
    expect(ok.status).toBe(200);
    await server.close();
    relays = relays.filter((r) => r !== server);
    const again = await startRelay({ port: 0, token: 'secret-token', dataDir: server.dataDir });
    relays.push(again);
    const state = await (await fetch(`${again.url}/api/workspaces/team/tasks`, { headers })).json();
    expect(state).toBeTruthy();
    const restored = await (await fetch(`${again.url}/api/workspaces/team`, { headers })).json() as { tasks: unknown[] };
    expect(restored.tasks).toMatchObject([{ id: 't1', title: '保留' }]);
  });
});
