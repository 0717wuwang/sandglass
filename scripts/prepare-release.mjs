// 两端只负责签名，由同一任务检查资产与版本并生成静态更新清单。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const { version } = JSON.parse(read('package.json'));
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(process.env.GITHUB_REF_NAME, 'v' + version);
assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, version);
assert.equal(process.env.GITHUB_REPOSITORY, 'Zhong0118/sandglass');

const mac = 'Sandglass_aarch64.app.tar.gz';
const win = `Sandglass_${version}_x64-setup.exe`;
const dmg = `Sandglass_${version}_aarch64.dmg`;
assert.deepEqual(readdirSync('packages').sort(), [mac, mac + '.sig', win, win + '.sig', dmg].sort());

function target(name) {
  const signature = read('packages/' + name + '.sig').trim();
  const comment = Buffer.from(signature, 'base64').toString('utf8').split(/\r?\n/)[2];
  assert.ok(comment?.startsWith('trusted comment: ') && comment.split(/\s/).includes('version:' + version),
    'Missing or mismatched signed version for ' + name);
  return { signature, url: `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/v${version}/${name}` };
}

const darwin = target(mac);
const windows = target(win);
const notes = read('CHANGELOG.md').split(/^## /m).find(section => section.startsWith('[' + version + '] '))?.split('\n').slice(1).join('\n').trim();
assert.ok(notes, 'Missing release notes');
writeFileSync('packages/latest.json', JSON.stringify({
  version, notes, pub_date: new Date().toISOString(),
  platforms: {
    'darwin-aarch64': darwin, 'darwin-aarch64-app': darwin,
    'windows-x86_64': windows, 'windows-x86_64-nsis': windows,
  },
}, null, 2) + '\n');
writeFileSync('notes.md', `${notes}

---

### 安装与更新

- **Windows 11 x64** 下载 \`${win}\`，按当前用户安装。安装器未做 Windows 发布者签名，系统可能提示未知发布者。
- **macOS 12+ · Apple Silicon** 下载 \`${dmg}\`，把流沙拖进「应用程序」。安装包未经过 Apple 公证，详见[首次安装指南](https://github.com/Zhong0118/sandglass/blob/v${version}/docs/macos-installation.md)。
- 两端的应用内更新均会验证签名。早期 Windows 测试版建议先导出备份，再安装正式版。手动留存的交付副本需单独备份。
`);
