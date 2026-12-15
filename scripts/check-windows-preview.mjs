import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { toNamespacedPath } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_OS !== 'Windows') throw Error('Windows CI only');
const bridge = process.argv[2];
for (const file of [bridge, toNamespacedPath(bridge)]) {
  const child = spawnSync(process.execPath, [file], {
    input: '{"jsonrpc":"2.0","id":1,"method":"initialize"}\n', encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  console.log('Node init', { namespaced: file !== bridge, status: child.status, replied: child.stdout?.includes('serverInfo'),
    errorCode: child.stderr?.match(/(?:ERR_[A-Z_]+|MODULE_NOT_FOUND|EINVAL|ENOENT|SyntaxError|TypeError|Cannot find module|Error: [A-Za-z ]{3,26})/)?.[0] });
}

let pages, fetchError;
for (let i = 0; i < 30; ++i) {
  pages = await fetch('http://127.0.0.1:9248/json/list').then(r => r.json()).catch(e => { fetchError = e.cause?.code ?? e.name; return []; });
  if (pages.some(p => p.url.includes('orb.html'))) break;
  await wait(500);
}
console.log('CDP status', fetchError, pages.map(p => [p.type, new URL(p.url).hostname, new URL(p.url).pathname]));
const targets = pages.filter(p => p.type === 'page' && new URL(p.url).hostname === 'tauri.localhost');
console.log('Installed webviews', targets.map(p => new URL(p.url).pathname));
async function connect(target) {
  if (!target) throw Error('WebView2 target missing');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, 'open');
  let id = 0;
  return async expression => {
    ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    while (true) {
      const [event] = await once(ws, 'message', { signal: AbortSignal.timeout(30000) });
      const reply = JSON.parse(event.data);
      if (reply.id !== id) continue;
      if (reply.error || reply.result.exceptionDetails) throw Error('WebView2 evaluation failed');
      return reply.result.result.value;
    }
  };
}
const main = await connect(targets.find(p => !p.url.includes('orb.html') && !p.url.includes('popover')));
const orb = await connect(targets.find(p => p.url.includes('orb.html')));
const check = await main(`window.__TAURI_INTERNALS__.invoke('agent_selftest')`);
console.log('Installed self-test', { ok: check.ok, tools: check.toolCount, ms: check.millis, error: check.error });
await main(`window.__TAURI_INTERNALS__.invoke('timer_start', { mode: 'pomodoro', targetSeconds: 1500 }).then(() => true)`);
await wait(500);
let moved = true;
for (const fast of [false, true]) {
  await main(`window.__TAURI_INTERNALS__.invoke('orb_collapse_cmd', {animate:false,anchor:{x:260,y:150,width:104,height:32}})`);
  await wait(500);
  const position = () => orb(`window.__TAURI_INTERNALS__.invoke('plugin:window|outer_position', {label:'orb'})`);
  const before = await position();
  const point = await orb(`(() => {
    const first = !window.record;
    window.record = {};
    if (first) for (const event of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','unhandledrejection'])
      window.addEventListener(event, () => record[event] = (record[event] || 0) + 1, true);
    const digits = document.querySelector('.sg-orb .font-mono-num');
    const range = new Range();
    range.selectNodeContents(digits.firstChild);
    const r = range.getBoundingClientRect();
    return {x: Math.round((r.x + r.width/2)*devicePixelRatio), y: Math.round((r.y + r.height/2)*devicePixelRatio),
      focus: digits.firstChild.textContent === '25', windows: !!digits.closest('.sg-orb-windows')};
  })()`);
  console.log('Pointer target', point);
  if (!point.focus) throw Error('Expected 25-minute timer digits');
  const mouse = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference='Stop'
    Add-Type @'
using System.Runtime.InteropServices;
public class Mouse {
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,System.UIntPtr extra);
}
'@
    $x = ${before.x + point.x}
    $y = ${before.y + point.y}
    if (![Mouse]::SetCursorPos($x,$y)) { throw 'No interactive desktop' }
    Start-Sleep -Milliseconds 200
    [Mouse]::mouse_event(2,0,0,0,0)
    try {
      Start-Sleep -Milliseconds 200
      for ($i = ${fast ? 5 : 1}; $i -le 16; ++$i) {
        [void][Mouse]::SetCursorPos(($x + $i * 7), ($y + $i * 5))
        Start-Sleep -Milliseconds 40
      }
    } finally { [Mouse]::mouse_event(4,0,0,0,0) }
  `], { windowsHide: true, timeout: 12000 });
  if (mouse.status !== 0) throw Error('Failed to operate CI cursor');
  await wait(400);
  const after = await position();
  const events = await orb('window.record');
  console.log('Drag', { fast, before, after, events });
  moved &&= !!events.pointerdown && after.x > before.x + 30 && after.y > before.y + 20;
  await orb(`window.__TAURI_INTERNALS__.invoke('show_main_window_cmd', {route:null})`);
}
await main(`window.__TAURI_INTERNALS__.invoke('timer_reset').then(() => true)`);
process.exit(check.ok && moved ? 0 : 1);
