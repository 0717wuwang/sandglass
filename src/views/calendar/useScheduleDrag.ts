import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PointerSensor, useSensor, useSensors, type DragStartEvent, type PointerSensorOptions, type SensorProps } from '@dnd-kit/core';
import { DAY_MINUTES, scheduledAfterDue, taskSlot, toHHMM } from '../../domain/calendar';
import { scheduleAfterMove, type ScheduleMove } from '../../domain/reschedule';
import type { Task } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import { canSpan, shiftPlan } from '../../domain/taskDates';
import { sameSlot } from '../../domain/timePlan';
import { daysFromToday, shiftIso, weekdayShort } from '../../utils/date';

/** 落点：哪天、几点开始（分钟）；null = 「未定时」。月视图只看日期 */
export interface Slot {
  date: string;
  start: number | null;
}

export interface Moving {
  task: Task;
  via: 'pointer' | 'keyboard';
  from: Slot;
  /** 指针按在块里离块顶多少 px：周视图拖时间块时，块顶跟着指针走、不跳 */
  grabY: number;
  originDate?: string;
  edge?: 'start' | 'end';
}

/** useDraggable 的 data */
export interface DragData {
  task: Task;
  from: Slot;
}

interface Options {
  /** 指针在 (x, y) 时落在哪；不在可放的地方返回 null */
  locate: (x: number, y: number, moving: Moving) => Slot | null;
  /** 键盘拿起后按方向键挪一步；这个键不管返回 null */
  step: (slot: Slot, key: string, moving: Moving) => Slot | null;
  toMove: (slot: Slot) => ScheduleMove;
  /** 键盘挪到看不见的日子：翻到那一页 */
  follow: (date: string) => void;
  /** 拖到 ‹ › 上停半秒：翻一页 */
  flip: (dir: -1 | 1) => void;
}

const FLIP_MS = 500;

// DndContext 首帧前松手或取消时可能没有 DragEndEvent，传感器仍会结束本次手势。
class SchedulePointerSensor extends PointerSensor {
  constructor(props: SensorProps<PointerSensorOptions & { release: (drop: boolean) => void }>) {
    super({
      ...props,
      onEnd: () => { props.options.release(true); props.onEnd(); },
      onCancel: () => { props.options.release(false); props.onCancel(); },
    });
  }
}

export const hhmm = (minutes: number) => (minutes >= DAY_MINUTES ? '24:00' : toHHMM(minutes));
export const dayLabel = (date: string) => `${date.slice(5)} ${weekdayShort(date)}`;
const dueWarning = (task: Task, date: string) =>
  scheduledAfterDue(task, date) ? `，晚于截止 ${task.dueDate?.slice(5)}` : '';
const describe = (slot: Slot) => `${dayLabel(slot.date)}${slot.start === null ? '' : ` ${hhmm(slot.start)}`}`;

// 预览与写入使用同一次计算，跨周拖中段时保留抓取点。
function projectMove(m: Moving, slot: Slot, toMove: Options['toMove']) {
  const t = m.task;
  if (!t.scheduledDate && slot.start === null && slot.date === t.dueDate) return t;
  const start = t.scheduledDate ?? t.dueDate!;
  const end = t.scheduledEndDate ?? start;
  const date = m.edge === 'start' ? (slot.date < end ? slot.date : end)
    : m.edge === 'end' ? start
    : t.scheduledEndDate && slot.start === null ? shiftIso(start, daysFromToday(slot.date, m.from.date)) : slot.date;
  const base = scheduleAfterMove(t, toMove({ ...slot, date }));
  const last = m.edge === 'start' ? end : m.edge === 'end' ? slot.date : shiftPlan(t, date);
  return { ...base, scheduledEndDate: !base.scheduledStart && last && last > date ? last : null };
}

export const DND_A11Y = {
  screenReaderInstructions: { draggable: '回车打开任务；按空格键拿起，方向键移动，Home 或 End 切换到调整起止日，再按空格键放下，按 Esc 放回原处' },
  // 读屏念什么由下面的 live 文字负责
  announcements: {
    onDragStart: () => undefined,
    onDragOver: () => undefined,
    onDragEnd: () => undefined,
    onDragCancel: () => undefined,
  },
};

/**
 * 周、月视图共用的拖动改排期（F6）：
 * - 指针：@dnd-kit 负责起拖（移动 4px）和边缘自动滚动，落点按指针位置在当前网格上算
 * - 键盘：空格拿起，方向键挪，空格 / 回车放下，Esc 放回
 * 落点在 ‹ › 上停半秒翻页；放下就保存并提示新时间
 */
export function useScheduleDrag(options: Options) {
  const updateTask = useSandglassStore((s) => s.updateTask);
  const showToast = useSandglassStore((s) => s.showToast);
  const opts = useRef(options);
  opts.current = options;

  const [moving, setMoving] = useState<Moving | null>(null);
  const [target, setTarget] = useState<Slot | null>(null);
  const [flipDir, setFlipDir] = useState<-1 | 1 | null>(null);
  const [live, setLive] = useState('');
  const movingRef = useRef<Moving | null>(null);
  const targetRef = useRef<Slot | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const releasePointer = useRef<(() => void) | null>(null);
  const endedAt = useRef(0);
  const [keyboardDrop, setKeyboardDrop] = useState<{ id: string; date: string; pin?: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!keyboardDrop) return;
    const task = [...document.querySelectorAll<HTMLElement>('[data-plan-id]')].find(el =>
      el.dataset.planId === keyboardDrop.id && el.dataset.first! <= keyboardDrop.date && el.dataset.last! >= keyboardDrop.date)
      ?? document.getElementById('calendar-task-' + keyboardDrop.id);
    (task ?? document.getElementById('calendar-date-' + keyboardDrop.date))?.focus();
  }, [keyboardDrop]);

  useEffect(() => () => {
    movingRef.current = null;
    releasePointer.current?.();
  }, []);

  const place = useCallback((slot: Slot | null) => {
    if (targetRef.current?.date === slot?.date && targetRef.current?.start === slot?.start) return;
    targetRef.current = slot;
    setTarget(slot);
  }, []);

  const finish = useCallback(() => {
    releasePointer.current?.();
    releasePointer.current = null;
    movingRef.current = null;
    setMoving(null);
    place(null);
    setFlipDir(null);
    endedAt.current = Date.now();
  }, [place]);

  const commit = useCallback(() => {
    const m = movingRef.current;
    const slot = targetRef.current;
    if (!m || !slot || (slot.date === m.from.date && slot.start === m.from.start)) return;
    const t = m.task;
    const current = useSandglassStore.getState().tasks.find(item => item.id === t.id);
    if (!current || !sameSlot(t, current) || current.done || current.recurrence !== t.recurrence || current.dueDate !== t.dueDate) return;
    const patch = projectMove(m, slot, opts.current.toMove);
    const { scheduledEndDate } = patch;
    const after = { ...t, ...patch };
    if (sameSlot(t, after)) return;
    if (m.via === 'keyboard') setKeyboardDrop({ id: t.id, date: slot.date, pin: true });
    void updateTask(t.id, patch);
    const s = taskSlot({ ...t, ...patch });
    const msg = `「${t.title}」改到 ${dayLabel(patch.scheduledDate ?? slot.date)}${s ? ` ${hhmm(s.start)}–${hhmm(s.end)}` : ''}`;
    const range = msg + (scheduledEndDate ? ' 至 ' + dayLabel(scheduledEndDate) : '');
    showToast(range, { label: '撤销排期', run: () => {
      const task = useSandglassStore.getState().tasks.find(item => item.id === t.id);
      if (!task || !sameSlot(task, after) || task.done || task.recurrence !== t.recurrence) {
        showToast('排期已变化，未撤销');
        return;
      }
      void updateTask(t.id, { scheduledDate: t.scheduledDate, scheduledStart: t.scheduledStart,
        scheduledEnd: t.scheduledEnd, scheduledEndDate: t.scheduledEndDate ?? null });
    } });
    setLive(range + dueWarning(t, scheduledEndDate ?? patch.scheduledDate ?? slot.date));
  }, [showToast, updateTask]);

  const relocate = useCallback(() => {
    const m = movingRef.current;
    if (!m) return;
    const { x, y } = pointer.current;
    const hits = document.elementsFromPoint(x, y);
    if (hits.some(el => el.hasAttribute('data-day-panel'))) {
      setFlipDir(null);
      place(null);
      return;
    }
    const flip = hits.find((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.flip);
    setFlipDir(flip ? (Number(flip.dataset.flip) as -1 | 1) : null);
    const slot = flip ? null : opts.current.locate(x, y, m);
    place((m.edge || m.task.scheduledEndDate) && slot?.start != null ? null : slot);
  }, [place]);

  // 停在 ‹ › 上：每半秒翻一页，可以连翻
  useEffect(() => {
    if (flipDir === null) return;
    const id = window.setInterval(() => opts.current.flip(flipDir), FLIP_MS);
    return () => window.clearInterval(id);
  }, [flipDir]);

  // 键盘拿起之后：方向键挪，空格 / 回车放下，Esc 放回；点别处也放回
  const keyboardDrag = moving?.via === 'keyboard';
  useEffect(() => {
    if (!keyboardDrag) return;
    const onKey = (e: KeyboardEvent) => {
      const m = movingRef.current;
      const slot = targetRef.current;
      if (!m || !slot) return;
      if (e.key === 'Escape' || e.key === 'Tab') {
        const date = m.originDate ?? m.from.date;
        opts.current.follow(date);
        setKeyboardDrop(prev => ({ id: m.task.id, date, pin: prev?.id === m.task.id && prev.pin }));
        finish();
        setLive(`已放回「${m.task.title}」`);
        if (e.key === 'Tab') return;
      } else if (e.key === ' ' || e.key === 'Enter') {
        setKeyboardDrop(prev => ({ id: m.task.id, date: slot.date, pin: prev?.id === m.task.id && prev.pin }));
        commit();
        finish();
      } else {
        if ((e.key === 'Home' || e.key === 'End') && canSpan(m.task) && m.task.scheduledDate) {
          e.preventDefault();
          e.stopPropagation();
          const edge = e.key === 'Home' ? 'start' : 'end';
          const date = edge === 'start' ? m.task.scheduledDate : m.task.scheduledEndDate ?? m.task.scheduledDate;
          movingRef.current = { ...m, edge, from: { date, start: null } };
          setMoving(movingRef.current);
          place(movingRef.current.from);
          opts.current.follow(date);
          setLive(`调整${edge === 'start' ? '开始' : '结束'}日，${dayLabel(date)}`);
          return;
        }
        const next = opts.current.step(slot, e.key, m);
        if (!next) return;
        if (m.edge === 'start' && next.date > (m.task.scheduledEndDate ?? m.task.scheduledDate!)) return;
        if (m.edge === 'end' && next.date < m.task.scheduledDate!) return;
        place(next);
        opts.current.follow(next.date);
        setLive(`「${m.task.title}」现在 ${describe(next)}${dueWarning(m.task, projectMove(m, next, opts.current.toMove).scheduledEndDate ?? next.date)}`);
      }
      e.preventDefault();
      e.stopPropagation();
    };
    const onDown = () => finish();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [commit, finish, keyboardDrag, place]);

  const pickUp = useCallback((task: Task, from: Slot) => {
    if (movingRef.current) return;
    const m: Moving = { task, via: 'keyboard', from, originDate: from.date, grabY: 0 };
    movingRef.current = m;
    setMoving(m);
    place(from);
    setLive(`已拿起「${task.title}」，现在 ${describe(from)}`);
  }, [place]);

  const sensors = useSensors(useSensor(SchedulePointerSensor, {
    activationConstraint: { distance: 4 },
    release: (drop) => {
      if (movingRef.current?.via !== 'pointer') return;
      if (drop) commit();
      finish();
    },
  }));
  const onDragStart = (e: DragStartEvent) => {
    const data = e.active.data.current as DragData;
    const ev = e.activatorEvent as PointerEvent;
    const block = (ev.target as HTMLElement).closest('[data-drag-item]')?.getBoundingClientRect();
    const m: Moving = { task: data.task, via: 'pointer', from: data.from, grabY: block ? ev.clientY - block.top : 0 };
    const grip = (ev.target as HTMLElement).closest('[data-start-grip],[data-end-grip]');
    if (grip) {
      m.edge = grip.hasAttribute('data-start-grip') ? 'start' : 'end';
      m.from = { date: m.edge === 'end' ? data.task.scheduledEndDate ?? data.from.date : data.from.date, start: null };
    }
    else if (data.task.scheduledEndDate) {
      // 起点和落点都按实际命中的日期格计算，横条的内边距不参与换算。
      const origin = opts.current.locate(ev.clientX, ev.clientY, m);
      if (origin && origin.start === null) m.from = origin;
    }
    movingRef.current = m;
    pointer.current = { x: ev.clientX, y: ev.clientY };
    // 起拖时同步监听：快速松手可能早于下一次渲染。捕获阶段先于传感器的结束回调。
    const onPointer = (event: PointerEvent) => {
      if (event.pointerId !== ev.pointerId) {
        // 传感器会在任一指针松手时结束，清空落点以取消本次改期。
        if (event.type === 'pointerup') place(null);
        return;
      }
      pointer.current = { x: event.clientX, y: event.clientY };
      relocate();
    };
    window.addEventListener('pointermove', onPointer, true);
    window.addEventListener('pointerup', onPointer, true);
    const cursor = document.body.style.cursor;
    document.body.style.cursor = m.edge ? 'ew-resize' : 'grabbing';
    releasePointer.current = () => {
      window.removeEventListener('pointermove', onPointer, true);
      window.removeEventListener('pointerup', onPointer, true);
      document.body.style.cursor = cursor;
    };
    setMoving(m);
    relocate();
  };

  const preview = moving && target ? { ...moving.task, ...projectMove(moving, target, options.toMove) } : null;
  const first = preview?.scheduledDate;
  const last = preview?.scheduledEndDate;
  return {
    moving, preview,
    keepVisible: keyboardDrop?.pin ? keyboardDrop.id : undefined,
    releaseFocus: () => { if (!movingRef.current) setKeyboardDrop(null); },
    summary: preview && first && target?.start === null
      ? dayLabel(first) + (last ? ` 至 ${dayLabel(last)} · ${daysFromToday(last, first) + 1} 天` : '') + dueWarning(preview, last ?? first)
      : null,
    target,
    flipDir,
    live,
    pickUp,
    /** 刚拖完松手时浏览器还会补一个 click，别把任务打开 */
    justDropped: () => Date.now() - endedAt.current < 300,
    dnd: { sensors, accessibility: DND_A11Y, onDragStart, onDragMove: relocate },
  };
}
