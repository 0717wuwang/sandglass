import { readFileSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  resolve: { alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }] },
  plugins: [react(), tailwindcss(), {
    name: 'local-pdf-assets',
    apply: 'build',
    generateBundle() {
      // 离线读取中文映射表、标准字体和扫描页解码器，保留上游许可证。
      this.emitFile({ type: 'asset', fileName: 'pdf/LICENSE', source: readFileSync('node_modules/pdfjs-dist/LICENSE') });
      for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
        const src = 'node_modules/pdfjs-dist/' + dir;
        for (const name of readdirSync(src)) {
          if (dir === 'wasm' && !name.startsWith('LICENSE') && !name.endsWith('_nowasm_fallback.js')) continue;
          this.emitFile({ type: 'asset', fileName: 'pdf/' + dir + '/' + name, source: readFileSync(src + '/' + name) });
        }
      }
    },
  }],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 1430,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // 悬浮小球窗口单独一个入口（2.7.7 U7）
    rollupOptions: {
      input: { main: 'index.html', orb: 'orb.html' },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
