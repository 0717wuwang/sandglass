import type { PointerEvent, RefObject } from 'react';
import { isTauriRuntime } from '../data/repository';
import { imageFormat } from '../domain/delivery';
import type { MaterialTarget } from '../platform/materials';

export const eventName = 'sg-material-peek';
export type PeekRequest = { anchor: HTMLElement; target: MaterialTarget; format: string; x: number; y: number };

// 只有一个浮层。滑过文件不会触发组件更新或文件读取。
export function materialPeek(target: MaterialTarget, disabled = false) {
  if (disabled) return;
  const format = peekFormat(target);
  if (!format) return;
  return (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch' || e.buttons || !isTauriRuntime()) return;
    const detail: PeekRequest = { anchor: e.currentTarget, target, format, x: e.clientX, y: e.clientY };
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  };
}

function peekFormat(target: MaterialTarget) {
  const path = target.relative || target.root;
  return imageFormat(path) || /\.(pdf|docx|pptx|xlsx|csv|tsv|md|markdown|txt|bib|rst|jsonl|xml|json|log|py|rs|swift|js|ts|tsx|jsx|sh|html|css|toml|yaml|yml|tex|sql)$/i.exec(path)?.[1].toLowerCase();
}

// 只在开始阅览时对当前分组取一次快照。路径保存在现有引用里，不序列化进 DOM。
const items = new WeakMap<HTMLElement, MaterialTarget>();

export function materialItem(target: MaterialTarget, disabled: boolean, trigger?: RefObject<HTMLButtonElement | null>) {
  const onPointerEnter = materialPeek(target, disabled);
  if (!onPointerEnter) return { ref: trigger };
  return {
    onPointerEnter,
    'data-material-item': '',
    ref: (el: HTMLButtonElement | null) => {
      if (trigger) trigger.current = el;
      if (el) items.set(el, target);
    },
  };
}

export function readingOrder(source: HTMLElement | undefined, target: MaterialTarget) {
  const group = source?.closest<HTMLElement>('[data-material-group]');
  if (!group || !peekFormat(target)) return [target];
  const siblings = group.dataset.materialGroup === 'directory';
  const parent = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  const key = (m: MaterialTarget) => JSON.stringify([m.projectId, m.id, m.root, m.relative, !!m.mapRoot, m.receipt, !!m.copy]);
  const origin = key(target);
  const files = new Map<string, MaterialTarget>();
  for (const el of group.querySelectorAll<HTMLElement>('[data-material-item]')) {
    if (el.closest('[data-material-group]') !== group) continue;
    const file = items.get(el);
    if (!file || (siblings && parent(file.relative) !== parent(target.relative))) continue;
    const id = key(file);
    files.set(id, id === origin ? target : file);
  }
  return files.has(origin) ? [...files.values()] : [target];
}
