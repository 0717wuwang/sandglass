import { setCaptureShortcut, useCaptureShortcut } from '../platform/captureShortcut';
import { isWindows } from '../platform/system';
import { Row, Toggle } from './SettingsControls';

export function CaptureShortcutRow() {
  const { enabled, busy, error } = useCaptureShortcut();
  const label = '快速录入全局快捷键';
  const keys = isWindows ? 'Ctrl + Shift + 空格' : '⌘ + Shift + 空格';
  return (
    <Row label={label} hint={`${keys} 打开快捷面板，试试「跑实验 @论文 明天 45m !高」`}>
      <Toggle checked={enabled} disabled={busy} label={label} onChange={v => void setCaptureShortcut(v)} />
      {error && <div role="status" className="text-xs text-[var(--warning)]">{error}</div>}
    </Row>
  );
}
