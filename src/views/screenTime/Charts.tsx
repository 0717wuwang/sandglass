import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Segmented } from '../../components/Segmented';
import { useSandglassStore } from '../../store/useSandglassStore';
import { distance, duration, number, type Scope, type Totals } from './model';
import { useDevice, windowsCounts } from '../../platform/screenTime';
import { KeyHours } from './KeyHours';
import { Axis, TimePlot, type PlotType } from './TimePlot';

export type { PlotType } from './TimePlot';
const chartOptions: { key: PlotType; label: string }[] = [
  { key: 'bars', label: '柱状图' }, { key: 'trend', label: '趋势图' },
];

const color = (i: number) => 'var(--proj-' + (i % 6 + 1) + ')';

export function Usage({ data, detail, scope, open, chart, setChart }: {
  data: Totals; detail: boolean; scope: Scope; open: () => void;
  chart: PlotType; setChart: (value: PlotType) => void;
}) {
  const [selected, setSelected] = useState('');
  const [index, setIndex] = useState<number>();
  const bin = !detail || index === undefined ? null : data.bins[index];
  const at = (b: Totals['bins'][number]) => detail && selected ? b.apps[selected] || 0 : b.seconds;
  const values = data.bins.map(at);
  const max = Math.max(1, ...values);
  const ranking = bin ? Object.entries(bin.apps).sort((a, b) => b[1] - a[1]) : data.apps;
  const colors = new Map(data.apps.map(([name], i) => [name, color(i)]));
  const segments = (i: number, scale: number) => {
    const counts = data.bins[i].apps;
    const names = data.apps.length > 20 ? Object.keys(counts) : colors.keys();
    return Array.from(names, app => counts[app] && (!detail || !selected || selected === app)
      ? <i key={app} style={{ background: colors.get(app), [detail ? 'height' : 'width']: counts[app] * 100 / scale + '%' }}/> : null);
  };
  if (!detail) return <>
    <div className="device-tape">
      <div className="device-bars tape" aria-label={scope === 'day' ? '按小时查看' : '按日期查看'}>
        {data.bins.map((b, i) => <button key={i} title={b.label + ' · ' + duration(b.seconds)}
          aria-label={b.label + ' · ' + duration(b.seconds)} onClick={() => {
            setSelected(''); setIndex(i); open();
          }}>{segments(i, scope === 'day' ? 3600 : max)}</button>)}
      </div>
      <Axis scope={scope} data={data}/>
    </div>
    <AppShare data={data} open={app => { setSelected(app); setIndex(undefined); open(); }}/>
  </>;
  return <>
    <div className="device-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sg-section-title">{selected || '全部应用'} <small>{duration(data.bins.reduce((s, b) => s + at(b), 0))}</small></h2>
        <div className="flex items-center gap-3">
          {(selected || bin) && <button className="sg-link text-xs" onClick={() => { setSelected(''); setIndex(undefined); }}>恢复全部</button>}
          <Segmented label="应用图表" options={chartOptions} value={chart} onChange={setChart}/>
        </div>
      </div>
      <TimePlot data={data} scope={scope} values={values} chart={chart} selected={index} format={duration}
        segments={segments} pick={i => setIndex(index === i ? undefined : i)}/>
      <p className="mt-2 text-xs text-[var(--ink-muted)]">{bin
        ? bin.label + ' · ' + (selected || '合计') + ' ' + duration(at(bin))
        : '点选时段查看当时使用的应用，点应用名查看分布'}</p>
    </div>
    <section className="device-panel">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="sg-section-title">{bin ? bin.label + ' · 应用' : '应用用时'}</h2>
      </div>
      {ranking.map(([name, n]) => <button key={name} className="device-rank" aria-pressed={selected === name} onClick={() => {
        setSelected(selected === name ? '' : name);
        setIndex(undefined);
      }}>
        <i style={{ background: colors.get(name) }}/>
        <span className="truncate" title={name}>{name}</span>
        <span className="device-track"><i style={{ width: (n / ranking[0][1] * 100) + '%', background: colors.get(name) }} /></span>
        <span className="num text-right">{duration(n)}</span>
        <span className="num text-right text-[var(--ink-muted)]">{Math.round(n * 100 / (bin?.seconds ?? data.seconds))}%</span>
      </button>)}
      {!ranking.length && <p className="text-xs text-[var(--ink-muted)]">这段时间没有记录</p>}
    </section>
  </>;
}

function AppShare({ data, open }: { data: Totals; open: (app: string) => void }) {
  const [hover, setHover] = useState<number>();
  const parts = data.apps.slice(0, 5).map(([app, seconds], i) => ({ app, seconds, name: app, color: color(i) }));
  if (data.apps.length > 5) parts.push({
    app: '', name: '其他 ' + (data.apps.length - 5) + ' 个', color: 'var(--hairline-strong)',
    seconds: data.seconds - parts.reduce((s, item) => s + item.seconds, 0),
  });
  const share = (n: number) => Math.round(n * 100 / data.seconds) + '%';
  const active = parts[hover ?? 0] ?? parts[0];
  return <section className="device-panel device-share">
    <div className="flex items-center justify-between">
      <h2 className="sg-section-title">应用用时</h2>
      <button className="sg-link flex items-center gap-1 text-xs" onClick={() => open('')}>查看全部 <ArrowRight size={13}/></button>
    </div>
    <div className="device-share-body" onMouseLeave={() => setHover(undefined)}>
      <div className="device-ring" aria-hidden="true">
        <svg viewBox="0 0 100 100" fill="none">
          {parts.map((part, i) => {
            const pct = part.seconds * 100 / data.seconds;
            const start = parts.slice(0, i).reduce((s, p) => s + p.seconds, 0) * 100 / data.seconds;
            const gap = parts.length === 1 ? 0 : Math.min(.7, pct / 5);
            return <circle key={part.app} cx="50" cy="50" r="41" pathLength="100"
              stroke={part.color} strokeWidth={active === part ? 12 : 9} transform="rotate(-90 50 50)"
              strokeDasharray={(pct - gap) + ' 100'} strokeDashoffset={-start}
              onMouseEnter={() => setHover(i)} onClick={() => open(part.app)}/>;
          })}
        </svg>
        <div><b className="num">{share(active.seconds)}</b><span className="truncate">{active.name}</span></div>
      </div>
      <div>{parts.map((part, i) => <button key={part.app} className="device-share-row"
        aria-label={part.name} data-highlight={hover === i} onMouseEnter={() => setHover(i)}
        onFocus={() => setHover(i)} onBlur={() => setHover(undefined)} onClick={() => open(part.app)}>
        <i style={{ background: part.color }}/><span className="truncate" title={part.name}>{part.name}</span>
        <span className="num">{duration(part.seconds)}</span>
        <span className="num text-[var(--ink-muted)]">{share(part.seconds)}</span>
      </button>)}</div>
    </div>
  </section>;
}

export function FocusCompare({ data, scope, date }: { data: Totals; scope: Scope; date: string }) {
  const open = useSandglassStore(s => s.openReview);
  return <section className="device-panel device-focus">
    <h2 className="sg-section-title">专注对照</h2>
    <strong className="num my-3 block text-2xl font-semibold">{duration(data.focus)}</strong>
    <div className="flex gap-1">{Array.from({ length: 28 }, (_, i) =>
      <i className="h-3 flex-1 rounded-[1px]" key={i} style={{ background: 'var(--ink-on-dark-accent)', opacity: i < Math.round(28 * data.overlap / (data.focus || 1)) ? 1 : 0.18 }}/>)}</div>
    <p className="mt-2 text-xs">与屏幕使用约重合 {duration(data.overlap)}</p>
    <p className="my-3 text-xs leading-5 text-[var(--ink-on-dark-muted)]">按计时区间和屏幕活跃分钟估算，补记不算重合。专注时长独立计算。</p>
    <button className="flex w-full items-center justify-between border-t border-current/20 pt-3 text-xs text-[var(--ink-on-dark-accent)]"
      onClick={() => {
        const store = useSandglassStore.getState();
        store.setReviewTab('day');
        open(scope, date);
        store.jumpTo('telemetry');
      }}>查看同期复盘 <ArrowRight size={14}/></button>
  </section>;
}

const labels = { keys: '敲击', clicks: '点击', scroll: '滚动事件', travel: '光标行程' };
export type InputView = { field: keyof typeof labels; keys: 'heat' | PlotType; mouse: PlotType };

export function InputChart({ data, scope, preview, view, change }: {
  data: Totals; scope: Scope; preview?: boolean; view: InputView; change: (next: InputView) => void;
}) {
  const prefs = useDevice(s => s.prefs);
  const [picked, setPicked] = useState<number>();
  const options = (Object.keys(labels) as (keyof typeof labels)[])
    .filter(k => preview || prefs[k])
    .map(key => ({ key, label: labels[key] }));
  if (!options.length) return null;
  const field = (preview || prefs[view.field]) ? view.field : options[0].key;
  const chart = field === 'keys' ? view.keys : view.mouse;
  const values = data.bins.map(b => b[field]);
  const approximate = !preview && field === 'keys' && windowsCounts();
  const format = (n: number) => field === 'travel' ? distance(n) : (approximate ? '约 ' : '') + number(n) + ' 次';
  const max = Math.max(...values);
  // 周、月的热力图每小时一格，其他图每天一列。只换图形时保留选中的小时。
  const byDay = field === 'keys' && scope !== 'day';
  const i = picked === undefined ? values.indexOf(max) : byDay ? Math.floor(picked / 24) : picked;
  function pickColumn(column: number) {
    if (!byDay) return setPicked(column);
    if (picked !== undefined && column === i) return;
    const hours = data.keyHours[column].keys;
    const peak = hours.reduce((best, n, h) => n > hours[best] ? h : best, 0);
    setPicked(column * 24 + peak);
  }
  return <section className="device-panel">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="sg-section-title">{labels[field]}时段 <small>{preview ? '模拟数据' : '全电脑'}</small></h2>
        {field === 'keys'
          ? <Segmented label="敲击图表" value={view.keys} onChange={keys => change({ ...view, keys })}
              options={[{ key: 'heat', label: '热力图' }, ...chartOptions]} />
          : <Segmented label="鼠标图表" value={view.mouse} onChange={mouse => change({ ...view, mouse })} options={chartOptions}/>}
      </div>
      {options.length > 1 && <Segmented label="输入类型" options={options} value={field}
        onChange={field => { change({ ...view, field }); setPicked(undefined); }} />}
    </div>
    {!max ? <p className="device-sub mt-3">这段时间暂无{labels[field]}记录</p>
      : chart === 'heat' ? <KeyHours days={data.keyHours} scope={scope} approximate={approximate} picked={picked} setPicked={setPicked}/>
      : <TimePlot data={data} scope={scope} values={values} chart={chart} selected={i} format={format} pick={pickColumn}
          selectedText={labels[field] + (approximate ? '' : ' ') + format(values[i])}/>}
  </section>;
}
