// 打包展示站首屏点阵主视觉引擎：src/components/hero/engines.ts → site/hero-engine.js
// 零 React 依赖，直接复用应用本体的物理渲染（流沙 / 潮汐 / 星轨 / 松林）。
import { build } from 'esbuild';

await build({
  entryPoints: [new URL('../src/components/hero/engines.ts', import.meta.url).pathname],
  outfile: new URL('../site/hero-engine.js', import.meta.url).pathname,
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'SandglassHero',
  target: 'es2020',
  banner: { js: '// 流沙 · Sandglass 点阵主视觉引擎（由 scripts/build-site-hero.mjs 生成）' },
  legalComments: 'none',
  logLevel: 'warning',
});
console.log('site/hero-engine.js built');
