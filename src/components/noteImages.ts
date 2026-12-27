import { ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from '@codemirror/view';
import { readNoteImage, saveNoteImage } from '../platform/noteImages';
import { useSandglassStore } from '../store/useSandglassStore';

const reference = /^#sg-image\/([a-f0-9]{64})$/;
export function imageHash(src: unknown) {
  return typeof src === 'string' ? reference.exec(src)?.[1] : undefined;
}

const errors: Record<string, string> = {
  desktop: '请在流沙桌面端粘贴图片',
  tooLarge: '图片过大，请缩小到 16 MB、约 1678 万像素以内，单边不超过 8192 像素',
  unsupported: '请粘贴静态 PNG、JPEG 或 WebP 图片',
  corrupt: '图片损坏或与本机副本不符，请检查原图',
  noSpace: '磁盘空间不足，图片未保存',
};

let explained = false;
const notify = (message: string) => useSandglassStore.getState().showToast(message);

// 每篇笔记独有的编辑器实例。保存期间继续打字时，跟踪原选区，绝不替换新输入。
export const imagePaste = ViewPlugin.fromClass(class {
  pending?: { from: number; to: number };

  update({ changes, docChanged }: ViewUpdate) {
    const range = this.pending;
    if (!range || !docChanged) return;
    const touched = changes.touchesRange(range.from, range.to);
    if (touched === 'cover' || (touched && range.from !== range.to)) {
      this.pending = undefined;
      notify('粘贴位置已改动，请重新粘贴图片');
      return;
    }
    range.from = changes.mapPos(range.from, -1);
    range.to = changes.mapPos(range.to, -1);
  }

  destroy() { this.pending = undefined; }

  async insert(view: EditorView, file: File) {
    const { from, to } = view.state.selection.main;
    const range = { from, to };
    this.pending = range;
    let hash;
    try {
      hash = await saveNoteImage(file);
    } catch (error) {
      if (this.pending === range) {
        this.pending = undefined;
        notify(errors[String(error)] ?? '图片未保存，请检查数据目录后重试');
      }
      return;
    }
    if (this.pending !== range) return;
    this.pending = undefined;
    const insert = '![图片](#sg-image/' + hash + ')';
    const cursor = view.state.selection.main;
    const follow = cursor.from === range.from && cursor.to === range.to;
    view.dispatch({
      changes: { ...range, insert },
      selection: follow ? { anchor: range.from + insert.length } : undefined,
      scrollIntoView: follow, userEvent: 'input.paste',
    });
    if (!explained) {
      explained = true;
      notify('图片保存在本机。换机请另拷「设置 → 数据目录」中的 note-images 文件夹');
    }
  }
}, {
  eventHandlers: {
    paste(event, view) {
      const data = event.clipboardData;
      if (!data || view.state.readOnly) return false;
      const file = Array.from(data.files ?? []).find(f => f.type.startsWith('image/'))
        ?? Array.from(data.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      if (!file) return false;
      if (this.pending) notify('正在保存上一张图片，请稍后再粘贴');
      else if (data.files?.length > 1) notify('请一次粘贴一张图片');
      else void this.insert(view, file);
      return true;
    },
  },
});

// 编辑器和只读预览共用。Markdown 里的地址从不直接赋给 img。
export function mountNoteImage(host: HTMLElement, hash: string, alt: string, measure?: () => void) {
  let disposed = false;
  let url: string | undefined;
  host.className = 'inline-block max-w-full align-middle text-xs text-[var(--ink-muted)]';
  host.title = '本机图片 · 设置 → 数据目录 → note-images';
  host.textContent = alt || '图片';
  function missing() {
    if (disposed) return;
    host.textContent = '本机图片不可用，请检查数据目录中的 note-images';
    host.title = '设置 → 数据目录 → note-images/' + hash;
    measure?.();
  }
  async function load() {
    try {
      const blob = await readNoteImage(hash);
      if (disposed) return;
      const img = document.createElement('img');
      img.alt = alt || '图片';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.className = 'block max-h-[50vh] max-w-full rounded-[var(--radius-md)] object-contain';
      img.onerror = missing;
      img.onload = () => { if (!disposed) measure?.(); };
      img.src = url = URL.createObjectURL(blob);
      host.replaceChildren(img);
    } catch { missing(); }
  }
  let observer: IntersectionObserver | undefined;
  if (typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(entries => {
      if (disposed || !entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      void load();
    });
    observer.observe(host);
  } else void load();
  return () => {
    disposed = true;
    observer?.disconnect();
    if (url) URL.revokeObjectURL(url);
  };
}

const cleanup = new WeakMap<HTMLElement, () => void>();
export class ImageWidget extends WidgetType {
  constructor(readonly hash: string, readonly alt: string) { super(); }
  eq(other: ImageWidget) { return this.hash === other.hash && this.alt === other.alt; }
  toDOM(view: EditorView) {
    const span = document.createElement('span');
    cleanup.set(span, mountNoteImage(span, this.hash, this.alt, () => view.requestMeasure()));
    return span;
  }
  destroy(dom: HTMLElement) { cleanup.get(dom)?.(); }
}
