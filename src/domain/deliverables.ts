import type { Deliverable, LocalResource, NoteItem, Project, ProjectLink } from './types';
import { uid } from './taskPatch';
import { isoDateOfTs, todayIso } from '../utils/date';

export type MaterialKind = LocalResource['kind'] | 'link';
export interface MaterialInput {
  id?: string;
  kind: MaterialKind;
  name: string;
  value: string;
  evidence?: boolean;
}
export interface Material extends MaterialInput { id: string; evidence: boolean; linkKind?: ProjectLink['kind'] }
type MaterialBinding = MaterialInput | { id: string; evidence?: boolean };
export interface CriterionInput { id?: string; title: string; checked?: boolean }
export interface DeliverableInput {
  title?: string;
  milestoneId?: string | null;
  targetDate?: string | null;
  outcomeNote?: string;
  status?: Deliverable['status'];
  materials?: MaterialBinding[];
  criteria?: CriterionInput[];
  evidenceNoteIds?: string[];
  confirmIncomplete?: boolean;
}

type Resources = Pick<Project, 'links' | 'localPaths'>;
export type StoredDeliverable = Omit<Deliverable, 'materialRefs' | 'criteria' | 'statusHistory'> &
  Partial<Pick<Deliverable, 'materialRefs' | 'criteria' | 'statusHistory'>> & { linkUrl?: string; localPath?: string };

export const LINK_PROTOCOLS = ['https:', 'http:', 'zotero:', 'obsidian:', 'vscode:', 'cursor:'];
export const LINK_HINT = '支持 https://、http://、zotero://、obsidian://、vscode:// 和 cursor://';

/** 返回交给系统打开的 URL。链接与本机路径走不同入口。 */
export function externalUrl(value: string): string | null {
  const text = value.trim();
  if (!/^[a-z]+:\/\/[^\s\\]+$/i.test(text) || Array.from(text).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return null;
  try {
    const url = new URL(text);
    return LINK_PROTOCOLS.includes(url.protocol) ? url.href : null;
  } catch { return null; }
}
export function materialName(kind: MaterialKind, value: string): string {
  if (kind === 'link') {
    try { const url = new URL(value); return url.hostname || url.protocol.replace(':', ''); }
    catch { return '网页链接'; }
  }
  return value.replace(/\/+$/, '').split('/').pop() || '本地路径';
}
// 桌面窗口和离线 MCP 分别从系统取得主目录。浏览器没有这个信息时保留原路径。
let materialHome: string | null = null;
export function setMaterialHomeDirectory(home: string | null) {
  materialHome = home?.replace(/\/+$/, '') ?? null;
}

export function materialKey(kind: MaterialKind, value: string) {
  if (kind === 'link') return 'url:' + (externalUrl(value) ?? value);
  const path = materialHome !== null && (value === '~' || value.startsWith('~/')) ? materialHome + value.slice(1) : value;
  return 'path:' + (path.replace(/\/+$/, '') || '/');
}
export function projectMaterials(project: Resources): Material[] {
  return [
    ...project.links.map(l => ({ id: l.id, name: l.label, value: l.url, kind: 'link' as const, linkKind: l.kind, evidence: false })),
    ...project.localPaths.map(l => ({ id: l.id, name: l.label, value: l.path, kind: l.kind, evidence: false })),
  ];
}
/** 项目里另一条指向同一目标的资料：改路径或网址时不能撞上，否则重开后两条会并成一条 */
export function sameTargetMaterial(project: Resources, id: string, kind: MaterialKind, value: string) {
  const target = materialKey(kind, value);
  return projectMaterials(project).find(m => m.id !== id && materialKey(m.kind, m.value) === target);
}
export function projectMaterialCount(project: Resources) {
  return new Set(projectMaterials(project).map(m => materialKey(m.kind, m.value))).size;
}
export function deliverableMaterials(project: Resources, d: Deliverable): Material[] {
  const all = new Map(projectMaterials(project).map(m => [m.id, m]));
  return d.materialRefs.flatMap(ref => {
    const material = all.get(ref.id);
    return material ? [{ ...material, evidence: ref.evidence }] : [];
  });
}
export function deliverableNotes(notes: NoteItem[], projectId: string, id: string) {
  return notes.filter(n => n.projectId === projectId && n.refs.some(r => r.kind === 'deliverable' && r.id === id));
}
/** 确认交付前有没有可核对的东西：未勾的条件、材料或关联笔记。 */
export function needsDeliveryCheck(project: Project, notes: NoteItem[], d: Deliverable) {
  return d.criteria.some(c => !c.checkedOn) || d.materialRefs.length > 0 || deliverableNotes(notes, project.id, d.id).length > 0;
}
/** 交付物在 a..b 这几天动过：换了状态、勾了验收条件，或者改过 */
export function deliverableTouched(d: Deliverable, a: string, b: string) {
  const within = (x: string) => x >= a && x <= b;
  return d.statusHistory.some(h => within(h.date)) || d.criteria.some(c => c.checkedOn !== null && within(c.checkedOn)) || within(isoDateOfTs(d.updatedAt));
}
/** 交付物在 a..b 这几天进入「已交付」。状态记录的第一条是新建时或 2.9.0 以前补记的原状态，不算 */
export function deliveredWithin(d: Deliverable, a: string, b: string) {
  return d.statusHistory.some((h, i) => i > 0 && h.status === 'delivered' && h.date >= a && h.date <= b);
}
export function isNoteEvidence(note: NoteItem, id: string) {
  return note.refs.some(ref => ref.kind === 'deliverable' && ref.id === id && ref.evidence);
}

/** 只传 ID 时绑定原件；携带材料字段时新增或编辑，同一目标复用已有记录。 */
function bindMaterial(resources: Resources, input: MaterialBinding, legacyId?: string): string {
  if (!('kind' in input)) {
    if (!resources.links.some(l => l.id === input.id) && !resources.localPaths.some(p => p.id === input.id)) {
      throw new Error('这条材料已移除，请重新选择');
    }
    return input.id;
  }
  const name = input.name.trim(), value = input.value.trim(), kind = input.kind;
  if (!name || !value) throw new Error('请填写材料名称和链接或路径');
  const all = projectMaterials(resources);
  const current = input.id ? all.find(m => m.id === input.id) : undefined;
  if (input.id && !current) throw new Error('这条材料已移除，请重新选择');
  if (!legacyId) {
    if (kind === 'link' && !externalUrl(value)) throw new Error(LINK_HINT);
    const retainedPath = current && current.kind !== 'link' && current.value === value;
    if (kind !== 'link' && !retainedPath && !/^(?:\/|~\/)/.test(value)) throw new Error('请选择本地文件、文件夹，或填写绝对路径、~/ 开头的路径');
  }
  const target = materialKey(kind, value);
  const matching = all.find(m => materialKey(m.kind, m.value) === target && m.id !== current?.id);
  if (!current && matching) return matching.id;
  if (current && matching && materialKey(current.kind, current.value) !== target) throw new Error('项目里已有这个目标，请选择已有材料');
  let id = current?.id ?? legacyId ?? uid('mat');
  if (legacyId) {
    let n = 1;
    while (all.some(m => m.id === id)) id = legacyId + '-' + n++;
  }
  const previous = resources.links.find(l => l.id === id) ?? resources.localPaths.find(l => l.id === id);
  const owner = (!previous || previous.deliverableOnly) ? { deliverableOnly: true } : {};
  if (current?.kind === 'link' && kind !== 'link') resources.links = resources.links.filter(l => l.id !== id);
  if (current && current.kind !== 'link' && kind === 'link') resources.localPaths = resources.localPaths.filter(l => l.id !== id);
  if (kind === 'link') {
    const old = resources.links.find(l => l.id === id);
    const link: ProjectLink = { id, kind: old?.kind ?? 'other', label: name, url: value, ...owner };
    resources.links = old ? resources.links.map(l => l.id === id ? link : l) : [...resources.links, link];
  } else {
    const path: LocalResource = { id, kind, label: name, path: value, ...owner };
    resources.localPaths = resources.localPaths.some(l => l.id === id)
      ? resources.localPaths.map(l => l.id === id ? path : l) : [...resources.localPaths, path];
  }
  return id;
}

export function migrateDeliverables(resources: Resources, stored: StoredDeliverable[]) {
  const paths = new Map<string, LocalResource>();
  for (const path of resources.localPaths) {
    const key = materialKey(path.kind, path.path);
    const previous = paths.get(key);
    // 资料页直接绑定的名称和所有权优先；其余保留先前的 ID。
    if (!previous || (previous.deliverableOnly && !path.deliverableOnly)) paths.set(key, path);
  }
  const aliases = new Map<string, string>();
  for (const path of resources.localPaths) {
    const key = materialKey(path.kind, path.path);
    const canonical = paths.get(key)!;
    if (canonical.id === path.id) continue;
    aliases.set(path.id, canonical.id);
    if (canonical.kind === 'path' && path.kind !== 'path') paths.set(key, { ...canonical, kind: path.kind });
  }
  const pool = { ...resources, localPaths: [...paths.values()] };
  const deliverables = stored.map(({ linkUrl, localPath, materialRefs, criteria, statusHistory, ...d }): Deliverable => {
    let refs = materialRefs ?? [];
    if (refs.some(r => aliases.has(r.id))) {
      const evidenceById = new Map<string, boolean>();
      for (const ref of refs) {
        const id = aliases.get(ref.id) ?? ref.id;
        evidenceById.set(id, ref.evidence || !!evidenceById.get(id));
      }
      refs = Array.from(evidenceById, ([id, evidence]) => ({ id, evidence }));
    }
    // 旧格式仅在第一次读取时翻译；稳定 id 让离线 MCP 和尚未落盘的主窗口也看到同一份材料。
    if (!materialRefs) {
      for (const [kind, raw] of [['link', linkUrl], ['path', localPath]] as const) {
        const value = raw?.trim();
        if (!value) continue;
        const id = bindMaterial(pool, { kind, name: materialName(kind, value), value }, 'mat-' + d.id + '-' + kind);
        refs.push({ id, evidence: false });
      }
    }
    return { ...d, outcomeNote: d.outcomeNote ?? '', materialRefs: refs, criteria: criteria ?? [], statusHistory: statusHistory ?? [] };
  });
  return { ...pool, deliverables };
}

/** 自己直接绑定的项目资料保留。交付物独占的资源随最后一个引用一起移除。 */
export function pruneMaterials(project: Project): Project {
  const used = new Set(project.deliverables.flatMap(d => d.materialRefs.map(ref => ref.id)));
  return { ...project, links: project.links.filter(l => !l.deliverableOnly || used.has(l.id)),
    localPaths: project.localPaths.filter(l => !l.deliverableOnly || used.has(l.id)) };
}

function updatedCriteria(d: Deliverable, input: CriterionInput[], date: string) {
  const seen = new Set<string>();
  return input.map(c => {
    const previous = c.id ? d.criteria.find(x => x.id === c.id) : undefined;
    if (c.id && !previous) throw new Error('验收条件已移除，请重新选择');
    const title = c.title.trim();
    if (!title) throw new Error('请填写验收条件');
    const id = previous?.id ?? uid('criterion');
    if (seen.has(id)) throw new Error('同一条验收条件不能重复');
    seen.add(id);
    const checked = c.checked ?? !!previous?.checkedOn;
    return { id, title, checkedOn: checked ? previous?.checkedOn || date : null };
  });
}
/** 校验和生成整个变更后一次写入。记录实际状态变化，修改材料或成果说明不会刷新验收日期。 */
export function writeDeliverable(project: Project, notes: NoteItem[], id: string, input: DeliverableInput, now = Date.now()) {
  const date = todayIso(new Date(now));
  const old = project.deliverables.find(d => d.id === id);
  const d: Deliverable = old ? { ...old } : { id, title: '', status: 'not_started', milestoneId: null, targetDate: null,
    outcomeNote: '', materialRefs: [], criteria: [], statusHistory: [], updatedAt: now };
  if (input.title !== undefined) d.title = input.title.trim();
  if (!d.title) throw new Error('请填写交付物名称');
  if (input.milestoneId !== undefined) {
    if (input.milestoneId && !project.milestones.some(m => m.id === input.milestoneId)) throw new Error('这个阶段已移除，请重新选择');
    d.milestoneId = input.milestoneId;
  }
  if (input.targetDate !== undefined) d.targetDate = input.targetDate;
  if (input.outcomeNote !== undefined) d.outcomeNote = input.outcomeNote;
  if (input.criteria) d.criteria = updatedCriteria(d, input.criteria, date);
  if (input.status) d.status = input.status;
  if (old?.status !== d.status) {
    if (d.status === 'delivered' && d.criteria.some(c => !c.checkedOn) && !input.confirmIncomplete)
      throw new Error('还有未勾选的验收条件。确认仍要交付时，请设置 confirm_incomplete 为 true');
    // 2.9.0 以前的交付物没有状态记录：先记下改之前的状态，评级才知道这一步是往前还是往后
    const before = old && !old.statusHistory.length ? [{ status: old.status, date }] : [];
    d.statusHistory = [...d.statusHistory, ...before, { status: d.status, date }];
  }
  const pool = { links: project.links, localPaths: project.localPaths };
  if (input.materials) {
    const seen = new Set<string>();
    d.materialRefs = input.materials.map(m => {
      const resourceId = bindMaterial(pool, m);
      if (seen.has(resourceId)) throw new Error('同一份材料只需添加一次');
      seen.add(resourceId);
      return { id: resourceId, evidence: m.evidence ?? old?.materialRefs.find(r => r.id === resourceId)?.evidence ?? false };
    });
  }
  if (input.evidenceNoteIds) {
    const selected = new Set(input.evidenceNoteIds);
    if ([...selected].some(key => !notes.some(n => n.id === key && n.projectId === project.id)))
      throw new Error('验收依据只能选择本项目的笔记');
    notes = notes.map(n => {
      if (n.projectId !== project.id) return n;
      const ref = n.refs.find(r => r.kind === 'deliverable' && r.id === id);
      const evidence = selected.has(n.id);
      if (Boolean(ref?.evidence) === evidence) return n;
      return { ...n, updatedAt: now, refs: [...n.refs.filter(r => r !== ref), { kind: 'deliverable' as const, id, evidence }] };
    });
  }
  d.updatedAt = now;
  const deliverables = old ? project.deliverables.map(item => item.id === id ? d : item) : [...project.deliverables, d];
  return { project: pruneMaterials({ ...project, ...pool, deliverables, updatedAt: now }), notes, deliverable: d };
}
export interface CrossProjectMaterial {
  projectId: string;
  projectTitle: string;
  kind: 'project-material' | 'deliverable-material';
  deliverableId?: string;
  deliverableTitle?: string;
  evidence?: boolean;
  materialId: string;
}

export function alsoUsedIn(projects: Project[], currentProjectId: string, kind: MaterialKind, value: string): CrossProjectMaterial[] {
  const key = materialKey(kind, value);
  const matches: CrossProjectMaterial[] = [];
  for (const p of projects) {
    if (p.id === currentProjectId || p.status === 'done') continue;
    for (const material of [...p.links, ...p.localPaths]) {
      const location = 'url' in material ? materialKey('link', material.url) : materialKey(material.kind, material.path);
      if (location !== key) continue;
      const common = { projectId: p.id, projectTitle: p.title, materialId: material.id };
      if (!material.deliverableOnly) matches.push({ ...common, kind: 'project-material' });
      for (const d of p.deliverables) {
        const ref = d.materialRefs.find(r => r.id === material.id);
        if (ref) {
          matches.push({ ...common, kind: 'deliverable-material', deliverableId: d.id, deliverableTitle: d.title, evidence: ref.evidence });
        }
      }
    }
  }
  return matches;
}

export function sharedMaterialMoves(projects: Project[], before: Project, after: Resources) {
  const original = new Map(projectMaterials(before).map(m => [m.id, m]));
  return projectMaterials(after).flatMap(next => {
    const old = original.get(next.id);
    if (!old || materialKey(old.kind, old.value) === materialKey(next.kind, next.value)) return [];
    const matches = alsoUsedIn(projects, before.id, old.kind, old.value);
    return matches.length ? [{ old, next, matches }] : [];
  });
}

/** 各项目保留自己的资料 id 和名称，交付卡继续引用同一条记录。 */
export function moveSharedMaterials(projects: Project[], moves: ReturnType<typeof sharedMaterialMoves>): Project[] {
  if (!moves.length) return projects;
  return projects.map(project => {
    if (project.status === 'done') return project;
    const pool = { links: project.links, localPaths: project.localPaths };
    for (const { old, next, matches } of moves) {
      const ids = new Set(matches.filter(m => m.projectId === project.id).map(m => m.materialId));
      if (!ids.size) continue;
      for (const material of projectMaterials(project)) {
        if (!ids.has(material.id) || materialKey(material.kind, material.value) !== materialKey(old.kind, old.value)) continue;
        if (sameTargetMaterial(pool, material.id, next.kind, next.value)) {
          throw new Error(`「${project.title}」已有这份资料，未保存。可重试并选择「只改这里」`);
        }
        bindMaterial(pool, { ...material, kind: next.kind, value: next.value });
      }
    }
    return pool.links === project.links && pool.localPaths === project.localPaths ? project : { ...project, ...pool, updatedAt: Date.now() };
  });
}
