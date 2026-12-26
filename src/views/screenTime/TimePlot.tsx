import { useId, type ReactNode } from 'react';
import { ChartTooltip } from '../../components/ChartTooltip';
import { useChartTip } from '../../hooks/useChartTip';
import { todayIso } from '../../utils/date';
import type { Scope, Totals } from './model';

// 月末常常不是整周。刻度按列定位，避免把 2 月 22 日标在 28 日下方。
export function Axis({ scope, data }: { scope: Scope; data: Totals }) {
  if (scope === 'day') return <div className="device-axis">
    {['00', '06', '12', '18', '24'].map(h => <span key={h}>{h}:00</span>)}
  </div>;
  const last = data.bins.length - 1;
  return <div className={'device-axis device-date-axis ' + scope}>{data.bins.map((bin, i) =>
    (scope === 'week' || i === last || (i % 7 === 0 && last - i > 3)) &&
    <span key={bin.label} style={{ left: scope === 'month' && (i === 0 || i === last)
      ? undefined : (i + .5) * 100 / data.bins.length + '%' }}>{bin.label}</span>)}</div>;
}

export type PlotType = 'bars' | 'trend';

export function TimePlot({ data, scope, values, chart, selected, selectedText, format, pick, segments }: {
  data: Totals; scope: Scope; values: number[]; chart: PlotType;
  selected?: number; selectedText?: string; format: (n: number) => string; pick: (i: number) => void;
  segments?: (i: number, max: number) => ReactNode;
}) {
  const { ref, tip, show, hide } = useChartTip<number>();
  const fill = useId();
  const max = Math.max(1, ...values);
  const trend = chart === 'trend';
  const x = (i: number) => (i + .5) * 100 / values.length;
  const y = (value: number) => 98 - value * 94 / max;
  // 未到的时段留白，避免趋势线在今天之后跌到零。
  const now = new Date();
  const today = todayIso(now);
  const end = data.keyHours.findIndex(day => day.date === today);
  const elapsed = end < 0 ? values.length - 1 : scope === 'day' ? now.getHours() : end;
  // 预览数据或系统时钟回拨时，不裁掉已有读数。
  const last = values.reduce((last, n, i) => n > 0 ? Math.max(i, last) : last, elapsed);
  const points = trend ? values.slice(0, last + 1).map((v, i) => x(i) + ',' + y(v)).join(' ') : '';
  return <>
    {selected !== undefined && selectedText && <p className="mt-3 text-xs" aria-live="polite">
      {data.bins[selected].label} · {selected > last ? '还没到这个时段' : selectedText}
    </p>}
    <div className={'device-bars device-plot' + (trend ? ' trend' : '')}
      ref={ref} onMouseLeave={hide} aria-label={scope === 'day' ? '按小时查看' : '按日期查看'}>
      {trend && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={fill} x2="0" y2="1">
            <stop stopColor="var(--accent)" stopOpacity=".24"/>
            <stop offset="1" stopColor="var(--accent)" stopOpacity=".015"/>
          </linearGradient>
        </defs>
        <polygon points={x(0) + ',100 ' + points + ' ' + x(last) + ',100'} fill={'url(#' + fill + ')'}/>
        <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="2"
          strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
      </svg>}
      {values.map((n, i) => <button key={i} type="button" disabled={i > last}
        aria-label={data.bins[i].label + ' · ' + (i > last ? '还没到这个时段' : format(n))}
        aria-pressed={selected === i} onClick={() => pick(i)} onMouseEnter={e => i > last ? hide() : show(e, i)}>
        {trend ? i <= last && <i style={{ top: y(n) + '%' }}/> : segments ? segments(i, max)
          : n > 0 && <i style={{ height: n * 100 / max + '%', background: selected === i ? 'var(--accent)' : 'var(--heat-2)' }}/>}
      </button>)}
      {tip && <ChartTooltip x={tip.x} y={tip.y} title={data.bins[tip.data].label}>{format(values[tip.data])}</ChartTooltip>}
    </div>
    <Axis scope={scope} data={data}/>
  </>;
}
