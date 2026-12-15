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
  const path = pathForDisplay(value);
  const expanded = home !== null && (path === '~' || path.startsWith('~/'))
    ? pathForDisplay(home + path.slice(1)) : path;
  // A share or even a single NTFS directory can be case sensitive. Never merge its entries by case.
  return expanded.replace(/^[a-z]:(?=\/|$)/, drive => drive.toUpperCase()) || '/';
}
