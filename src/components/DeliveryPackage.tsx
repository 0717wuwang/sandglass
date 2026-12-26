import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleCheck, FileArchive, FileText, FolderSearch, RefreshCw } from 'lucide-react';
import { deliverySize, deliveryTime, materialDirectory } from '../domain/delivery';
import type { DeliveryRecord } from '../domain/types';
import { uid } from '../domain/taskPatch';
import { clearPackageLocations, packageDelivery, type PackageAction, type PackageRow } from '../platform/delivery';
import { materialMessage } from '../platform/materials';
import { useSandglassStore } from '../store/useSandglassStore';
import { useDialogEscape } from '../hooks/useDialogKeyboard';
import { Mark } from './DeliveryMaterial';

const sources = { copy: '交付副本', original: '当前原件', located: '已核对新位置' };
function explain(error: unknown) {
  switch (error) {
    case 'unsupported': return '没有当时的内容记录，无法核对';
    case 'changed': return '文件内容与定稿不符，或记录已变化';
    case 'noSpace': return '空间不足，请更换保存位置';
    case 'cancelled': return '操作已取消，已保留本次选择';
    default: return materialMessage(error);
  }
}

export function DeliveryPackage({ record, projectId, cardId, back }: {
  record: DeliveryRecord; projectId: string; cardId: string; back: () => void;
}) {
  const [session] = useState(() => uid('pack'));
  const [rows, setRows] = useState<PackageRow[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [manifest, setManifest] = useState(true);
  const [busy, setBusy] = useState<PackageAction['kind'] | null>(null);
  const [message, setMessage] = useState('');
  const current = useRef<AbortController | null>(null);
  useDialogEscape(true, () => current.current ? current.current.abort() : back());
  const receipt = record.id;
  const run = useCallback(async (action: PackageAction) => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(action.kind);
    setMessage('');
    try {
      if (action.kind === 'check') await useSandglassStore.getState().flushPersist(true);
      const result = await packageDelivery({ session, projectId, cardId, receipt }, action, controller.signal);
      if (current.current !== controller) return;
      if (action.kind === 'export') setMessage('已导出 ZIP · ' + action.files.length + ' 份定稿');
      else if (action.kind === 'check') setRows(result);
      else setRows(old => old.map(row => row.id === action.id ? result[0] : row));
    } catch (error) {
      if (current.current === controller) setMessage(explain(error));
    } finally {
      if (current.current === controller) {
        current.current = null;
        setBusy(null);
      }
    }
  }, [session, projectId, cardId, receipt]);

  useEffect(() => {
    void run({ kind: 'check' });
    return () => {
      current.current?.abort();
      current.current = null;
      clearPackageLocations(session);
    };
  }, [run, session]);

  const byId = new Map(record.materials.map(m => [m.id, m]));
  const files = rows.flatMap(r => r.source && !skipped.includes(r.id) ? [{ id: r.id, source: r.source }] : []);
  const pending = rows.length - files.length - skipped.length;
  const size = files.reduce((total, f) => total + (byId.get(f.id)?.size ?? 0), 0);
  return <>
    <div data-keep-backdrop="" className="flex items-center gap-3 border-b border-[var(--hairline)] px-5 py-4">
      <button type="button" disabled={!!busy} onClick={back} className="sg-link flex shrink-0 items-center gap-1 text-xs"><ArrowLeft size={14} />返回清单</button>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold">打包交付 · {record.title}</h2>
        <p className="text-xs text-[var(--ink-muted)]">{record.confirmedAt && deliveryTime(record.confirmedAt) + ' · '}仅打包本次核对一致的文件</p>
      </div>
      <button type="button" disabled={!!busy} className="sg-link flex shrink-0 items-center gap-1 text-xs" onClick={() => void run({ kind: 'check' })}><RefreshCw size={13} />重新核对</button>
    </div>
    <div className="min-h-0 overflow-y-auto px-5 text-xs">
      {rows.map(r => {
        const m = byId.get(r.id);
        const skip = skipped.includes(r.id);
        return <div className="flex flex-wrap items-center gap-3 border-b border-[var(--hairline)] py-3" key={r.id}>
          <FileText size={17} className="text-[var(--accent-ink)]"/>
          <div className="min-w-36 flex-1">
            <div className={'break-all text-[13px] font-medium ' + (skip ? 'line-through opacity-60' : '')}>{r.name}</div>
            {m && <div className="mt-1 break-all text-[var(--ink-muted)]">{m.size != null && deliverySize(m.size) + ' · '}{materialDirectory(m, record.materials)}</div>}
            {!r.source && !skip && <div className="mt-1 text-[var(--warning)]">{explain(r.error)}</div>}
          </div>
          {skip ? <button type="button" className="sg-link" disabled={!!busy}
            onClick={() => { setSkipped(skipped.filter(id => id !== r.id)); setMessage(''); }}>恢复</button>
          : r.source ? <span className="flex items-center gap-1 text-[var(--success)]"><CircleCheck size={14} />{sources[r.source]}</span>
          : <>
            <button type="button" disabled={!!busy} className="sg-link" onClick={() => { setSkipped([...skipped, r.id]); setMessage(''); }}>跳过</button>
            {m?.sha256 && <button type="button" className="sg-link flex items-center gap-1" disabled={!!busy}
              onClick={() => void run({ kind: 'locate', id: r.id })}><FolderSearch size={14} />重新定位</button>}
          </>}
        </div>;
      })}
      <button role="checkbox" type="button" aria-checked={manifest} disabled={!!busy} className="flex items-center gap-2 py-4"
        onClick={() => { setManifest(!manifest); setMessage(''); }}><Mark checked={manifest} />附带交付清单.md</button>
    </div>
    <div className="flex flex-wrap items-center gap-3 border-t border-[var(--hairline)] px-5 py-4 text-xs">
      <span role="status" className="min-w-0 flex-1">{busy ? busy === 'export' ? '正在打包…' : '正在核对内容…' :
        message || [files.length + ' 份文件', deliverySize(size), pending > 0 && pending + ' 份待处理', skipped.length > 0 && '已跳过 ' + skipped.length + ' 份'].filter(Boolean).join(' · ')}</span>
      {busy ? <button className="sg-link" type="button" onClick={() => current.current?.abort()}>停止</button> :
        <button type="button" className="px-btn-primary flex items-center gap-1 rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-40"
          disabled={!files.length || pending !== 0} onClick={() => void run({ kind: 'export', files, manifest, title: record.title })}>
          <FileArchive size={14} />导出 ZIP
        </button>}
    </div>
  </>;
}
