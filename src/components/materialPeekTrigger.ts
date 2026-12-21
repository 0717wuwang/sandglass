import type { PointerEvent } from 'react';
import { isTauriRuntime } from '../data/repository';
import { imageFormat } from '../domain/delivery';
import type { MaterialTarget } from '../platform/materials';

export const eventName = 'sg-material-peek';
export type PeekRequest = { anchor: HTMLElement; target: MaterialTarget; format: string; x: number; y: number };

// 只有一个浮层。滑过文件不会触发组件更新或文件读取。
export function materialPeek(target: MaterialTarget, disabled = false) {
  if (disabled) return;
  const path = target.relative || target.root;
  const format = imageFormat(path) || /\.(pdf|docx|pptx)$/i.exec(path)?.[1].toLowerCase();
  if (!format) return;
  return (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch' || e.buttons || !isTauriRuntime()) return;
    const detail: PeekRequest = { anchor: e.currentTarget, target, format, x: e.clientX, y: e.clientY };
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  };
}
