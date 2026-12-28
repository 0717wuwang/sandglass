import { isTauriRuntime } from '../data/repository';
import { deliverySize, retainedFiles, retainedProjectFiles } from '../domain/delivery';
import { materialName } from '../domain/deliverables';
import type { Deliverable, MaterialVersion } from '../domain/types';
import { cleanCopies, unusedCopies } from '../platform/delivery';
import type { GetStore } from './types';

/** 仅回收本次操作新建且没有被其他记录采用的副本。原生层会再核对落盘清单。 */
export async function releaseUnclaimedCopies(get: GetStore, created: string[]) {
  if (!created.length) return;
  const keep = retainedProjectFiles(get().projects);
  const unused = created.filter(hash => !keep.has(hash));
  if (unused.length) await cleanCopies(unused).catch(() => get().showToast('未能回收临时副本，可在设置中清理'));
}

export function copyImpact(get: GetStore, removed: Deliverable[], versions: MaterialVersion[] = []) {
  const files = retainedFiles(removed, versions);
  if (!files.size) return '';
  const deleted = new Set(removed);
  const remaining = retainedFiles(
    get().projects.flatMap(p => p.deliverables.filter(d => !deleted.has(d))),
    get().projects.flatMap(p => (p.materialVersions ?? []).filter(v => !versions.includes(v))),
  );
  const names = [...files].filter(([hash]) => !remaining.has(hash)).map(([hash, m]) => materialName(m.kind, m.value) + ' · ' + hash.slice(0, 10));
  if (!names.length) return '共用的交付副本将保留。';
  return '以下 ' + names.length + ' 份副本将失去引用，删除后另行确认是否清理。需要迁移时请先在设置中备份清单和副本。' + names.join('、');
}

export async function offerCopyCleanup(get: GetStore, removed?: Deliverable[], versions: MaterialVersion[] = []) {
  if (!isTauriRuntime()) return;
  const files = removed && retainedFiles(removed, versions);
  if (files && !files.size) return;
  try {
    await get().flushPersist(true);
    const unused = (await unusedCopies()).filter(f => !files || files.has(f.hash));
    if (!unused.length) {
      if (!removed) get().showToast('没有可清理的副本');
      return;
    }
    const names = unused.map(({ hash }) => {
      const m = files?.get(hash);
      return (m ? materialName(m.kind, m.value) + ' · ' : '') + hash.slice(0, 10);
    });
    const size = deliverySize(unused.reduce((sum, f) => sum + f.size, 0));
    const ok = await get().requestConfirm({
      title: '清理 ' + unused.length + ' 份未引用副本（' + size + '）？',
      message: names.join('、') + '。只清理流沙本机副本，原件、独立备份和仍被引用的副本会保留。普通备份无法恢复文件。',
      confirmLabel: '清理副本', cancelLabel: '保留副本', danger: true,
    });
    if (!ok) return;
    await get().flushPersist(true);
    const keep = retainedProjectFiles(get().projects);
    const pending = unused.map(f => f.hash).filter(hash => !keep.has(hash));
    const count = pending.length ? await cleanCopies(pending) : 0;
    get().showToast('已清理 ' + count + ' 份副本');
  } catch {
    get().showToast('未能完成副本清理，请到设置中重试');
  }
}
