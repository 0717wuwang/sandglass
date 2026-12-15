// Keep the stored binding byte-for-byte intact. Use '/' only for labels, keys and navigation.
const drive = /^[a-z]:[\\/]/i;
const share = /^(?:\\\\|\/\/)(?![.?][\\/])[^\\/]+[\\/][^\\/]+/;

export function isLocalPath(value: string) {
  return value.startsWith('/') || /^~[\\/]/.test(value) || drive.test(value) || share.test(value);
}

export function pathForDisplay(value: string) {
  const windows = drive.test(value) || share.test(value) || value.startsWith('~\\');
  return (windows ? value.replaceAll('\\', '/') : value).replace(/\/+$/, '');
}

export function pathKey(value: string, home: string | null) {
  // 在 POSIX 上反斜杠可以是文件名的一部分。不能按 Windows 显示规则合并交付引用。
  const windowsHome = home !== null && (/^[a-z]:(?:[\\/]|$)/i.test(home) || share.test(home));
  if (!windowsHome && (value.startsWith('/') || value.startsWith('~'))) {
    const literal = home !== null && (value === '~' || value.startsWith('~/')) ? home + value.slice(1) : value;
    return literal.replace(/\/+$/, '') || '/';
  }
  const path = pathForDisplay(value);
  const expanded = home !== null && (path === '~' || path.startsWith('~/'))
    ? pathForDisplay(home + path.slice(1)) : path;
  // A share or even a single NTFS directory can be case sensitive. Never merge its entries by case.
  return expanded.replace(/^[a-z]:(?=\/|$)/, drive => drive.toUpperCase()) || '/';
}
