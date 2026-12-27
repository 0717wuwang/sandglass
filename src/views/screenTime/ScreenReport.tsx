import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Image as ImageIcon, X } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { Segmented } from '../../components/Segmented';
import { Row, Toggle } from '../../components/SettingsControls';
import { MOTIFS } from '../../domain/motifs';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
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

function ReportDialog({ card, close }: { card: ReturnType<typeof reportSnapshot>; close: () => void }) {
  const [options, setOptions] = useState<ReportOptions>(() => ({
    motif: useSandglassStore.getState().settings.motif, apps: false, projects: false, numbers: true,
  }));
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
        {png ? <img src={png} alt="屏幕时间长图预览"/> : <p role="alert">无法生成预览，请重新打开</p>}
      </div>
      <div className="p-5">
        <h3 className="mb-3 text-[13px] font-medium">长图主题</h3>
        <Segmented label="长图主题" options={Object.values(MOTIFS).map(({ key, name }) => ({ key, label: name }))}
          value={options.motif} onChange={motif => setOptions({ ...options, motif })}/>
        <div className="mt-4">
          {([['numbers', '具体数值'], ['apps', '应用名称'], ['projects', '项目名称']] as const).map(([key, label]) =>
            <Row key={key} label={label}>
              <Toggle label={label} checked={options[key]} disabled={key !== 'numbers' && !card[key].length}
                onChange={value => setOptions({ ...options, [key]: value })}/>
            </Row>)}
        </div>
        <p className="device-sub mt-4">仅在本机生成。名称最多各显示三项，不含键鼠数据。关闭数值后保留日期和相对分布。</p>
      </div>
    </div>
    <footer className="flex items-center justify-end gap-3 border-t border-[var(--hairline)] px-5 py-3 text-xs">
      {failed && <span role="alert" className="text-[var(--danger)]">保存失败，请重试</span>}
      <button className="px-btn-primary inline-flex items-center gap-2 rounded-[var(--radius-btn)] bg-[var(--accent)] px-4 py-2"
        disabled={!png || saving} onClick={() => void save()}><Download size={14}/>保存 PNG</button>
    </footer>
  </Dialog>;
}
