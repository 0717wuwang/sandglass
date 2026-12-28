import { uid } from './taskPatch';
import type { NoteItem, NoteVersion } from './types';
import { unlinkNote } from './noteLinks';

const edits = new WeakMap<NoteItem, number>();
export const finishNoteEdit = (note: NoteItem) => { edits.delete(note); };
const same = (a: NoteVersion, b: NoteItem) => a.content === b.content && a.title === b.title && a.projectId === b.projectId;

export function versionsFor(note: NoteItem, now: number, name?: string): NoteVersion[] {
  const { title, content, projectId } = note;
  const versions = note.versions ?? [];
  if (versions[0] && same(versions[0], note) && !name) return versions;
  const version = { id: uid('revision'), at: now, name, title, content, projectId };
  let automatic = 0;
  return [version, ...versions].filter(v => v.name || ++automatic <= 20);
}

// 当前正文始终随笔记保存。一次连续编辑只保存开头，下一次编辑再留住这次的结果。
export function editNote(note: NoteItem, patch: Partial<NoteItem>, now: number, separate = false): NoteItem {
  const next = { ...note, ...patch, updatedAt: now };
  if (next.projectId !== note.projectId) { next.refs = []; next.content = unlinkNote(next.content); }
  if (patch.versions || (next.title === note.title && next.content === note.content)) return next;
  const start = edits.get(note);
  const continued = start != null && !separate && now >= note.updatedAt && now - note.updatedAt < 60_000 && now - start < 300_000;
  if (!continued && (note.title || note.content)) next.versions = versionsFor(note, now);
  if (!separate) edits.set(next, continued ? start : now);
  return next;
}

export function restoreNoteVersion(note: NoteItem, version: NoteVersion, now: number) {
  const content = version.projectId === note.projectId ? version.content : unlinkNote(version.content);
  const restored = { ...note, title: version.title, content, versions: versionsFor(note, now) };
  return { title: version.title, content, versions: versionsFor(restored, now) };
}

export function validNoteVersions(value: unknown): NoteVersion[] {
  if (!Array.isArray(value)) return [];
  return value.filter(v => v && typeof v.id === 'string' && Number.isFinite(v.at) && (!v.name || typeof v.name === 'string') &&
    typeof v.title === 'string' && typeof v.content === 'string' && (v.projectId === null || typeof v.projectId === 'string'));
}
