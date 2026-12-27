import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Image as ImageIcon, X } from 'lucide-react';
import { Mark } from '../../components/DeliveryMaterial';
import { Dialog } from '../../components/Dialog';
import { Segmented } from '../../components/Segmented';
import { Row, Toggle } from '../../components/SettingsControls';
import { MOTIFS } from '../../domain/motifs';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { duration } from './model';
import { renderReport, reportSnapshot, type ReportOptions, type ReportProps } from './report';

export function ScreenReport(props: ReportProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [card, setCard] = useState<ReturnType<typeof reportSnapshot>>();
  function close() {
    setCard(undefined);
    button.current?.focus({ preventScroll: true });
  }
  return <>
    <button ref={button} className="sg-link inline-flex items-center gap-1 text-xs"
      onClick={() => setCard(reportSnapshot(props, useSandglassStore.getState().projects))}>
      <ImageIcon size={14}/>分享长图
    </button>
    {card && createPortal(<ReportDialog card={card} close={close}/>, document.body)}
  </>;
}

function ProjectChoices({ rows, selected, change }: {
  rows: [string, number][]; selected: number[]; change: (next: number[]) => void;
}) {
  const [query, setQuery] = useState('');
  const matches = rows.map(([title, seconds], index) => ({ title, seconds, index }))
    .filter(row => row.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="mt-3" role="group" aria-label="选择项目">
    <div className="mb-2 flex items-center justify-between text-[13px]">
      <span>选择项目</span>
      <span className="num text-xs text-[var(--ink-muted)]">{selected.length} / 3</span>
    </div>
    {rows.length > 6 && <input className="mb-2 w-full rounded-[var(--radius-sm)] bg-[var(--bg-elevated)] px-3 py-2 text-xs"
      aria-label="搜索项目" placeholder="搜索项目" value={query} onChange={e => setQuery(e.target.value)} />}
    <div className="max-h-48 overflow-y-auto">
      {matches.map(({ title, seconds, index }) => {
        const checked = selected.includes(index);
        return <button key={index} type="button" role="checkbox" aria-checked={checked} aria-label={title}
          disabled={!checked && selected.length >= 3} title={title}
          onClick={() => change(checked ? selected.filter(i => i !== index) : [...selected, index])}
          className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-1 py-2 text-left text-xs hover:bg-[var(--bg-hover)] disabled:opacity-50">
          <Mark checked={checked}/>
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {seconds > 0 && <span className="num text-[var(--ink-muted)]">{duration(seconds)}</span>}
        </button>;
      })}
      {!matches.length && <p className="device-sub py-2">{rows.length ? '没有匹配的项目' : '暂无项目'}</p>}
    </div>
  </div>;
}

function ReportDialog({ card, close }: { card: ReturnType<typeof reportSnapshot>; close: () => void }) {
  const [options, setOptions] = useState<ReportOptions>(() => ({
    motif: useSandglassStore.getState().settings.motif, apps: false, projects: [], numbers: true, inputs: !card.seconds,
  }));
  const [zoom, setZoom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const png = useMemo(() => {
    try { return renderReport(card, options); } catch { return ''; }
  }, [card, options]);

  async function save() {
    setSaving(true);
    setFailed(false);
    try {
      const name = 'sandglass-' + card.scope + '-' + card.date.slice(0, 10) + '.png';
      if (await desktopBridge.savePngDataUrl(name, png)) {
        useSandglassStore.getState().showToast('已保存分享长图');
        close();
      }
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return <Dialog open containFocus onClose={close} size="lg" ariaLabel="分享长图">
    <header className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
      <h2 className="sg-section-title">分享长图</h2>
      <button aria-label="关闭预览" onClick={close}><X size={16}/></button>
    </header>
    <div className="screen-report">
      <div className="screen-report-preview">
        {png ? <button type="button" aria-label={zoom ? '查看完整长图' : '放大长图预览'} aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
          <img src={png} alt="屏幕时间长图预览"/>
        </button> : <p role="alert">无法生成预览，请重新打开</p>}
      </div>
      <div className="overflow-y-auto p-5">
        <h3 className="mb-3 text-[13px] font-medium">长图主题</h3>
        <Segmented label="长图主题" options={Object.values(MOTIFS).map(({ key, name }) => ({ key, label: name }))}
          value={options.motif} onChange={motif => setOptions({ ...options, motif })}/>
        <div className="mt-4">
          <Row label="具体数值">
            <Toggle label="具体数值" checked={options.numbers} onChange={numbers => setOptions({ ...options, numbers })}/>
          </Row>
          {card.seconds > 0 && card.inputs.length > 0 && <Row label="键鼠统计">
            <Toggle label="键鼠统计" checked={options.inputs} onChange={inputs => setOptions({ ...options, inputs })}/>
          </Row>}
          {card.apps.length > 0 && <Row label="应用名称">
            <Toggle label="应用名称" checked={options.apps} onChange={apps => setOptions({ ...options, apps })}/>
          </Row>}
        </div>
        <ProjectChoices rows={card.projects} selected={options.projects} change={projects => setOptions({ ...options, projects })}/>
      </div>
    </div>
    <footer className="flex items-center justify-end gap-3 border-t border-[var(--hairline)] px-5 py-3 text-xs">
      {failed && <span role="alert" className="text-[var(--danger)]">保存失败，请重试</span>}
      <button className="px-btn-primary inline-flex items-center gap-2 rounded-[var(--radius-btn)] bg-[var(--accent)] px-4 py-2"
        disabled={!png || saving} onClick={() => void save()}><Download size={14}/>保存 PNG</button>
    </footer>
  </Dialog>;
}
