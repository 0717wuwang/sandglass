import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import { sameRef } from './noteRefs';
import type { NoteItem, NoteRef, Task } from './types';

// 用标准 Markdown 片段保存稳定 ID，重名、改名都不会改变链接的目标。
export function noteLink(ref: NoteRef, label: string, syncTodo = false): string {
  const text = label.replace(/[\r\n]+/g, ' ').replace(/[\\[\]*_~`<>&]/g, '\\$&');
  const id = encodeURIComponent(ref.id).replaceAll('(', '%28').replaceAll(')', '%29');
  return '[' + text + '](#sg/' + ref.kind + '/' + id + (syncTodo ? ' "sg:todo")' : ')');
}

export function parseNoteLink(href?: string): NoteRef | null {
  const match = /^#sg\/(task|milestone|deliverable)\/([^/\s]+)$/.exec(href ?? '');
  if (!match) return null;
  try {
    return { kind: match[1] as NoteRef['kind'], id: decodeURIComponent(match[2]) };
  } catch {
    return null;
  }
}

function matchesRef(ref: NoteRef, target: NoteRef | Set<string>) {
  return target instanceof Set ? ref.kind === 'task' && target.has(ref.id) : sameRef(ref, target);
}

/** 只替换正文里的链接，保留代码示例、外链、原文格式和换行。 */
export function unlinkNote(content: string, target?: NoteRef | Set<string>, expired?: Set<string>): string {
  if (!content.includes('](#sg/')) return content;
  let result = '';
  let cursor = 0;
  visit(fromMarkdown(content), 'link', (link) => {
    const ref = parseNoteLink(link.url);
    if (!ref || (target && !matchesRef(ref, target))) return;
    if (expired && (ref.kind !== 'task' || !expired.has(ref.id))) return;
    const start = link.position!.start.offset!;
    const end = link.position!.end.offset!;
    const label = link.title === 'sg:todo' ? toString(link) : content.slice(start + 1, content.lastIndexOf('](', end));
    const before = content.slice(cursor, start);
    result += (expired && link.title === 'sg:todo' ? before.replace(/(-\s+\[) (\]\s+)$/, '$1x$2') : before) + label;
    cursor = end;
  });
  return result + content.slice(cursor);
}

/** 过期临时待办已完成。还原为勾选的普通清单，单篇笔记只解析一次。 */
export function archiveNoteTodos(note: NoteItem, ids: Set<string>): NoteItem {
  const content = unlinkNote(note.content, undefined, ids);
  const refs = note.refs.filter(r => r.kind !== 'task' || !ids.has(r.id));
  return { ...note, content, refs };
}

export function removeNoteRef(note: NoteItem, target: NoteRef | Set<string>): NoteItem {
  const content = unlinkNote(note.content, target);
  const refs = note.refs.filter((r) => !matchesRef(r, target));
  return content === note.content && refs.length === note.refs.length ? note : { ...note, content, refs };
}

export function todoLine(content: string, offset: number) {
  const line = content.slice(offset).split(/\r?\n/, 1)[0];
  const match = /^-\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line);
  if (!match) return null;
  // 转换后允许在链接后继续写说明，勾选仍对应行首的任务。
  const link = /^\[(?:\\.|[^\]\\])*\]\((#sg\/task\/[^\s)]+)( "sg:todo")?\)/.exec(match[2]);
  return { line, checked: match[1] !== ' ', text: match[2], taskId: parseNoteLink(link?.[1])?.id,
    syncTodo: !!link?.[2], taskOnly: link?.[0] === match[2] };
}

export function todoTitle(text: string) {
  return toString(fromMarkdown(text)).trim();
}

export interface NoteConversion {
  task: Task;
  noteId: string;
  original: string;
  converted: string;
  offset: number;
}
