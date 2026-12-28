import { expect, it } from 'vitest';
import { editNote, finishNoteEdit, restoreNoteVersion, versionsFor } from '../domain/noteHistory';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { getNote } from '../domain/agentApi';

it('合并连续编辑，关闭后重新留版，单篇恢复不回退其他记录，历史不外发', () => {
  const data = createSeedSnapshot();
  const note = { ...data.notes[0], content: '旧实验结论' };
  let n = editNote(note, { content:'中间稿' }, 100);
  n = editNote(n, { content:'定稿' }, 200);
  expect(n.versions?.map(v => v.content)).toEqual(['旧实验结论']);
  finishNoteEdit(n);
  n = editNote(n,{content:'改错了'}, 300);
  expect(n.versions?.[0].content).toEqual('定稿');
  const snap = normalizeSnapshot(JSON.parse(JSON.stringify({ ...data, notes:[n] })));
  expect(JSON.stringify(getNote(snap,n.id))).not.toContain('旧实验结论');
  const restored = editNote(n, restoreNoteVersion(n, snap.notes[0].versions![1], 400), 400);
  expect(restored.content).toBe('旧实验结论');
  expect(restored.versions?.[1].content).toBe('改错了');
  expect(restored.refs).toBe(n.refs);
  expect(note.content).toBe('旧实验结论');
});
it('只保留 20 个自动版本，命名版本不被轮替', () => {
  let n = createSeedSnapshot().notes[0];
  n = { ...n, versions: versionsFor(n, 10, '导师反馈') };
  for (let i = 1; i <= 30; i++) n = editNote(n, {content:String(i)}, 61000 * i);
  expect(n.versions).toHaveLength(21);
  expect(n.versions?.at(-1)?.name).toBe('导师反馈');
});
