import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { createSeedSnapshot } from '../data/seed';
import type { TodayStats } from '../domain/telemetry';
import { useSandglassStore } from '../store/useSandglassStore';
import { dueSpend } from '../domain/dueItems';
import { backupPayload } from '../platform/backupService';
import { normalizeSnapshot } from '../data/normalize';
import { DueView } from '../views/DueView';
import { AttentionColumn } from '../views/today/AttentionColumn';

const st = useSandglassStore.getState;
// 演示数据：宽带过了 2 天、视频会员 3 天后自动续费、信用卡 4 天后（金额不固定）、ChatGPT 美元……
const seed = createSeedSnapshot(new Date(2026, 11, 8, 10));
const status = document.createElement('div');
const action = document.createElement('div');
const get = (id: string) => st().dueItems.find((i) => i.id === id)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10));
  document.body.append(status, action);
  useSandglassStore.setState({ ...seed, phase: 'ready', persist: async () => {}, dueItems: seed.dueItems });
});
afterEach(() => {
  cleanup();
  status.remove();
  action.remove();
  vi.useRealTimers();
});

const renderPage = () =>
  render(<PageHeaderSlotsContext.Provider value={{ title: null, status, action }}><DueView /></PageHeaderSlotsContext.Provider>);

describe('到期事项页', () => {
  it('只看需手动处理的提醒，也能按下次到期日期定位自动续费并回到全部', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^待处理/ }));
    expect(screen.getByText('宽带')).toBeVisible();
    expect(screen.queryByText('视频会员')).toBeNull();
    expect(screen.queryByText('助学贷款')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^自动续费/ }));
    expect(screen.getByText('视频会员')).toBeVisible();
    expect(screen.queryByText('宽带')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /12月11日.*1 项/ }));
    expect(screen.queryByText('ChatGPT Plus')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^全部/ }));
    expect(screen.getByText('宽带')).toBeVisible();
    expect(screen.getByText('ChatGPT Plus')).toBeVisible();
  });

  it('无金额也能按到期日筛选，处理最后一条后不留下空日期', () => {
    const card = { ...get('due-card'), cycle: 'none' as const, dueDate: '2026-12-08' };
    useSandglassStore.setState({ dueItems: [card, { ...get('due-video'), amount: null }] });
    renderPage();
    expect(screen.queryByText('每月固定')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /12月8日.*1 项/ }));
    expect(screen.queryByText('视频会员')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '已处理' }));
    fireEvent.click(screen.getByRole('button', { name: '记下' }));
    expect(screen.getByText('视频会员')).toBeVisible();
    expect(screen.getByRole('button', { name: /已结束/ })).toBeVisible();
  });

  it('过期单独分组；卡片折成人民币；本月还要付不算金额不固定的', () => {
    renderPage();
    expect(status).toHaveTextContent('8 项');
    expect(screen.getByRole('region', { name: '已逾期' })).toHaveTextContent('宽带');
    expect(within(screen.getByRole('region', { name: '7 天内' })).getAllByRole('button', { name: /^(视频会员|信用卡还款|ChatGPT Plus)$/ })).toHaveLength(3);
    expect(screen.getByRole('region', { name: '本月' })).toHaveTextContent('助学贷款');
    expect(screen.getByRole('region', { name: '每月固定' })).toHaveTextContent('约¥1,434一年约 ¥17,208');
    expect(screen.getByRole('region', { name: '本月还要付' })).toHaveTextContent('约¥1,169还有 6 笔；1 笔金额不固定，没算进去');
  });

  it('每 N 天的月均支出和计算说明使用同一折算天数', () => {
    useSandglassStore.setState({ dueItems: [{ ...get('due-video'), cycle: 'days', everyDays: 1, amount: 100 }] });
    renderPage();
    expect(screen.getByRole('region', { name: '每月固定' })).toHaveTextContent('¥3,044');
    fireEvent.click(screen.getByRole('button', { name: '每月固定怎么算的' }));
    expect(screen.getByRole('dialog', { name: '每月固定怎么算的' })).toHaveTextContent('30.44 天');
  });

  it('「已缴」直接滚到下一期并记一笔；金额不固定的「已还」先问这期多少', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '已缴' }));
    expect(get('due-broadband')).toMatchObject({ dueDate: '2027-01-06', payments: [{ date: '2026-12-08', amount: 119 }] });
    expect(st().toast).toBe('「宽带」下次 01-06 到期，记了 ¥119');

    fireEvent.click(within(screen.getByRole('region', { name: '7 天内' })).getByRole('button', { name: '已还' }));
    const ask = screen.getByRole('dialog', { name: '「信用卡还款」这期多少' });
    fireEvent.change(within(ask).getByLabelText('金额'), { target: { value: '3286.40' } });
    fireEvent.click(within(ask).getByRole('button', { name: '记下' }));
    expect(get('due-card')).toMatchObject({ dueDate: '2027-01-12', payments: [{ date: '2026-12-08', amount: 3286.4 }] });
  });

  it('修改币种后，旧付款保持原币种，下一期按新币种记；备份恢复后金额一致', () => {
    const video = get('due-video');
    st().updateDueItem(video.id, { ...video, currency: 'USD', autoRenew: false });
    st().settleDueItem(video.id);
    const items = normalizeSnapshot(JSON.parse(backupPayload(st()))).dueItems;
    expect(dueSpend(items, '2026-01-01', '2026-12-31')).toEqual({ count: 3, cny: 25 * 2 + 25 * 7.2 });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '视频会员' }));
    const dialog = screen.getByRole('dialog', { name: '编辑到期事项' });
    expect(dialog).toHaveTextContent('11-11 ¥25');
    expect(dialog).toHaveTextContent('12-08 $25');
  });

  it('一次性账单在处理时可补填实际金额，输错时仍保留账单', () => {
    useSandglassStore.setState({ dueItems: [{ ...get('due-card'), cycle: 'none' }] });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '已处理' }));
    const ask = within(screen.getByRole('dialog', { name: '「信用卡还款」这期多少' }));
    for (const value of ['12..5', '.', '1,23.5', '-12', '1e2', '9'.repeat(310)]) {
      fireEvent.change(ask.getByLabelText('金额'), { target: { value } });
      expect(ask.getByRole('button', { name: '记下' })).toBeDisabled();
      fireEvent.submit(ask.getByLabelText('金额').closest('form')!);
      expect(get('due-card').endedAt).toBeNull();
    }
    fireEvent.change(ask.getByLabelText('金额'), { target: { value: '12.50' } });
    fireEvent.click(ask.getByRole('button', { name: '记下' }));
    expect(get('due-card')).toMatchObject({ endedAt: '2026-12-08', payments: [{ amount: 12.5, date: '2026-12-08' }] });
  });

  it.each([false, true])('编辑框跨过自动滚期再改备注，不回写旧日期或重复记款，改日期后撤回=%s', (revertDate) => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '视频会员' }));
    const date = within(screen.getByRole('dialog', { name: '编辑到期事项' })).getByLabelText('下次到期');
    for (const value of revertDate ? ['2026-12-14', '2026-12-11'] : []) {
      fireEvent.change(date, { target: { value } });
      fireEvent.blur(date);
    }
    vi.setSystemTime(new Date(2026, 11, 12, 10));
    act(() => st().rollDueItems());
    const dialog = within(screen.getByRole('dialog', { name: '编辑到期事项' }));
    expect(dialog.getByLabelText('下次到期')).toHaveValue('2027-01-11');
    fireEvent.change(dialog.getByLabelText('备注'), { target: { value: '新备注' } });
    fireEvent.click(dialog.getByRole('button', { name: '保存' }));
    act(() => st().rollDueItems());
    expect(get('due-video').payments.filter((p) => p.date === '2026-12-11')).toHaveLength(1);
    expect(get('due-video').note).toBe('新备注');
  });

  it('恢复自动续费只从恢复当天继续，停用期间的账单不计入支出', () => {
    const video = get('due-video');
    st().endDueItem(video.id);
    vi.setSystemTime(new Date(2027, 1, 11, 10));
    st().restoreDueItem(video.id);
    st().rollDueItems();
    expect(get(video.id)).toMatchObject({ dueDate: '2027-02-11', payments: video.payments });
    vi.setSystemTime(new Date(2027, 1, 12, 10));
    st().rollDueItems();
    expect(get(video.id).payments).toEqual([...video.payments, { date: '2027-02-11', amount: 25 }]);
  });

  it('跨日后先点不再续，停用日之前的付款仍然计入历史', () => {
    vi.setSystemTime(new Date(2026, 11, 12, 10));
    st().endDueItem('due-video');
    expect(get('due-video').payments.at(-1)).toEqual({ date: '2026-12-11', amount: 25 });
    st().restoreDueItem('due-video');
    expect(get('due-video').payments.filter((p) => p.date === '2026-12-11')).toHaveLength(1);
  });

  it('恢复旧快照的停用事项时，补停用日前已到期的一笔，并跳过停用当天及以后的期次', () => {
    const video = { ...get('due-video'), dueDate: '2026-10-11', endedAt: '2026-11-11', payments: [] };
    useSandglassStore.setState({ dueItems: [video] });
    st().restoreDueItem(video.id);
    st().rollDueItems();
    expect(get(video.id)).toMatchObject({ dueDate: '2026-12-11', payments: [{ date: '2026-10-11', amount: 25 }] });
  });

  it('跨日重复停用后，恢复时仍跳过首次停用期间的账单', () => {
    const video = get('due-video');
    st().endDueItem(video.id);
    vi.setSystemTime(new Date(2027, 0, 12, 10));
    st().endDueItem(video.id);
    st().restoreDueItem(video.id);
    expect(get(video.id)).toMatchObject({ dueDate: '2027-02-11', payments: video.payments });
  });

  it('旧快照里保存的零元金额，恢复后自动滚期不会新增付款', () => {
    const video = { ...get('due-video'), amount: 0 };
    const restored = normalizeSnapshot({ ...seed, dueItems: [video] });
    useSandglassStore.setState({ dueItems: restored.dueItems });
    vi.setSystemTime(new Date(2026, 11, 12, 10));
    st().rollDueItems();
    expect(get(video.id)).toMatchObject({ amount: null, dueDate: '2027-01-11', payments: video.payments });
  });

  it('沿用原有金额输入：接受分组整数加小数点，零元结清不产生付款记录', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '视频会员' }));
    const dialog = within(screen.getByRole('dialog', { name: '编辑到期事项' }));
    fireEvent.change(dialog.getByLabelText('每期金额'), { target: { value: '1,234.' } });
    fireEvent.click(dialog.getByRole('button', { name: '保存' }));
    expect(get('due-video').amount).toBe(1234);

    fireEvent.click(within(screen.getByRole('region', { name: '7 天内' })).getByRole('button', { name: '已还' }));
    const ask = within(screen.getByRole('dialog', { name: '「信用卡还款」这期多少' }));
    fireEvent.change(ask.getByLabelText('金额'), { target: { value: '0.00' } });
    fireEvent.click(ask.getByRole('button', { name: '记下' }));
    expect(get('due-card')).toMatchObject({ dueDate: '2027-01-12', payments: [] });
  });

  it('已保存的小数金额重新编辑备注时仍能保存原值', () => {
    useSandglassStore.setState({ dueItems: [{ ...get('due-video'), amount: 0.0000001 }] });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '视频会员' }));
    const dialog = within(screen.getByRole('dialog', { name: '编辑到期事项' }));
    fireEvent.change(dialog.getByLabelText('备注'), { target: { value: '保留原价' } });
    fireEvent.click(dialog.getByRole('button', { name: '保存' }));
    expect(get('due-video')).toMatchObject({ amount: 0.0000001, note: '保留原价' });
  });

  it('新建：选证件默认提前 30 天；保存后出现在列表里', () => {
    renderPage();
    fireEvent.click(within(action).getByRole('button', { name: '新建到期事项' }));
    const dialog = screen.getByRole('dialog', { name: '新建到期事项' });
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: '驾照' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '证件' }));
    expect(within(dialog).getByLabelText('提前几天提醒')).toHaveValue('30');
    const price = within(dialog).getByLabelText('每期金额');
    fireEvent.change(price, { target: { value: '12..5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(st().dueItems.some((i) => i.title === '驾照')).toBe(false);
    fireEvent.change(price, { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(st().dueItems.at(-1)).toMatchObject({ title: '驾照', category: 'document', remindDays: 30, amount: null, payments: [] });
  });
});

describe('首页「需要注意」', () => {
  it('进了提醒窗口的到期事项各占一行，自动续费的给管理页；计数算上它们', () => {
    render(<AttentionColumn health={[]} tasks={[]} todayStats={{ todayDate: '2026-12-08' } as TodayStats} lookaheadDays={7} variants={{}} />);
    expect(screen.getByRole('heading', { name: /需要注意/ })).toHaveTextContent('需要注意3');
    expect(screen.getByText('过了 2 天还没缴')).toBeInTheDocument();
    expect(screen.getByText('3 天后自动续费')).toBeInTheDocument();
    expect(screen.getByText('4 天后到期')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '去管理页' })).toBeInTheDocument();
    expect(screen.queryByText('ChatGPT Plus')).toBeNull();
  });
});
