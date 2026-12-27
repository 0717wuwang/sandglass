import { writingField } from './writing';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
// 先加载真实的懒加载模块，避免把首次编译耗时算进界面切换的断言。
import '../views/SettingsView';
import '../views/NotesView';
import '../views/TelemetryView';
import { todayIso } from '../utils/date';
import { desktopBridge } from '../platform/desktop';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import type { DayGrade, Deliverable, Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));

const now = new Date(2026, 10, 28, 10);
const initialStore = useSandglassStore.getState();
const snapshot = createSeedSnapshot(now);
const first: Project = { ...snapshot.projects[0], status: 'active', updatedAt: +now, deliverables: [] };
const normal = { ...first, milestones: [] };
const delivery = (id: string, title: string, targetDate: string): Deliverable => ({
  id, title, targetDate, status: 'in_progress', milestoneId: null, outcomeNote: '', materialRefs: [], criteria: [], statusHistory: [], updatedAt: +now,
});
const second: Project = {
  ...snapshot.projects[1], status: 'active', updatedAt: +now, milestones: [],
  deliverables: [
    delivery('later', '下月的交付', '2026-12-12'),
    delivery('upcoming', '阶段草稿', '2026-12-01'),
    delivery('open-me', '待核对的终稿', '2026-11-26'),
  ],
};
const projectNote = { ...snapshot.notes[0], id: 'project-note', title: '对应项目的实验笔记', projectId: first.id };
const otherNote = { ...projectNote, id: 'other-note', title: '别的项目的笔记', projectId: second.id };

beforeEach(() => {
  vi.setSystemTime(now);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  useSandglassStore.setState({
    ...snapshot, projects: [first, second], tasks: [], notes: [otherNote, projectNote], dueItems: [], phase: 'ready',
    view: 'today', selectedProjectId: first.id, hydrate: async () => {}, initTimer: async () => () => {},
    persist: async () => {}, settings: { ...snapshot.settings, onboarded: true, homeMode: 'detail', autoCheckUpdates: false },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useSandglassStore.setState(initialStore, true);
});

describe('首页与项目工作台导航', () => {
  it('新任务写入失败时保留编辑窗口，重试只写一条且保留最新输入', async () => {
    const store = useSandglassStore.getState;
    const flush = vi.fn().mockRejectedValueOnce(new Error('磁盘写入失败')).mockResolvedValue(undefined);
    useSandglassStore.setState({ view: 'tasks', flushPersist: flush });
    store().openTaskDialog();
    render(<App/>);
    const dialog = within(await screen.findByRole('dialog'));
    const field = dialog.getByPlaceholderText(/具体执行任务名称/);
    fireEvent.change(field, { target: { value: '新的核对项' } });
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: '创建任务' })); });
    expect(store().taskDialog.open).toBe(true);
    expect(store().toast).toContain('磁盘写入失败');
    fireEvent.change(field, { target: { value: '修改后的核对项' } });
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: '创建任务' })); });
    expect(store().taskDialog.open).toBe(false);
    expect(store().tasks.map(t => t.title)).toEqual(['修改后的核对项']);
  });

  it('从甲任务查看依赖的乙，再进乙的笔记时不遮挡正文，逐层回到乙、甲和列表', async () => {
    const st = useSandglassStore.getState;
    const a = { ...snapshot.tasks[0], id: 'a', title: '联调甲', projectId: first.id };
    const b = { ...a, id: 'b', title: '核对乙', projectId: second.id };
    const note = { ...otherNote, refs: [{ kind: 'task' as const, id: b.id }] };
    useSandglassStore.setState({ view: 'tasks', tasks: [a, b], notes: [note] });
    st().openTaskDialog({ taskId: a.id });
    st().openTaskDialog({ taskId: b.id, origin: { label: a.title, taskId: a.id } });
    render(<App/>);
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByText(note.title));
    await waitFor(() => expect(st().view).toBe('notes'));
    expect(st().taskDialog.open).toBe(false);
    expect(await screen.findByDisplayValue(note.title)).toBeInTheDocument();
    act(() => st().goBack());
    expect(st().taskDialog.taskId).toBe(b.id);
    act(() => st().closeTaskDialog());
    expect(st().taskDialog.taskId).toBe(a.id);
    act(() => st().closeTaskDialog());
    expect(st().view).toBe('tasks');
    expect(st().backStack).toHaveLength(0);
  });


  it('任务表的临时待办计入页头，并随状态筛选', async () => {
    const task = { ...snapshot.tasks[0], title: '临时事项', projectId: null, personalTodoLane: 'today' as const, done: false, boardStatus: 'todo' as const };
    useSandglassStore.setState({ view: 'tasks', tasks: [task] });
    render(<App />);
    expect(await screen.findByText('1 项')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /临时待办/ }));
    expect(screen.getByRole('button', { name: '临时事项' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '进行中' }));
    expect(screen.queryByRole('button', { name: '临时事项' })).toBeNull();
    expect(screen.getByText('0 项')).toBeInTheDocument();
  });

  it('当天还没有日结时保存一次，只看不改的日子也记下评级', async () => {
    const persist = vi.fn(async () => {});
    useSandglassStore.setState({ persist, dayGrades: [] });
    render(<App />);
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    cleanup();
    persist.mockClear();
    useSandglassStore.setState({ dayGrades: [{ date: '2026-11-28' } as DayGrade] });
    render(<App />);
    await screen.findByRole('heading', { name: '今天' });
    expect(persist).not.toHaveBeenCalled();
  });

  it('当天导入过期自动续费后立即补记，重复加载同一份已滚动快照不会多记', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: '今天' });
    const past = { ...snapshot.dueItems[1], dueDate: '2026-10-28', anchorDay: 28, payments: [] };
    await act(async () => {
      expect(await useSandglassStore.getState().importSnapshot({ projects: [], tasks: [], dueItems: [past] })).toEqual({ ok: true });
    });
    const rolled = useSandglassStore.getState().dueItems;
    expect(rolled[0]).toMatchObject({ dueDate: '2026-11-28', payments: [{ date: '2026-10-28', amount: 25 }] });
    await act(async () => {
      await useSandglassStore.getState().importSnapshot({ projects: [], tasks: [], dueItems: rolled });
    });
    expect(useSandglassStore.getState().dueItems).toEqual(rolled);
  });

  it('桌面主窗口的菜单栏预览中点到期事项，关闭预览并打开到期页', async () => {
    useSandglassStore.setState({ dueItems: snapshot.dueItems });
    let navigate!: (route: string) => void;
    const listener = vi.spyOn(desktopBridge, 'listenNavigate').mockImplementation(async (cb) => {
      navigate = cb;
      return () => {};
    });
    render(<App />);
    fireEvent.click(await screen.findByTitle(/点一下预览菜单栏面板/));
    fireEvent.click(screen.getByRole('tab', { name: /^到期/ }));
    const desktop = vi.spyOn(desktopBridge, 'isDesktop').mockReturnValue(true);
    const show = vi.spyOn(desktopBridge, 'showMainWindow').mockImplementation(async (route) => navigate(route!));
    try {
      fireEvent.click(screen.getByRole('button', { name: /视频会员.*自动续费/ }));
      expect(await screen.findByRole('heading', { name: '到期事项' })).toBeVisible();
      await waitFor(() => expect(screen.queryByRole('tablist', { name: '面板列表' })).toBeNull());
    } finally {
      listener.mockRestore();
      desktop.mockRestore();
      show.mockRestore();
    }
  });

  it('设置按紧凑快照的 UTF-8 字节显示大小，导出包含到期付款，旧备份可以没有到期事项', async () => {
    const item = { ...snapshot.dueItems[1], note: '会员费'.repeat(2000) };
    useSandglassStore.setState({ view: 'settings', dueItems: [item] });
    const save = vi.spyOn(desktopBridge, 'saveTextFile').mockResolvedValue(null);
    try {
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: '导出备份' }, { timeout: 3000 }));
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      const exported = JSON.parse(save.mock.calls[0][1]);
      expect(exported.dueItems).toEqual([item]);
      const kb = Math.round(new Blob([JSON.stringify(exported)]).size / 1024);
      expect(screen.getByText('数据大小').closest('.sg-row')).toHaveTextContent(kb + ' KB');
      delete exported.dueItems;
      await act(async () => {
        expect(await useSandglassStore.getState().importSnapshot(exported)).toEqual({ ok: true });
      });
      expect(useSandglassStore.getState().dueItems).toEqual([]);
    } finally {
      save.mockRestore();
    }
  });

  it('用首页标记入口，页头显示今天与日期', async () => {
    render(<App />);
    expect(await screen.findByRole('button', { name: /^首页/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '今天' })).toBeInTheDocument();
    expect(screen.getByText('11 月 28 日 周六')).toBeInTheDocument();
  });

  it('在需要注意打开精确交付卡，并从页头回到首页', async () => {
    useSandglassStore.setState({ projects: [normal, second] });
    render(<App />);
    expect(await screen.findByText('交付「待核对的终稿」已过 2 天')).toBeInTheDocument();
    expect(screen.getByText('另有 1 处')).toHaveAttribute('title', '交付「阶段草稿」3 天后到期');
    const open = screen.getByRole('button', { name: '看交付物' });
    fireEvent.click(open);
    // 窗口在后台时 WebKit 可能暂停动画，旧页不应继续接收操作。
    expect(open).not.toBeInTheDocument();
    expect(await screen.findByLabelText('交付物验收状态：待核对的终稿')).toHaveFocus();
    expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
    fireEvent.click(screen.getByTitle('回到首页'));
    expect(await screen.findByRole('heading', { name: /需要注意/ })).toBeInTheDocument();
  });

  it('从交付卡检查任务和笔记后，回原卡原控件；确认交付时可先返回核对，再勾选验收依据交付', async () => {
    const id = 'open-me';
    const card = { ...delivery(id, '上线验收报告', '2026-12-10'), criteria: [{ id: 'check', title: '完成回滚演练', checkedOn: null }] };
    const p = { ...second, deliverables: [card] };
    const task = { ...snapshot.tasks[0], projectId: p.id, deliverableId: id, title: '复核脚本' };
    const note = { ...otherNote, title: '回归记录', refs: [{ kind: 'deliverable' as const, id }] };
    useSandglassStore.setState({ projects: [p], notes: [note], tasks: [task], view: 'projects', selectedProjectId: p.id });
    render(<App/>);
    fireEvent.click(await screen.findByRole('tab', { name: /阶段与交付/ }));
    fireEvent.click(await screen.findByRole('button', { name: '上线验收报告' }));
    const source = (name: RegExp) => within(screen.getByRole('region', { name: '上线验收报告验收' })).getByRole('button', { name });
    fireEvent.click(source(/^复核脚本$/));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /服务于 上线验收报告/ })).toBeInTheDocument();
    const draft = within(dialog).getByPlaceholderText(/回车添加/);
    fireEvent.change(draft, { target: { value: '复核签字' } });
    fireEvent.keyDown(draft, { key: 'Enter', isComposing: true });
    expect(draft).toHaveValue('复核签字');
    fireEvent.keyDown(draft, { key: 'Enter' });
    expect(draft).toHaveValue('');
    fireEvent.change(draft, { target: { value: '核对编号' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /回到上线验收报告/ }));
    await waitFor(() => expect(source(/^复核脚本$/)).toHaveFocus());
    expect(useSandglassStore.getState().tasks[0].subtasks.map(x => x.title)).toEqual([...task.subtasks.map(x => x.title), '复核签字', '核对编号']);
    fireEvent.click(source(/^回归记录$/));
    expect(await within(screen.getByRole('main')).findByRole('button', { name: /服务于.*上线验收报告/ })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('回到上线验收报告'));
    await waitFor(() => expect(source(/^回归记录$/)).toHaveFocus());
    const selectDelivered = async () => {
      fireEvent.click(screen.getByRole('combobox', { name: '交付物验收状态：上线验收报告' }));
      fireEvent.click(await screen.findByRole('option', { name: '已交付' }));
      return within(await screen.findByRole('dialog', { name: '确认交付' }));
    };
    const check = await selectDelivered();
    expect(check.getByText('完成回滚演练')).toBeInTheDocument();
    fireEvent.click(check.getByRole('button', { name: '返回核对' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '确认交付' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '项目概况' }));
    expect(screen.getByText('交付验收 0/1')).toBeInTheDocument();
    const again = await selectDelivered();
    fireEvent.click(again.getByRole('checkbox', { name: /回归记录/ }));
    fireEvent.click(again.getByRole('button', { name: '确认交付' }));
    expect(await screen.findByText(/确认交付 · 验收依据 1 项/)).toBeInTheDocument();
    expect(screen.getByText('交付验收 1/1')).toBeInTheDocument();
  });

  it('默认提前三天，改为零后首页只保留今天到期的提醒', async () => {
    const projects = [
      { ...normal, deliverables: [delivery('today', '今天要交', '2026-11-28')] },
      { ...second, deliverables: [delivery('third', '第三天要交', '2026-12-01')] },
    ];
    useSandglassStore.setState({ projects });
    render(<App />);
    expect(await screen.findByText('交付「第三天要交」3 天后到期')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^设置/ }));
    const field = await screen.findByRole('spinbutton', { name: '交付提前提醒' });
    expect(field).toHaveValue(3);
    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.blur(field);
    fireEvent.click(screen.getByRole('button', { name: /^首页/ }));
    expect(await screen.findByText('交付「今天要交」今天到期')).toBeInTheDocument();
    expect(screen.queryByText('交付「第三天要交」3 天后到期')).not.toBeInTheDocument();
  });

  it('从任务板和笔记的「服务于」定位交付卡，返回时恢复原任务或笔记', async () => {
    const d = delivery('report', '发布报告', '2026-12-10');
    const p = { ...second, deliverables: [d] };
    const task = { ...snapshot.tasks[0], title: '发布检查', projectId: p.id, deliverableId: d.id, done: false, boardStatus: 'doing' as const };
    const note = { ...otherNote, title: '测试笔记', refs: [{ kind: 'deliverable' as const, id: d.id }] };
    useSandglassStore.setState({ projects: [p], tasks: [task], notes: [note], view: 'projects', selectedProjectId: p.id });
    render(<App/>);
    fireEvent.click(await screen.findByRole('button', { name: task.title }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByPlaceholderText(/回车添加/), { target: { value: '补签印章' } });
    fireEvent.click(dialog.getByRole('button', { name: /服务于 发布报告/ }));
    expect(await screen.findByRole('region', { name: '发布报告验收' })).toBeInTheDocument();
    expect(useSandglassStore.getState().tasks[0].subtasks.filter(x => x.title === '补签印章')).toHaveLength(1);
    fireEvent.click(screen.getByTitle('回到发布检查'));
    expect(await screen.findByDisplayValue(task.title)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /任务板/, selected: true })).toBeInTheDocument();
    act(() => useSandglassStore.getState().closeTaskDialog());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    act(() => useSandglassStore.getState().openNote(note.id));
    expect(await screen.findByDisplayValue(note.title)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /服务于.*发布报告/ }));
    expect(await screen.findByRole('region', { name: '发布报告验收' })).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('回到测试笔记'));
    expect(await screen.findByDisplayValue(note.title)).toBeInTheDocument();
  });

  it('首页暂缓不改变项目状态，折叠区可提前恢复', async () => {
    useSandglassStore.setState({ projects: [{ ...normal, pinned: true, updatedAt: +now - 6 * 86400000 }], focusSessions: [] });
    render(<App />);
    expect(await screen.findByText('6 天没动')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '暂缓' }));
    const dialog = within(screen.getByRole('dialog', { name: '关注安排' }));
    fireEvent.click(dialog.getByRole('button', { name: /三天后/ }));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: ' 等反馈 ' } });
    fireEvent.click(dialog.getByRole('button', { name: '保存安排' }));
    expect(useSandglassStore.getState().projects[0]).toMatchObject({
      pinned: true, status: 'active', deadline: normal.deadline, attentionPause: { reviewDate: '2026-12-01', reason: '等反馈' },
    });
    expect(screen.queryByText('6 天没动')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /暂缓中 · 1 个项目/ }));
    expect(screen.getByText('等反馈')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复推进' }));
    expect(await screen.findByText(`「${normal.title}」已恢复推进`)).toBeInTheDocument();
    expect(useSandglassStore.getState().projects[0].attentionPause).toBeUndefined();
  });

  it('第六项回看可原地展开，再等一周只延后回看，阻塞跟进仍可见', async () => {
    const projects = Array.from({ length: 6 }, (_, i) => ({ ...normal, id: String(i), title: '项目' + i, status: 'blocked' as const,
      blockedReason: '等审批', attentionPause: i === 5 ? { reviewDate: '2026-11-27', reason: '等反馈' } : undefined }));
    useSandglassStore.setState({ projects });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /查看全部 · 还有 1 个项目需要注意/ }));
    expect(screen.getAllByText('项目5')).toHaveLength(1);
    expect(screen.getByText('等反馈')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '再等一周' }));
    expect(await screen.findByText('「项目5」将于 12/05 回看')).toBeInTheDocument();
    expect(useSandglassStore.getState().projects[5]).toMatchObject({
      status: 'blocked', blockedReason: '等审批', attentionPause: { reviewDate: '2026-12-05', reason: '等反馈' },
    });
    expect(screen.queryByText('再等一周')).toBeNull();
    expect(screen.getAllByText('阻塞')).toHaveLength(6);
  });

  it('资料与设置里可主动暂缓，取消不写入，恢复不解除原有阻塞', async () => {
    const blocked = { ...normal, status: 'blocked' as const, blockedReason: '等材料', blockedFollowUpDate: '2026-12-20' };
    useSandglassStore.setState({ view: 'projects', projects: [blocked] });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /资料与设置/ }));
    const open = () => {
      fireEvent.click(screen.getByRole('button', { name: '调整安排' }));
      return within(screen.getByRole('dialog', { name: '关注安排' }));
    };
    const store = useSandglassStore.getState;
    for (const submit of ['取消', '保存安排']) {
      const dialog = open();
      expect(store().projects[0].attentionPause).toBeUndefined();
      fireEvent.click(dialog.getByRole('button', { name: '暂缓' }));
      fireEvent.click(dialog.getByRole('button', { name: '手动恢复' }));
      fireEvent.click(dialog.getByRole('button', { name: submit }));
    }
    expect(store().projects[0].attentionPause).toEqual({ reviewDate: null, reason: '' });
    const dialog = open();
    fireEvent.click(dialog.getByRole('button', { name: '照常推进' }));
    fireEvent.click(dialog.getByRole('button', { name: '恢复推进' }));
    expect(store().projects[0]).toMatchObject({ status: 'blocked', blockedReason: '等材料', blockedFollowUpDate: '2026-12-20' });
    expect(store().projects[0].attentionPause).toBeUndefined();
  });

  it('归档清掉暂缓，重新启用不会突然冒出旧的回看', async () => {
    useSandglassStore.setState({ projects: [{ ...normal, attentionPause: { reviewDate: '2026-11-28', reason: '' } }], requestConfirm: async () => true });
    const store = useSandglassStore.getState;
    await store().setProjectStatus(normal.id, 'done');
    expect(store().projects[0].attentionPause).toBeUndefined();
    await store().setProjectStatus(normal.id, 'active');
    expect(store().projects[0].attentionPause).toBeUndefined();
  });

  it('无提醒时保留重点项目入口，不推断进度', async () => {
    useSandglassStore.setState({ projects: [
      { ...normal, pinned: true },
      { ...second, deliverables: [], pinned: false },
      { ...normal, id: 'later', status: 'planned' },
    ] });
    render(<App />);
    expect(await screen.findByText('暂无需要处理的提醒')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '需要注意' })).toBeInTheDocument();
    expect(screen.getByTitle(normal.title)).toHaveTextContent(normal.title);
  });

  it.each([true, false])('甘特页头和项目标签反映有无提醒（需要注意=%s）', async (hasAttention) => {
    useSandglassStore.setState({ view: 'calendar', projects: [normal, hasAttention ? second : { ...second, deliverables: [] }] });
    render(<App />);
    const status = hasAttention ? '1 个项目需要注意' : '2 个项目';
    const header = await screen.findByTitle(new RegExp(' → .+ · ' + status + '$'));
    expect(header).toHaveTextContent(status);
    // 标签里交付名和「已过 2 天」分两段（放不下时只截交付名），按整段文字找；带 pointer-events-none 才不挡拖动
    const reason = [...document.querySelectorAll('span.pointer-events-none')].find((el) => el.textContent === '交付「待核对的终稿」已过 2 天');
    if (hasAttention) expect(reason).toBeDefined();
    else expect(reason).toBeUndefined();
  });

  describe.each(['detail', 'calm'] as const)('%s 焦点带', (homeMode) => {
    function setFocus(resumeNote: string) {
      const project = { ...second, resumeNote, links: second.links.slice(0, 1), localPaths: [] };
      const task = { ...snapshot.tasks[0], projectId: project.id, deliverableId: 'open-me', done: false, isFocus: true };
      useSandglassStore.setState({ projects: [normal, project], tasks: [task], settings: { ...useSandglassStore.getState().settings, homeMode } });
    }

    it('上次停在显示原文和资料入口，点原文进入项目后能回到首页', async () => {
      setFocus('核对实验表第三行');
      render(<App />);
      expect(await screen.findByText('上次停在：')).toBeInTheDocument();
      expect(screen.getByText('今日主推').parentElement).toHaveTextContent('0/1');
      expect(screen.getByRole('button', { name: /资料 1/ })).toBeInTheDocument();
      fireEvent.click(screen.getByTitle('核对实验表第三行'));
      expect(await screen.findByRole('combobox', { name: '项目状态' })).toBeInTheDocument();
      expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
      fireEvent.click(screen.getByTitle('回到首页'));
      expect(await screen.findByTitle('核对实验表第三行')).toBeInTheDocument();
    });

    it('项目停在任务板时，从首页绑定资料直接打开该项目的资料与设置', async () => {
      setFocus('核对实验表');
      useSandglassStore.setState({ view: 'projects', selectedProjectId: second.id });
      render(<App />);
      expect(await screen.findByRole('tab', { name: /任务板/, selected: true })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /^首页/ }));
      await waitFor(() => expect(screen.queryByRole('tab', { name: /任务板/ })).not.toBeInTheDocument());
      fireEvent.click(await screen.findByRole('button', { name: /资料 1/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: /绑定路径/ }));
      expect(await screen.findByRole('tab', { name: /资料与设置/, selected: true })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('名称（如代码仓）')).toBeInTheDocument();
      expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
    });

    it('未写停手现场时隐藏整行，仍可点关联交付打开指定卡', async () => {
      setFocus('');
      render(<App />);
      const line = await screen.findByRole('button', { name: /交付「待核对的终稿」/ });
      expect(screen.queryByText('上次停在：')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /资料 1/ })).not.toBeInTheDocument();
      fireEvent.click(line);
      expect(await screen.findByLabelText('交付物验收状态：待核对的终稿')).toHaveFocus();
    });
  });

  it('项目搜索选词时的回车和 Esc 不切换、不关闭，普通回车打开匹配项目', async () => {
    useSandglassStore.setState({ view: 'projects' });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /切换项目/ }));
    const input = screen.getByRole('textbox', { name: '搜索项目' });
    fireEvent.change(input, { target: { value: second.title } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(useSandglassStore.getState().selectedProjectId).toBe(first.id);
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('region', { name: '全部项目' })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
  });

  it('首页同名项目的专注占比换序后仍对应原项目', async () => {
    const projects = [first, second].map(p => ({ ...p, title: '同名项目' }));
    const focusSessions = projects.map((p, i) => ({
      ...snapshot.focusSessions[0], id: p.id, projectId: p.id, endedAt: +now - 1000, durationMinutes: i ? 20 : 30,
    }));
    useSandglassStore.setState({ projects, focusSessions });
    render(<App />);
    const row = (await screen.findByText('60%')).parentElement;
    act(() => useSandglassStore.setState({ focusSessions: [{ ...focusSessions[0], durationMinutes: 5 }, focusSessions[1]] }));
    expect(screen.getByText('20%').parentElement).toBe(row);
  });

  it.each(['周', '月'])('记住%s视图后，从首页「甘特时间轴」仍打开甘特', async (tab) => {
    const projects = Array.from({ length: 6 }, (_, i) => ({ ...normal, id: String(i), title: '项目' + i, status: 'blocked' as const }));
    useSandglassStore.setState({ view: 'calendar', projects });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: tab }));
    fireEvent.click(screen.getByRole('button', { name: /^首页/ }));
    fireEvent.click(await screen.findByRole('button', { name: '甘特时间轴 →' }));
    expect(await screen.findByTitle(/ → .+ · 6 个项目需要注意$/)).toHaveTextContent('6 个项目需要注意');
    expect(screen.getByText('项目5')).toBeInTheDocument();
  });

  it.each(['阅读', '即时', '源码', '分屏'])('上次为%s时，从项目去编辑会打开正文，仅将阅读改为即时', async (mode) => {
    useSandglassStore.setState({ view: 'notes' });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: mode }));
    fireEvent.click(screen.getByRole('button', { name: /^项目工作台/ }));
    fireEvent.click(await screen.findByRole('tab', { name: /笔记/ }));
    fireEvent.click(screen.getByRole('button', { name: '去编辑' }));
    expect((await writingField('笔记正文')).text).toBe(projectNote.content);
    expect(screen.getByRole('button', { name: mode === '阅读' ? '即时' : mode })).toHaveAttribute('aria-pressed', 'true');
    expect(!!document.querySelector('.sg-prose')).toBe(mode === '分屏');
  });

  it('用当前状态下拉切换，并能按状态筛选全部项目', async () => {
    useSandglassStore.setState({ view: 'projects', projects: [
      { ...first, title: '项目甲', status: 'active' },
      { ...second, title: '项目乙', status: 'active' },
    ] });
    render(<App />);
    const state = await screen.findByRole('combobox', { name: '项目状态' });
    expect(state).toHaveTextContent('推进中');
    fireEvent.click(state);
    fireEvent.click(screen.getByRole('option', { name: /规划中/ }));
    expect(state).toHaveTextContent('规划中');
    expect(useSandglassStore.getState().projects[0].status).toBe('planned');
    fireEvent.click(screen.getByRole('button', { name: /切换项目/ }));
    fireEvent.click(screen.getByRole('radio', { name: /规划中/ }));
    const results = screen.getByRole('region', { name: '全部项目' });
    expect(within(results).getByRole('button', { name: /项目甲/ })).toBeInTheDocument();
    expect(within(results).queryByRole('button', { name: /项目乙/ })).not.toBeInTheDocument();
    // 搜索和状态筛选叠加；回车打开第一个
    fireEvent.click(within(results).getByRole('radio', { name: /全部/ }));
    const search = within(results).getByRole('textbox', { name: '搜索项目' });
    fireEvent.change(search, { target: { value: '乙' } });
    expect(within(results).queryByRole('button', { name: /项目甲/ })).not.toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
    await waitFor(() => expect(screen.queryByRole('region', { name: '全部项目' })).not.toBeInTheDocument());
  });

  it('项目笔记先只读预览，去编辑后能回到项目，视角和选中的笔记都还在', async () => {
    useSandglassStore.setState({ view: 'projects', notes: [otherNote, projectNote, { ...projectNote, id: 'older', title: '更早的笔记', updatedAt: 1 }] });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /笔记/ }));
    fireEvent.click(screen.getByRole('button', { name: /更早的笔记/ }));
    expect(screen.getByRole('article', { name: '预览：更早的笔记' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '去编辑' }));
    expect(await screen.findByDisplayValue('更早的笔记')).toBeInTheDocument();

    const back = screen.getByRole('button', { name: /回到/ });
    expect(back).toHaveAttribute('title', `回到${first.title}`);
    fireEvent.click(back);
    expect(await screen.findByRole('tab', { name: /笔记/, selected: true })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '预览：更早的笔记' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /回到/ })).not.toBeInTheDocument();
  });

  it('每个项目记住自己的视角；侧栏换页不显示回到', async () => {
    useSandglassStore.setState({ view: 'projects' });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /阶段与交付/ }));
    const switchTo = (title: string) => {
      fireEvent.click(screen.getByRole('button', { name: /切换项目/ }));
      const menu = screen.getByRole('region', { name: '全部项目' });
      fireEvent.click(within(menu).getAllByRole('button').find((el) => el.textContent?.includes(title))!);
    };
    switchTo(second.title);
    expect(screen.getByRole('tab', { name: /任务板/ })).toHaveAttribute('aria-selected', 'true');
    switchTo(first.title);
    expect(screen.getByRole('tab', { name: /阶段与交付/ })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: /^甘特时间轴/ }));
    expect(await screen.findByRole('heading', { name: '甘特时间轴' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /回到/ })).not.toBeInTheDocument();
  });

  it('从项目笔记列表直接打开所选笔记', async () => {
    useSandglassStore.setState({ view: 'projects' });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /笔记/ }));
    expect(screen.queryByText('别的项目的笔记')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /对应项目的实验笔记/ }));
    fireEvent.click(screen.getByRole('button', { name: '去编辑' }));
    expect(await screen.findByDisplayValue('对应项目的实验笔记')).toBeInTheDocument();
  });
});

function chooseTaskDetails(title: string) {
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  const input = screen.getByRole('combobox', { name: '搜索或命令' });
  fireEvent.change(input, { target: { value: title } });
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
}

it('⌘K 切换任务时可以继续编辑，校验失败保留输入，保存成功才打开目标', async () => {
  const a = { ...snapshot.tasks[0], title: '编辑中的原任务', notes: '原说明' };
  const b = { ...snapshot.tasks[1], title: '唯一目标任务', done: false };
  useSandglassStore.setState({ tasks: [a, b] });
  useSandglassStore.getState().openTaskDialog({ taskId: a.id });
  render(<App />);
  const notes = await writingField('任务描述');
  notes.write('保留这段草稿');
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  fireEvent.keyDown(screen.getByRole('combobox', { name: '搜索或命令' }), { key: 'Escape' });
  expect(useSandglassStore.getState().taskDialog.taskId).toBe(a.id);
  chooseTaskDetails(b.title);
  expect(useSandglassStore.getState().taskDialog.taskId).toBe(a.id);
  fireEvent.click(await screen.findByRole('button', { name: `继续编辑「${a.title}」` }));
  expect(notes.text).toBe('保留这段草稿');
  const title = screen.getByPlaceholderText(/^具体执行任务名称/);
  fireEvent.change(title, { target: { value: '' } });
  chooseTaskDetails(b.title);
  const save = `保存并打开「${b.title}」`;
  fireEvent.click(await screen.findByRole('button', { name: save }));
  await waitFor(() => expect(title).toHaveFocus());
  expect(notes.text).toBe('保留这段草稿');
  expect(useSandglassStore.getState().taskDialog.taskId).toBe(a.id);
  fireEvent.change(title, { target: { value: '修改后的原任务' } });
  chooseTaskDetails(b.title);
  fireEvent.click(await screen.findByRole('button', { name: save }));
  await waitFor(() => expect(title).toHaveValue(b.title));
  expect(useSandglassStore.getState().tasks.find(t => t.id === a.id)).toMatchObject({ title: '修改后的原任务', notes: '保留这段草稿' });
  chooseTaskDetails('修改后的原任务');
  await waitFor(() => expect(title).toHaveValue('修改后的原任务'));
});

it.each(['档案', '数据'])('原生查看今日沙层从已挂载的%s页签或其他页面打开当天卡，侧栏记住上次页签', async (previous) => {
  let navigate!: (route: string) => void;
  const listen = vi.spyOn(desktopBridge, 'listenNavigate').mockImplementation(async cb => { navigate = cb; return () => {}; });
  try {
    useSandglassStore.setState({ view: 'telemetry' });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: previous }));
    act(() => navigate('telemetry'));
    await waitFor(() => expect(screen.getByRole('tab', { name: '复盘' })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('complementary', { name: '今日沙层' })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: previous }));
    fireEvent.click(screen.getByRole('button', { name: /^首页/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^复盘$/ }));
    expect(await screen.findByRole('tab', { name: previous })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: /^首页/ }));
    await screen.findByRole('heading', { name: '今天' });
    act(() => navigate('telemetry'));
    expect(await screen.findByRole('complementary', { name: '今日沙层' })).toBeVisible();
  } finally { listen.mockRestore(); }
});

it.each([false, true])('切换时落盘失败仍显示当前草稿，重试按最新输入保存（改回旧说明=%s）', async (revertNotes) => {
  const a = { ...snapshot.tasks[0], title: '待存任务' }, b = { ...snapshot.tasks[1], title: '准备打开的目标' };
  useSandglassStore.setState({ tasks: [a, b], persist: initialStore.persist });
  const save = vi.spyOn(sandglassRepository, 'save').mockResolvedValue(undefined);
  try {
    useSandglassStore.getState().openTaskDialog({ taskId: a.id });
    render(<App />);
    const notes = await writingField('任务描述');
    // 先完成启动时的日结保存，确保写入失败发生在本次任务编辑。
    await act(async () => useSandglassStore.getState().flushPersist(true));
    save.mockClear().mockRejectedValueOnce(new Error('测试写入失败'));
    notes.write('待存草稿');
    chooseTaskDetails(b.title);
    fireEvent.click(await screen.findByRole('button', { name: `保存并打开「${b.title}」` }));
    await waitFor(() => expect(useSandglassStore.getState().toast).toContain('测试写入失败'));
    expect(save.mock.calls[0][0].tasks.find(t => t.id === a.id)?.notes).toBe('待存草稿');
    expect(notes.text).toBe('待存草稿');
    expect(useSandglassStore.getState().taskDialog.taskId).toBe(a.id);
    if (revertNotes) notes.write(a.notes);
    chooseTaskDetails(b.title);
    fireEvent.click(await screen.findByRole('button', { name: `保存并打开「${b.title}」` }));
    await waitFor(() => expect(useSandglassStore.getState().taskDialog.taskId).toBe(b.id));
    expect(save.mock.lastCall?.[0].tasks.find(t => t.id === a.id)?.notes).toBe(revertNotes ? a.notes : '待存草稿');
  } finally { save.mockRestore(); }
});

it('从筛选后的笔记通过第二个服务于按钮往返，恢复查找、类型、选中项和键盘焦点', async () => {
  const refs = second.deliverables.slice(0, 2).map(d => ({ kind: 'deliverable' as const, id: d.id }));
  const note = { ...otherNote, title: '回归笔记', template: 'experiment' as const, refs };
  useSandglassStore.setState({ projects: [second], notes: [note, { ...projectNote, template: 'quick' }], view: 'notes' });
  render(<App/>);
  act(() => useSandglassStore.getState().openNote(note.id));
  const filter = () => screen.getByRole('combobox', { name: '按笔记模板筛选' });
  fireEvent.click(await screen.findByRole('combobox', { name: '按笔记模板筛选' }));
  fireEvent.click(screen.getByRole('option', { name: /实验/ }));
  fireEvent.change(screen.getByPlaceholderText('搜索标题或正文'), { target: { value: '回归' } });
  const button = () => screen.getByRole('button', { name: /服务于.*阶段草稿/ });
  button().focus();
  fireEvent.keyDown(button(), { key: 'Enter' });
  fireEvent.click(button());
  expect(await screen.findByRole('region', { name: '阶段草稿验收' })).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('回到回归笔记'));
  expect(await screen.findByDisplayValue(note.title)).toBeInTheDocument();
  expect(screen.getByPlaceholderText('搜索标题或正文')).toHaveValue('回归');
  expect(filter()).toHaveTextContent('实验');
  await waitFor(() => expect(button()).toHaveFocus());
  act(() => useSandglassStore.getState().openNote(projectNote.id));
  expect(await screen.findByDisplayValue(projectNote.title)).toBeInTheDocument();
  expect(screen.getByPlaceholderText('搜索标题或正文')).toHaveValue('');
  expect(filter()).toHaveTextContent('全部笔记');
});

it('新建快捷键、命令面板与页头沿用工作台所选的项目和阶段', async () => {
  const store = useSandglassStore.getState;
  const phase = { ...first.milestones[0], id: 'chosen', title: '后期', done: false };
  useSandglassStore.setState({ projects: [first, { ...second, milestones: [first.milestones[0], phase] }] });
  store().openProject(second.id, phase.id);
  render(<App/>);
  const button = await screen.findByRole('button', { name: '新建任务' });
  fireEvent.click(button);
  const defaults = { defaultProjectId: second.id, defaultMilestoneId: phase.id };
  expect(store().taskDialog).toMatchObject(defaults);
  act(() => store().closeTaskDialog());
  fireEvent.keyDown(window, { key: 'n', metaKey: true });
  expect(store().taskDialog).toMatchObject(defaults);
  act(() => store().closeTaskDialog());
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('新建任务'));
  expect(store().taskDialog).toMatchObject(defaults);
});

it('归档项目不能静默新增任务', async () => {
  const store = useSandglassStore.getState;
  useSandglassStore.setState({ projects: [{ ...first, status: 'done' }, second] });
  await expect(store().addTask({ projectId: first.id, title: '应拦截' })).rejects.toThrow(/归档/);
  expect(store().tasks).toHaveLength(0);
});

it('无日期的返工可以从首页直接回看退回原因', async () => {
  const d = { ...second.deliverables[0], status: 'rework' as const, targetDate: null, statusHistory: [{ date: '2026-11-28', status: 'rework' as const }] };
  useSandglassStore.setState({ projects: [{ ...second, deliverables: [d] }],
    activity: [{ id: 'reject', projectId: second.id, object: 'delivery', objectId: d.id, title: d.title, phaseId: null,
      action: 'reject', at: +now, statusIndex: 0, changes: [], note: '缺少原始图' }] });
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: '看返工原因' }));
  expect(await screen.findByLabelText('记录详情')).toHaveTextContent('缺少原始图');
});

it.each(['today', 'tasks'] as const)('在 %s 查看解除等待，自己决定是否排到今天', async view => {
  const task = { ...snapshot.tasks[0], projectId: first.id, scheduledDate: '2027-02-03', dueDate: '2027-03-01', done: false, waitingOn: null, waitingFor: null };
  useSandglassStore.setState({ view, tasks: [task], lastRelease: { projectId: second.id, ids: [task.id] } });
  render(<App/>);
  const trigger = await screen.findByRole('button', { name: '现在可继续 1 项' });
  fireEvent.click(trigger);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  expect(useSandglassStore.getState().tasks[0].scheduledDate).toBe('2027-02-03');
  const schedule = screen.getByRole('button', { name: '排到今天' });
  schedule.focus();
  await act(async () => { fireEvent.click(schedule); });
  expect(schedule).toHaveFocus();
  expect(schedule).toHaveAttribute('aria-disabled', 'true');
  expect(useSandglassStore.getState().tasks[0]).toMatchObject({ scheduledDate: todayIso(), dueDate: task.dueDate });
  act(() => useSandglassStore.setState({ tasks: [{ ...task, waitingFor: '需要补充说明' }] }));
  expect(screen.queryByText('现在可继续 1 项')).toBeNull();
});

it('左栏提醒在计时或暂停时保留项目入口，不允许直接抢占另一轮专注', async () => {
  const old = +now - 6 * 86400000;
  const task = { ...snapshot.tasks[0], projectId: normal.id, done: false, waitingFor: null, updatedAt: old };
  useSandglassStore.setState({ projects: [{ ...normal, resumeTaskId: task.id, updatedAt: old }], tasks: [task], focusSessions: [] });
  render(<App />);
  expect(await screen.findByRole('button', { name: '接着做' })).toBeInTheDocument();
  for (const running of [true, false]) {
    act(() => useSandglassStore.setState(s => ({ timer: { ...s.timer, startedAt: +now, running } })));
    expect(within(screen.getByRole('complementary')).getByText(running ? '专注中' : '已暂停')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '接着做' })).toBeNull();
    expect(screen.getByRole('button', { name: '打开项目' })).toBeInTheDocument();
  }
});
