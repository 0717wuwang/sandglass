import { useEffect, useRef, useState } from 'react';
import { isTauriRuntime } from '../data/repository';
import { imageType } from '../domain/delivery';
import type { DeliveryMaterial, FileStamp } from '../domain/types';
import { fileStamp } from '../platform/delivery';
import { loadMaterialImage, type MaterialTarget } from '../platform/materials';

// 多个阶段可能共用同一张图。只给可见项分配 URL，离开视口就释放。
const cache = new Map<string, Blob>();
const pending = new Map<string, Promise<Blob>>();
const queue = new Set<() => void>();
let running = 0;
function drain() {
  for (const job of queue) {
    if (running >= 3) break;
    queue.delete(job);
    job();
  }
}
function image(key: string, target: MaterialTarget, format: string) {
  const cached = cache.get(key);
  if (cached) return Promise.resolve(cached);
  const request = pending.get(key);
  if (request) return request;
  const read = loadMaterialImage(target, format, 1).then(({ blob }) => {
    cache.set(key, blob);
    let bytes = 0;
    for (const item of cache.values()) bytes += item.size;
    for (const [id, item] of cache) {
      if (cache.size <= 24 && bytes <= 24 * 1024 * 1024) break;
      cache.delete(id);
      bytes -= item.size;
    }
    return blob;
  }).finally(() => pending.delete(key));
  pending.set(key, read);
  return read;
}

export function useMaterialThumbnail(projectId: string, m: DeliveryMaterial | undefined, known?: FileStamp | null, inspect = false, receipt?: string) {
  const format = m && imageType(m);
  return useTargetThumbnail({ projectId, id: m?.id ?? '', root: m?.value ?? '', relative: '', receipt, copy: !!receipt && !!m?.kept }, format, known, inspect);
}

export function useTargetThumbnail({ projectId, id, root: path, relative, receipt, copy, mapRoot }: MaterialTarget, format?: string, known?: FileStamp | null, inspect = false) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState('');
  const [stamp, setStamp] = useState<FileStamp | null>();
  useEffect(() => {
    const el = ref.current;
    if (!id || !path || !el || !format || !isTauriRuntime() || !window.IntersectionObserver || (!inspect && !known)) return;
    const target = { projectId, id, root: path, relative, receipt, copy, mapRoot };
    const type = format;
    let alive = true, visible = false, token = 0, url = '';
    function reset() {
      token++;
      queue.delete(start);
      if (url) URL.revokeObjectURL(url);
      url = '';
    }
    async function start() {
      const n = ++token;
      running++;
      try {
        const meta = known ?? await fileStamp(target);
        if (token !== n) return;
        setStamp(meta);
        if (!meta || meta.size > 8 * 1024 * 1024) return;
        const key = JSON.stringify([projectId, id, path, relative, mapRoot, meta.size, meta.modified, receipt, copy]);
        const data = await image(key, target, type);
        if (token === n) setSrc(url = URL.createObjectURL(data));
      } catch {
        // 路径失效时仍可按目录辨认，打开原件沿用原有重试和修复入口。
        if (token === n) setStamp(null);
      } finally {
        running--;
        drain();
      }
    }
    function refresh() {
      if (!alive) return;
      reset();
      setSrc('');
      if (visible) { queue.add(start); drain(); }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      refresh();
    });
    observer.observe(el);
    if (inspect) window.addEventListener('focus', refresh);
    return () => {
      alive = false;
      observer.disconnect();
      window.removeEventListener('focus', refresh);
      reset();
    };
  }, [projectId, id, path, relative, mapRoot, format, known, inspect, receipt, copy]);
  return { ref, src: inspect || known ? src : '', stamp, clear: () => setSrc('') };
}
