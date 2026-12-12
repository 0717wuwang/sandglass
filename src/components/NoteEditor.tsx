import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Flag, Package, SquareCheck } from 'lucide-react';
import { noteLink } from '../domain/noteLinks';
import { noteRefGroups, sameRef, type ResolvedNoteRef } from '../domain/noteRefs';
import type { NoteItem, Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { isImeKey } from '../utils/ime';

const icons = { task: SquareCheck, milestone: Flag, deliverable: Package };

// 原生 textarea 没有光标坐标。用相同字体和换行宽度测一次 @ 的位置，不移动输入焦点。
function positionMenu(area: HTMLTextAreaElement, start: number, menu: HTMLDivElement) {
  const box = area.getBoundingClientRect();
  const style = getComputedStyle(area);
  const mirror = document.createElement('div');
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
    width: area.clientWidth + 'px', boxSizing: 'border-box', padding: style.padding, font: style.font,
    lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, tabSize: style.tabSize,
  });
  const marker = document.createElement('span');
  marker.textContent = area.value.slice(start) || '@';
  mirror.append(area.value.slice(0, start), marker);
  document.body.append(mirror);
  const x = box.left + marker.offsetLeft - area.scrollLeft;
  const y = box.top + marker.offsetTop - area.scrollTop;
  const line = parseFloat(style.lineHeight) || 21;
  mirror.remove();
  const below = window.innerHeight - y - line - 14;
  const above = y - 14;
  const up = below < Math.min(menu.scrollHeight, 304) && above > below;
  menu.style.maxHeight = Math.min(304, up ? above : below) + 'px';
  menu.style.top = (up ? y - menu.offsetHeight - 4 : y + line + 4) + 'px';
  menu.style.left = Math.max(10, Math.min(x, window.innerWidth - menu.offsetWidth - 10)) + 'px';
}

export function NoteEditor({ note, project, edit }: {
  note: NoteItem; project?: Project; edit: (patch: Partial<NoteItem>) => void;
}) {
  const tasks = useSandglassStore((s) => s.tasks);
  const area = useRef<HTMLTextAreaElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null);
  const [index, setIndex] = useState(0);
  const options = useMemo(() => {
    if (!project || !mention) return [];
    return noteRefGroups(project, tasks, mention.query)
      .flatMap((group) => group.items.map((item) => ({
        ...item, type: group.title, linked: note.refs.some((r) => sameRef(item.ref, r)),
      })))
      .sort((a, b) => Number(a.done) - Number(b.done) || Number(a.linked) - Number(b.linked));
  }, [project, tasks, mention, note.refs]);
  const selected = Math.min(index, options.length - 1);

  function suggest(el: HTMLTextAreaElement) {
    const end = el.selectionStart;
    const match = el.selectionEnd === end && /(?:^|[^\w@＠.])[@＠]([^\s@＠，。！？、：；()[\]{}]*)$/u.exec(el.value.slice(0, end));
    setMention(match ? { start: end - 1 - match[1].length, end, query: match[1] } : null);
    setIndex(0);
  }

  useLayoutEffect(() => {
    if (!mention || !menu.current || !area.current) return;
    const place = () => positionMenu(area.current!, mention.start, menu.current!);
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [mention, options]);

  useLayoutEffect(() => {
    menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, options]);

  function insert({ ref, label }: ResolvedNoteRef) {
    const el = area.current;
    if (!mention || !el || el.value !== note.content) return;
    const link = noteLink(ref, label);
    const content = note.content.slice(0, mention.start) + link + note.content.slice(mention.end);
    const refs = note.refs.some((r) => sameRef(r, ref)) ? note.refs : [...note.refs, ref];
    edit({ content, refs });
    setMention(null);
    const caret = mention.start + link.length;
    // 更新受控文本后让用户继续在链接后输入，保留光标后面的原文。
    el.setRangeText(link, mention.start, mention.end, 'end');
    el.setSelectionRange(caret, caret);
  }

  return (
    <>
      <textarea
        ref={area}
        aria-label="笔记正文"
        aria-autocomplete="list"
        aria-controls={mention ? listId : undefined}
        aria-activedescendant={mention && selected >= 0 ? listId + '-' + selected : undefined}
        value={note.content}
        onChange={(e) => {
          edit({ content: e.target.value });
          suggest(e.target);
        }}
        onClick={() => setMention(null)}
        onBlur={() => setMention(null)}
        onScroll={() => { if (menu.current && mention && area.current) positionMenu(area.current, mention.start, menu.current); }}
        onKeyDown={(e) => {
          if (!mention || isImeKey(e.nativeEvent)) return;
          if (e.key === 'Escape') setMention(null);
          else if (e.key === 'Enter' && selected >= 0) insert(options[selected]);
          else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && options.length) {
            const dir = e.key === 'ArrowDown' ? 1 : -1;
            setIndex((selected + dir + options.length) % options.length);
          } else {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(e.key)) setMention(null);
            return;
          }
          e.stopPropagation();
          e.preventDefault();
        }}
        placeholder="支持完整 GFM Markdown 语法，输入 @ 关联任务、交付物或阶段…"
        className="h-full min-h-0 w-full min-w-0 resize-none bg-transparent p-1 font-mono text-[13px] leading-relaxed outline-none"
        style={{ color: 'var(--ink-primary)' }}
      />
      {mention && createPortal(
        <div ref={menu} className="sg-menu fixed z-50 flex w-[min(344px,calc(100vw-20px))] flex-col p-1.5 text-[11.5px] text-[var(--ink-muted)]"
          onMouseDown={(e) => e.preventDefault()}>
          {project && (
            <div className="flex items-center gap-2 px-2 py-1.5">
              <span className="size-2 shrink-0 rounded-[1px]" style={{ background: project.color }} />
              <span className="flex-1 truncate">{project.title}</span>插入关联
            </div>
          )}
          <div id={listId} role="listbox" aria-label="插入关联" className="min-h-0 overflow-y-auto">
            {!options.length && <div role="status" className="px-2 py-3">
              {project ? '没有匹配的任务、交付物或阶段' : '先在标题下选择所属项目，再输入 @ 关联'}
            </div>}
            {options.map((item, i) => {
              const Icon = icons[item.ref.kind];
              return (
                <div role="option" id={listId + '-' + i} key={item.ref.kind + item.ref.id} aria-selected={i === selected}
                  className="sg-menu-item cursor-pointer" style={{ background: i === selected ? 'var(--accent-soft)' : undefined }}
                  onMouseMove={() => setIndex(i)} onClick={() => insert(item)}>
                  <Icon size={14} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate" title={item.label}>{item.label}</span>
                  <span className="text-[11.5px] text-[var(--ink-muted)]">{item.linked && '已关联 · '}{item.type}</span>
                </div>
              );
            })}
          </div>
          {!!options.length && <div className="mt-1 border-t border-[var(--hairline)] px-2 pb-1 pt-2"><span>↑ ↓ 选择</span><span className="mx-4">↵ 插入</span>Esc 收起</div>}
        </div>, document.body,
      )}
    </>
  );
}
