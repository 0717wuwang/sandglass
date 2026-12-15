import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { compareReceipts } from '../domain/delivery';
import { deliverableMaterials, externalUrl, projectMaterialCount, setMaterialHomeDirectory, writeDeliverable } from '../domain/deliverables';
import { sandglassRepository } from '../data/repository';
import { desktopBridge } from '../platform/desktop';
import config from '../../src-tauri/tauri.conf.json';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';
import { todayIso } from '../utils/date';

const st = () => useSandglassStore.getState();
const initial = st();
const now = new Date(2026, 11, 6, 12);
const pr = 'https://crm.example.test/pull/128';
const pdf = '/tmp/crm-test/验收报告.pdf';
function crm() {
  const seed = createSeedSnapshot(now);
  const phase = { id: 'release', title: '上线验收', done: false, startDate: '2026-12-01', date: '2026-12-08', goal: '', summary: '' };
  const card = { id: 'report', title: '上线验收报告', milestoneId: phase.id, status: 'review' as const, targetDate: phase.date, updatedAt: +now, outcomeNote: '', linkUrl: pr, localPath: pdf };
  const project = { ...seed.projects[0], id: 'crm', title: 'CRM', milestones: [phase], deliverables: [card], links: [], localPaths: [] };
  const note = { ...seed.notes[0], id: 'regression', title: '上线回归测试记录', projectId: 'crm', refs: [{ kind: 'deliverable' as const, id: card.id }] };
  return normalizeSnapshot({ ...seed, projects: [project], tasks: [], notes: [note], focusSessions: [] });
}
const project = () => st().projects[0];
const card = () => project().deliverables.find(d => d.id === 'report')!;
const write = (args: Record<string, unknown>) => handleAgentRequest('update_deliverable', { project_id: 'crm', deliverable_id: 'report', ...args });

afterEach(async () => { await st().flushPersist(); vi.restoreAllMocks(); useSandglassStore.setState(initial, true); });

describe('交付物验收', () => {
  it('旧网页和本地路径各留一条，首次读取的引用稳定，重载和重复读取旧快照均不重复', () => {
    const snap = crm();
    const p = snap.projects[0], d = p.deliverables[0];
    const materials = deliverableMaterials(p, d);
    expect(materials.map(m => [m.name, m.value])).toEqual([['crm.example.test', pr], ['验收报告.pdf', pdf]]);
    expect(d).not.toHaveProperty('linkUrl');
    expect(d).not.toHaveProperty('localPath');
    expect(d.statusHistory).toEqual([]);
    expect(crm().projects[0].deliverables).toEqual(p.deliverables);
    expect(normalizeSnapshot(JSON.parse(JSON.stringify(snap))).projects[0]).toEqual(p);
    expect(projectMaterialCount(p)).toBe(2);
  });

  it('应用和 MCP 共用材料、证据和日期，缺条件时可显式确认，失败不写入', async () => {
    useSandglassStore.setState(crm());
    const materials = deliverableMaterials(project(), card()).map(m => ({ ...m, evidence: true }));
    await write({ materials, criteria: [{ title: '导入回归通过', checked: true }, { title: '回滚复核' }], evidence_note_ids: ['regression'] });
    const [first, second] = card().criteria;
    expect(first.checkedOn).toBe(todayIso());
    expect(second.checkedOn).toBeNull();
    const list = await handleAgentRequest('list_deliverables', {});
    expect(list).toEqual([expect.objectContaining({ id: 'report', projectId: 'crm', materials, criteria: [first, second], relatedNoteIds: ['regression'], evidenceNoteIds: ['regression'] })]);
    await expect(write({ title: '不应保存', status: 'delivered' })).rejects.toThrow(/未勾选/);
    expect(card().title).toBe('上线验收报告');
    await write({ status: 'delivered', confirm_incomplete: true });
    // 旧卡没有状态记录：第一次改状态时先记下改之前的状态
    expect(card().statusHistory).toEqual([{ status: 'review', date: todayIso() }, { status: 'delivered', date: todayIso() }]);
    await st().updateDeliverable('crm', 'report', { status: 'delivered', outcomeNote: '已签收' });
    expect(card().statusHistory).toHaveLength(2);
    const detail = await handleAgentRequest('get_project', { project_id: 'crm' }) as { deliverables: unknown[] };
    expect(detail.deliverables[0]).toMatchObject({ materials, criteria: card().criteria, evidenceNoteIds: ['regression'] });
    const markdown = buildProjectPhaseReportMarkdown(project(), [], [], 'release', st().notes);
    expect(markdown).toContain('回滚复核');
    expect(markdown).toContain('上线回归测试记录');
    expect(markdown).toContain('验收报告.pdf');
    expect(markdown).not.toContain(pdf);
    expect(markdown).not.toContain(pr);
    const report = await handleAgentRequest('get_report', { kind: 'project', project_id: 'crm', phase_id: 'release', include_links: true }) as { markdown: string };
    expect(report.markdown).toContain(pr);
    expect(report.markdown).not.toContain(pdf);
  });

  it('同一项目内复用同一材料，改名和换文件同步，解除最后一处绑定才移除材料', async () => {
    useSandglassStore.setState(crm());
    const file = deliverableMaterials(project(), card())[1];
    const added = await handleAgentRequest('add_deliverable', { project_id: 'crm', title: '发布清单', materials: [{ kind: 'file', name: file.name, value: pdf }] }) as { id: string };
    const other = () => project().deliverables.find(d => d.id === added.id)!;
    expect(deliverableMaterials(project(), other())[0].id).toBe(file.id);
    expect(projectMaterialCount(project())).toBe(2);
    await st().updateDeliverable('crm', added.id, { materials: [{ ...file, kind: 'file', value: pdf + '.v2', name: '签发稿' }] });
    expect(deliverableMaterials(project(), card())[1]).toMatchObject({ id: file.id, value: pdf + '.v2', name: '签发稿' });
    await write({ materials: [] });
    expect(projectMaterialCount(project())).toBe(1);
    await st().updateDeliverable('crm', added.id, { materials: [] });
    expect(projectMaterialCount(project())).toBe(0);
  });

  it('勾选日和状态日分别记录，换日改名不改验收日期，撤销后再次勾选记新日期', () => {
    const original = crm();
    const change = (p: typeof original.projects[number], day: number, patch: Parameters<typeof writeDeliverable>[3]) =>
      writeDeliverable(p, original.notes, 'report', patch, +new Date(2026, 11, day, 12));
    const started = change(original.projects[0], 4, { status: 'in_progress', criteria: [{ title: '可回滚', checked: true }] });
    const id = started.deliverable.criteria[0].id;
    const review = change(started.project, 5, { status: 'review', criteria: [{ id, title: '已验证回滚脚本' }] });
    expect(review.deliverable.criteria[0].checkedOn).toBe('2026-12-04');
    const reopen = change(review.project, 6, { criteria: [{ id, title: '回滚复核', checked: false }] });
    expect(reopen.deliverable.criteria[0].checkedOn).toBeNull();
    const done = change(reopen.project, 7, { status: 'delivered', criteria: [{ id, title: '回滚复核', checked: true }] });
    expect(done.deliverable.criteria[0].checkedOn).toBe('2026-12-07');
    expect(done.deliverable.statusHistory.map(h => [h.status, h.date])).toEqual([
      ['review', '2026-12-04'], ['in_progress', '2026-12-04'], ['review', '2026-12-05'], ['delivered', '2026-12-07'],
    ]);
  });

  it('旧快照在迁移前原样备份，两次打开只留一份；同址复用项目资料并保留原名', async () => {
    const { projects, notes } = crm();
    const { id, title, status, milestoneId } = projects[0].deliverables[0];
    const existing = { id: 'repo', kind: 'other', label: '发布评审', url: pr };
    const src = JSON.stringify({ projects: [{ ...projects[0], links: [existing], localPaths: [], deliverables: [{ id, title, status, milestoneId, linkUrl: pr, localPath: pdf }] }], tasks: [], notes });
    const key = 'sandglass.snapshot.v3';
    window.localStorage.setItem(key, src);
    const first = await sandglassRepository.load();
    expect(window.localStorage.getItem(key + '.before-materials')).toBe(src);
    expect((await sandglassRepository.load()).projects).toEqual(first.projects);
    const p = first.projects[0], card = p.deliverables[0];
    expect(deliverableMaterials(p, card)[0]).toMatchObject({ id: existing.id, name: existing.label });
    // 第一次预览只会调用 flushPersist，未编辑任何内容时也必须能读到新的绑定。
    await st().hydrate();
    await st().flushPersist(true);
    const stored = JSON.parse(window.localStorage.getItem(key)!);
    expect(stored.projects[0].localPaths).toEqual(p.localPaths);
    const again = await sandglassRepository.load();
    const removed = writeDeliverable(again.projects[0], notes, card.id, { materials: [] }).project;
    expect(removed.links).toEqual([existing]);
    expect(removed.localPaths).toEqual([]);
    expect(window.localStorage.getItem(key + '.before-materials')).toBe(src);
  });

  it('应用、MCP 和桌面打开共用六个协议的白名单，拒绝的写入保留原卡', async () => {
    useSandglassStore.setState(crm());
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const shell = new RegExp('^' + config.plugins.shell.open + '$');
    for (const value of [pr, 'http://example.test/', 'zotero://select/items/1_ABCD', 'obsidian://open?vault=CRM', 'vscode://file/tmp/crm', 'cursor://file/tmp/crm']) {
      const item = { kind: 'link' as const, name: '验收材料', value };
      await write({ materials: [item] });
      expect(deliverableMaterials(project(), card())[0].value).toBe(value);
      expect(shell.test(externalUrl(value)!)).toBe(true);
      await desktopBridge.openExternal(value);
      expect(opened).toHaveBeenLastCalledWith(externalUrl(value), '_blank', 'noopener,noreferrer');
    }
    const prev = project();
    for (const value of ['file:///tmp/a', 'javascript:alert(1)', 'ftp://example.test/', 'myapp://open', 'https://example.test/a\nb', 'https://example.test/a\\b']) {
      const materials = [{ kind: 'link' as const, name: '拒绝', value }];
      expect(externalUrl(value)).toBeNull();
      expect(shell.test(value)).toBe(false);
      await expect(write({ title: '不应写入', materials })).rejects.toThrow();
      await expect(st().updateDeliverable('crm', 'report', { title: '不应写入', materials })).rejects.toThrow();
      await desktopBridge.openExternal(value);
      expect(project()).toBe(prev);
    }
    expect(opened).toHaveBeenCalledTimes(6);
  });

  it('其他项目的笔记不能作证据，解除证据后保留当前项目的原有关联', async () => {
    const s = crm();
    const other = { ...s.notes[0], id: 'foreign', projectId: 'other' };
    useSandglassStore.setState({ ...s, notes: [...s.notes, other] });
    const p = project();
    await expect(write({ evidence_note_ids: ['foreign'], title: '错误' })).rejects.toThrow(/本项目/);
    expect(project()).toBe(p);
    await write({ evidence_note_ids: ['regression'] });
    await write({ evidence_note_ids: [] });
    expect(st().notes[0].refs).toEqual([{ kind: 'deliverable', id: 'report', evidence: false }]);
    expect(st().notes[1]).toBe(other);
  });

  it('桌面选取和打开按类型分派到 Tauri，取消选择及未许可协议都不会打开原件', async () => {
    const invoke = vi.fn().mockResolvedValueOnce(pdf).mockResolvedValueOnce('/tmp/crm-test').mockResolvedValueOnce(null);
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
    try {
      expect(await desktopBridge.pickLocalPath(false)).toBe(pdf);
      expect(await desktopBridge.pickLocalPath(true)).toBe('/tmp/crm-test');
      expect(await desktopBridge.pickLocalPath(false)).toBeNull();
      await desktopBridge.openExternal('obsidian://open?vault=CRM');
      await desktopBridge.openExternal('file:///tmp/ignored');
      await desktopBridge.openLocalPath(pdf);
      expect(invoke.mock.calls).toEqual([
        ['plugin:dialog|open', { options: { multiple: false, directory: false } }, undefined],
        ['plugin:dialog|open', { options: { multiple: false, directory: true } }, undefined],
        ['plugin:dialog|open', { options: { multiple: false, directory: false } }, undefined],
        ['plugin:shell|open', { path: 'obsidian://open?vault=CRM', with: undefined }, undefined],
        ['open_local_path_cmd', { path: pdf }, undefined],
      ]);
    } finally { Reflect.deleteProperty(window, '__TAURI_INTERNALS__'); }
  });
});

it('选「已交付」时有没勾的条件、材料或相关笔记，先打开确认交付；都没有就直接交付', async () => {
  useSandglassStore.setState(crm());
  await write({ criteria: [{ title: '交稿' }] });
  await st().chooseDeliverableStatus('crm', 'report', 'delivered');
  expect(st().deliveryCheck).toEqual({ projectId: 'crm', deliverableId: 'report' });
  expect(card().status).toBe('review');
  st().closeDeliveryCheck();
  useSandglassStore.setState({ notes: [] });
  await write({ criteria: [], materials: [] });
  await st().chooseDeliverableStatus('crm', 'report', 'delivered');
  expect(st().deliveryCheck).toBeNull();
  expect(card().status).toBe('delivered');
});

it('旧 ~/ 路径、选择器绝对路径和已有别名重新加载后指向同一材料', async () => {
  const home = '/Volumes/Test Homes/用户甲';
  const relative = '~/Documents/验收.pdf';
  const absolute = home + '/Documents/验收.pdf';
  setMaterialHomeDirectory(home + '/');
  try {
    const snap = crm();
    const p = { ...snap.projects[0], links: [], localPaths: [], deliverables: [
      { ...snap.projects[0].deliverables[0], materialRefs: undefined, localPath: relative },
    ] };
    const old = normalizeSnapshot({ ...snap, projects: [p] });
    useSandglassStore.setState(old);
    const ref = card().materialRefs[0].id;
    const added = await st().addDeliverable('crm', { title: '发布清单', materials: [{ kind: 'file', value: absolute, name: '验收.pdf', evidence: true }] });
    expect(projectMaterialCount(project())).toBe(1);
    expect(added.materialRefs).toEqual([{ id: ref, evidence: true }]);
    await st().flushPersist(true);
    useSandglassStore.setState(await sandglassRepository.load());
    await write({ materials: [{ id: ref, kind: 'file', name: '签发 PDF', value: absolute + '.v2' }] });
    expect(project().deliverables.map(d => deliverableMaterials(project(), d)[0].value)).toEqual([absolute + '.v2', absolute + '.v2']);
    const split = { ...old.projects[0], localPaths: [
      ...old.projects[0].localPaths, { id: 'alias', kind: 'file' as const, label: '资料里的名字', path: absolute },
      { id: 'other', kind: 'file' as const, label: '另一位用户', path: '/Volumes/Test Homes/用户乙/Documents/验收.pdf' },
    ], deliverables: [old.projects[0].deliverables[0], { ...added, materialRefs: [{ id: 'alias', evidence: true }] }] };
    const merged = normalizeSnapshot({ ...snap, projects: [split] }).projects[0];
    expect(merged.localPaths).toHaveLength(2);
    expect(merged.deliverables[0].materialRefs[0].id).toBe(merged.deliverables[1].materialRefs[0].id);
    expect(merged.deliverables[1].materialRefs[0].evidence).toBe(true);
    expect(merged.localPaths.some(p => p.id === 'other')).toBe(true);
    const cardsOnly = { ...split, localPaths: split.localPaths.map(path => ({ ...path, deliverableOnly: true })) };
    expect(normalizeSnapshot({ ...snap, projects: [cardsOnly] }).projects[0].localPaths[0]).toMatchObject({ id: ref, kind: 'file' });
    expect(normalizeSnapshot({ ...snap, projects: [merged] }).projects[0]).toEqual(merged);
  } finally { setMaterialHomeDirectory(null); }
});

it('MCP 可以只用 ID 绑定原件或修改本卡证据，失效 ID 不改原卡', async () => {
  useSandglassStore.setState(crm());
  const [source] = deliverableMaterials(project(), card());
  const other = await handleAgentRequest('add_deliverable', { project_id: 'crm', title: '甲', materials: [{ id: source.id, evidence: true }] }) as { id: string };
  await write({ materials: [{ ...source, name: '签发稿', value: 'https://crm.test/signed' }] });
  await handleAgentRequest('update_deliverable', { project_id: 'crm', deliverable_id: other.id, materials: [{ id: source.id, evidence: false }] });
  const p = project();
  expect(deliverableMaterials(p, p.deliverables.find(d => d.id === other.id)!)).toEqual([{ ...source, name: '签发稿', value: 'https://crm.test/signed', evidence: false }]);
  await expect(write({ materials: [{ id: '已删除' }] })).rejects.toThrow(/已移除/);
  expect(project()).toBe(p);
});

it('同名定稿按 ID 冻结，重载、改名和再次交付不改前次清单，Agent 不能写入或读取副本', async () => {
  useSandglassStore.setState(crm());
  const file = deliverableMaterials(project(), card())[1];
  await st().updateDeliverable('crm', 'report', { materials: [{ id: file.id }, { kind: 'file', name: file.name, value: '/private/发布/验收报告.pdf' }] });
  const second = card().materialRefs[1].id;
  const hash = 'a'.repeat(64);
  await st().updateDeliverable('crm', 'report', {
    status: 'delivered', materials: [{ id: file.id }, { id: second, evidence: true }], evidenceNoteIds: ['regression'],
    confirmation: { note: '最终校对', files: [{ id: second, size: 2048, modified: +now, sha256: hash, kept: true }] },
  });
  const first = card().records![0];
  expect(first.materials).toEqual([expect.objectContaining({ id: second, value: '/private/发布/验收报告.pdf', sha256: hash, kept: true })]);
  expect(first.notes[0].title).toBe('上线回归测试记录');
  await write({ materials: [{ id: file.id, evidence: true }], evidence_note_ids: [], records: [], confirmation: { note: '替换' } });
  expect(JSON.stringify(await handleAgentRequest('get_project', { project_id: 'crm' }))).not.toContain(hash);
  const report = buildProjectPhaseReportMarkdown(project(), [], [], 'release', []);
  expect(report).toContain('最终校对');
  expect(report).toContain('上线回归测试记录');
  expect(report).toContain(hash.slice(0, 12));
  expect(report).not.toContain('/private');
  await st().updateDeliverable('crm', 'report', { status: 'delivered', materials: [], confirmation: { note: '口头确认', files: [] } });
  const restored = normalizeSnapshot(JSON.parse(JSON.stringify({ ...crm(), projects: [project()] }))).projects[0].deliverables[0];
  expect(restored.records).toEqual([first, expect.objectContaining({ note: '口头确认', materials: [] })]);
  expect(restored.statusHistory).toHaveLength(2);
});

it('第一次重交旧数据时保留旧依据，不虚构时间或摘要，损坏记录拒绝导入', async () => {
  useSandglassStore.setState(crm());
  const file = deliverableMaterials(project(), card())[1];
  await write({ status: 'delivered', evidence_note_ids: ['regression'], materials: [{ id: file.id, evidence: true }] });
  await st().updateDeliverable('crm', 'report', {
    status: 'delivered', evidenceNoteIds: [], materials: [], confirmation: { note: '本次无附件', files: [] },
  });
  const records = card().records!;
  expect(records).toHaveLength(2);
  expect(records[0]).toMatchObject({ confirmedAt: null, notes: [{ title: '上线回归测试记录' }], materials: [{ value: pdf }] });
  expect(records[0].materials[0]).not.toHaveProperty('sha256');
  expect(buildProjectPhaseReportMarkdown(project(), [], [], 'release')).toContain('未记录当时版本');
  const broken = JSON.parse(JSON.stringify({ ...crm(), projects: [project()] }));
  broken.projects[0].deliverables[0].records[0].materials[0].kept = true;
  expect(() => normalizeSnapshot(broken)).toThrow(/交付清单/);
  expect((await st().importSnapshot(broken)).ok).toBe(false);
  expect(card().records).toEqual(records);
});

it('交付清单写盘失败时不提前完成，释放空间后重试只生成一次', async () => {
  useSandglassStore.setState(crm());
  const patch = { status: 'delivered' as const, confirmation: { note: '定稿说明', files: [] } };
  vi.spyOn(sandglassRepository, 'save').mockRejectedValueOnce(new Error('空间不足'));
  await expect(st().updateDeliverable('crm', 'report', patch)).rejects.toThrow(/空间不足/);
  expect(card().status).toBe('review');
  expect(card().records).toBeUndefined();
  await st().updateDeliverable('crm', 'report', patch);
  expect(card().records).toHaveLength(1);
});

it('同名文件按 ID 对比，内容按完整摘要判断，单侧仅有引用不能推断文件未变', () => {
  const file = { id: 'a', name: '图.png', kind: 'file' as const, value: '/工作稿/图.png', sha256: 'a'.repeat(64) };
  const other = { ...file, id: 'b', value: '/发布版/图.png', sha256: 'b'.repeat(64) };
  const base = { id: 'r', title: '封面', note: '', notes: [], confirmedAt: +now, materials: [file, other] };
  expect(compareReceipts(base, { ...base, materials: [other, file] }).changes).toEqual([]);
  const changed = compareReceipts(base, { ...base, criteria: [], materials: [
    { ...file, sha256: 'a'.repeat(63) + 'b' }, { ...other, sha256: undefined },
  ] });
  expect(changed).toMatchObject({ known: false, unverified: 1 });
  expect(changed.changes[0].field).toContain('工作稿');
  expect(changed.changes[0].before).not.toEqual(changed.changes[0].after);
  expect(changed.changes[1].field).toContain('发布版');
  const replacement = compareReceipts({ ...base, materials: [file] }, { ...base, materials: [other] });
  expect(replacement.changes.map(c => c.field)).toEqual(['新增材料', '移除材料']);
  expect(replacement.changes[0].after).not.toBe(replacement.changes[1].before);
});

it('仅变更引用与留存方式时不宣称文件内容发生变化，笔记只对比标题', () => {
  const item = { id: 'slot', kind: 'file' as const, name: '报告', value: '/1/report', sha256: 'b'.repeat(64), kept: false };
  const base = { id: 'r', title: '报告', note: '通过', notes: [{ id: 'n', title: '说明' }], criteria: [], confirmedAt: +now, materials: [item] };
  const next = { ...base, notes: [{ id: 'n', title: '甲方说明' }], materials: [{ ...item, value: '/2/report', kept: true }] };
  expect(compareReceipts(base, next).changes.map(c => c.field)).toEqual(['笔记引用', '引用位置', '报告 · 副本']);
});
