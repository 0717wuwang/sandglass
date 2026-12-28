import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ScheduleDialog from '../components/ScheduleDialog';
import { ScheduleChart } from '../components/ScheduleChart';
import { planSchedule, scheduleGraph } from '../domain/schedule';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore as store } from '../store/useSandglassStore';

const initial = store.getState();
const seed = createSeedSnapshot();
const [a, b, c] = seed.projects;
const projects = [
  { ...a, title: '品牌视觉', scheduleLinks: [{ projectId: b.id }], startDate: '2099-01-04', deadline: '2099-01-08' },
  { ...b, title: '官网改版', startDate: '2099-01-09', deadline: '2099-01-13' },
  { ...c, title: '渠道调研', startDate: '2099-01-09', deadline: '2099-01-14' },
];
const tasks = [{ ...seed.tasks[0], title: '首页联调', projectId: b.id, scheduledDate: '2099-01-11', dueDate: '2099-01-13', done: false }];
const request = { target: { projectId: a.id } };
const get = store.getState;
const apply = () => fireEvent.click(screen.getByRole('button', { name: '应用顺延' }));

beforeEach(() => {
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  store.setState({ ...seed, phase: 'ready', projects, tasks, scheduleEditor: request });
  render(<ScheduleDialog request={request} />);
});
afterEach(() => {
  cleanup();
  store.setState(initial, true);
  vi.restoreAllMocks();
});

it('本次跳过不删除长期关联，取消不写入', () => {
  fireEvent.click(screen.getByRole('checkbox', { name: '本次顺延官网改版' }));
  expect(screen.getByText('本次调整', { exact: false })).toHaveTextContent('1 项');
  fireEvent.click(screen.getByText('取消'));
  expect(get().scheduleEditor).toBeNull();
  expect(get().projects).toBe(projects);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('选择跟随项目后先只保存关系，日期仍留在预览', async () => {
  fireEvent.click(screen.getByText('设置关联'));
  fireEvent.click(screen.getByRole('checkbox', { name: /渠道调研/ }));
  fireEvent.click(screen.getByText('保存关联并预览'));
  await screen.findByRole('checkbox', { name: '本次顺延渠道调研' });
  expect(get().projects[0].scheduleLinks).toEqual([{ projectId: b.id }, { projectId: c.id }]);
  expect(get().projects[0].deadline).toBe('2099-01-08');
  expect(get().projects[2]).toBe(projects[2]);
});

it('选中部分任务日期时提示时间冲突，解除后一次保存，撤销保留无关改动', async () => {
  fireEvent.click(screen.getByText('项目内的阶段与任务'));
  fireEvent.click(screen.getByRole('checkbox', { name: '首页联调 · 排期' }));
  expect(screen.getByRole('button', { name: '应用顺延' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: '首页联调 · 截止' }));
  apply();
  await waitFor(() => expect(get().scheduleEditor).toBeNull());
  expect(get().projects[1].deadline).toBe('2099-01-16');
  expect(get().tasks[0].dueDate).toBe('2099-01-16');
  expect(sandglassRepository.save).toHaveBeenCalledTimes(1);
  const unrelated = { ...projects[2], title: '新的调研' };
  store.setState(s => ({ projects: [...s.projects.slice(0, 2), unrelated] }));
  act(() => get().toastAction?.run());
  await waitFor(() => expect(get().tasks).toEqual(tasks));
  expect(get().projects).toEqual([projects[0], projects[1], unrelated]);
});

it('预览期间被归档时重新核对，不会覆盖归档', async () => {
  store.setState({ projects: [projects[0], { ...projects[1], status: 'done' }, projects[2]] });
  apply();
  expect(await screen.findByRole('alert')).toHaveTextContent('已刷新预览');
  expect(get().projects[1].status).toBe('done');
  expect(sandglassRepository.save).not.toHaveBeenCalled();
});

it('撤销遇到目标改动不部分回滚', async () => {
  apply();
  await waitFor(() => expect(get().scheduleEditor).toBeNull());
  const changed = { ...get().projects[1], deadline: '2099-01-19' };
  store.setState({ projects: [get().projects[0], changed, projects[2]] });
  act(() => get().toastAction?.run());
  await waitFor(() => expect(get().toast).toContain('已保留最新内容'));
  expect(get().projects[1]).toBe(changed);
  expect(get().projects[0].deadline).toBe('2099-01-11');
});

it('落盘失败还原改期前的项目及任务', async () => {
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('写入失败'));
  apply();
  expect(await screen.findByRole('alert')).toHaveTextContent('写入失败');
  expect(get().projects).toEqual(projects);
  expect(get().tasks).toEqual(tasks);
  await act(async () => { await get().flushPersist(true); });
});

it('已有排期晚于截止时分别标注两个日期，顺延预览不出现倒序或零宽度', () => {
  const late = { ...tasks[0], scheduledDate: '2099-01-15' };
  const graph = scheduleGraph({ projects, tasks: [late] }, { target: { projectId: b.id, taskId: late.id } });
  const plan = planSchedule(graph, { date: '2099-01-16', scope: 'only', fields: new Set(), skip: new Set(), toggleDeadline: new Set() })!;
  const { container } = render(<ScheduleChart plan={plan} toggle={() => {}} />);
  expect(container).toHaveTextContent('排期 15');
  expect(container).toHaveTextContent('截止 13');
  expect(container).not.toHaveTextContent('15–13');
  expect(container.querySelector<HTMLElement>('.shift-growth')!.style.left).toBe('50%');
  const markers = container.querySelectorAll<HTMLElement>('.shift-old');
  expect(markers).toHaveLength(2);
  for (const marker of markers) expect(parseFloat(marker.style.width)).toBeGreaterThan(0);
});
