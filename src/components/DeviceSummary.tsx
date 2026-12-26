import { ChevronRight, Monitor } from 'lucide-react';
import { useDevice, windowsCounts } from '../platform/screenTime';
import { useSandglassStore } from '../store/useSandglassStore';
import { distance, duration, number, type Scope } from '../views/screenTime/model';
import { useDeviceData } from '../views/screenTime/useDeviceData';

interface Props { place: 'review' | 'home'; date: string; scope: Scope }
export function DeviceSummary(props: Props) {
  const shown = useDevice(s => s.prefs.enabled && s.prefs[props.place]);
  return shown ? <Summary {...props} /> : null;
}

function Summary({ scope, date, place }: Props) {
  const { data } = useDeviceData(scope, date);
  if (!data) return null;
  const items = [
    data.seconds ? '屏幕 ' + duration(data.seconds) : '',
    data.keys ? (windowsCounts() ? '敲击约 ' : '敲击 ') + number(data.keys) + ' 次' : '',
    data.clicks ? '点击 ' + number(data.clicks) + ' 次' : '',
    data.scroll ? '滚动事件 ' + number(data.scroll) + ' 次' : '',
    data.travel ? '光标行程约 ' + distance(data.travel) : '',
  ].filter(Boolean);
  if (!items.length) return null;
  return <button className={'flex w-full items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] ' + (place === 'home' ? 'mt-4' : '')}
    onClick={() => {
      useDevice.setState({ range: { scope, date } });
      useSandglassStore.getState().jumpTo('screen');
    }}>
    <Monitor className="shrink-0" size={15} />
    <span className="min-w-0 flex-1 leading-5">{items.slice(0, place === 'home' ? 2 : 3).join('　·　')}</span>
    <ChevronRight className="shrink-0" size={14}/>
  </button>;
}
