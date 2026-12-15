import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeSanitize from 'rehype-sanitize';
import { ArrowUpRight, CircleCheck, Flag, ListPlus, Package, Square, SquareCheck, Undo2 } from 'lucide-react';
import { parseNoteLink, todoLine, type NoteConversion } from '../domain/noteLinks';
import { resolveNoteRef } from '../domain/noteRefs';
import { TASK_BOARD_LABEL, type NoteItem, type NoteRef, type Project, type Task } from '../domain/types';
import { useSessionScroll } from '../hooks/useSessionState';
import type { NavigationOrigin } from '../store/types';
import { useSandglassStore } from '../store/useSandglassStore';

interface PreviewContext {
  note: NoteItem;
  project?: Project;
  tasks: Task[];
  open: (ref: NoteRef, sourceId: string) => void;
  convert: (offset: number) => void;
  edit?: (patch: Partial<NoteItem>) => void;
}
const Preview = createContext<PreviewContext>(null!);

const components: Components = {
  a: function InlineLink({ node, href, children, ...props }) {
    const { project, tasks, open } = useContext(Preview);
    const ref = parseNoteLink(href);
    if (!ref) return <a {...props} href={href}>{children}</a>;
    const target = resolveNoteRef(ref, project, tasks, props.title === 'sg:todo');
    if (!target) return <>{children}</>;
    const Icon = ref.kind === 'task' ? SquareCheck : ref.kind === 'deliverable' ? Package : Flag;
    const id = 'note-link-' + node?.position?.start.offset;
    return (
      <button type="button" id={id} className="sg-note-link" onClick={() => open(ref, id)}>
        <Icon size={13} className="mr-1 inline align-[-1px]" />{target.label}
      </button>
    );
  },
  li: function Todo({ node, children, ...props }) {
    const { note, project, tasks, edit, convert, open } = useContext(Preview);
    const offset = node?.position?.start.offset;
    if (offset == null || !props.className?.includes('task-list-item')) {
      return <li {...props}>{children}</li>;
    }
    const row = todoLine(note.content, offset);
    const multiline = node?.position?.start.line !== node?.position?.end.line;
    if (!row || (multiline && !row.syncTodo)) return <li {...props}>{children}</li>;
    const task = row.syncTodo && tasks.find((t) => t.id === row.taskId);
    const checked = task ? task.done : row.checked;
    const Icon = checked ? SquareCheck : Square;
    const id = 'note-link-' + offset;
    function toggle() {
      if (task) void useSandglassStore.getState().toggleTaskDone(task.id);
      else if (edit) {
        const index = offset! + row!.line.indexOf('[') + 1;
        edit({ content: note.content.slice(0, index) + (checked ? ' ' : 'x') + note.content.slice(index + 1) });
      }
    }
    return (
      <li className="sg-note-todo" data-done={checked || undefined}>
        <button type="button" role="checkbox" aria-checked={checked} aria-label={task ? task.title : row.text}
          className="shrink-0" disabled={!task && !edit} onClick={toggle}>
          <Icon size={16} />
        </button>
        {task && row.taskOnly && !multiline ? (
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" id={id}
            onClick={() => open({ kind: 'task', id: task.id }, id)}>
            <span className="sg-note-link">{task.title}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1 text-[11.5px] text-[var(--ink-muted)]">
              {TASK_BOARD_LABEL[task.boardStatus]} <ArrowUpRight size={13} />
            </span>
          </button>
        ) : (
          <>
            <div className="min-w-0 flex-1">{children}</div>
            {!checked && !row.taskId && project?.status !== 'done' && (
              <button type="button" className="px-btn-primary sg-note-convert" id={id} onClick={() => convert(offset)}>
                <ListPlus size={14} />{note.projectId ? '转成任务' : '转成临时待办'}
              </button>
            )}
          </>
        )}
      </li>
    );
  },
};

/** 笔记页与项目中的只读预览共用。项目中可以转换待办，但不能改写普通清单。 */
export function NotePreview({ note, origin, edit, split }: {
  note: NoteItem; origin: NavigationOrigin; edit?: PreviewContext['edit']; split?: boolean;
}) {
  const project = useSandglassStore((s) => s.projects.find((p) => p.id === note.projectId));
  const tasks = useSandglassStore((s) => s.tasks);
  const [last, setLast] = useState<NoteConversion | null>(null);
  const pane = useSessionScroll('note.preview.' + note.id);
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusRow.current === null) return;
    document.getElementById('note-link-' + focusRow.current)?.focus({ preventScroll: true });
    focusRow.current = null;
  }, [last]);

  function open(ref: NoteRef, sourceId: string) {
    const store = useSandglassStore.getState();
    const from = { ...origin };
    if (origin.noteReturn) from.noteReturn = { ...origin.noteReturn, sourceId };
    if (origin.projectTarget?.kind === 'tab') from.projectTarget = { ...origin.projectTarget, sourceId };
    if (ref.kind === 'task') store.openTaskDialog({ taskId: ref.id, origin: from });
    else if (project && ref.kind === 'deliverable') store.openDeliverable(project.id, ref.id, from);
    else if (project) store.openProject(project.id, ref.id, 'milestones', from);
  }

  function convert(offset: number) {
    const result = useSandglassStore.getState().convertNoteTodo(note, offset);
    if (!result) return;
    focusRow.current = offset;
    setLast(result);
  }

  function undo() {
    const store = useSandglassStore.getState();
    if (last && store.undoNoteConversion(last)) focusRow.current = last.offset;
    else store.showToast('任务或原文已有变化，已保留当前内容');
    setLast(null);
  }

  const phase = last?.task.milestoneId && resolveNoteRef({ kind: 'milestone', id: last.task.milestoneId }, project, tasks);
  return (
    <div className={edit ? 'flex h-full min-h-0 min-w-0 flex-col' : undefined} style={{ borderLeft: split ? '1px solid var(--hairline)' : undefined }}>
      <div ref={pane} className={'sg-prose text-sm [overflow-wrap:anywhere]' + (edit ? ' min-h-0 flex-1 overflow-y-auto px-4 py-1' : '')}>
        <Preview.Provider value={{ note, project, tasks, open, convert, edit }}>
          <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={[rehypeSanitize]} components={components}>
            {note.content || '*暂无正文内容*'}
          </ReactMarkdown>
        </Preview.Provider>
      </div>
      {last && tasks.includes(last.task) && todoLine(note.content, last.offset)?.line === last.converted && (
        <div role="status" className="mt-2 flex items-center gap-1.5 border-t border-[var(--hairline)] pt-2 text-[11.5px] text-[var(--ink-muted)]">
          <CircleCheck size={14} className="shrink-0 text-[var(--success)]" />
          <span className="truncate">已转到 {project?.title ?? '临时待办'}{phase && ' › ' + phase.label}</span>
          <button type="button" className="sg-link flex shrink-0 items-center gap-1 px-1 py-1" onClick={undo}>
            <Undo2 size={13} />撤销
          </button>
        </div>
      )}
    </div>
  );
}
