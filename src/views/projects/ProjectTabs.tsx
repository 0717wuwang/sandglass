import { useRef, useState, type ReactNode } from 'react';
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, GripVertical, Plus, Search } from 'lucide-react';
import type { ProjectHealthItem } from '../../domain/telemetry';
import type { ProjectStatus } from '../../domain/types';
import { PROJECT_STATUS_TONE } from '../../components/statusOptions';
import { StatusMark } from '../../components/StatusMark';
import { nextStep } from '../../domain/workProgress';
import { computeAttention } from '../../domain/attention';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort, todayIso, isoDateOfTs } from '../../utils/date';
import { useSessionState } from '../../hooks/useSessionState';
import { GroupButton, GroupLabel } from './ProjectGroup';
import { groupSummary, projectGroups } from '../../domain/projectGroups';
import { isImeKey } from '../../utils/ime';

const STATUS_SHORT: Record<ProjectStatus, string> = { planned: '规划中', active: '推进中', blocked: '阻塞', done: '已归档' };
type SwitcherFilter = ProjectStatus | 'all';

/** 项目列表里的一行（页头切换菜单和竖排侧栏共用）：点击切换；未归档的可以上下拖动调整顺序（全应用共用这一顺序） */
export function SwitcherRow({
  h,
  selected,
  sortable,
  onPick,
  meta,
}: {
  h: ProjectHealthItem;
  selected: boolean;
  sortable: boolean;
  onPick: () => void;
  meta: ReactNode;
}) {
  const sort = useSortable({ id: `pmenu:${h.project.id}`, disabled: !sortable });
  const y = sort.transform?.y ?? 0;
  return (
    <div
      ref={sort.setNodeRef}
      data-prow={h.project.id}
      className="group relative"
      style={{
        transform: y ? `translate3d(0, ${y}px, 0)` : undefined,
        transition: sort.transition,
        zIndex: sort.isDragging ? 10 : undefined,
      }}
    >
      <button
        type="button"
        onClick={onPick}
        {...(sortable ? sort.attributes : {})}
        {...(sortable ? sort.listeners : {})}
        title={sortable ? '点击打开；按住上下拖动调整顺序' : '点击打开'}
        className="sg-menu-item relative w-full text-left"
        data-active={selected || undefined}
        aria-current={selected || undefined}
        style={{
          cursor: sort.isDragging ? 'grabbing' : undefined,
          background: sort.isDragging ? 'var(--bg-surface)' : undefined,
          boxShadow: sort.isDragging ? 'var(--shadow-float)' : undefined,
        }}
      >
        {selected && (
          <span
            aria-hidden="true"
            className="absolute left-0 w-[2px]"
            style={{ top: 'max(var(--radius-sm), 7px)', bottom: 'max(var(--radius-sm), 7px)', background: h.project.color }}
          />
        )}
        {sortable && (
          <GripVertical
            size={12}
            aria-hidden="true"
            className="-ml-1 -mr-1 shrink-0 opacity-0 transition-opacity group-hover:opacity-50"
          />
        )}
        <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: h.project.color }} />
        <span className={`min-w-0 flex-1 ${selected ? 'line-clamp-2 whitespace-normal break-all font-semibold' : 'truncate'}`} title={h.project.title}>
          {h.project.title}
        </span>
        <span className="font-mono-num shrink-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
          {meta}
        </span>
      </button>
    </div>
  );
}

/** 未归档项目的右侧小字：推进中显示进度，其余显示状态 */
function projectMeta(h: ProjectHealthItem): ReactNode {
  const status = h.project.status;
  const step = h.progressPercent === 100 && nextStep(h.work);
  const percent = status === 'active' && (h.progress.phaseCount > 0 || h.totalTasks > 0);
  return <span className="inline-flex items-center gap-1" style={{ color: PROJECT_STATUS_TONE[status].fg }}
    title={percent ? (h.progress.phaseCount ? '阶段推进 ' : '任务完成 ') + h.progressPercent + '%' : undefined}>
    <StatusMark status={status} size={12} />
    {percent ? step || `${h.progressPercent}%` : STATUS_SHORT[status]}
  </span>;
}

function FoldedSummary({ rows, onPick }: { rows: ProjectHealthItem[]; onPick: (id: string) => void }) {
  const tasks = useSandglassStore(s => s.tasks);
  const days = useSandglassStore(s => s.settings.deliverableLookaheadDays);
  const { minutes, range } = groupSummary(rows);
  const risks = computeAttention(rows, tasks, todayIso(), days);
  return <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-[11px] text-[var(--ink-muted)]">
    <span className="font-mono-num">{range}</span><span>投入 {formatHoursShort(minutes)}</span>
    {risks.length > 0 && <button type="button" className="sg-link" onClick={() => onPick(risks[0].health.project.id)}
      title={risks.map(r => r.health.project.title + ' · ' + r.reasons[0].head).join('\n')}>
      {risks.length} 项需注意
    </button>}
  </div>;
}

/** 可上下拖动排序的未归档项目列表（页头切换菜单和竖排侧栏共用） */
export function SortableProjectRows({
  items,
  searching = false,
  selectedId,
  onPick,
  onMove,
}: {
  items: ProjectHealthItem[];
  searching?: boolean;
  selectedId: string | null;
  onPick: (id: string) => void;
  onMove: (activeId: string, overId: string) => void;
}) {
  const [collapsed, setCollapsed] = useSessionState<string[]>('projects.groupFolds', []);
  // 搜索结果按原顺序平铺，保持回车打开的始终是第一项。
  if (searching) return <ProjectOrder items={items} selectedId={selectedId} onPick={onPick} onMove={onMove} />;
  const groups = projectGroups(items);
  return groups.map(({ name, rows }) => {
    const folded = collapsed.includes(name);
    return <div key={name}>
      {name ? <GroupLabel name={name} count={rows.length} folded={folded}
        onToggle={() => setCollapsed(old => old.includes(name) ? old.filter(v => v !== name) : [...old, name])} />
        : groups.length > 1 && <div className="sg-menu-group">独立项目</div>}
      {folded ? <FoldedSummary rows={rows} onPick={onPick} /> : <ProjectOrder items={rows} selectedId={selectedId} onPick={onPick} onMove={onMove} />}
    </div>;
  });
}

// 每一组独立排序，拖动不能意外改变归属。
function ProjectOrder({ items, selectedId, onPick, onMove }: Parameters<typeof SortableProjectRows>[0]) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = (event: DragEndEvent) => {
    const a = String(event.active.id);
    const o = String(event.over?.id ?? '');
    if (!a.startsWith('pmenu:') || !o.startsWith('pmenu:') || a === o) return;
    onMove(a.slice(6), o.slice(6));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((h) => `pmenu:${h.project.id}`)} strategy={verticalListSortingStrategy}>
        {items.map((h) => (
          <SwitcherRow
            key={h.project.id}
            h={h}
            sortable
            selected={h.project.id === selectedId}
            onPick={() => onPick(h.project.id)}
            meta={projectMeta(h)}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
}

/**
 * 页头的项目切换：点项目名打开。可以搜索、按状态筛选、上下拖动排序；未归档在前，已归档在后；最下面新建项目
 */
export function ProjectSwitcherMenu({
  current,
  open,
  archived,
  onSelect,
  onMove,
  onCreate,
}: {
  current: ProjectHealthItem;
  open: ProjectHealthItem[];
  archived: ProjectHealthItem[];
  onSelect: (id: string) => void;
  onMove: (activeId: string, overId: string) => void;
  onCreate: () => void;
}) {
  const [show, setShow] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [statusFilter, setStatusFilter] = useState<SwitcherFilter>('all');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = (h: ProjectHealthItem) => !q || h.project.title.toLowerCase().includes(q) || !!h.project.groupName?.toLowerCase().includes(q) ||
    !!h.project.milestones.find(m => !m.done)?.title.toLowerCase().includes(q);
  const visibleOpen = (statusFilter === 'all' ? open : open.filter(({ project }) => project.status === statusFilter)).filter(matches);
  const visibleArchived = statusFilter === 'all' || statusFilter === 'done' ? archived.filter(matches) : [];
  const selectedId = current.project.id;
  const close = () => {
    setShow(false);
    setQuery('');
    trigger.current?.focus({ preventScroll: true });
  };
  const pick = (id: string) => {
    onSelect(id);
    close();
  };

  const counts: Record<SwitcherFilter, number> = {
    all: open.length + archived.length,
    active: open.filter((h) => h.project.status === 'active').length,
    blocked: open.filter((h) => h.project.status === 'blocked').length,
    planned: open.filter((h) => h.project.status === 'planned').length,
    done: archived.length,
  };
  const filters = (['all', 'active', 'blocked', 'planned', 'done'] as SwitcherFilter[]).filter(
    (f) => f === 'all' || counts[f] > 0 || f === statusFilter,
  );

  return (
    <div
      className="relative flex min-w-0"
      onKeyDown={(e) => {
        if (!e.currentTarget.contains(e.target as Node) || isImeKey(e.nativeEvent)) return;
        if (e.key === 'Escape') close();
      }}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => (show ? close() : setShow(true))}
        aria-expanded={show}
        aria-label={`切换项目，当前：${current.project.title}`}
        title={`${current.project.title}\n点击切换项目`}
        className="-mx-1.5 flex min-w-0 items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-hover)]"
      >
        <span className="h-2.5 w-2.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: current.project.color }} />
        <span className="sg-display min-w-0 truncate text-lg leading-tight">{current.project.title}</span>
        <ChevronDown
          size={15}
          className={`shrink-0 transition-transform duration-150 ${show ? 'rotate-180' : ''}`}
          style={{ color: 'var(--ink-muted)' }}
        />
      </button>
      <AnimatePresence>
        {show && (
          <>
            <div className="fixed inset-0 z-30" onClick={close} />
            <motion.section
              aria-label="全部项目"
              initial={{ opacity: 0, y: -4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -3, scale: 0.98, transition: { duration: 0.1 } }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              className="sg-menu absolute left-0 top-full z-40 mt-2 flex max-h-[64vh] w-[340px] origin-top-left flex-col"
            >
              <div className="flex items-center gap-1.5 px-2.5 pt-2.5">
                <Search size={13} aria-hidden="true" className="shrink-0" style={{ color: 'var(--ink-muted)' }} />
                <input
                  ref={search}
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || isImeKey(e.nativeEvent)) return;
                    e.preventDefault();
                    // 折叠的分组没有项目行，回车只打开列表里看得见的第一项。
                    const first = results.current?.querySelector<HTMLElement>('[data-prow]')?.dataset.prow;
                    if (first) pick(first);
                  }}
                  placeholder="搜索项目、当前阶段或分组"
                  aria-label="搜索项目"
                  className="min-w-0 flex-1 rounded-[var(--radius-md)] px-2 py-1.5 text-xs outline-none"
                />
              </div>
              <div role="radiogroup" aria-label="按项目状态筛选" className="flex flex-wrap gap-1 p-2 pb-1.5">
                {filters.map((f) => {
                  const on = statusFilter === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setStatusFilter(f)}
                      className="flex h-6 items-center gap-1 rounded-[var(--radius-btn)] px-2 text-[11.5px] font-medium transition-colors"
                      style={{
                        background: on ? 'var(--accent-soft)' : 'var(--badge-bg)',
                        color: on ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                        boxShadow: on ? 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent)' : undefined,
                      }}
                    >
                      {f !== 'all' && (
                        <StatusMark status={f} size={12} />
                      )}
                      {f === 'all' ? '全部' : STATUS_SHORT[f]}
                      <span className="font-mono-num opacity-70">{counts[f]}</span>
                    </button>
                  );
                })}
              </div>
              <div ref={results} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5" style={{ borderTop: '1px solid var(--hairline)' }}>
                {visibleOpen.length === 0 && visibleArchived.length === 0 && (
                  <p className="px-2 py-3 text-xs text-[var(--ink-muted)]">
                    没有符合条件的项目
                    <button type="button" className="sg-link ml-3" onClick={() => {
                      setQuery('');
                      setStatusFilter('all');
                      search.current?.focus();
                    }}>清空筛选</button>
                  </p>
                )}
                {visibleOpen.length > 0 && (
                  <div className="sg-menu-group flex items-center justify-between pt-2">
                    <span>未归档 {visibleOpen.length}</span>
                    <GroupButton />
                  </div>
                )}
                <SortableProjectRows items={visibleOpen} searching={!!q} selectedId={selectedId} onPick={pick} onMove={onMove} />
                {visibleArchived.length > 0 && (
                  <div
                    className="sg-menu-group mt-1 pt-2"
                    style={{ borderTop: visibleOpen.length > 0 ? '1px solid var(--hairline)' : undefined }}
                  >
                    已归档 {visibleArchived.length} · 点开可以查看或重新启用
                  </div>
                )}
                {visibleArchived.map((h) => (
                  <SwitcherRow
                    key={h.project.id}
                    h={h}
                    sortable={false}
                    selected={h.project.id === selectedId}
                    onPick={() => pick(h.project.id)}
                    meta={h.project.completedAt ? isoDateOfTs(h.project.completedAt) : ''}
                  />
                ))}
              </div>
              <div className="p-1.5" style={{ borderTop: '1px solid var(--hairline)' }}>
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onCreate();
                  }}
                  className="sg-menu-item flex w-full items-center gap-2 text-left"
                >
                  <Plus size={13} />
                  新建项目
                </button>
              </div>
            </motion.section>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
