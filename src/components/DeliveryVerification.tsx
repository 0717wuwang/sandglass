import { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { DeliveryMaterial } from '../domain/types';
import { checkOriginal, targetFor } from '../platform/delivery';

export function DeliveryVerification({ projectId, receipt, material }: {
  projectId: string; receipt: string; material: DeliveryMaterial;
}) {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void checkOriginal(targetFor(projectId, material, receipt), material, attempt > 0, controller.signal)
      .then(message => { if (!controller.signal.aborted) setStatus(message); });
    return () => controller.abort();
  }, [projectId, receipt, material, attempt]);
  const warning = ['原件找不到', '验收后有修改', '无法核对'].includes(status);
  return <span className="inline-flex flex-wrap items-center gap-2 text-[11.5px]">
    <span role="status" className={'inline-flex items-center gap-1 ' + (warning ? 'text-[var(--warning)]' : 'text-[var(--ink-muted)]')}>
      {warning && <AlertTriangle size={12} />}{status || '正在核对…'}
    </span>
    {material.sha256 && <button type="button" className="sg-link inline-flex items-center gap-1" disabled={!status}
      onClick={() => { setStatus(''); setAttempt(n => n + 1); }}><RefreshCw size={11} />复核原件</button>}
    {warning && !material.kept && <span className="text-[var(--ink-muted)]">未留副本，无法还原</span>}
  </span>;
}
