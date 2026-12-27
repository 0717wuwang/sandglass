import { useMemo, useState } from 'react';
import { FolderSearch } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Select';
import { relativeBindings, relocationRoots, type Binding } from '../../domain/localMaterials';
import { desktopBridge } from '../../platform/desktop';
import { matchLocations, type LocationPreview } from '../../platform/materialChecks';
import { useSandglassStore } from '../../store/useSandglassStore';

export function RelocateMaterials({ entries, onBack }: { entries: Binding[]; onBack: () => void }) {
  const options = useMemo(() => relocationRoots(entries).map(([value, count]) =>
    ({ value, label: value, hint: count + ' 项' })), [entries]);
  const [source, setSource] = useState(options[0]?.value ?? '');
  const [preview, setPreview] = useState<{ root: string; rows: LocationPreview[] }>();
  const [excluded, setExcluded] = useState(new Set<LocationPreview>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = preview?.rows.filter(row => row.path && !excluded.has(row)) ?? [];

  async function choose() {
    setBusy(true);
    setError('');
    try {
      const root = await desktopBridge.pickLocalPath(true);
      if (!root) return;
      setPreview(undefined);
      const rows = await matchLocations(root, relativeBindings(entries, source));
      setPreview({ root, rows });
      setExcluded(new Set());
    } catch {
      setError('无法检查新目录，请确认目录可读取后重试');
    } finally { setBusy(false); }
  }

  async function apply() {
    if (!preview || !selected.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const checked = await matchLocations(preview.root, selected);
      const moves = checked.map((row, i) => {
        if (!row.path || row.path !== selected[i].path) throw new Error('新位置有变化，请重新选择目录并预览');
        return { project: row.project, item: row.item, path: row.path };
      });
      const store = useSandglassStore.getState();
      await store.relocateMaterials(moves);
      store.showToast(`已更新 ${moves.length} 项资料的位置`);
      onBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法核对新位置，请重新预览');
    } finally { setBusy(false); }
  }

  return <Dialog open containFocus size="lg" ariaLabel="批量重新定位" onClose={() => { if (!busy) onBack(); }}>
    <div className="space-y-3 px-5 py-4">
      <h3 className="text-base font-semibold">批量重新定位</h3>
      <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">先选原目录，再选新电脑上对应的文件夹。按相对路径匹配，不比对文件内容。请核对已勾选的项目。更新前会自动备份，保留交付历史和磁盘原件。</p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>原目录</span>
        <Select ariaLabel="原目录" className="min-w-0 flex-1" title={source} value={source} options={options}
          disabled={busy} onChange={value => { setSource(value); setPreview(undefined); setError(''); }} />
        <button type="button" className="sg-link inline-flex items-center gap-1" disabled={busy || !source} onClick={() => void choose()}>
          <FolderSearch size={14} />选择新目录并预览
        </button>
      </div>
      {preview && <p className="break-all text-xs">新目录 <span className="ml-2">{preview.root}</span></p>}
      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
    </div>
    {preview && <ul className="min-h-0 overflow-auto border-y border-[var(--hairline)] px-5">
      {preview.rows.map(row => {
        const { project, item, path, reason } = row;
        const cards = project.deliverables.filter(d => d.materialRefs.some(r => r.id === item.id));
        return <li key={JSON.stringify([project.id, item.id])} className="border-b border-[var(--hairline)] py-2.5 last:border-none">
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-1 accent-[var(--accent)]" disabled={busy || !path}
              checked={!!path && !excluded.has(row)} onChange={() => {
                const next = new Set(excluded);
                if (!next.delete(row)) next.add(row);
                setExcluded(next);
              }} />
            <span className="min-w-0 flex-1 break-all leading-relaxed">
              <strong>{project.title} · {item.label}</strong>
              {!!cards.length && <span className="ml-2">{cards.map(d => d.title).join('、')}</span>}
              <span className="block text-[var(--ink-muted)]">{item.path}</span>
              {path && <span className="block text-[var(--accent-ink)]">→ {path}</span>}
            </span>
            {reason && <span className="text-[var(--ink-secondary)]">{reason}</span>}
          </label>
        </li>;
      })}
    </ul>}
    <div className="flex items-center gap-3 px-5 py-4 text-xs">
      <span role="status" className="mr-auto text-[var(--ink-muted)]">{busy ? '正在核对…' : preview
        ? `已选 ${selected.length} 项，跳过 ${preview.rows.length - selected.length} 项` : '只处理找不到或无法访问的绑定'}</span>
      <button type="button" autoFocus className="sg-link" disabled={busy} onClick={onBack}>返回检查</button>
      <button type="button" className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-1.5 disabled:opacity-45"
        disabled={busy || !selected.length} onClick={() => void apply()}>更新 {selected.length} 项</button>
    </div>
  </Dialog>;
}
