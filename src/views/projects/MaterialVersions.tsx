import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, Download, Trash2 } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { DeliveryClose, DeliveryPreview } from '../../components/DeliveryMaterial';
import { Select } from '../../components/Select';
import { deliverySize, deliveryTime } from '../../domain/delivery';
import { uid } from '../../domain/taskPatch';
import type { MaterialVersion, Project } from '../../domain/types';
import { captureDelivery, fileStamp, targetFor } from '../../platform/delivery';
import { inspectMaterial, materialMessage } from '../../platform/materials';
import { offerCopyCleanup, releaseUnclaimedCopies } from '../../store/deliveryCopies';
import { useSandglassStore } from '../../store/useSandglassStore';

const get = useSandglassStore.getState;

export function MaterialVersions({ project, onClose }: { project: Project; onClose: () => void }) {
  const files = project.localPaths.filter(item => item.kind !== 'folder');
  const versions = project.materialVersions ?? [];
  const [selected, select] = useState(files[0]?.id ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const item = files.find(f => f.id === selected);
  const current = () => get().projects.find(p => p.id === project.id);

  async function keep() {
    if (!item || job.current) return;
    const controller = new AbortController();
    let created: string[] = [];
    job.current = controller;
    setBusy(true);
    setMessage('');
    try {
      await get().flushPersist(true);
      const target = { projectId: project.id, id: item.id, root: item.path, relative: '' };
      const expected = await fileStamp(target);
      if (!expected) { setMessage('只能给文件留版，请先绑定具体文件'); return; }
      const captured = await captureDelivery([{ target, expected, kept: true }], controller.signal);
      created = captured.created;
      if (controller.signal.aborted) throw 'cancelled';
      const [file] = captured.files;
      const latest = current();
      if (!latest?.localPaths.some(f => f.id === item.id && f.path === item.path && f.kind === item.kind) ||
        !file?.kept || file.id !== item.id) throw 'changed';
      const at = Date.now();
      const version = { id: uid('attachment'), at, name: name.trim() || deliveryTime(at),
        file: { ...file, name: item.label, kind: item.kind, value: item.path } };
      if (!await get().updateProject(project.id, { materialVersions: [version, ...(latest.materialVersions ?? [])] })) throw 'save';
      await get().flushPersist(true);
      setName('');
      setMessage('已保留副本 · ' + deliverySize(file.size));
    } catch (error) {
      await releaseUnclaimedCopies(get, created);
      setMessage(error === 'cancelled' ? '已取消留版' : materialMessage(error));
    } finally {
      job.current = null;
      setBusy(false);
    }
  }

  async function remove(v: MaterialVersion) {
    if (!await get().requestConfirm({ title: '删除「' + v.name + '」？', message: '保留原文件和交付记录。没有其他引用的副本会另行询问是否清理。', danger: true, confirmLabel: '删除版本' })) return;
    const latest = current()?.materialVersions;
    if (!latest?.includes(v)) return;
    if (await get().updateProject(project.id, { materialVersions: latest.filter(entry => entry !== v) })) {
      setMessage('');
      await offerCopyCleanup(get, [], [v]);
    }
  }

  return createPortal(<Dialog open containFocus size="lg" ariaLabel="附件版本" onClose={() => { if (!job.current) onClose(); }}>
    <header className="flex items-center justify-between px-5 pt-4">
      <strong className="text-sm">附件版本 · {project.title}</strong>
      <DeliveryClose close={onClose} disabled={busy}/>
    </header>
    <div className="space-y-3 p-5 text-xs">
      <p className="leading-relaxed text-[var(--ink-muted)]">仅绑定路径或核对摘要无法找回旧稿。手动留版会保留至删除，相同内容共用一份副本。换机请另在设置的「交付副本」中备份和恢复。</p>
      {files.length ? <>
        <Select ariaLabel="选择要留版的文件" value={selected} onChange={select} disabled={busy}
          options={files.map(f => ({ value: f.id, label: f.label + ' · ' + f.path }))} display={item?.label} />
        <p className="break-all text-[var(--ink-muted)]">{item?.path}</p>
        <div className="flex items-center gap-3">
          <input className="min-w-0 flex-1 rounded-[var(--radius-md)] bg-[var(--bg-field)] px-3 py-2" aria-label="版本名"
            placeholder="版本名，留空使用当前时间" value={name} maxLength={80} disabled={busy} onChange={e => setName(e.target.value)} />
          <button type="button" className="sg-link flex items-center gap-1" onClick={() => void keep()} disabled={busy || !item}>
            <Archive size={14}/>{busy ? '留版中…' : '保留当前版'}</button>
          {busy && <button type="button" className="sg-menu-item" onClick={() => job.current?.abort()}>取消</button>}
        </div>
      </> : <p>在项目资料中绑定文件后，可以为它留版</p>}
      {message && <p role="status">{message}</p>}
      <div className="max-h-[46vh] overflow-y-auto">
        {versions.map(v => {
          const target = targetFor(project.id, v.file, v.id, true);
          return <div key={v.id} className="flex items-center gap-3 border-t border-[var(--hairline)] py-3">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={v.name}>{v.name} · {v.file.name}</div>
              <div className="mt-1 break-all text-[var(--ink-muted)]">{v.file.value}</div>
              <div className="mt-1 text-[var(--ink-muted)]">{deliveryTime(v.at)} · {deliverySize(v.file.size)} · {v.file.sha256.slice(0, 10)}</div>
            </div>
            <DeliveryPreview target={target} kind={v.file.kind} label="预览"/>
            <button type="button" className="sg-link flex items-center gap-1" disabled={busy}
              onClick={() => { setMessage(''); void inspectMaterial(target, 'saveCopy').catch(err => setMessage(materialMessage(err))); }}>
              <Download size={13}/>另存为</button>
            <button type="button" className="sg-menu-item" aria-label={'删除版本 ' + v.name} onClick={() => void remove(v)} disabled={busy}><Trash2 size={13}/></button>
          </div>;
        })}
      </div>
    </div>
  </Dialog>, document.body);
}
