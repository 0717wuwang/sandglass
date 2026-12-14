import type { Deliverable, DeliveryMaterial } from './types';
import { formatTimeHHMM, isoDateOfTs } from '../utils/date';

export function retainedFiles(cards: Deliverable[]) {
  const files = new Map<string, DeliveryMaterial>();
  for (const d of cards) for (const record of d.records ?? []) {
    for (const m of record.materials) if (m.kept && m.sha256) files.set(m.sha256, m);
  }
  return files;
}

export function deliveryTime(time: number) {
  return isoDateOfTs(time) + ' ' + formatTimeHHMM(time);
}

export function deliverySize(size: number) {
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
  return (size / 1024 / 1024).toFixed(1) + ' MB';
}

export function imageType(m: DeliveryMaterial) {
  if (m.kind === 'link' || m.kind === 'folder') return '';
  const ext = /\.(png|jpe?g|webp|gif)$/i.exec(m.value)?.[1].toLowerCase();
  return ext ? 'image/' + (ext === 'jpg' ? 'jpeg' : ext) : '';
}

// 从最近的父目录起显示，遇到同名同目录才增加一级。
export function materialDirectory(m: DeliveryMaterial, siblings: DeliveryMaterial[]) {
  const parts = m.value.replace(/\/+$/, '').split('/');
  const name = parts.pop();
  const others = siblings.filter(s => s.id !== m.id && s.kind !== 'link')
    .map(s => s.value.replace(/\/+$/, '').split('/')).filter(p => p.pop() === name);
  let count = 1;
  while (count < parts.length && others.some(p => p.slice(-count).join('/') === parts.slice(-count).join('/'))) count++;
  return parts.slice(-count).join('/') || '/';
}
