import { useToday } from '../../hooks/useToday';
import { PlanWeek } from './PlanBand';
import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { DndContext } from '@dnd-kit/core';
import { calendarDay, calendarMarks } from '../../domain/calendar';
import { liveTasks } from '../../domain/projectStatus';
import { PageStatus } from '../../components/PageHeaderSlots';
import { useSandglassStore } from '../../store/useSandglassStore';
import { getMonthGrid, parseIsoDate, shiftIso, shiftMonthIso } from '../../utils/date';
import '../../styles/month.css';
import './monthView.css';
import { MonthLoad } from './MonthLoad';
import { ScheduleToolbar } from './ScheduleToolbar';
import { useScheduleDrag } from './useScheduleDrag';

const CELLS = 42; // 固定 6 周，翻页时高度不跳
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const roomy = () => window.innerHeight >= 870;
function subscribe(listener: () => void) {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

export function MonthView({ tabs, panel, anchor, setAnchor, selectedDay, onPickDay }: {
  tabs: ReactNode;
  panel: ReactNode;
  anchor: string;
  setAnchor: (date: string) => void;
  selectedDay: string | null;
  onPickDay: (date: string | null, projectId?: string, phaseId?: string) => void;
}) {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);

  const motion = useSandglassStore((s) => s.settings.motion);
  const today = useToday();
  const month = parseIsoDate(anchor);
  const cells = useMemo(() => {
    const grid = getMonthGrid(anchor);
    const last = grid[grid.length - 1].date;
    return [...grid, ...Array.from({ length: CELLS - grid.length }, (_, i) => ({ date: shiftIso(last, i + 1), inMonth: false }))];
  }, [anchor]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const marks = useMemo(() => calendarMarks(projects, today), [projects, today]);
  const limit = useSyncExternalStore(subscribe, roomy) ? 4 : 3;
  const live = useMemo(() => liveTasks(tasks, projects), [tasks, projects]);
  const visible = (date: string) => date >= cells[0].date && date <= cells[CELLS - 1].date;
  const drag = useScheduleDrag({
    locate: (x, y) => {
      const cell = document.elementsFromPoint(x, y).find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.drop === 'day');
      return cell?.dataset.date ? { date: cell.dataset.date, start: null } : null;
    },
    step: (slot, key) => {
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
      return delta ? { ...slot, date: shiftIso(slot.date, delta) } : null;
    },
    toMove: (slot) => ({ kind: 'day', date: slot.date }),
    follow: (date) => {
      if (!visible(date)) setAnchor(date);
    },
    flip: (dir) => setAnchor(shiftMonthIso(`${anchor.slice(0, 7)}-01`, dir)),
  });
  const projected = drag.preview ? live.map(t => t.id === drag.preview!.id ? drag.preview! : t) : live;
  const days = cells.map(({date}) => calendarDay(projected, date, marks.get(date) ?? [], today));
  const current = days.filter((_,i) => cells[i].inMonth);
  const load = current.map(({date, planned, nodes, count}) => ({ date, tasks: planned.length, nodes, count }));
  const inMonthCount = new Set(current.flatMap(day => day.planned.map(t => t.id))).size;
  const deadlines = current.reduce((n, day) => n + day.nodes, 0);

  return (
    <DndContext {...drag.dnd}>
      <PageStatus><span className="hidden min-[1120px]:inline">{`${month.getFullYear()} 年 ${month.getMonth() + 1} 月 · `}</span>排了 {inMonthCount} 项 · 期限 {deadlines} 个</PageStatus>
      <ScheduleToolbar
        unit="month" summary={drag.summary}
        label={`${month.getFullYear()} 年 ${month.getMonth() + 1} 月`}
        flipDir={drag.flipDir}
        onFlip={(dir) => setAnchor(shiftMonthIso(`${anchor.slice(0, 7)}-01`, dir))}
        onToday={() => setAnchor(today)}
        tabs={tabs}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3">
        <div className="col-start-1 row-start-1 min-w-0 overflow-x-auto"><div className="min-w-[550px]">
        <div className="sg-l1 sg-planner" data-motion={motion}>
          <MonthLoad key={anchor.slice(0, 7)} days={load} selectedDay={selectedDay} onPickDay={onPickDay} />
          <div className="sg-month-weekdays text-[11.5px]">
            {WEEKDAYS.map((d) => <span key={d}>周{d}</span>)}
          </div>
          <div className="sg-planner-grid">
            {Array.from({length: CELLS / 7}, (_, i) => (
              <PlanWeek key={i} days={days.slice(i*7,i*7+7)} tasks={projected} projects={projectById}
                month={anchor.slice(0,7)} limit={limit} today={today} drag={drag}
                selectedDay={selectedDay} onPickDay={onPickDay} />
            ))}
          </div>
        </div>
        </div></div>
        {panel}
      </div>
      <div aria-live="polite" className="sr-only">{drag.live}</div>
    </DndContext>
  );
}
