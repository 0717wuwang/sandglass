const releases = 'https://github.com/Zhong0118/sandglass/releases';
const latest = releases + '/latest';

// 只查响应头。固定地址每次重新解析正式版，不保存 GitHub 临时签名地址。
async function installer(version, file, signal) {
  const suffix = file === 'dmg' ? 'aarch64.dmg' : 'x64-setup.exe';
  const url = `${releases}/download/v${version}/Sandglass_${version}_${suffix}`;
  const response = await fetch(url, { method: 'HEAD', signal });
  if (response.status === 404) return null;
  if (!response.ok || !(Number(response.headers.get('content-length')) > 0) ||
      !response.headers.get('content-disposition')?.startsWith('attachment;')) {
    throw Error('Installer unavailable');
  }
  return url;
}

export default async function downloads(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  const { file } = req.query;
  if (file !== undefined && file !== 'dmg' && file !== 'exe') return res.status(400).end();

  try {
    const signal = AbortSignal.timeout(5000);
    const response = await fetch(latest, { method: 'HEAD', redirect: 'manual', signal });
    const location = response.headers.get('location');
    const version = location?.match(/\/tag\/v(\d+\.\d+\.\d+)$/)?.[1];
    if (response.status !== 302 || !version || location !== releases + '/tag/v' + version) {
      throw Error('No stable release');
    }
    if (file) return res.redirect(302, await installer(version, file, signal) ?? latest);

    // 仅首页按钮状态短暂缓存，某个平台缺包或超时不影响另一个平台。
    const [dmg, exe] = await Promise.all(['dmg', 'exe'].map(ext =>
      installer(version, ext, signal).then(Boolean, () => null)));
    if (dmg !== null && exe !== null) {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    }
    return res.json({ dmg, exe });
  } catch {
    if (file) return res.redirect(302, latest);
    return res.status(503).end();
  }
}
