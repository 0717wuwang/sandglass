// 打包 MCP 桥：mcp/server.ts → dist-mcp/sandglass-mcp.mjs（单文件，无依赖，Node 18+ 可直接运行）
// 用法：npm run build:mcp（npm run build 会顺带执行）
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
await build({
  entryPoints: [fileURLToPath(new URL('../mcp/server.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('../dist-mcp/sandglass-mcp.mjs', import.meta.url)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  define: { __APP_VERSION__: JSON.stringify(version) },
  banner: { js: '#!/usr/bin/env node\n// 流沙 · Sandglass MCP 桥（由 scripts/build-mcp.mjs 生成）' },
  legalComments: 'none',
  logLevel: 'warning',
});
console.log(`dist-mcp/sandglass-mcp.mjs (v${version})`);
