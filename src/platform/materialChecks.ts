import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../data/repository';
import type { Deliverable, FileStamp, LocalResource, Project } from '../domain/types';
import type { MaterialTarget } from './materials';
import { materialKey } from '../domain/deliverables';
import type { Binding } from '../domain/localMaterials';

export type Probe = { source: string; stamp: FileStamp | null; sha256: string | null; receipt?: boolean };
export type Check = { status: 'ok' | 'updated' | 'missing' | 'unavailable' | 'changed'; label: string; folder?: boolean; current?: Probe; observed?: Probe; previous?: FileStamp; basis?: string };

export async function probeMaterial(target: MaterialTarget) {
  if (!isTauriRuntime()) throw 'desktop';
  return invoke<Probe>('probe_material', { target });
}

type LocationMatch = { status: 'found'; path: string; folder: boolean } | { status: 'missing' | 'unavailable' };
type Candidate = Binding & { relative: string };
export type LocationPreview = Candidate & { path?: string; reason?: string };

export async function matchLocations(root: string, candidates: Candidate[]): Promise<LocationPreview[]> {
  const relatives = candidates.map(c => c.relative);
  const matches = await invoke<LocationMatch[]>('match_material_paths', { root, relatives });
  const occupied = new Map<Project, Set<string>>();
  return candidates.map(({ project, item, relative }, i) => {
    const entry = { project, item, relative };
    const result = matches[i];
    if (result.status !== 'found') return { ...entry, reason: result.status === 'missing' ? '没有找到' : '无法访问' };
    if (item.kind !== 'path' && (item.kind === 'folder') !== result.folder) return { ...entry, reason: '文件类型不符' };
    let keys = occupied.get(project);
    if (!keys) {
      keys = new Set(project.localPaths.map(m => materialKey(m.kind, m.path)));
      occupied.set(project, keys);
    }
    const key = materialKey(item.kind, result.path);
    if (keys.has(key)) return { ...entry, reason: '项目内已有此位置' };
    keys.add(key);
    return { ...entry, path: result.path };
  });
}

// 每个绑定只有一个本机基准。source 是原路径的摘要，改名保留基准，换绑重新建立。
function key(projectId: string, id: string) {
  return 'sandglass.material.v1.' + JSON.stringify([projectId, id]);
}

export function remember(projectId: string, id: string, current: Probe) {
  try {
    localStorage.setItem(key(projectId, id), JSON.stringify(current));
    return true;
  } catch { return false; }
}

function baseline(project: Project, item: LocalResource, source: string): Probe | undefined {
  try {
    const record: Probe | null = JSON.parse(localStorage.getItem(key(project.id, item.id)) || 'null');
    if (record?.source === source && (record.stamp === null ? item.kind === 'path' :
      record.stamp && Number.isFinite(record.stamp.size) && Number.isFinite(record.stamp.modified))) return record;
  } catch { /* 仍可用交付清单核对 */ }
  let latest = -1;
  let result: Probe | undefined;
  for (const card of project.deliverables) {
    for (const record of card.records ?? []) {
      const file = record.materials.find(m => m.id === item.id && m.value === item.path);
      if (!file?.sha256 || file.size == null || file.modified == null || (record.confirmedAt ?? 0) <= latest) continue;
      latest = record.confirmedAt ?? 0;
      result = { source, receipt: true, stamp: { size: file.size, modified: file.modified }, sha256: file.sha256 };
    }
  }
  return result;
}

export function compareProbe(previous: Probe, current: Probe): Check {
  const a = previous.stamp, b = current.stamp;
  if (!a && !b) return { status: 'ok', label: '目录可访问', folder: true };
  if (!a || !b) return { status: 'changed', label: '文件类型变化' };
  const hashed = !!previous.sha256 && !!current.sha256;
  if (a.size !== b.size || (hashed && previous.sha256 !== current.sha256))
    return { status: 'updated', label: '内容已更新', current, previous: a };
  if (!hashed && a.modified !== b.modified)
    return { status: 'updated', label: '修改时间变化，内容待核对', current, previous: a };
  return { status: 'ok', label: hashed ? (a.modified === b.modified ? '内容一致' : '仅时间变化，内容一致') : '大小和时间一致' };
}

// 交付卡只对照本卡上次确认的同一原件。单独更新本机基准不会抹掉这处差异。
export function sinceReceipt(card: Deliverable, item: LocalResource, check?: Check) {
  const record = card.records?.at(-1);
  if (!record || !check?.observed?.stamp) return '';
  const file = record.materials.find(m => m.id === item.id && m.value === item.path);
  if (!file?.sha256 || file.size == null || file.modified == null) return '上次验收缺少此文件的摘要';
  const previous = { source: check.observed.source, stamp: { size: file.size, modified: file.modified }, sha256: file.sha256 };
  return '对照上次验收 · ' + compareProbe(previous, check.observed).label;
}

export function probeError(error: unknown): Check {
  if (error === 'missing') return { status: 'missing', label: '原位置找不到' };
  if (error === 'changed') return { status: 'changed', label: '绑定、类型或读取期间有变化' };
  return { status: 'unavailable', label: error === 'denied' ? '没有访问权限' : '暂时无法访问' };
}

export async function checkBinding(project: Project, item: LocalResource, signal: AbortSignal): Promise<Check> {
  try {
    const current = await probeMaterial({ projectId: project.id, id: item.id, root: item.path, relative: '' });
    // 老版本的 path 没有声明类型，首次探测时也需记住它是目录还是文件。
    if (item.kind !== 'path' && (item.kind === 'file') !== !!current.stamp)
      return { status: 'changed', label: '文件类型变化' };
    if (!current.stamp && item.kind !== 'path') return { status: 'ok', label: '目录可访问', folder: true };
    const previous = baseline(project, item, current.source);
    if (previous) return { ...compareProbe(previous, current), observed: current, basis: previous.receipt ? '最近有摘要的验收记录' : '本机核对基准' };
    if (signal.aborted) throw 'cancelled';
    if (!remember(project.id, item.id, current)) return { status: 'unavailable', label: '可以读取，本机基准保存失败' };
    return current.stamp ? { status: 'ok', label: '已记录当前版本信息', observed: current } : { status: 'ok', label: '目录可访问', folder: true };
  } catch (error) { return probeError(error); }
}
