// 由 docs/guide.md 生成展示站的 site/guide.html（应用内「使用指南」读的是同一份文件）
// 用法：npm run build:guide
import { readFileSync, writeFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const root = new URL('..', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const md = readFileSync(new URL('docs/guide.md', root), 'utf8');

const sections = md
  .split(/^## /m)
  .slice(1)
  .map((block, i) => {
    const nl = block.indexOf('\n');
    return { id: `s${i + 1}`, title: block.slice(0, nl).trim(), body: block.slice(nl + 1).trim() };
  });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const render = (body) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, body));

const toc = sections.map((s) => `          <li><a href="#${s.id}">${esc(s.title)}</a></li>`).join('\n');
const content = sections
  .map((s) => `        <section class="g-sec" id="${s.id}">\n          <h2>${esc(s.title)}</h2>\n          ${render(s.body)}\n        </section>`)
  .join('\n');

const html = `<!doctype html>
<!-- 本文件由 scripts/build-guide.mjs 从 docs/guide.md 生成，请改源文件后运行 npm run build:guide -->
<html lang="zh-CN" data-motif="sandglass">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>使用指南 · 流沙 Sandglass</title>
  <meta name="description" content="流沙 · Sandglass 使用指南：核心概念、一天怎么用、专注、项目与阶段、复盘与周报、菜单栏与提醒、快捷键、数据与备份、常见问题。">
  <link rel="icon" type="image/png" href="img/favicon.png">
  <link rel="stylesheet" href="style.css?v=3.0.0">
</head>
<body>
  <header>
    <div class="wrap">
      <a class="brand" href="./"><img src="img/app-icon.png" alt="">流沙 · Sandglass</a>
      <nav>
        <a href="./#features">功能</a>
        <a href="guide.html" aria-current="page">指南</a>
        <a href="changelog.html">更新日志</a>
        <a href="./#install">下载</a>
        <a class="gh" href="https://github.com/Zhong0118/sandglass">GitHub</a>
      </nav>
    </div>
  </header>

  <main class="wrap guide">
    <aside class="g-toc">
      <div class="eyebrow">使用指南</div>
      <ol>
${toc}
      </ol>
    </aside>
    <article class="g-body">
      <h1 class="g-title">使用指南</h1>
      <p class="sub">适用于流沙 v${version}。在应用侧栏底部打开「使用指南」，或按 ⌘K 搜「指南」。</p>
${content}
    </article>
  </main>

  <footer>
    <div class="wrap">
      <span>有问题或建议？<a href="https://github.com/Zhong0118/sandglass/issues/new">在 GitHub 提一个 issue</a></span>
      <span>MIT License · <a href="https://github.com/Zhong0118/sandglass">GitHub</a></span>
    </div>
  </footer>
  <script src="theme.js?v=3.0.0"></script>
</body>
</html>
`;

writeFileSync(new URL('site/guide.html', root), html);
console.log(`site/guide.html: ${sections.length} 节`);
