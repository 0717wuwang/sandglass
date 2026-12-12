// 由 CHANGELOG.md 生成展示站的 site/changelog.html（发版只需改 CHANGELOG.md，部署时会重新生成）
// 用法：npm run build:changelog
import { readFileSync, writeFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const root = new URL('..', import.meta.url);
const raw = readFileSync(new URL('CHANGELOG.md', root), 'utf8');

// 文末的链接定义（[2.7.3]: https://…）拆出来当版本链接，正文里不再出现
const refs = new Map();
const md = raw
  .split('\n')
  .filter((line) => {
    const m = line.match(/^\[([^\]]+)\]:\s*(\S+)\s*$/);
    if (m) refs.set(m[1], m[2]);
    return !m;
  })
  .join('\n');

const versions = md
  .split(/^## /m)
  .slice(1)
  .map((block) => {
    const nl = block.indexOf('\n');
    const head = block.slice(0, nl).trim();
    const body = block.slice(nl + 1).trim();
    // 「[2.7.3] - 2026-11-29」或「1.x — 科研工作台 macOS 移植版（2026-08）」
    const m = head.match(/^\[([^\]]+)\]\s*-\s*(\S+)$/);
    const version = m ? m[1] : head.split(/\s+/)[0];
    const date = m ? m[2] : (head.match(/（([^）]+)）/)?.[1] ?? '');
    const note = m ? '' : head.replace(/^\S+\s*[—-]\s*/, '').replace(/（[^）]+）$/, '');
    return { version, date, note, body, url: refs.get(version) ?? null };
  })
  // 「未发布」还没发版，不放到展示站
  .filter((v) => !v.version.startsWith('[未发布') && v.version !== '未发布');

const latest = versions[0];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const render = (body) =>
  renderToStaticMarkup(
    createElement(Markdown, { remarkPlugins: [remarkGfm], components: { a: (p) => createElement('a', { ...p, rel: 'noopener' }) } }, body),
  );
const idOf = (v) => `v${v.version.replace(/[^0-9A-Za-z]+/g, '-')}`;

const toc = versions
  .map(
    (v) =>
      `          <li><a href="#${idOf(v)}"><span>${esc(v.version.startsWith('1.x') ? v.version : `v${v.version}`)}</span><time>${esc(v.date)}</time></a></li>`,
  )
  .join('\n');

const content = versions
  .map((v) => {
    const label = v.version.startsWith('1.x') ? v.version : `v${v.version}`;
    const title = v.url ? `<a href="${esc(v.url)}">${esc(label)}</a>` : esc(label);
    const tag = v === latest ? ' <span class="cl-latest">最新</span>' : '';
    const note = v.note ? `<span class="cl-note">${esc(v.note)}</span>` : '';
    return `        <section class="g-sec cl-sec" id="${idOf(v)}">
          <h2>${title}${tag}</h2>
          <div class="cl-meta"><time>${esc(v.date)}</time>${note}</div>
          ${render(v.body)}
        </section>`;
  })
  .join('\n');

const html = `<!doctype html>
<!-- 本文件由 scripts/build-changelog.mjs 从 CHANGELOG.md 生成，请改源文件后运行 npm run build:changelog -->
<html lang="zh-CN" data-motif="sandglass">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>更新日志 · 流沙 Sandglass</title>
  <meta name="description" content="流沙 · Sandglass 每个版本的新增、改进与修复。最新版本 v${esc(latest.version)}（${esc(latest.date)}）。">
  <link rel="icon" type="image/png" href="img/favicon.png">
  <link rel="stylesheet" href="style.css?v=3.0.0">
</head>
<body>
  <header>
    <div class="wrap">
      <a class="brand" href="./"><img src="img/app-icon.png" alt="">流沙 · Sandglass</a>
      <nav>
        <a href="./#features">功能</a>
        <a href="guide.html">指南</a>
        <a href="changelog.html" aria-current="page">更新日志</a>
        <a href="./#install">下载</a>
        <a class="gh" href="https://github.com/Zhong0118/sandglass">GitHub</a>
      </nav>
    </div>
  </header>

  <main class="wrap guide">
    <aside class="g-toc cl-toc">
      <div class="eyebrow">版本</div>
      <ol>
${toc}
      </ol>
    </aside>
    <article class="g-body">
      <h1 class="g-title">更新日志</h1>
      <p class="sub">每个版本的新增、改进与修复。已安装的流沙可以在「设置 › 关于与更新」里检查更新；安装包在 <a href="https://github.com/Zhong0118/sandglass/releases/latest">GitHub Releases</a> 下载。</p>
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

writeFileSync(new URL('site/changelog.html', root), html);
console.log(`site/changelog.html: ${versions.length} 个版本，最新 v${latest.version}`);
