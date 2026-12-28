import { memo, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ChevronsDownUp, File, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, FolderOpen, Link2, Maximize, Minus, Plus, Presentation, RotateCcw } from 'lucide-react';
import { useTargetThumbnail } from '../../components/useMaterialThumbnail';
import { materialItem } from '../../components/materialPeekTrigger';
import { imageFormat } from '../../domain/delivery';
import { arrange, wire, type Box } from './layout';
import { kindOf, pathAt, type Camera, type Point, type Root, type Row, type Settings } from './model';

const icons = { folder: Folder, document: FileText, sheet: FileSpreadsheet, slide: Presentation, video: FileVideo, image: FileImage, other: File, all: File };
export function FileIcon({ row, size = 16 }: { row: Row; size?: number }) {
  const kind = kindOf(row);
  const Icon = row.expanded ? FolderOpen : icons[kind];
  return <Icon className="fm-icon" data-kind={kind} size={size} aria-hidden />;
}

export function Picture({ root, row }: { root: Root; row: Row }) {
  const { projectId, id, root: path, mapRoot } = root;
  const thumb = useTargetThumbnail({ projectId, id, root: path, mapRoot, relative: row.relative }, imageFormat(row.name), undefined, true);
  return <span className="fm-pic" ref={thumb.ref}>{thumb.src
    ? <img draggable={false} src={thumb.src} alt="" decoding="async" onError={thumb.clear}/>
    : <FileImage size={22}/>}</span>;
}

type Props = {
  root: Root; rows: Row[]; state: Settings; setState: Dispatch<SetStateAction<Settings>>;
  toggle: (key: string) => void; more: (key: string) => void; select: (key: string, pointer: boolean) => void; activate: (row: Row) => void;
  searching: boolean;
};
const Node = memo(function Node({ root, row, list, picked, select, toggle, more, activate, searching }: Omit<Props, 'rows' | 'state' | 'setState'> & { row: Row; list: boolean; picked: boolean }) {
  const path = pathAt(root.root, row.relative);
  const linked = row.uses?.length ?? 0;
  const alert = row.checks?.find(c => c.result.status === 'updated') ?? row.checks?.find(c => c.result.status !== 'ok');
  if (row.action) return <button type="button" disabled={row.action === 'notice'} className="fm-more"
    title={row.name} onClick={() => more(row.relative)}>{row.action === 'retry' && '重试 · '}{row.name}</button>;
  return <div className="fm-node" data-folder={row.folder} data-selected={picked} data-root={!row.depth}>
    <button type="button" data-drag-node={row.key} title={path} aria-label={row.name} aria-pressed={picked}
      {...materialItem({ ...root, relative: row.relative }, row.folder)}
      className="fm-label" onDoubleClick={() => activate(row)}
      onClick={e => select(row.relative, e.detail > 0)}>
      {!row.folder && imageFormat(row.name) && <Picture row={row} root={root}/>}
      <span className="fm-name"><FileIcon row={row}/><span className="truncate">{row.name}</span>
        {alert && <span className="shrink-0 text-[11px] text-[var(--warning)]" title={alert.result.label}>
          {alert.result.status !== 'updated' ? '需留意' : alert.result.label === '内容已更新' ? '已更新' : '待核对'}</span>}
        {linked > 0 && <span className="fm-linked" title={'用于 ' + linked + ' 个项目'}><Link2 size={14}/>{linked > 1 && linked}</span>}
      </span>
      {list && row.depth > 0 && <span className="fm-parent truncate">{row.relative.split('/').slice(0, -1).join(' / ') || root.name}</span>}
    </button>
    {row.folder && <button type="button" className="fm-toggle" aria-expanded={row.expanded}
      aria-label={(row.expanded ? '收起' : '展开') + row.name} disabled={searching && row.expanded}
      onClick={() => toggle(row.relative)}>
      {row.expanded ? <Minus size={13}/> : row.count ?? <Plus size={13}/>}
    </button>}
  </div>;
});

// 平移和缩放只更新外层变换，节点和连线保持不变。
const MapNodes = memo(function MapNodes({ boxes, selected, side, ...props }: Omit<Props, 'rows' | 'state' | 'setState'> & {
  boxes: Box[]; selected: string | null; side: boolean;
}) {
  return <>
    <svg aria-hidden width="1" height="1" className="fm-lines">
      {boxes.map(b => b.parent && <path key={b.row.key} d={wire(b, side)}
        data-active={!!selected && !b.row.action && (selected === b.row.key || selected.startsWith(b.row.key + '/'))}/>)}
    </svg>
    {boxes.map((b, i) => <div key={b.row.key} className="fm-box" data-box={i} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
      <Node {...props} list={false} picked={selected === b.row.relative} row={b.row}/>
    </div>)}
  </>;
});

export function Canvas({ rows, state, setState, ...props }: Props) {
  const { mode, offsets, selected } = state;
  const area = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ w: 850, h: 540 });
  const drag = useRef<{ start: Point; camera: Camera; id: number; key?: string; origin?: Point; moved?: boolean } | null>(null);
  const suppress = useRef(false);
  const layout = useMemo(() => arrange(rows, mode, offsets), [rows, mode, offsets]);
  const { boxes, left, top, width, height } = layout;
  const chosen = useMemo(() => boxes.find(b => !b.row.action && b.row.key === selected), [boxes, selected]);
  const list = mode === 'list', sideView = mode === 'side';
  const fit = (all: boolean): Camera => {
    const zoom = Math.max(all ? 0.01 : .94, Math.min(1.15, (size.w - 50) / width, (size.h - 60) / height));
    const center = !all ? chosen ?? (!sideView ? boxes[0] : null) : null;
    let x = size.w / 2 - (left + width / 2) * zoom;
    let y = Math.max(24, (size.h - height * zoom) / 4) - top * zoom;
    if (!all && !chosen && sideView && x < 22) x = 22 - left * zoom;
    if (center && (center.x * zoom + x < 0 || (center.x + center.w) * zoom + x > size.w || (center.y + center.h) * zoom + y > size.h - 50)) {
      const start = sideView && center.parent && (center.x + center.w - center.parent.x) * zoom < size.w - 16 ? center.parent.x : center.x;
      x = size.w / 2 - (start + center.x + center.w) * zoom / 2;
      y = size.h / 2 - (center.y + center.h / 2) * zoom;
    }
    return { x, y, zoom };
  };
  const camera = state.camera ?? fit(false);
  const move = (next: Camera) => setState(s => ({ ...s, camera: next }));
  function scale(level: number, x = size.w / 2, y = size.h / 2) {
    const zoom = Math.max(Math.min(.3, camera.zoom), Math.min(2, level));
    move({ x: x - (x - camera.x) * zoom / camera.zoom, y: y - (y - camera.y) * zoom / camera.zoom, zoom });
  }
  useLayoutEffect(() => {
    const el = area.current!;
    const sync = () => resize({ w: el.clientWidth || 850, h: el.querySelector<HTMLElement>('.fm-frame')?.clientHeight || el.clientHeight || 540 });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [list]);
  useLayoutEffect(() => {
    if (list && chosen) area.current?.querySelector<HTMLElement>('[data-selected=true]')?.scrollIntoView?.({ block: 'nearest' });
  }, [list, chosen]);
  useLayoutEffect(() => {
    if (list) return;
    const el = area.current!;
    function wheel(e: WheelEvent) {
      if ((e.target as Element).closest('.fm-tools')) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) scale(camera.zoom * Math.exp(-e.deltaY / 220), e.clientX - rect.left, e.clientY - rect.top);
      else move({ ...camera, x: camera.x - e.deltaX, y: camera.y - e.deltaY });
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  return <div ref={area} className={list ? 'fm-list' : 'fm-area'} data-map-mode={mode} aria-label="文件地图" role="region"
    onPointerDown={e => {
      suppress.current = false;
      if (list || e.button !== 0) return;
      const button = (e.target as Element).closest('button');
      const key = button?.dataset.dragNode;
      if (button && key === undefined) return;
      (button ?? e.currentTarget).setPointerCapture?.(e.pointerId);
      drag.current = { id: e.pointerId, camera, key, origin: offsets[mode + ':' + key], start: { x: e.clientX, y: e.clientY } };
    }}
    onPointerMove={e => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const x = e.clientX - d.start.x, y = e.clientY - d.start.y;
      if (!d.moved && Math.hypot(x, y) < 4) return;
      d.moved = suppress.current = true;
      if (d.key === undefined) move({ ...d.camera, x: d.camera.x + x, y: d.camera.y + y });
      else {
        const shift = { x: (d.origin?.x ?? 0) + x / d.camera.zoom, y: (d.origin?.y ?? 0) + y / d.camera.zoom };
        setState(s => ({ ...s, camera: d.camera, offsets: { ...s.offsets, [mode + ':' + d.key]: shift } }));
      }
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onPointerUp={() => { drag.current = null; }}
    onClickCapture={e => { if (suppress.current && e.detail) { e.stopPropagation(); suppress.current = false; } }}>
    {list ? rows.map(row => <div key={row.key} style={{ paddingLeft: Math.min(16, row.depth) * 20 }}><Node {...props} list picked={selected === row.relative} row={row}/></div>) :
      <div className="fm-frame"><div className="fm-world" style={{ transform: 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.zoom + ')' }}
        onFocus={e => {
          if (!e.target.matches(':focus-visible')) return;
          const b = boxes[Number(e.target.closest<HTMLElement>('.fm-box')?.dataset.box)];
          if (!b) return;
          const { x, y, zoom } = camera;
          if (x + b.x * zoom < 0 || x + (b.x + b.w) * zoom > size.w || y + b.y * zoom < 0 || y + (b.y + b.h) * zoom > size.h - 45) {
            move({ x: size.w / 2 - (b.x + b.w / 2) * zoom, y: size.h / 2 - (b.y + b.h / 2) * zoom, zoom });
          }
        }}>
        <MapNodes {...props} boxes={boxes} selected={selected} side={sideView}/>
      </div></div>}
    {!list && <div className="fm-tools" role="group" aria-label="地图工具">
      <button type="button" title="收起分支" aria-label="收起分支" disabled={props.searching}
        onClick={() => setState(s => ({ ...s, selected: null, expanded: [s.focus], counts: {}, camera: undefined }))}><ChevronsDownUp size={15}/></button>
      <button type="button" title="恢复排布" aria-label="恢复排布" onClick={() => setState(s => ({ ...s, offsets: {}, camera: undefined }))}><RotateCcw size={14}/></button>
      <button type="button" title="缩小" aria-label="缩小" onClick={() => scale(camera.zoom / 1.2)}><Minus size={15}/></button>
      <button type="button" title="实际大小" className="font-mono-num" onClick={() => scale(1)}>{Math.round(camera.zoom * 100)}%</button>
      <button type="button" title="放大" aria-label="放大" onClick={() => scale(camera.zoom * 1.2)}><Plus size={15}/></button>
      <button type="button" title="适应窗口" aria-label="适应窗口" onClick={() => move(fit(true))}><Maximize size={14}/></button>
    </div>}
  </div>;
}
