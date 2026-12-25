export interface RelayMcpOptions {
  url?: string;
  workspace?: string;
  token?: string;
  clientId?: string;
  envFile?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export interface RelayMcp {
  config: { url: string; workspace: string; token: string; clientId: string };
  listTools(): { name: string; description: string; inputSchema: Record<string, unknown> }[];
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  handleMessage(msg: { id?: number | string; method?: string; params?: Record<string, unknown> }): Promise<Record<string, unknown> | null>;
}

export function resolveConfig(options?: RelayMcpOptions): { url: string; workspace: string; token: string; clientId: string };
export function createRelayMcp(options?: RelayMcpOptions): RelayMcp;
export function startRelayMcp(options?: RelayMcpOptions): void;
