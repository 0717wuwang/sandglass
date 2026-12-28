import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Keyboard, Monitor, Mouse, MousePointerClick, Pause, Play, RefreshCw, Route, Shuffle, SlidersHorizontal } from 'lucide-react';
import { Dialog } from '../components/Dialog';
import { DeviceSettings } from '../components/DeviceSettings';
import { PageAction, PageStatus } from '../components/PageHeaderSlots';
import { Segmented } from '../components/Segmented';
import { isStressPreview, isTauriRuntime } from '../data/repository';
import { useToday } from '../hooks/useToday';
import { checkKeymapPermission, hasInput, inputHint, macCounts, macInputPermissionHint, setDevice, systemCounts, useDevice, windowsCounts } from '../platform/screenTime';
import { isWindows } from '../platform/system';
import { useSandglassStore } from '../store/useSandglassStore';
import { formatFriendlyDate, shiftIso, shiftMonthIso } from '../utils/date';
import { MonthLandscape } from './review/MonthLandscape';
import { FocusCompare, InputChart, Usage, type InputView, type PlotType } from './screenTime/Charts';
import { KeyboardSection, LegacyInput, type KeyAggregateSource } from './screenTime/Keyboard';
import { distance, duration, number, type Scope, type Totals } from './screenTime/model';
import { periodStories, type Stories } from './screenTime/stories';
import { previewKeyAggregate, previewKeyboardOverride } from './screenTime/previewData';
import { ScreenReport } from './screenTime/ScreenReport';
import { useDeviceData, useScreenComparison } from './screenTime/useDeviceData';
import dunes from './screenTime/dunes.svg';
import './screenTime/screen.css';

type Tab = 'overview' | 'apps' | 'inputs';
const tabs = [{ key: 'overview', label: '概览' }, { key: 'apps', label: '应用' }, { key: 'inputs', label: '键鼠' }] as const;
const periods = [{ key: 'day', label: '日' }, { key: 'week', label: '周' }, { key: 'month', label: '月' }] as const;
const names = { day: '当日', week: '本周', month: '本月' };

function DeviceScene() {
  const motif = useSandglassStore(s => s.settings.motif);
  return motif === 'sandglass' ? <img className="device-scene" src={dunes} alt=""/> : <MonthLandscape motif={motif} compact/>;
}

function Numbers({ data, captions, open, preview }: {
  data: Totals; captions: Stories['captions']; open?: (field: InputView['field']) => void; preview?: boolean;
}) {
  const p = useDevice(s => s.prefs);
  const scopeTag = preview ? '模拟数据' : '全电脑';
  const metrics = [
    { field: 'keys' as const, name: '键盘敲击', icon: Keyboard, approximate: !preview && windowsCounts() },
    { field: 'clicks' as const, name: '鼠标点击', icon: MousePointerClick },
    { field: 'scroll' as const, name: '滚动事件', icon: Mouse,
      hint: macCounts() ? '含触控板惯性滚动，按系统事件计数' : '按纵向滚轮事件计数' },
    { field: 'travel' as const, name: '光标行程', icon: Route, hint: '按屏幕上的移动距离估算' },
  ].filter(x => preview || p[x.field]);
  return metrics.length ? <div className="device-metrics">{metrics.map(({ field, name, icon: Icon, hint, approximate }) => {
    const n = data[field];
    return <button key={field} title={hint} disabled={!open} onClick={() => open?.(field)}>
      <span className="flex items-center gap-1 text-xs"><Icon size={15}/><span>{name} · <span className="whitespace-nowrap">{scopeTag}</span></span>{open && <ChevronRight size={13}/>}</span>
      <b className="num">{n ? field === 'travel' ? distance(n) : <>
        {approximate && <span className="mr-1 text-xs font-medium">约</span>}{number(n)}<small>次</small>
      </> : '—'}</b>
      <span className="device-sub">{n ? captions[field] : '这段时间暂无记录'}</span>
    </button>;
  })}</div> : null;
}

function PeriodNote({ notes }: Pick<Stories, 'notes'>) {
  const [selected, setSelected] = useState<number>();
  if (!notes.length) return null;
  const index = Math.max(0, notes.findIndex(note => note.id === selected));
  return <aside aria-label="流沙手记" className="border-l-[3px] border-[var(--accent)] pl-4">
    <p className="sg-section-title leading-7 [overflow-wrap:anywhere]">{notes[index].text}</p>
    <div className="mt-1 flex items-center justify-between text-xs text-[var(--ink-muted)]">
      <span>— 流沙手记</span>
      {notes.length > 1 && <button className="sg-link flex items-center gap-1 py-1" onClick={() => setSelected(notes[(index + 1) % notes.length].id)}><Shuffle size={13}/>换一句</button>}
    </div>
  </aside>;
}

export function ScreenTimeView() {
  const { prefs: p, nativeError, error, busy, keymapGranted, keymapCheckedOn } = useDevice();
  const [settings, setSettings] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');
  // 日期变化会重新加载数据，图表偏好跟随页面，选中的时段跟随数据。
  const [input, setInput] = useState<InputView>({ field: 'keys', keys: 'heat', mouse: 'trend' });
  const [appChart, setAppChart] = useState<PlotType>('bars');
  const today = useToday();
  const [scope, setScope] = useState<Scope>(() => useDevice.getState().range?.scope ?? 'day');
  const [anchor, setAnchor] = useState(() => {
    const requested = useDevice.getState().range?.date;
    return requested === today ? undefined : requested;
  });
  useEffect(() => { useDevice.setState({ range: undefined }); }, []);
  const date = anchor ?? today;
  const stress = isStressPreview();
  const { dates, days, data, failed } = useDeviceData(scope, date);
  const stories = useMemo(() => data && periodStories(data, scope, dates[0]), [data, scope, dates]);
  const previewOverride = useMemo(() => (stress ? previewKeyboardOverride() : undefined), [stress]);
  const keyboardSource = useMemo<KeyAggregateSource | undefined>(() => {
    if (stress) {
      const platform = previewOverride?.platform ?? (isWindows ? 'windows' : 'mac');
      const mock = previewKeyAggregate(dates, platform);
      return {
        status: 'ready',
        scopeLabel: '模拟聚合数据',
        note: '开发预览模式生成的本机模拟聚合计数，仅用于界面验收，不读写真实统计。',
        heat: mock.heat,
        combos: mock.combos,
      };
    }
    if (!p.keymap || !systemCounts()) return undefined;
    const heat = data?.keyHeat ?? {};
    const combos = data?.combos ?? {};
    // 实时状态只反映今天。周、月以及中断前的同日汇总仍可查看。
    const hasRecords = Object.keys(heat).length > 0 || Object.keys(combos).length > 0;
    if (hasRecords) {
      return {
        status: 'ready',
        scopeLabel: '全电脑',
        note: '包含其他应用中的按键。敏感输入也可能计入，请在输入密码等信息前暂停统计。',
        heat,
        combos,
      };
    }
    const current = dates.includes(today) && !p.paused;
    const unavailable = current && data?.keymapUnavailable;
    const denied = unavailable && macCounts() && keymapCheckedOn === today && keymapGranted === false;
    const badge = failed ? '读取失败' : denied ? '需要输入监控权限' : unavailable ? '暂不可用' : current ? '等待记录' : '暂无记录';
    const reason = failed ? '未能读取所选时段的数据。' : denied ? macInputPermissionHint
      : unavailable ? '当前无法获取键位汇总。敲击总量单独统计，不能用来还原键位。'
      : current ? '键位按天汇总，这段时间还没有记录。'
      : '所选时段暂无键位记录。';
    return {
      status: 'empty', badge, reason,
      action: <>
        {scope === 'day' && date === today && <button type="button" className="sg-link"
          onClick={() => setAnchor(shiftIso(today, -1))}>查看昨天</button>}
        {denied && <button type="button" className="sg-link inline-flex items-center gap-1"
          onClick={() => void checkKeymapPermission(true, true)}>
          <ExternalLink size={12} />打开输入监控设置
        </button>}
        {unavailable && macCounts() && <button type="button" className="sg-link inline-flex items-center gap-1"
          onClick={() => void checkKeymapPermission(false, false)}>
          <RefreshCw size={12} />重新检测
        </button>}
      </>,
    };
  }, [stress, dates, previewOverride, p.keymap, p.paused, data, today, date, scope, keymapGranted, keymapCheckedOn, failed]);
  const period = scope === 'day' ? formatFriendlyDate(date) : scope === 'week'
    ? dates[0].slice(5) + ' – ' + dates[6].slice(5) : date.slice(0, 4) + ' 年 ' + Number(date.slice(5, 7)) + ' 月';
  const enabled = p.enabled || stress;
  const screen = (p.screen && isTauriRuntime()) || stress;
  const inputs = (systemCounts() && hasInput(p)) || stress;
  const setup = <button className="sg-link flex items-center gap-1 text-xs" onClick={() => setSettings(true)}><SlidersHorizontal size={14}/>记录设置</button>;
  function move(n: number) {
    const next = scope === 'month' ? shiftMonthIso(date, n) : shiftIso(date, n * (scope === 'day' ? 1 : 7));
    setAnchor(next >= today ? undefined : next);
  }
  const empty = (title: string, text: string) => <section className="device-panel device-empty">
    <div><h2 className="sg-section-title">{title}</h2><p className="device-sub my-3">{text}</p>{setup}</div>
    <DeviceScene/>
  </section>;
  const recording = screen || inputs;
  const detail = tab === 'apps';
  const comparison = useScreenComparison(scope, dates[0], days, enabled && screen && tab === 'overview');
  const slot = scope + date;
  return <div className="device">
    <PageStatus>{stress ? '模拟预览' : !enabled ? '未开启' : (nativeError || error || failed || data?.mouseUnavailable || data?.keyboardUnavailable || data?.keymapUnavailable) ? '记录异常' : p.paused ? '已暂停' : recording ? '记录中' : '未选择记录项'}</PageStatus>
    <PageAction><div className="flex items-center gap-4">
      {!stress && p.enabled && recording && <button disabled={busy} className="sg-link flex items-center gap-1 text-xs"
        onClick={() => void setDevice({ paused: !p.paused })}>{p.paused ? <Play size={14}/> : <Pause size={14}/>}{p.paused ? '恢复记录' : '暂停记录'}</button>}
      {!stress && p.enabled && recording && setup}
    </div></PageAction>
    {settings && <Dialog open size="md" ariaLabel="记录设置" containFocus onClose={() => setSettings(false)}>
      <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
        <h2 className="sg-section-title">记录设置</h2><button className="sg-link text-sm" onClick={() => setSettings(false)}>完成</button>
      </div>
      <div className="overflow-y-auto px-5 pb-5"><DeviceSettings /></div>
    </Dialog>}
    {(nativeError || error || failed) && <p role="alert" className="text-sm text-[var(--danger)]">{nativeError || error || '无法读取本机统计，请检查存储权限'}</p>}
    {data?.mouseUnavailable && <p role="status" className="device-sub">点击或滚轮统计暂时不可用，正在重试。其他记录不受影响。</p>}
    {data?.keyboardUnavailable && <p role="status" className="device-sub">键盘统计暂时不可用，正在重试。其他记录不受影响。</p>}
    {!enabled ? empty('给今天留一份手记', '启用后可查看前台应用用时。记录只保存在本机，不进入工作台备份、助手或复盘评分。')
      : !recording ? <>{empty('选择要记录的内容', inputHint())}<LegacyInput dates={dates}/></> : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label="屏幕时间视角" options={[...tabs]} value={tab} onChange={setTab}/>
          <div className="device-date">
            {!dates.includes(today) && <button className="sg-link text-xs" onClick={() => setAnchor(undefined)}>今天</button>}
            <button aria-label="上一时段" onClick={() => move(-1)}><ChevronLeft size={15}/></button>
            <b>{period}</b>
            <button aria-label="下一时段" disabled={dates.includes(today)} onClick={() => move(1)}><ChevronRight size={15}/></button>
            <Segmented label="统计周期" value={scope} onChange={setScope} options={[...periods]}/>
          </div>
        </div>
        {!stress && p.paused && <p className="device-sub">记录已暂停，仍可查看之前的统计</p>}
        {failed && tab === 'inputs' && keyboardSource && <KeyboardSection dates={dates} source={keyboardSource}/>}
        {data && stories && (tab === 'inputs' ? <>
          {inputs ? <>
            <Numbers data={data} captions={stories.captions} preview={stress}/>
            {!stress && data.keymapUnavailable && keyboardSource?.status === 'ready' &&
              <p role="status" className="device-sub">当前键位统计暂不可用，热力图仅显示所选时段已有的记录。</p>}
            <KeyboardSection
              dates={dates}
              platform={previewOverride?.platform}
              initialLayout={previewOverride?.layoutId}
              source={keyboardSource}
            />
            <InputChart data={data} scope={scope} preview={stress} key={slot} view={input} change={setInput}/>
            <p className="device-sub">{stress ? '开发预览模式使用模拟聚合数据，不读取或写入本机统计。' : inputHint(p.keymap)}</p>
          </> : <>
            {empty(systemCounts() ? '键鼠统计未开启' : '当前版本暂无键鼠统计', inputHint(p.keymap))}
            <KeyboardSection dates={dates}/>
          </>}
        </>
        : detail && !screen ? empty('未记录前台应用', '桌面端开启屏幕时间后可查看应用用时。')
        : <div className={'device-grid ' + (detail ? 'detail' : 'overview')}>
          {!detail && <section className="device-panel device-hero">
            <div>
              <div className="flex flex-wrap items-center gap-4">
                <button disabled={!screen} onClick={() => setTab('apps')} className="inline-flex items-center gap-1 text-[13px] font-semibold">
                  <Monitor size={15}/>{dates.includes(today) ? scope === 'day' ? '今日' : names[scope] : '所选时段'}屏幕时间 {screen && <ChevronRight size={14}/>}
                </button>
                {(data.seconds > 0 || data.keys > 0 || data.clicks > 0 || data.scroll > 0 || data.travel > 0) &&
                  <ScreenReport key={slot} dates={dates} scope={scope} data={data} comparison={comparison} preview={stress}
                    estimatedKeys={!stress && windowsCounts()}/>}
              </div>
              {screen ? <>
                <div className="device-total num">{duration(data.seconds).split(' ').map((s, i) =>
                  i % 2 ? <small key={i}>{s}</small> : <span key={i}>{s}</span>)}</div>
                {comparison && data.seconds > 0 && <p className="device-sub mb-1">
                  <span className="font-medium text-[var(--accent-ink)]">{comparison.text}</span>
                  {comparison.basis && ' · ' + comparison.basis}
                </p>}
                <p className="device-sub">{stories.captions.seconds}</p>
                {scope !== 'day' && data.screenDays > 0 && <p className="device-sub">共 {data.screenDays} 天有记录 · 日均 {duration(Math.round(data.seconds / data.screenDays))}</p>}
              </> : <p className="device-sub mt-3">{p.screen ? '桌面端可查看前台应用用时' : '屏幕时间未开启'}</p>}
            </div>
            <DeviceScene/>
          </section>}
          {!detail && <Numbers data={data} captions={stories.captions} preview={stress} open={field => {
            setInput({ ...input, field });
            setTab('inputs');
          }}/>}
          {screen && data.seconds > 0 && <Usage key={slot} data={data} scope={scope} detail={detail}
            chart={appChart} setChart={setAppChart} open={() => setTab('apps')}/>}
          {screen && !data.seconds && <p className="device-panel device-sub">{dates.includes(today) && !p.paused ? '前台活跃一小段时间后，用时会自动显示。闲置满 5 分钟、锁屏和睡眠期间不计入。' : '这一段还没有屏幕记录'}</p>}
          {!detail && screen && <FocusCompare data={data} scope={scope} date={date}/>}
        </div>)}
        {stories && tab === 'overview' && <PeriodNote key={slot} notes={stories.notes}/>}
        <p className="device-sub">仅存本机 · 设备活动不会增加专注时间，也不参与评级</p>
      </>}
  </div>;
}
