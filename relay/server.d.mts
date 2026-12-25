export function createRelayServer(options: { token: string; dataDir: string }): (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>;

export function startRelay(options: {
  port?: number;
  token: string;
  dataDir: string;
  host?: string;
}): Promise<{ port: number; url: string; close: () => Promise<void> }>;
