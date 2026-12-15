// F20 性能基线：在 perf 构建里用真实键鼠操作量四件事。
// 用法：先 `npm run perf:serve`（构建 perf 版并在 5182 端口预览，数据只在内存里），
// 再 `ego-browser nodejs < scripts/perf-baseline.mjs`。F6 做完用同一台机器再跑一次对比。
//
// 每件事给两组数：
// - p50 / p95 / max：每次输入从按下到下一帧画出来的毫秒数（浏览器 Event Timing）。不到 16ms 的浏览器不上报，按 16 记。
//   这组数含测试工具自己的开销（模拟输入、浏览器扩展），所以先量一个只有输入框的空白页作「底线」，和它比。
// - 每次输入的 js / 样式 / 布局毫秒数（Chromium Performance 指标的差值 ÷ 输入次数），不受工具底线影响，改版前后主要比这组。

const URL = 'http://localhost:5182/?perf';
const task = await taskSpace('F20 perf baseline');
const page = task.page('p1');
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
await page.cdp('Performance.enable');

const observe = () => page.evaluate(() => {
  window.__ev = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.interactionId) window.__ev.push({ id: e.interactionId, d: e.duration });
  }).observe({ type: 'event', durationThreshold: 16 });
});
const metrics = async () => Object.fromEntries((await page.cdp('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
const percentile = (sorted, q) => sorted[Math.ceil(sorted.length * q) - 1];
const ms = (v) => Math.round(v * 10_000) / 10; // 秒 → 毫秒，保留一位

/** 跑 fn（其中有 n 次输入），返回每次输入到画出来的分位数，和平均每次的 js / 样式 / 布局时间 */
async function measure(n, fn) {
  const from = await page.evaluate(() => window.__ev.length);
  const a = await metrics();
  const extra = await fn();
  await page.waitForTimeout(800);
  const b = await metrics();
  const evs = await page.evaluate((f) => window.__ev.slice(f), from);
  const byId = new Map();
  for (const e of evs) byId.set(e.id, Math.max(byId.get(e.id) ?? 0, e.d));
  const ds = [...byId.values()];
  while (ds.length < n) ds.push(16);
  ds.sort((x, y) => x - y);
  const per = (k) => ms((b[k] - a[k]) / n);
  return { inputs: n, p50: percentile(ds, 0.5), p95: percentile(ds, 0.95), max: ds[ds.length - 1], js: per('ScriptDuration'), style: per('RecalcStyleDuration'), layout: per('LayoutDuration'), ...extra };
}
const words = 'the quick brown fox jumps over the lazy dog 0123456789';
const results = {};

// 0. 底线：空白页里一个输入框，同样打字
await page.goto('about:blank');
await page.evaluate(() => { document.body.innerHTML = '<input id="floor" style="font-size:16px">'; });
await observe();
await page.click('#floor');
results['底线（空白输入框）'] = await measure(words.length, () => page.keyboard.type(words, { delay: 80 }));

await page.goto(URL);
await page.waitForSelector("loc=role:button[name='推进视图']", { timeout: 30000 });
await observe();

// 1. 笔记输入：在第一篇笔记末尾连续打字（分栏模式，右边实时预览）
await page.click("loc=role:button[name='推进视图']");
await page.click("loc=role:button[name='笔记']");
await page.click("loc=role:button[name='分屏']");
const editor = 'loc=css:[role="textbox"][aria-label="笔记正文"]';
await page.waitForSelector(editor);
await page.click(editor);
await page.keyboard.press('Meta+ArrowDown');
results['笔记输入'] = await measure(words.length, () => page.keyboard.type(words, { delay: 80 }));

// 2. 切换项目：从页头的项目菜单依次换 10 个项目，只量点项目那一下
await page.click("loc=role:button[name*='项目工作台']");
await page.waitForSelector("loc=css:button[aria-label^='切换项目']");
const switches = [];
for (let i = 2; i <= 11; i++) {
  await page.click("loc=css:button[aria-label^='切换项目']");
  await page.waitForSelector('loc=css:input[placeholder="搜索项目"]');
  const name = await page.evaluate((n) => [...document.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent?.startsWith(`项目 ${n} · `))?.textContent, i);
  switches.push(await measure(1, async () => {
    await page.click(`text="${name}"`);
    await page.waitForSelector(`loc=css:button[aria-label="切换项目，当前：${name}"]`);
  }));
}
const switchTimes = switches.map((s) => s.max).sort((x, y) => x - y);
const avg = (k) => Math.round((switches.reduce((sum, s) => sum + s[k], 0) / switches.length) * 10) / 10;
results['切换项目'] = { inputs: switches.length, p50: percentile(switchTimes, 0.5), p95: percentile(switchTimes, 0.95), max: switchTimes.at(-1), js: avg('js'), style: avg('style'), layout: avg('layout') };

// 3. ⌘K 搜索：逐字输入、删掉、再输入
await page.keyboard.press('Meta+k');
await page.waitForSelector("loc=role:combobox[name='搜索或命令']");
const queries = ['3e-4', '1e-4', 'fid', '50'];
results['⌘K 搜索'] = await measure(queries.join('').length * 2, async () => {
  for (const q of queries) {
    await page.keyboard.type(q, { delay: 120 });
    for (let i = 0; i < q.length; i++) await page.keyboard.press('Backspace', { delay: 80 });
  }
});
await page.keyboard.press('Escape');

// 4. 连续勾选：首页「今天要做」第一格连点 5 下（勾掉的行会移走，下一行补上来），看有没有吞掉或点错
await page.click("loc=role:button[name*='首页']");
await page.waitForFunction(() => !!document.querySelector("button[aria-label^='完成任务：']"));
const labels = () => page.evaluate(() => [...document.querySelectorAll("button[aria-label^='完成任务：']")].map((b) => b.getAttribute('aria-label').slice(5)));
const before = await labels();
const box = await page.evaluate(() => { const r = document.querySelector("button[aria-label^='完成任务：']").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
results['连续勾选'] = await measure(5, async () => {
  for (let i = 0; i < 5; i++) {
    await page.mouse.click(box.x, box.y);
    await page.waitForTimeout(150);
  }
});
await page.waitForTimeout(800);
const after = await labels();
const gone = before.filter((t) => !after.includes(t));
results['连续勾选'].ok = gone.length === 5 && before.slice(0, 5).every((t) => gone.includes(t));

await page.cdp('Emulation.clearDeviceMetricsOverride', {});
console.log(JSON.stringify(results));
