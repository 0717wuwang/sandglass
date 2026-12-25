import { redo, undo } from '@codemirror/commands';
import { noteBody, writeNote as type } from './writing';
import { normalizeSnapshot } from '../data/normalize';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { noteLink, parseNoteLink, todoLine, unlinkNote } from '../domain/noteLinks';
import type { NoteItem, NoteRef } from '../domain/types';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { NotesView } from '../views/NotesView';
import { ProjectsView } from '../views/ProjectsView';
import { ProjectNotesPanel } from '../views/projects/ProjectNotesPanel';

const initial = store.getState();
const seed = createSeedSnapshot();
const base = seed.notes.find((n) => n.id === 'note-1')!;
const project = seed.projects.find((p) => p.id === base.projectId)!;
const phase: NoteRef = { kind: 'milestone', id: 'ms-aigc-2' };
const task: NoteRef = { kind: 'task', id: 'task-a2' };
const delivery: NoteRef = { kind: 'deliverable', id: 'del-a2' };
const current = () => store.getState().notes[0];
const editor = () => noteBody().contentDOM;
const key = (key: string) => fireEvent.keyDown(editor(), { key });
const btn = (name: string | RegExp) => screen.getByRole('button', { name });
const preview = () => within(document.querySelector<HTMLElement>('.sg-prose')!);
const setNote = (content: string, patch: Partial<NoteItem> = {}) =>
  store.setState({ notes: [{ ...base, content, refs: [phase], ...patch }] });

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  store.setState({ ...seed, phase: 'ready', view: 'notes', persist: vi.fn(async () => {}), requestConfirm: async () => true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  store.setState(initial, true);
});

describe('从笔记生成任务', () => {
  it('普通提及放在待办行首也只勾笔记，不完成任务或解除等待', () => {
    const ref = { ...task, id: 'reference' };
    const source = { ...seed.tasks[0], id: ref.id, projectId: project.id, done: false, boardStatus: 'todo' as const };
    const waiting = { ...source, id: 'waiting', waitingOn: { ...ref, kind: 'task' as const, projectId: project.id }, waitingFor: source.title };
    const content = '- [ ] ' + noteLink(ref, source.title) + ' 之后通知合作者';
    setNote(content, { refs: [ref] });
    store.setState({ tasks: [source, waiting] });
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    fireEvent.click(preview().getByRole('checkbox', { name: /.+/ }));
    expect(current().content).toBe(content.replace('[ ]', '[x]'));
    expect(store.getState().tasks).toEqual([source, waiting]);
  });

  it('把含网址、提及和行内代码的清单转成任务，重读后仍保留 Markdown 原文', () => {
    const text = '对照 [报告](https://example.org/v4) 和 ' + noteLink(phase, '阶段') + ' 用 `--full`';
    setNote('- [ ] ' + text);
    const { task } = store.getState().convertNoteTodo(current(), 0)!;
    const restored = normalizeSnapshot({ ...seed, tasks: [task], notes: [current()] });
    expect(restored.tasks[0].notes).toBe(text);
  });

  it('过期清理或主动删除后，原待办中的网址、代码与格式仍可恢复', async () => {
    const source = '- [ ] 查阅 [原文](https://example.org/a_(b)?a=1&b=2) 和 **数据** `a_b`';
    setNote(source, { projectId: null, refs: [] });
    const { task } = store.getState().convertNoteTodo(current(), 0)!;
    const archived = { ...task, done: true, boardStatus: 'done' as const, completedAt: Date.now() - 15 * 86400000 };
    const restored = normalizeSnapshot({ ...seed, tasks: [archived], notes: [current()] });
    expect(restored.notes[0].content).toBe(source.replace('[ ]', '[x]'));
    await store.getState().deleteTask(task.id);
    expect(current().content).toBe(source);
  });

  it('临时待办归入项目后，来源笔记仍能打开和勾选，笔记本身不迁移', async () => {
    setNote('- [ ] 核对图表', { projectId: null, refs: [] });
    const { task } = store.getState().convertNoteTodo(current(), 0)!;
    await store.getState().applyPersonalTodoAction({ kind: 'assign', taskId: task.id, projectId: project.id, milestoneId: null });
    await act(async () => {
      const s = store.getState();
      await s.updateTask(task.id, { boardStatus: 'doing' });
      await s.updateTask(task.id, { boardStatus: 'review' });
    });
    expect(current().projectId).toBeNull();
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    await act(async () => { fireEvent.click(preview().getByRole('checkbox', { name: /.+/ })); });
    expect(store.getState().tasks.find(t => t.id === task.id)?.done).toBe(true);
    fireEvent.click(preview().getByRole('button', { name: /核对图表/ }));
    expect(store.getState().taskDialog.taskId).toBe(task.id);
  });

  it('清理已完成的过期临时待办时保留勾选，清除失效引用并跳过代码示例', () => {
    setNote('- [ ] 归档图表', { projectId: null, refs: [] });
    const receipt = store.getState().convertNoteTodo(current(), 0)!;
    const archived = { ...receipt.task, done: true, boardStatus: 'done' as const, completedAt: Date.now() - 15 * 86400000 };
    const code = '\n\n~~~\n' + receipt.converted + '\n~~~';
    const note = { ...current(), content: receipt.converted + '，已核对' + code };
    const restored = normalizeSnapshot({ ...seed, tasks: [archived], notes: [note] });
    expect(restored.tasks).toHaveLength(0);
    expect(restored.notes[0].content).toBe('- [x] 归档图表，已核对' + code);
    expect(restored.notes[0].refs).toEqual([]);
  });


  it('转成任务后补充说明和子项，仍同步勾选，保留说明且不能重复转换', async () => {
    setNote('- [ ] 写结论');
    const receipt = store.getState().convertNoteTodo(current(), 0)!;
    const annotated = receipt.converted + '，见 **附表**';
    setNote(annotated, { refs: current().refs });
    expect(store.getState().convertNoteTodo(current(), 0)).toBeNull();
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    expect(preview().getByText('附表')).toBeInTheDocument();
    expect(preview().queryByText('转成任务')).toBeNull();
    type(annotated + '\n  - [ ] 核对数据');
    await act(async () => {
      const s = store.getState();
      await s.updateTask(receipt.task.id, { boardStatus: 'doing' });
      await s.updateTask(receipt.task.id, { boardStatus: 'review' });
      await s.toggleTaskDone(receipt.task.id);
    });
    expect(preview().getByRole('checkbox', { name: '写结论' })).toHaveAttribute('aria-checked', 'true');
    expect(preview().getByRole('checkbox', { name: '核对数据' })).toHaveAttribute('aria-checked', 'false');
    expect(preview().getByText('附表')).toBeInTheDocument();
  });

  it('同名行只改点中的那行，继承唯一有效阶段，同一次操作只保存一次，撤销逐字还原', () => {
    const original = '- [ ] **核对** 结果\r\n- [ ] **核对** 结果  \r\n下一段';
    setNote(original, { refs: [phase, { kind: 'milestone', id: 'gone' }] });
    const note = current();
    const { convertNoteTodo, undoNoteConversion, persist } = store.getState();
    const offset = original.lastIndexOf('- [ ]');
    const receipt = convertNoteTodo(note, offset)!;
    expect(convertNoteTodo(note, offset)).toBeNull();
    expect(convertNoteTodo(current(), offset)).toBeNull();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(receipt.task).toMatchObject({ projectId: project.id, milestoneId: phase.id, title: '核对 结果' });
    expect(current().refs).toContainEqual({ kind: 'task', id: receipt.task.id });
    expect(current().content).toBe(original.slice(0, offset) + receipt.converted + '\r\n下一段');
    expect(undoNoteConversion(receipt)).toBe(true);
    expect(current().content).toBe(original);
    expect(current().refs).toEqual(note.refs);
    expect(store.getState().tasks).toEqual(seed.tasks);
  });

  it('多个阶段不猜归属，任务被编辑后撤销不能删掉它', async () => {
    setNote('- [ ] 画表', { refs: [phase, { kind: 'milestone', id: project.milestones[0].id }] });
    const receipt = store.getState().convertNoteTodo(current(), 0)!;
    expect(receipt.task.milestoneId).toBeNull();
    await store.getState().updateTask(receipt.task.id, { title: '已改名' });
    expect(store.getState().undoNoteConversion(receipt)).toBe(false);
    expect(store.getState().tasks.at(-1)?.title).toBe('已改名');
  });

  it('另一篇笔记只保留正文链接时，撤销也不能删除被引用的任务', () => {
    setNote('- [ ] 核对实验');
    const receipt = store.getState().convertNoteTodo(current(), 0)!;
    const other = { ...base, id: 'another', content: '详见 ' + noteLink({ kind: 'task', id: receipt.task.id }, '实验'), refs: [] };
    store.setState({ notes: [current(), other] });
    expect(store.getState().undoNoteConversion(receipt)).toBe(false);
    expect(store.getState().tasks).toContain(receipt.task);
  });

  it('只有真实的未勾选清单能转，返回笔记后可撤销，任务改名和完成即时同步，删除后保留原文', async () => {
    const source = '- [ ] 写结论\n- [x] 读完了\n\n~~~md\n- [ ] 示例\n~~~';
    setNote(source);
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    fireEvent.click(btn('转成任务'));
    const link = preview().getByRole('button', { name: /写结论.*待开始/ });
    expect(link).toHaveFocus();
    fireEvent.click(link);
    const id = store.getState().taskDialog.taskId!;
    expect(id).toBe(store.getState().tasks.at(-1)?.id);
    act(() => store.getState().closeTaskDialog());
    expect(link).toHaveFocus();
    fireEvent.click(btn('撤销'));
    expect(noteBody().state.doc.toString()).toBe(source);
    expect(btn('转成任务')).toHaveFocus();
    fireEvent.click(btn('转成任务'));
    const next = store.getState().tasks.at(-1)!;
    await act(async () => {
      const s = store.getState();
      await s.updateTask(next.id, { title: '新的结论', boardStatus: 'doing' });
      await s.updateTask(next.id, { boardStatus: 'review' });
      await s.updateTask(next.id, { boardStatus: 'done' });
    });
    expect(preview().getByRole('checkbox', { name: '新的结论' })).toHaveAttribute('aria-checked', 'true');
    await act(async () => { await store.getState().deleteTask(next.id); });
    expect(noteBody().state.doc.toString()).toBe(source);
    expect(current().refs).toEqual([phase]);
    expect(btn('转成任务')).toBeInTheDocument();
  });

  it('未选项目时进入今天的临时待办，且标题下可以取消关联', () => {
    setNote('- [ ] 回复邮件', { projectId: null, refs: [] });
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    fireEvent.click(btn('转成临时待办'));
    expect(store.getState().tasks[0]).toMatchObject({ projectId: null, personalTodoLane: 'today', title: '回复邮件' });
    fireEvent.click(btn('取消关联：回复邮件'));
    expect(current().refs).toEqual([]);
    expect(preview().getByRole('button', { name: /回复邮件.*待开始/ })).toBeInTheDocument();
  });

  it('项目预览允许转换，普通清单仍只读，返回记录保留项目笔记页和阶段筛选', () => {
    setNote('- [ ] 后续行动\n\n' + noteLink(phase, '阶段'));
    store.setState({ view: 'projects', selectedProjectId: project.id });
    render(<ProjectNotesPanel projectId={project.id} notes={[current()]} phase={phase.id} />);
    expect(screen.getByRole('checkbox', { name: '后续行动' })).toBeDisabled();
    fireEvent.click(btn('转成任务'));
    expect(current().content).toContain('#sg/task/');
    fireEvent.click(btn(/阶段2/));
    expect(store.getState().pendingProjectTarget).toEqual({ kind: 'milestone', id: phase.id, tab: 'milestones' });
    act(() => store.getState().goBack());
    expect(store.getState().pendingProjectTarget).toMatchObject({ kind: 'tab', tab: 'notes', phase: phase.id });
  });
});

describe('笔记正文关联', () => {
  it('从项目笔记进入阶段再返回，焦点回到刚才的正文链接', () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    onTestFinished(() => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); });
    setNote('见 ' + noteLink(phase, '阶段'));
    store.setState({ view: 'projects', selectedProjectId: project.id, pendingProjectTarget: { kind: 'tab', tab: 'notes', phase: 'all' } });
    render(<ProjectsView />);
    fireEvent.click(preview().getByRole('button'));
    expect(screen.getByRole('tab', { name: /阶段与交付/ })).toHaveAttribute('aria-selected', 'true');
    act(() => store.getState().goBack());
    expect(preview().getByRole('button')).toHaveFocus();
  });

  it('特殊字符、改名和同名目标使用稳定 ID，取消链接不改外链、代码和临近正文', () => {
    const ref = { kind: 'task' as const, id: '特殊/(id)#' };
    const link = noteLink(ref, '核对 [A] *B*');
    expect(todoLine('- [ ] ' + link, 0)?.taskId).toBe(ref.id);
    expect(parseNoteLink('#sg/task/%xy')).toBeNull();
    const rest = ' [网页](https://example.org)\n\n~~~\n' + link + '\n~~~\n`' + link + '`';
    expect(unlinkNote('见' + link + rest)).toBe('见核对 \\[A\\] \\*B\\*' + rest);
    expect(unlinkNote(link, task)).toBe(link);
  });

  it('过滤项目外对象，回车选中，避免中文选词误触，删除正文链接仍保留关联', () => {
    setNote('开头');
    const t = seed.tasks.find((t) => t.id === task.id)!;
    store.setState({ tasks: [{ ...t, title: '排版检查' }, { ...t, title: '排版外部', id: 'other', projectId: 'other' }] });
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    type('开头@排版');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(editor(), { key: 'Enter', keyCode: 229 });
    expect(current().content).toBe('开头@排版');
    key('Enter');
    expect(current().content).toBe('开头' + noteLink(task, '排版检查'));
    type(current().content + '＠排版');
    fireEvent.click(screen.getByRole('option', { name: /已关联/ }));
    expect(current().refs).toEqual([phase, task]);
    type('删除正文链接');
    expect(current().refs).toEqual([phase, task]);
  });

  it('支持方向键、Esc 和中间插入，邮件地址不弹出候选', () => {
    setNote('标题');
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    type('a@b.com');
    expect(screen.queryByRole('listbox')).toBeNull();
    type('前文@');
    key('Escape');
    expect(screen.queryByRole('listbox')).toBeNull();
    type('前文@ 后文', 3);
    key('ArrowDown');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    key('Enter');
    expect(noteBody().state.doc.toString()).toMatch(/^前文\[.+\]\(#sg\/.+\) 后文$/);
    expect(noteBody().state.selection.main.head).toBe(noteBody().state.doc.toString().indexOf(' 后文'));
  });

  it('从正文打开交付物后可以回到原筛选和焦点，换项目后清空关联并保留普通链接', async () => {
    setNote('查找 ' + noteLink(delivery, '报告') + ' [站点](https://example.org)', { refs: [delivery] });
    render(<NotesView />);
    fireEvent.click(btn('分屏'));
    fireEvent.change(screen.getByLabelText('搜索笔记'), { target: { value: '查找' } });
    const link = preview().getByRole('button');
    fireEvent.click(link);
    expect(store.getState().pendingProjectTarget).toMatchObject({ kind: 'deliverable', id: delivery.id });
    act(() => store.getState().goBack());
    expect(screen.getByLabelText('搜索笔记')).toHaveValue('查找');
    expect(link).toHaveFocus();
    await act(() => store.getState().updateNote(base.id, { projectId: null }));
    expect(current().refs).toEqual([]);
    expect(noteBody().state.doc.toString()).toBe('查找 报告 [站点](https://example.org)');
    expect(preview().getByRole('link')).toHaveAttribute('href', 'https://example.org');
  });
});

it('归档项目笔记不再转换成任务，保留原清单', () => {
  setNote('- [ ] 新任务');
  store.setState({ projects: [{ ...project, status: 'done' }] });
  const tasks = store.getState().tasks;
  expect(store.getState().convertNoteTodo(current(), 0)).toBeNull();
  expect(store.getState().tasks).toBe(tasks);
  expect(current().content).toBe('- [ ] 新任务');
  render(<NotesView />);
  fireEvent.click(btn('分屏'));
  expect(preview().queryByText('转成任务')).toBeNull();
});

describe('笔记即时编辑', () => {
  it('默认排版，源码、分屏、阅读和即时共用原文，切换保留选区和撤销记录', () => {
    const original = '## 记录\n正文 **重点**';
    setNote(original);
    render(<NotesView />);
    expect(btn('即时')).toHaveAttribute('aria-pressed', 'true');
    expect(editor().querySelector('strong')).toHaveTextContent('重点');
    const v = noteBody();
    act(() => v.dispatch({ changes: { from: 6, insert: '新' }, selection: { anchor: 7 } }));
    const next = current().content;
    fireEvent.click(btn('源码'));
    expect(editor()).toHaveTextContent('**重点**');
    fireEvent.click(btn('分屏'));
    expect(preview().getByText('重点')).toBeVisible();
    fireEvent.click(btn('阅读'));
    expect(screen.queryByRole('textbox', { name: '笔记正文' })).toBeNull();
    fireEvent.click(btn('即时'));
    expect(noteBody()).toBe(v);
    expect(v.state.selection.main.head).toBe(7);
    expect(current().content).toBe(next);
    expect(store.getState().persist).toHaveBeenCalledTimes(1);
    act(() => { undo(v); });
    expect(current().content).toBe(original);
    act(() => { redo(v); });
    expect(current().content).toBe(next);
  });

  it('即时转换后焦点跟随任务，撤销保留 Windows 换行和代码块内的示例', () => {
    const original = '~~~md\r\n- [ ] 示例\r\n~~~\r\n\r\n- [ ] 写结论';
    setNote(original);
    render(<NotesView />);
    fireEvent.click(btn('转成任务'));
    expect(within(editor()).getByRole('button', { name: '写结论' })).toHaveFocus();
    fireEvent.click(btn('撤销'));
    expect(btn('转成任务')).toHaveFocus();
    expect(current().content).toBe(original);
  });

  it('即时清单区分普通提及和真实任务，任务改名、完成与删除都能跟随', async () => {
    const t = seed.tasks.find(t => t.id === task.id)!;
    setNote('- [ ] ' + noteLink(task, t.title) + ' 复核\n- [ ] 写结论');
    render(<NotesView />);
    const pane = within(editor());
    fireEvent.click(pane.getAllByRole('checkbox')[0]);
    expect(current().content.startsWith('- [x]')).toBe(true);
    expect(store.getState().tasks).toEqual(seed.tasks);
    fireEvent.click(btn('转成任务'));
    const created = store.getState().tasks.at(-1)!;
    expect(created.title).toBe('写结论');
    fireEvent.click(btn('撤销'));
    expect(store.getState().tasks).toEqual(seed.tasks);
    fireEvent.click(btn('转成任务'));
    const id = store.getState().tasks.at(-1)!.id;
    await act(async () => {
      const s = store.getState();
      await s.updateTask(id, { title: '保留原始链接', boardStatus: 'doing' });
      await s.updateTask(id, { boardStatus: 'review' });
    });
    fireEvent.click(pane.getByRole('checkbox', { name: '保留原始链接' }));
    expect(store.getState().tasks.find(t => t.id === id)?.done).toBe(true);
    expect(pane.getByRole('checkbox', { name: '保留原始链接' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(pane.getByRole('button', { name: /保留原始链接/ }));
    expect(store.getState().taskDialog.taskId).toBe(id);
    act(() => store.getState().closeTaskDialog());
    await act(async () => { await store.getState().deleteTask(id); });
    expect(noteBody().state.doc.toString()).toMatch(/- \[ \] 写结论$/);
  });

  it('即时模式输入 @ 可在句中插入，回车选词不触发关联，原文保留一次引用', () => {
    setNote('');
    render(<NotesView />);
    type('见@ 后文', 2);
    fireEvent.keyDown(editor(), { key: 'Enter', keyCode: 229, isComposing: true });
    expect(current().content).toBe('见@ 后文');
    fireEvent.click(screen.getAllByRole('option')[0]);
    expect(current().content).toMatch(/^见\[.+\]\(#sg\/.+\) 后文$/);
    expect(noteBody().state.selection.main.head).toBe(current().content.indexOf(' 后文'));
    expect(store.getState().persist).toHaveBeenCalledTimes(2);
  });
});
