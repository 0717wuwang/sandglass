import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../data/repository';
import { isWindows } from './system';

export type MaterialTarget = { projectId: string; id: string; root: string; relative: string; mapRoot?: boolean; receipt?: string; copy?: boolean };
export type MaterialAction = 'inspect' | 'list' | 'recent' | 'open' | 'reveal' | 'saveCopy';
export type DirectoryEntry = { name: string; relative: string; folder: boolean; modified: number };
export type DirectoryListing = { kind: 'directory'; entries: DirectoryEntry[]; more: boolean; partial: boolean };
export type Preview =
  | { kind: 'document'; slides: boolean; revision: string; pages: string[][]; truncated: boolean }
  | { kind: 'table'; sheets: { name: string; rows: [number, string[]][] }[]; truncated: boolean }
  | { kind: 'file'; format: string; size: number }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'video'; token: string };

export async function fileMapRoots(operation: 'list' | 'pick' | 'remove', previous?: string) {
  if (!isTauriRuntime()) throw 'desktop';
  return invoke<string[] | null>('file_map_roots', { operation, previous });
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

export async function loadMaterialImage(target: MaterialTarget, format: string, page: number) {
  const bytes = await invoke<ArrayBuffer>('material_content', { target, page });
  const pdf = format === 'pdf';
  // PDF 兼容模式按页解码。前四个字节为总页数，后面是一页 PNG。
  const pages = pdf ? new DataView(bytes).getUint32(0, true) : 1;
  const blob = new Blob([new Uint8Array(bytes, pdf ? 4 : 0)], { type: pdf ? 'image/png' : format });
  return { pages, blob };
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
