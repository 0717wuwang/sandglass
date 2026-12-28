/**
 * R1 笔记编辑对象只认用户选中的那篇，不随搜索和筛选结果跳。
 */
import { noteBody, writeNote } from './writing';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { NotesView } from '../views/NotesView';

const snapshot = createSeedSnapshot(new Date(2026, 11, 1, 10));
const base = { ...snapshot.notes[0], projectId: null, refs: [], template: 'quick' as const, literature: undefined };
const noteA = { ...base, id: 'note-a', title: '周会记录', content: '讨论 关键词', updatedAt: 2, createdAt: 2 };
const noteB = { ...base, id: 'note-b', title: '实验日志', content: '关键词 也在这里', updatedAt: 1, createdAt: 1 };
const initialStore = useSandglassStore.getState();

const note = (id: string) => useSandglassStore.getState().notes.find((n) => n.id === id)!;
const search = (value: string) => fireEvent.change(screen.getByLabelText('搜索笔记'), { target: { value } });
const HINT = '正在编辑的笔记不在当前搜索结果里';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  useSandglassStore.setState({ ...snapshot, notes: [noteA, noteB], phase: 'ready', persist: async () => {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSandglassStore.setState(initialStore, true);
});

it('历史中恢复旧正文后编辑器同步，仍能另存恢复前的内容', async () => {
  render(<NotesView />);
  fireEvent.click(screen.getByRole('button', { name: /周会记录/ }));
  writeNote('修改后的结论');
  fireEvent.click(screen.getByLabelText('版本历史'));
  expect(screen.getByText('讨论 关键词', { selector: 'del' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('恢复为新版'));
  expect(noteBody().state.doc.toString()).toBe(noteA.content);
  expect(note('note-b')).toEqual(noteB);
  fireEvent.click(screen.getByLabelText('版本历史'));
  fireEvent.click(screen.getAllByRole('button', { name: /周会记录/ }).find(b => b.getAttribute('aria-pressed') === 'false')!);
  await act(async () => { fireEvent.click(screen.getByText('另存为笔记')); });
  expect(useSandglassStore.getState().notes.find(n => n.title === '周会记录 · 副本')?.content).toBe('修改后的结论');
  expect(note('note-a').content).toBe(noteA.content);
});

describe('R1 笔记编辑对象不随搜索结果跳', () => {
  it('搜索后在正文里删掉关键词，继续输入仍然写进原来那篇', () => {
    render(<NotesView />);
    search('关键词');
    fireEvent.click(screen.getByRole('button', { name: /周会记录/ }));

    writeNote('讨论');
    writeNote('讨论，继续写');

    expect(note('note-b').content).toBe('关键词 也在这里');
    expect(note('note-a').content).toBe('讨论，继续写');
    expect(noteBody().state.doc.toString()).toBe('讨论，继续写');
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it('选中的笔记在搜索没有结果时仍保留在编辑器里，并提示不在结果里', () => {
    render(<NotesView />);
    fireEvent.click(screen.getByRole('button', { name: /实验日志/ }));
    search('找不到的词');

    expect(screen.getByLabelText('笔记标题')).toHaveValue('实验日志');
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it('没有选中任何笔记、搜索也没有结果时，右侧显示空状态，不显示不相关的笔记', () => {
    useSandglassStore.setState({ notes: [] });
    render(<NotesView />);
    act(() => useSandglassStore.setState({ notes: [noteA, noteB] }));
    search('找不到的词');

    expect(screen.queryByLabelText('笔记标题')).toBeNull();
    expect(screen.getByText('没有匹配的笔记')).toBeInTheDocument();
  });

  it('没有选中时显示结果第一篇；开始编辑后就固定在这篇，不再随结果换', () => {
    useSandglassStore.setState({ notes: [] });
    render(<NotesView />);
    act(() => useSandglassStore.setState({ notes: [noteA, noteB] }));
    search('关键词');
    expect(screen.getByLabelText('笔记标题')).toHaveValue('周会记录');

    writeNote('讨论');
    writeNote('讨论，继续写');

    expect(note('note-b').content).toBe('关键词 也在这里');
    expect(note('note-a').content).toBe('讨论，继续写');
  });
});

describe('U3 笔记列表可调宽度', () => {
  it('键盘微调后记住宽度，范围 220–420，双击恢复默认', () => {
    localStorage.removeItem('sandglass.notes.listWidth');
    const { unmount } = render(<NotesView />);
    const handle = screen.getByRole('separator', { name: '调整笔记列表宽度' });
    expect(handle).toHaveAttribute('aria-valuenow', '276');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', '292');
    unmount();

    render(<NotesView />);
    const again = screen.getByRole('separator', { name: '调整笔记列表宽度' });
    expect(again).toHaveAttribute('aria-valuenow', '292');
    for (let i = 0; i < 20; i++) fireEvent.keyDown(again, { key: 'ArrowRight' });
    expect(again).toHaveAttribute('aria-valuenow', '420');
    fireEvent.doubleClick(again);
    expect(again).toHaveAttribute('aria-valuenow', '276');
    localStorage.removeItem('sandglass.notes.listWidth');
  });
});
