import { useLayoutEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { KeyboardOff, X } from 'lucide-react';
import { ChartTooltip, TipRow } from '../../components/ChartTooltip';
import { Segmented } from '../../components/Segmented';
import { useChartTip } from '../../hooks/useChartTip';
import { useLocalPref } from '../../hooks/useLocalPref';
import { legacyInput, type Counter } from '../../platform/screenTime';
import { isWindows } from '../../platform/system';
import {
  computeHeatLevel,
  computeKeySummary,
  computeShortcutSummary,
  defaultLayoutId,
  formatShare,
  getKeyboardLayout,
  heatLevelLabel,
  resolveKeySpec,
  zoneLabel,
  type HeatLevel,
  type KeyboardLayoutConfig,
  type KeyboardLayoutId,
  type KeyboardPlatform,
  type KeySpec,
} from './keyboardLayout';
import { number } from './model';

export type KeyAggregateSource =
  | { status: 'ready'; scopeLabel: string; note: string; heat: Counter; combos: Counter }
  | { status: 'unavailable'; badge?: string; reason: string; action?: ReactNode }
  | { status: 'empty'; badge: string; reason: string; action: ReactNode }
  | { status: 'invalid'; reason: string };

const HEAT_LEVELS: readonly HeatLevel[] = [0, 1, 2, 3, 4];
const WIN_LAYOUT_OPTIONS: Array<{ key: 'win-87' | 'win-104'; label: string }> = [
  { key: 'win-87', label: '87 键' },
  { key: 'win-104', label: '104 键' },
];

function resolveLegacySource(dates: string[]): KeyAggregateSource {
  const saved = legacyInput(dates);
  if (saved === 'invalid') {
    return {
      status: 'invalid',
      reason: '本机键位聚合记录格式异常，无法显示。',
    };
  }
  if (!saved || (!Object.keys(saved.heat).length && !Object.keys(saved.combos).length)) {
    return {
      status: 'unavailable',
      reason: '当前时段暂无已授权的键位聚合数据。每小时的敲击总量无法换算成各个键位的次数。',
    };
  }
  return {
    status: 'ready',
    scopeLabel: '仅流沙主窗口',
    note: '仅展示本机已保存的流沙主窗口匿名键位聚合计数，不计入全电脑总量。',
    heat: saved.heat,
    combos: saved.combos,
  };
}

function KeyHeatmapPanel({
  source,
  platform,
  layout,
  winLayout,
  onWinLayoutChange,
  selectedCode,
  onSelectCode,
  summary,
}: {
  source: Extract<KeyAggregateSource, { status: 'ready' | 'empty' }>;
  platform: KeyboardPlatform;
  layout: KeyboardLayoutConfig;
  winLayout: 'win-87' | 'win-104';
  onWinLayoutChange: (next: 'win-87' | 'win-104') => void;
  selectedCode?: string;
  onSelectCode: (code: string | undefined) => void;
  summary: ReturnType<typeof computeKeySummary>;
}) {
  const { ref, tip, show, hide } = useChartTip<KeySpec>();

  const heat = source.status === 'ready' ? source.heat : undefined;
  const selectedSpec = heat && selectedCode ? resolveKeySpec(selectedCode, layout) : undefined;
  const selectedCount = selectedSpec && heat ? (heat[selectedSpec.code] ?? 0) : 0;
  const selectedLevel = computeHeatLevel(selectedCount, summary.peak);
  const selectedRank = selectedSpec ? summary.rankByCode.get(selectedSpec.code) : undefined;

  function onBoardKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape' && selectedCode) {
      e.stopPropagation();
      onSelectCode(undefined);
    }
  }

  // 悬停只更新浮层，不重绘整块键盘键帽。
  const board = useMemo(() => {
    const renderCap = (spec: KeySpec) => {
      const style = spec.weight ? { flex: spec.weight } : undefined;
      if (!heat) return (
        <span key={spec.code} aria-hidden="true" className="device-key" data-code={spec.code} style={style}>
          <span className="device-key-label">{spec.label}</span>
          {spec.subLabel && <span className="device-key-sub">{spec.subLabel}</span>}
        </span>
      );
      const count = heat[spec.code] ?? 0;
      const level = computeHeatLevel(count, summary.peak);
      const share = formatShare(count, summary.total);
      const pressed = selectedCode === spec.code;
      return (
        <button
          key={spec.code}
          type="button"
          className="device-key"
          data-code={spec.code}
          data-heat={level}
          aria-pressed={pressed}
          aria-label={`${spec.name} · ${number(count)} 次 · ${share}`}
          style={style}
          onMouseEnter={(e) => show(e, spec)}
          onMouseMove={(e) => show(e, spec)}
          onMouseLeave={hide}
          onClick={() => onSelectCode(pressed ? undefined : spec.code)}
        >
          <span className="device-key-label">{spec.label}</span>
          {spec.subLabel && <span className="device-key-sub">{spec.subLabel}</span>}
        </button>
      );
    };

    const arrowsCluster = <div className="device-arrows">{layout.arrows.map(renderCap)}</div>;

    return (
      <>
        <div
          className={'device-board ' + layout.id}
          role="group"
          aria-label={layout.label}
          onKeyDown={onBoardKeyDown}
        >
          <div className="device-base">
            {layout.rows.map((row, i) => (
              <div key={i}>
                {row.map(renderCap)}
                {layout.macArrows && i === layout.rows.length - 1 && arrowsCluster}
              </div>
            ))}
          </div>
          {layout.hasNav && (
            <div className="device-nav">
              {layout.nav.map(renderCap)}
              {arrowsCluster}
            </div>
          )}
          {layout.hasPad && <div className="device-pad">{layout.pad.map(renderCap)}</div>}
        </div>
        {summary.extraKeys.length > 0 && (
          <div className="device-extra">
            <small>其他已记录键位</small>
            {summary.extraKeys.map(renderCap)}
          </div>
        )}
      </>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, heat, summary.peak, summary.total, summary.extraKeys, selectedCode, show, hide]);

  const tipCount = heat && tip ? (heat[tip.data.code] ?? 0) : 0;
  const tipLevel = tip ? computeHeatLevel(tipCount, summary.peak) : 0;

  return (
    <section className="device-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="sg-section-title">
            按键热力图
            <small>
              {source.status === 'ready' ? `${source.scopeLabel} · ${number(summary.total)} 次` : source.badge}
            </small>
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {platform === 'windows' && (
            <Segmented
              label="Windows 键盘布局"
              options={WIN_LAYOUT_OPTIONS}
              value={winLayout}
              onChange={onWinLayoutChange}
            />
          )}
          {heat && <div className="device-heat-legend" aria-label="热度图例">
            <span>未使用</span>
            <i className="device-heat-swatch" data-heat="0" />
            <span className="ml-1">少</span>
            {HEAT_LEVELS.slice(1).map((lvl) => (
              <i key={lvl} className="device-heat-swatch" data-heat={lvl} />
            ))}
            <span>多</span>
          </div>}
        </div>
      </div>

      <div ref={ref} className="device-board-wrap">
        <div className="device-board-tray">{board}</div>
        {heat && tip && (
          <ChartTooltip x={tip.x} y={tip.y} title={tip.data.name}>
            <TipRow label="使用次数" value={`${number(tipCount)} 次`} />
            <TipRow label="占比" value={formatShare(tipCount, summary.total)} />
            <TipRow label="热度" value={heatLevelLabel(tipLevel)} />
          </ChartTooltip>
        )}
      </div>

      {source.status === 'empty' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs" role="status">
          <p className="device-sub">{source.reason}</p>
          <div className="flex flex-wrap items-center gap-3">{source.action}</div>
        </div>
      ) : selectedSpec ? (
        <div className="device-kb-detail" aria-live="polite">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <kbd>{selectedSpec.label}</kbd>
            {selectedSpec.name !== selectedSpec.label && (
              <strong className="text-[13px] font-semibold text-[var(--ink-primary)]">
                {selectedSpec.name}
              </strong>
            )}
            <span className="device-kb-tag">{zoneLabel(selectedSpec.zone)}</span>
          </div>
          <div className="device-kb-stats">
            <span>
              次数 <b className="num">{number(selectedCount)}</b>
            </span>
            <span>
              占比 <b className="num">{formatShare(selectedCount, summary.total)}</b>
            </span>
            <span>
              热度 <b>{heatLevelLabel(selectedLevel)}</b>
            </span>
            <span>
              排行{' '}
              <b className="num">{selectedRank ? `第 ${selectedRank} 位` : '未使用'}</b>
            </span>
            <button
              type="button"
              className="sg-link inline-flex items-center gap-0.5 text-xs"
              onClick={() => onSelectCode(undefined)}
              aria-label="清除选中键位"
            >
              <X size={13} />
              清除
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
          <span>
            {layout.label} · 已使用 {summary.activeKeys} 个键位 · {source.note}
          </span>
          <span>悬停查看占比，点击键帽查看详情</span>
        </div>
      )}
    </section>
  );
}

function TopKeysCard({
  summary,
  scopeLabel,
  selectedCode,
  onSelectCode,
}: {
  summary: ReturnType<typeof computeKeySummary>;
  scopeLabel: string;
  selectedCode?: string;
  onSelectCode: (code: string | undefined) => void;
}) {
  const max = summary.topKeys[0]?.count || 1;
  return (
    <section className="device-panel">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="sg-section-title">
          高频按键排行 <small>Top 5 · {scopeLabel}</small>
        </h2>
      </div>
      {summary.topKeys.length > 0 ? (
        <div className="flex flex-col gap-1">
          {summary.topKeys.map((item) => {
            const active = selectedCode === item.spec.code;
            return (
              <button
                key={item.spec.code}
                type="button"
                className="device-top-key"
                aria-pressed={active}
                onClick={() => onSelectCode(active ? undefined : item.spec.code)}
              >
                <span className="num w-4 text-center text-[11px] text-[var(--ink-muted)]">
                  {item.rank}
                </span>
                <kbd>{item.spec.label}</kbd>
                <span className="truncate text-[12.5px] text-[var(--ink-secondary)]">
                  {item.spec.name !== item.spec.label ? item.spec.name : zoneLabel(item.spec.zone)}
                </span>
                <span className="device-track">
                  <i style={{ width: `${(item.count / max) * 100}%` }} />
                </span>
                <span className="num text-right font-medium">{number(item.count)}</span>
                <span className="num text-right text-[var(--ink-muted)]">{item.share}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="device-sub">当前时段暂无按键频次数据</p>
      )}
    </section>
  );
}

function ShortcutFrequencyCard({
  combos,
  platform,
  scopeLabel,
}: {
  combos: Counter;
  platform: KeyboardPlatform;
  scopeLabel: string;
}) {
  const summary = useMemo(
    () => computeShortcutSummary(combos, platform),
    [combos, platform],
  );
  return (
    <section className="device-panel">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="sg-section-title">
          常用快捷键{' '}
          <small>
            {scopeLabel}
            {summary.total > 0 ? ` · 共 ${number(summary.total)} 次` : ''}
          </small>
        </h2>
      </div>
      {summary.total > 0 ? (
        <div className="flex flex-col gap-1">
          {summary.items.map((item) => (
            <div key={item.code} className="device-shortcut-row">
              <kbd>{item.comboLabel}</kbd>
              <span className="truncate text-[12.5px] text-[var(--ink-secondary)]">
                {item.actionName}
              </span>
              <span className="device-track">
                <i style={{ width: `${item.ratio * 100}%` }} />
              </span>
              <span className="num text-right font-medium">{number(item.count)}</span>
              <span className="num text-right text-[var(--ink-muted)]">{item.share}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="device-sub">当前时段暂无快捷键聚合数据</p>
      )}
    </section>
  );
}

export interface KeyboardSectionProps {
  dates: string[];
  platform?: KeyboardPlatform;
  initialLayout?: KeyboardLayoutId;
  source?: KeyAggregateSource;
}

export function KeyboardSection({
  dates,
  platform,
  initialLayout,
  source,
}: KeyboardSectionProps) {
  const effectivePlatform: KeyboardPlatform = platform ?? (isWindows ? 'windows' : 'mac');
  const [savedWinLayout, setSavedWinLayout] = useLocalPref<'win-87' | 'win-104'>(
    'sandglass.device.winLayout',
    'win-104',
    (v): v is 'win-87' | 'win-104' => v === 'win-87' || v === 'win-104',
  );
  const [overrideWinLayout, setOverrideWinLayout] = useState<'win-87' | 'win-104' | undefined>(
    initialLayout === 'win-87' || initialLayout === 'win-104' ? initialLayout : undefined,
  );
  const winLayout = overrideWinLayout ?? savedWinLayout;
  const activeLayoutId: KeyboardLayoutId =
    effectivePlatform === 'windows' ? winLayout : defaultLayoutId('mac');
  const layout = getKeyboardLayout(activeLayoutId);

  const [selectedCode, setSelectedCode] = useState<string>();
  const datesKey = dates.join(',');
  // 在新键盘可点击前清掉上个时段的选择，避免覆盖第一次点击。
  useLayoutEffect(() => {
    setSelectedCode(undefined);
  }, [datesKey, activeLayoutId]);

  const resolved = useMemo(
    () => source ?? resolveLegacySource(dates),
    [source, dates],
  );

  const keySummary = useMemo(
    () => computeKeySummary(resolved.status === 'ready' ? resolved.heat : {}, layout),
    [resolved, layout],
  );

  if (resolved.status === 'invalid' || resolved.status === 'unavailable') {
    const badge = resolved.status === 'invalid' ? '记录异常' : (resolved.badge ?? '数据不可用');
    return (
      <section className="device-panel device-kb-unavailable" aria-label="按键热力图">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sg-section-title">
            按键热力图 <small>{badge}</small>
          </h2>
          <span className="text-xs text-[var(--ink-muted)]">{layout.label}</span>
        </div>
        <div className="device-kb-unavailable-body">
          <KeyboardOff size={18} className="shrink-0 text-[var(--ink-muted)]" />
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
            <p className="device-sub">{resolved.reason}</p>
            {resolved.status === 'unavailable' && resolved.action}
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      <KeyHeatmapPanel
        source={resolved}
        platform={effectivePlatform}
        layout={layout}
        winLayout={winLayout}
        onWinLayoutChange={(next) => {
          setOverrideWinLayout(next);
          setSavedWinLayout(next);
        }}
        selectedCode={selectedCode}
        onSelectCode={setSelectedCode}
        summary={keySummary}
      />
      {resolved.status === 'ready' && <div className="device-kb-insights">
        <TopKeysCard
          summary={keySummary}
          scopeLabel={resolved.scopeLabel}
          selectedCode={selectedCode}
          onSelectCode={setSelectedCode}
        />
        <ShortcutFrequencyCard
          combos={resolved.combos}
          platform={effectivePlatform}
          scopeLabel={resolved.scopeLabel}
        />
      </div>}
    </>
  );
}

/** 仅在未开启全电脑统计时，按需展示已保存的旧版主窗口聚合记录。 */
export function LegacyInput({ dates, platform }: { dates: string[]; platform?: KeyboardPlatform }) {
  const saved = legacyInput(dates);
  if (!saved) return null;
  if (saved === 'invalid') return <p className="device-sub">旧版键鼠记录格式异常，无法显示</p>;
  return <KeyboardSection dates={dates} platform={platform} />;
}
