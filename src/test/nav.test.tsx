/**
 * U1 侧栏自定义：显示哪些、什么顺序。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NavSettings } from '../components/NavSettings';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { DEFAULT_NAV, normalizeNav, visibleNav } from '../domain/nav';
import { useSandglassStore } from '../store/useSandglassStore';

const snapshot = createSeedSnapshot(new Date(2026, 11, 2, 10));
const initialStore = useSandglassStore.getState();

beforeEach(() => {
  useSandglassStore.setState({ ...snapshot, phase: 'ready', persist: async () => {} });
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initialStore, true);
});

describe('U1 侧栏自定义', () => {
  it('老数据没有 nav 时补默认顺序；不认识的页面丢掉，缺的补到末尾，首页和设置不能隐藏', () => {
    const { settings } = normalizeSnapshot({ ...snapshot, settings: { ...snapshot.settings, nav: undefined } as never });
    expect(settings.nav).toEqual(DEFAULT_NAV);

    const nav = normalizeNav({ order: ['notes', 'expiry', 'today', 'notes', 'settings'], hidden: ['today', 'settings', 'calendar', 'expiry'] });
    expect(nav.order).toEqual(['notes', 'today', 'projects', 'tasks', 'calendar', 'telemetry', 'screen', 'files', 'due']);
    expect(normalizeNav({ order: DEFAULT_NAV.order.filter(v => v !== 'files') })).toEqual(DEFAULT_NAV);
    expect(nav.hidden).toEqual(['calendar']);
    expect(visibleNav(nav)).toEqual(['notes', 'today', 'projects', 'tasks', 'telemetry', 'screen', 'files', 'due', 'settings']);
  });

  it('设置里点眼睛隐藏和恢复，「恢复默认」回到默认顺序', async () => {
    useSandglassStore.setState(({ settings }) => ({
      settings: { ...settings, nav: { order: ['notes', 'today', 'projects', 'calendar', 'telemetry'], hidden: [] } },
    }));
    render(<NavSettings />);
    expect(screen.queryByRole('button', { name: '隐藏「首页」' })).toBeNull();
    expect(screen.queryByRole('button', { name: '隐藏「设置」' })).toBeNull();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '隐藏「笔记」' })); });
    expect(useSandglassStore.getState().settings.nav.hidden).toEqual(['notes']);
    expect(visibleNav(useSandglassStore.getState().settings.nav)).not.toContain('notes');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '恢复默认' })); });
    expect(useSandglassStore.getState().settings.nav).toEqual(DEFAULT_NAV);
    expect(screen.getByRole('button', { name: '恢复默认' })).toBeDisabled();
  });
});
