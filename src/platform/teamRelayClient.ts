import { normalizeRelayConfig, type RelayConfig, type TeamProjection, type TeamTask, type TeamWorkspace } from '../domain/teamRelay';

/** 中继地址和令牌只存本机偏好，不进备份快照；避免被导出文件带走。 */
const CONFIG_KEY = 'sandglass.team.relay';

export function loadRelayConfig(): RelayConfig | null {
  try {
    const raw = window.localStorage.getItem(CONFIG_KEY);
    return normalizeRelayConfig(raw ? JSON.parse(raw) : null);
  } catch {
    return null;
  }
}

export function saveRelayConfig(config: RelayConfig): RelayConfig | null {
  const normalized = normalizeRelayConfig(config);
  if (!normalized) return null;
  window.localStorage.setItem(CONFIG_KEY, JSON.stringify(normalized));
  return normalized;
}

export function createRelaySourceId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `src-${crypto.randomUUID().slice(0, 8)}`;
  return `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function request<T>(config: RelayConfig, path: string, init?: RequestInit): Promise<T> {
  if (!normalizeRelayConfig(config)) throw new Error('请先填写中继地址、工作区和令牌');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${config.url.replace(/\/+$/, '')}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${config.token}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const data = await res.json().catch(() => null) as (T & { error?: string }) | null;
    if (!res.ok) throw new Error(data?.error || `中继返回 ${res.status}`);
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('连接中继超时，请检查地址');
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
  }
}

export const relayClient = {
  async read(config: RelayConfig): Promise<TeamWorkspace> {
    return request<TeamWorkspace>(config, `/api/workspaces/${encodeURIComponent(config.workspace)}`);
  },

  async publish(config: RelayConfig, projection: TeamProjection): Promise<void> {
    await request(config, `/api/workspaces/${encodeURIComponent(config.workspace)}/sources/${encodeURIComponent(config.sourceId)}`, {
      method: 'PUT',
      body: JSON.stringify(projection),
    });
  },

  async saveTask(config: RelayConfig, task: TeamTask): Promise<TeamTask> {
    return request<TeamTask>(config, `/api/workspaces/${encodeURIComponent(config.workspace)}/tasks/${encodeURIComponent(task.id)}`, {
      method: 'PUT',
      body: JSON.stringify(task),
    });
  },
};
