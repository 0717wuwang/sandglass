import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import { sameRef } from './noteRefs';
import type { NoteItem, NoteRef, Task } from './types';

// 用标准 Markdown 片段保存稳定 ID，重名、改名都不会改变链接的目标。
export function noteLink(ref: NoteRef, label: string): string {
  const text = label.replace(/[\r\n]+/g, ' ').replace(/[\\[\]*_~`<>&]/g, '\\$&');
  return '[' + text + '](#sg/' + ref.kind + '/' + encodeURIComponent(ref.id).replaceAll('(', '%28').replaceAll(')', '%29') + ')';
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

/** 只替换正文里的链接，保留代码示例、外链、原文格式和换行。 */
export function unlinkNote(content: string, target?: NoteRef): string {
  if (!content.includes('](#sg/')) return content;
  let result = '';
  let cursor = 0;
  visit(fromMarkdown(content), 'link', (link) => {
    const ref = parseNoteLink(link.url);
    if (!ref || (target && !sameRef(ref, target))) return;
    const start = link.position!.start.offset!;
    const end = link.position!.end.offset!;
    const label = content.slice(start + 1, content.lastIndexOf('](', end));
    result += content.slice(cursor, start) + label;
    cursor = end;
  });
  return result + content.slice(cursor);
}

export function removeNoteRef(note: NoteItem, target: NoteRef): NoteItem {
  const content = unlinkNote(note.content, target);
  const refs = note.refs.filter((r) => !sameRef(r, target));
  return content === note.content && refs.length === note.refs.length ? note : { ...note, content, refs };
}

export function todoLine(content: string, offset: number) {
  const line = content.slice(offset).split(/\r?\n/, 1)[0];
  const match = /^-\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line);
  if (!match) return null;
  // 转换后允许在链接后继续写说明，勾选仍对应行首的任务。
  const link = /^\[(?:\\.|[^\]\\])*\]\((#sg\/task\/[^)]+)\)/.exec(match[2]);
  return { line, checked: match[1] !== ' ', text: match[2], taskId: parseNoteLink(link?.[1])?.id, taskOnly: link?.[0] === match[2] };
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
