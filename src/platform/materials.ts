import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../data/repository';
import type { FileStamp } from '../domain/types';
import { isWindows } from './system';

export type MaterialTarget = { projectId: string; id: string; root: string; relative: string; mapRoot?: boolean; receipt?: string; copy?: boolean };
export type MaterialAction = 'inspect' | 'list' | 'recent' | 'open' | 'reveal' | 'saveCopy';
export type DirectoryEntry = { name: string; relative: string; folder: boolean; modified: number; size?: number; source?: string };
export type DirectoryListing = { kind: 'directory'; entries: DirectoryEntry[]; more: boolean; partial: boolean };
export type Preview =
  | { kind: 'document'; slides: boolean; revision: string; pages: string[][]; truncated: boolean }
  | { kind: 'table'; sheets: { name: string; rows: [number, string[]][] }[]; truncated: boolean }
  | { kind: 'file'; format: string; size: number }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'video'; token: string };

export async function fileMapRoots(operation: 'list' | 'pick' | 'remove' | 'clear', previous?: string) {
  if (!isTauriRuntime()) throw 'desktop';
  return invoke<string[] | null>('file_map_roots', { operation, previous });
}

/** 仅在工作台已保存且用户明确勾选后调用，原目录和内容不参与清理。 */
export async function clearFileMapRecords() {
  if (isTauriRuntime()) {
    const roots = await fileMapRoots('clear');
    if (!roots || roots.length) throw new Error('未移除常用目录');
  }
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('sg.file-map.')) localStorage.removeItem(key);
  }
}

export async function inspectMaterial(target: MaterialTarget, action: MaterialAction, offset = 0) {
  if (!isTauriRuntime()) throw 'desktop';
  return invoke<DirectoryListing | Preview | { kind: 'opened' }>('inspect_material', { target, action, offset });
}

export function loadOfficeLayout(target: MaterialTarget, revision: string) {
  return invoke<ArrayBuffer>('material_content', { target, page: 0, revision });
}

export function loadPdfDocument(target: MaterialTarget) {
  return invoke<ArrayBuffer>('material_content', { target, page: 0 });
}

export async function loadMaterialImage(target: MaterialTarget, format: string, page: number, peek?: boolean) {
  const bytes = await invoke<ArrayBuffer>('material_content', { target, page, peek });
  const pdf = format === 'pdf';
  // PDF 兼容模式按页解码。前四个字节为总页数，后面是一页 PNG。
  const pages = pdf ? new DataView(bytes).getUint32(0, true) : 1;
  const blob = new Blob([new Uint8Array(bytes, pdf ? 4 : 0)], { type: pdf ? 'image/png' : format });
  return { pages, blob };
}

export async function loadOfficePeek(target: MaterialTarget) {
  const bytes = await invoke<ArrayBuffer>('material_content', { target, page: 1, peek: true });
  // 本机只返回 JPEG、PNG 或 UTF-8，两个图片起始字节都不可能是有效文本的首字节。
  const first = new Uint8Array(bytes)[0];
  if (first === 0xff || first === 0x89) return new Blob([bytes], { type: first === 0xff ? 'image/jpeg' : 'image/png' });
  return new TextDecoder().decode(bytes);
}

export function thumbnailKey({ projectId, id, root, relative, mapRoot, receipt, copy }: MaterialTarget, meta: FileStamp) {
  return JSON.stringify([projectId, id, root, relative, !!mapRoot, meta.size, meta.modified, receipt, !!copy]);
}

const cache = new Map<string, Blob>();
const pending = new Map<string, Promise<Blob>>();

export function clearMaterialThumbnails() {
  cache.clear();
  // 正在读取的旧请求既不能重新填充缓存，也不能移除清空后的同名请求。
  pending.clear();
}

export function loadMaterialThumbnail(key: string, target: MaterialTarget, format: string) {
  const cached = cache.get(key);
  if (cached) return Promise.resolve(cached);
  const request = pending.get(key);
  if (request) return request;
  const read = loadMaterialImage(target, format, 1).then(({ blob }) => {
    if (pending.get(key) !== read) return blob;
    cache.set(key, blob);
    let bytes = 0;
    for (const item of cache.values()) bytes += item.size;
    for (const [id, item] of cache) {
      if (cache.size <= 24 && bytes <= 24 * 1024 * 1024) break;
      cache.delete(id);
      bytes -= item.size;
    }
    return blob;
  }).finally(() => { if (pending.get(key) === read) pending.delete(key); });
  pending.set(key, read);
  return read;
}

export function releaseVideo(token: string) {
  void invoke('release_video', { token }).catch(() => {});
}

const messages: Record<string, string> = {
  desktop: '请在流沙桌面端查看本地材料',
  exists: '为保护原件，请另选一个没有同名文件的位置或换个名称',
  corrupt: '副本校验未通过，请检查独立备份',
  noSpace: '空间不足，请释放空间或改为只记引用',
  cancelled: '已停止核对，选择和说明已保留',
  missing: '原位置找不到这份材料，可能已移走或改名',
  denied: isWindows ? '没有访问权限。请检查当前用户的读取权限以及文件是否被占用后重试' : '没有访问权限。请在系统设置 › 隐私与安全性 › 文件与文件夹中允许流沙访问后重试',
  changed: '绑定位置或文件类型已变化，请重新检查',
  outside: '仅可查看绑定范围内的普通文件和目录',
  unsupported: '暂不支持预览此格式，请用默认应用打开',
  tooLarge: '图片超过 24 MB，请用默认应用打开',
  save: '绑定还没有保存，请重试',
};

export const materialMessage = (error: unknown) => messages[String(error)] ?? '无法读取这份材料，请检查文件后重试';
